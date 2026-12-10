import {learnRankingWeights} from './temporal-intelligence.mjs';
import {createProfile,createIntention,profileContext,normalizeInterest,intentionTopic,resolveProfileLocation} from './profile-model.mjs';
import {createDiscoveryEngine,matchDiscoveryCandidate} from './discovery-engine.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';
import {canonicalizeEvidenceUrl} from './evidence-normalization.mjs';
import {sourceTextFor,hashPrimarySourceText} from './bridge-discovery.mjs';
import {normalizeFeedback} from './feedback.mjs';
function requireUser(userId){if(typeof userId!=='string'||!userId.trim())throw new TypeError('Authenticated userId is required');return userId;}
const OPPORTUNITY_FEEDBACK=new Set(['useful','not_relevant','already_seen','save','dismiss','validated','actionable','invalidated']);
const OPPORTUNITY_FEEDBACK_REASONS=new Set(['demand','buyer','evidence','feasibility','timing','novelty','market','commercial','risk','competition']);
const DISCOVERY_FEEDBACK_STATES=new Set(['useful','not_relevant','already_seen','outdated','hide_source','save','dismiss']);
// A pair verdict is private to its match. Shared observations never confer verified status.
function personalFeed(items,records,{recent,profile,intentions,feedback,limit}){
 const topics=new Set([...(profile?.interests??[]).map(x=>normalizeInterest(x)),...intentions.filter(x=>x.status==='active'&&(!x.expiresAt||Date.parse(x.expiresAt)>Date.now())).map(item=>normalizeInterest(intentionTopic(item)))]);
 const location=resolveProfileLocation(profile);
 const ordinary=items.filter(item=>feedback.get(String(item.id))?.type!=='hide_source').map(item=>({...item,match:{...item.match,explanations:item.match.explanations.filter(e=>e.code!=='openai_bridge_evaluation')}}));
 const byCard=new Map(ordinary.map(item=>[String(item.id),item])),verified=new Map();
 const recordById=new Map(records.map(r=>[String(r.observation_id),r]));
 for(const c of recent){
  const row=recordById.get(String(c.id));if(!row)continue;
  const id=String(c.id),state=feedback.get(id);
  if(['not_relevant','already_seen','outdated','hide_source','dismiss'].includes(state?.type)||matchDiscoveryCandidate(c,profile,intentions).excluded)continue;
  const body=c.body??c.summary,text=sourceTextFor({primarySourceText:body}),digest=hashPrimarySourceText(body);
  if(!digest||digest!==row.source_hash)continue;
  const evidence=row.explanation.find(e=>{const p=e.pairBinding;
   return e.code==='openai_bridge_evaluation'&&e.evaluator==='openai'&&e.score>=.72&&e.sourceUrl===c.url&&typeof e.quote==='string'&&e.quote.length>=12&&text.includes(e.quote)
    &&p?.sourceTextHash===digest&&p.location===location&&Array.isArray(p.topics)&&p.topics.length===2&&p.topics[0]!==p.topics[1]&&p.topics.every(t=>topics.has(t));
  });
  if(!evidence)continue;
  const {pairBinding,...annotation}=evidence,source=c.sourceType??c.provider;
  const card=byCard.get(id)??{id,title:c.title,url:c.url,summary:c.summary,source,publishedAt:c.publishedAt,candidate:c,matchRecordId:row.id,match:{explanations:[]},evidence:[{id,title:c.title,url:c.url,source,publishedAt:c.publishedAt}],...(state?{feedback:{type:state.type}}:{})};
  verified.set(id,{...card,verifiedPair:true,match:{...card.match,explanations:[annotation,...card.match.explanations]}});
 }
 // Respect explicit positive choices, then current verified pairs, then the existing order.
 if(!verified.size)return ordinary;
 const preferred=c=>profile?.privacy?.allowProfileLearning!==false&&['save','useful'].includes(c.feedback?.type);
 const ordered=[...ordinary.filter(preferred).map(c=>verified.get(String(c.id))??c),...[...verified.values()].filter(preferred),...verified.values(),...ordinary];
 const seen=new Set();return ordered.filter(c=>{const key=canonicalizeEvidenceUrl(c.url)??c.id;if(seen.has(key))return false;seen.add(key);return true;}).slice(0,limit);
}
function isStaleHackerNewsObservation(candidate,now=Date.now()){
 const provider=String(candidate?.sourceType??candidate?.source_type??candidate?.provider??candidate?.source??'').toLocaleLowerCase();
 if(provider!=='hackernews')return false;
 const value=candidate?.publishedAt??candidate?.published_at??candidate?.temporal?.publishedAt;
 const publishedAt=value instanceof Date?value.getTime():typeof value==='number'?(value<1e12?value*1000:value):Date.parse(value??'');
 return !Number.isFinite(publishedAt)||publishedAt<now-30*86400000;
}
export function createDiscoveryService({profiles,intentions,observations,matches,feedback,knowledge=null,opportunities=null,workerRuns=null,engine=createDiscoveryEngine(),opportunityEngine=createOpportunityEngine()}){
 if(!profiles||!intentions||!observations||!matches||!feedback)throw new TypeError('All repositories are required');
 return {
  async getContext(userId){requireUser(userId);const [profile,activeIntentions]=await Promise.all([profiles.get(userId),intentions.list(userId,{status:'active'})]);return profileContext(profile??{userId},activeIntentions);},
  async saveProfile(userId,input){requireUser(userId);const existing=await profiles.get(userId)??{};const profile=createProfile({...existing,...input,userId,timezone:input.timezone??existing.timezone,preferredSources:input.preferredSources??existing.preferredSources,location:Object.prototype.hasOwnProperty.call(input,'location')?input.location:existing.location,privacy:{...(existing.privacy??{}),...(input.privacy??{})}});return profiles.upsert(userId,profile);},
  async addIntention(userId,input){requireUser(userId);const intention=createIntention({...input,userId});return intentions.insert(userId,intention);},
  async listIntentions(userId){requireUser(userId);const now=Date.now(),items=await intentions.list(userId);return items.map(item=>item.status==='active'&&item.expiresAt&&Date.parse(item.expiresAt)<=now?{...item,status:'expired'}:item);},
  async updateIntention(userId,intentionId,input){requireUser(userId);const existing=await intentions.get(userId,intentionId);if(!existing)throw new Error('Intention not found');const updated=createIntention({...existing,...input,userId,id:existing.id});return intentions.update(userId,intentionId,{title:updated.title,description:updated.description,keywords:updated.keywords,category:updated.category,location:updated.location,status:updated.status,priority:updated.priority,expiresAt:updated.expiresAt});},
  async updateIntentionStatus(userId,intentionId,status){if(!['active','paused','completed','archived'].includes(status))throw new TypeError('Invalid intention status');return this.updateIntention(userId,intentionId,{status});},
  async listOpportunities(userId,{limit=20,status=null}={}){requireUser(userId);if(!opportunities?.listForUser)return [];const allowed=['detected','emerging','validated','actionable','developing','expired','invalidated'];if(status!==null&&!allowed.includes(status))throw new TypeError('Invalid opportunity status');return opportunities.listForUser(userId,{limit,status});},
  async getOpportunity(userId,opportunityId){requireUser(userId);if(!opportunities?.getForUser)throw new Error('Opportunity history is unavailable');const item=await opportunities.getForUser(userId,String(opportunityId??''));if(!item)throw new Error('Opportunity not found for this user');return item;},
  async persistSearchResults(userId,searchResult){
   requireUser(userId);if(typeof observations.upsert!=='function'||typeof matches.upsert!=='function')throw new Error('Search result persistence is unavailable');
   const rows=Array.isArray(searchResult?.results)?searchResult.results:[],normalized=Array.isArray(searchResult?.observations)?searchResult.observations:[];
   const saved=[];
   for(let index=0;index<rows.length&&index<normalized.length;index++){
    const candidate=rows[index],observation=normalized[index],sourceUrl=candidate.url??candidate.canonicalUrl??observation?.provenance?.url??observation?.provenance?.canonicalUrl,url=observation?.provenance?.canonicalUrl??candidate.canonicalUrl??sourceUrl,provider=observation?.provider??candidate.provider??candidate.source,title=observation?.content?.title??candidate.title??'',body=observation?.content?.body??candidate.body??candidate.summary??'';
    let parsedUrl,parsedCanonicalUrl;try{parsedUrl=new URL(String(sourceUrl));parsedCanonicalUrl=new URL(String(url));if(!['http:','https:'].includes(parsedUrl.protocol)||!['http:','https:'].includes(parsedCanonicalUrl.protocol)||parsedUrl.username||parsedUrl.password||parsedCanonicalUrl.username||parsedCanonicalUrl.password||parsedUrl.hostname.toLowerCase().replace(/^www\\./,'')!==parsedCanonicalUrl.hostname.toLowerCase().replace(/^www\\./,''))continue;}catch{continue;}
    if(typeof provider!=='string'||!provider.trim()||(!String(title).trim()&&!String(body).trim()))continue;
    const persisted=await observations.upsert({canonicalUrl:String(url),url:String(url),provider,sourceId:observation.sourceId,title,body,publishedAt:observation.temporal?.publishedAt??candidate.publishedAt,language:observation.content?.language??candidate.language,contentType:observation.content?.contentType??'document',qualityScore:observation.quality?.score,metadata:{ingestion:'nexus_search_api'}});
    if(!persisted?.id)continue;
    const sourceText=[title,body,candidate.summary,candidate.snippet].filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,' ');
    const quote=(Array.isArray(candidate.evidenceQuotes)?candidate.evidenceQuotes:[]).find(item=>{const text=String(typeof item==='string'?item:item?.text??'').trim(),normalizedQuote=text.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,' ');return text.length>=8&&sourceText.includes(normalizedQuote);});
    const evaluatedBy=searchResult?.diagnostics?.aiProviders?.evaluator==='openai'&&searchResult?.diagnostics?.rankingMode==='ai';
    const reason=String(candidate.aiReason??'').trim().slice(0,500);
    const evaluation=evaluatedBy&&quote&&reason.length>=8?[{code:'openai_search_evaluation',text:'OpenAI independently evaluated this source: '+reason+' Source quote: "'+String(typeof quote==='string'?quote:quote.text).trim()+'"',quote:String(typeof quote==='string'?quote:quote.text).trim(),sourceUrl:String(url),evaluator:'openai',score:Math.max(0,Math.min(1,Number(candidate.aiRelevance)||0))}]:[];
    const rawScore=Number(candidate.personalMatch?.score??candidate.discoveryScore??0),score=Number.isFinite(rawScore)?Math.max(0,Math.min(1,rawScore)):0;
    const match=await matches.upsert(userId,persisted.id,score,evaluation);
    saved.push({...candidate,id:persisted.id,observationId:persisted.id,matchRecordId:match?.id??null});
   }
   return{...searchResult,results:saved,diagnostics:{...(searchResult?.diagnostics??{}),persistedSearchCount:saved.length}};
  },
  async discover(userId,{limit=20,opportunityLimit=10}={}){
   requireUser(userId);const profile=await profiles.get(userId),learningAllowed=profile?.privacy?.allowProfileLearning!==false;
   const [activeIntentions,allRecent,knowledgeGraph,feedbackEvents,opportunityFeedback,previousOpportunities,suppressedIds]=await Promise.all([
    intentions.list(userId,{status:'active'}),observations.listRecent({limit:500}),
    knowledge?.listGraph?knowledge.listGraph(userId,{entityLimit:500,relationshipLimit:1000}):Promise.resolve({entities:[],relationships:[]}),
    feedback.listForUser?feedback.listForUser(userId,{limit:500}):Promise.resolve([]),
    !learningAllowed||!opportunities?.listFeedback?Promise.resolve([]):opportunities.listFeedback(userId,{limit:500}),
    opportunities?.listForUser?opportunities.listForUser(userId,{limit:100}):Promise.resolve([]),feedback.listSuppressed?feedback.listSuppressed(userId,{limit:1000}):Promise.resolve([])
   ]);
   const suppressedSet=new Set(suppressedIds.map(String)),feedbackFiltered=allRecent.filter(candidate=>!suppressedSet.has(String(candidate.id))),recent=feedbackFiltered.filter(candidate=>!isStaleHackerNewsObservation(candidate)),staleHackerNewsCount=feedbackFiltered.length-recent.length;
   const feedbackForLearning=learningAllowed?feedbackEvents:[];
   const feedbackWeights={useful:.12,save:.18,not_relevant:-.2,already_seen:-.08,dismiss:-.1,hide_source:-.15},feedbackByCandidate={};
   for(const event of feedbackForLearning)feedbackByCandidate[event.candidateId]=(feedbackByCandidate[event.candidateId]??0)+(feedbackWeights[event.type]??0)*(event.confidence==='strong'?1.5:1);
   const latestFeedbackByCandidate=new Map();
   for(const event of feedbackEvents){
    if(!DISCOVERY_FEEDBACK_STATES.has(event.type))continue;
    const candidateId=String(event.candidateId??'');if(!candidateId)continue;
    const prior=latestFeedbackByCandidate.get(candidateId),createdAt=Date.parse(event.createdAt??''),priorCreatedAt=Date.parse(prior?.createdAt??'');
    if(!prior||Number.isFinite(createdAt)&&(!Number.isFinite(priorCreatedAt)||createdAt>priorCreatedAt))latestFeedbackByCandidate.set(candidateId,event);
   }
   const rankingModel=feedbackForLearning.length?learnRankingWeights(feedbackForLearning):null;
   const previousLifecycleStates=Object.fromEntries(previousOpportunities.filter(x=>x.fingerprint&&x.dimensions?.lifecycle?.state).map(x=>[x.fingerprint,x.dimensions.lifecycle.state]));
   const discoveryProfile={...(profile??{}),location:profile?.privacy?.useLocation===true?profile.location:null};
   const pairRecords=await matches.listPairEvaluations?.(userId,recent.map(c=>c.id))??[];
   const result=await engine.discover({candidates:recent,profile:discoveryProfile,intentions:activeIntentions,knowledgeGraph,feedbackByCandidate,rankingModel,previousLifecycleStates,priorOpportunities:previousOpportunities,limit});
   const byId=new Map(recent.map(candidate=>[String(candidate.id),candidate])),persisted=[];
   for(const item of result.items){const candidateId=item.id??item.evidence.find(x=>x.id)?.id;const row=await matches.upsert(userId,candidateId,item.score,item.match.explanations),feedbackState=latestFeedbackByCandidate.get(String(candidateId));persisted.push({...item,match:{...item.match,explanations:Array.isArray(row.explanation)?row.explanation.map(({pairBinding,...annotation})=>annotation):item.match.explanations},candidate:byId.get(String(candidateId))??null,matchRecordId:row.id,...(feedbackState?{feedback:{type:feedbackState.type}}:{})});}
   // Opportunity discovery scans the full recent pool that matches at least one user interest or active intention,
   // not only the top-N representative clusters returned by the feed. This preserves weak cross-domain signals.
   const opportunitySignalMap=new Map();
   for(const candidate of recent){
    const match=matchDiscoveryCandidate(candidate,discoveryProfile,activeIntentions);
    if(!match.accepted||match.score<.08)continue;
    opportunitySignalMap.set(String(candidate.id),{...candidate,profileRelevance:match.score,profileMatchReasons:match.explanations??[]});
   }
   // Keep every underlying observation from selected feed clusters, even when the cluster rather than
   // an individual item supplied the strongest profile match.
   for(const item of persisted)for(const evidence of item.evidence??[]){
    const id=String(evidence.id??'');if(!id)continue;
    const source=byId.get(id);if(!source)continue;
    const prior=opportunitySignalMap.get(id);
    opportunitySignalMap.set(id,{...source,...prior,title:evidence.title??source.title??item.title,source:evidence.source??source.source??item.source,provider:evidence.source??source.provider??item.source,url:evidence.url??source.url??item.url,publishedAt:evidence.publishedAt??source.publishedAt??item.publishedAt,profileRelevance:prior?.profileRelevance??item.match?.score??0,profileMatchReasons:prior?.profileMatchReasons??item.match?.explanations??[],temporal:item.temporal??null,graphConnections:item.graphConnections??[]});
   }
   const opportunitySignals=[...opportunitySignalMap.values()];
   const opportunityResult=await opportunityEngine.discover({signals:opportunitySignals,profile:discoveryProfile,knowledgeGraph,feedbackEvents:learningAllowed?opportunityFeedback:[],previousLifecycleStates,priorOpportunities:previousOpportunities,now:Date.now(),limit:opportunityLimit});
   const savedOpportunities=[];
   for(const opportunity of opportunityResult.items){const saved=opportunities?.upsert?await opportunities.upsert(userId,opportunity):null;savedOpportunities.push({...opportunity,id:saved?.id??opportunity.id,recordId:saved?.id??null,firstSeen:saved?.firstSeen??null,lastSeen:saved?.lastSeen??null});}
   const currentOpportunityIds=[...new Set(savedOpportunities
    .filter(item=>item.recordId&&!opportunityResult.sharedFingerprints?.has(item.fingerprint))
    .map(item=>item.recordId))];
   const latestOpportunityFeedback=await opportunities?.listLatestFeedback?.(userId,currentOpportunityIds)??[];
   const feedbackByOpportunity=new Map(latestOpportunityFeedback.map(row=>[row.opportunity_id,row.type]));
   for(const item of savedOpportunities){
    const type=opportunityResult.sharedFingerprints?.has(item.fingerprint)?null:feedbackByOpportunity.get(item.recordId);
    if(type)item.feedback={type};
   }
   const expiredOpportunities=opportunities?.expireStale?await opportunities.expireStale(userId,{staleDays:45}):0;
   const completedWorkerRun=workerRuns?.latestCompleted?await workerRuns.latestCompleted():null;
   const latestWorkerRun=completedWorkerRun?{status:completedWorkerRun.status,startedAt:completedWorkerRun.startedAt,finishedAt:completedWorkerRun.finishedAt,acceptedByAI:completedWorkerRun.acceptedByAI??null}:null;
   const items=personalFeed(persisted,pairRecords,{recent,profile:discoveryProfile,intentions:activeIntentions,feedback:latestFeedbackByCandidate,limit});
   return {items,opportunities:savedOpportunities,scanned:recent.length,matched:items.length,latestWorkerRun,diagnostics:{...result.diagnostics,feedbackEventsUsed:feedbackForLearning.length,suppressedCount:allRecent.length-feedbackFiltered.length,staleHackerNewsCount,personalizedRanking:!!rankingModel,opportunityEngine:opportunityResult.diagnostics,opportunityCandidatePool:opportunitySignals.length,opportunityFeedbackEventsUsed:opportunityFeedback.length,opportunityLearning:learningAllowed&&opportunityFeedback.length>0,expiredOpportunities}};
  },
  async recordFeedback(userId,input){requireUser(userId);const event=normalizeFeedback({...input,userId});const owned=await matches.getForUser(userId,event.candidateId);if(!owned)throw new Error('Candidate not found for this user');return feedback.insert(userId,{...event,candidateId:owned.id});},
  async recordOpportunityFeedback(userId,input){
   requireUser(userId);if(!opportunities?.getForUser||!opportunities?.recordFeedback)throw new Error('Opportunity feedback is unavailable');
   if(!OPPORTUNITY_FEEDBACK.has(input?.type))throw new TypeError('Unsupported opportunity feedback type');
   const owned=await opportunities.getForUser(userId,String(input.opportunityId??''));if(!owned)throw new Error('Opportunity not found for this user');
   if(input.reasons!==undefined&&!Array.isArray(input.reasons))throw new TypeError('Opportunity feedback reasons must be an array');
   const reasons=Array.isArray(input.reasons)?[...new Set(input.reasons)]:[];
   if(reasons.length>8||reasons.some(x=>!OPPORTUNITY_FEEDBACK_REASONS.has(x)))throw new TypeError('Unsupported opportunity feedback reason');
   const features=[owned.kind,owned.subtype,...(owned.domains??[]),...reasons.map(x=>'reason:'+x)].filter(Boolean);
   return opportunities.recordFeedback(userId,owned.id,{type:input.type,features,note:String(input.note??'').trim().slice(0,500)});
  }
 };
}
