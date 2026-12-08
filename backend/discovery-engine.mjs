import {analyzeTemporalSignals,applyRankingLearning} from './temporal-intelligence.mjs';
import {normalizeObservation} from './evidence-normalization.mjs';
import {normalizedTokens} from './text-normalization.mjs';
import {interestCoverage,interestBridgeEvidence} from './interest-semantics.mjs';
import {buildDiscoveryEnvelope} from './discovery-contract.mjs';
/**
 * NEXUS Discovery Engine v1: deterministic, evidence-first composition layer.
 * Retrieval supplies evidence; this module discovers, groups, scores and explains it.
 */
const clamp=(n,lo=0,hi=1)=>Math.max(lo,Math.min(hi,Number.isFinite(n)?n:lo));
const text=v=>String(v??'').normalize('NFKC').trim();
const tokens=v=>normalizedTokens(text(v));
const unique=xs=>[...new Set(xs)];
const STOP=new Set('и или но а в во на по для с со из к ко у о об от до при за под над между около это как что где когда the a an and or but in on at for to of with from by is are be this that find search looking want need'.split(' '));
const terms=v=>unique(tokens(v).filter(t=>!STOP.has(t)));
const norm=v=>terms(v).join(' ');
const jaccard=(a,b)=>{const A=new Set(a),B=new Set(b);if(!A.size&&!B.size)return 0;let n=0;for(const x of A)if(B.has(x))n++;return n/(A.size+B.size-n||1);};
const wordsIn=c=>terms([c.title,c.body,c.summary,c.description,c.category,c.tags].flat().join(' '));
const canonical=value=>{try{const u=new URL(String(value));if(!['http:','https:'].includes(u.protocol))return null;u.hash='';for(const k of [...u.searchParams.keys()])if(/^(utm_|fbclid$|gclid$|ref$)/i.test(k))u.searchParams.delete(k);u.hostname=u.hostname.toLowerCase();return u.toString().replace(/\/$/,'');}catch{return null;}};
const sourceOf=c=>text(c.publisherDomain??c.sourceDomain??c.provider??c.source??c.sourceType??c.source_type??c.sourceName??'unknown').toLowerCase();
const sourceList=c=>unique([sourceOf(c),...(c.alternatePublisherDomains??[])]).filter(x=>x&&x!=='unknown');
const dateOf=c=>{const v=c.publishedAt??c.published_at??c.createdAt;const n=typeof v==='number'?(v<1e12?v*1000:v):Date.parse(v??'');return Number.isFinite(n)?n:null;};
const seenCountOf=c=>{const value=c?.seenCount;if(typeof value!=='number'&&typeof value!=='string'||typeof value==='string'&&!value.trim())return null;const count=Number(value);return Number.isFinite(count)&&count>=0?count:null;};
const titleKey=c=>norm(c.title)+'|'+norm(c.body??c.summary??c.description).slice(0,400);
const idOf=(c,i)=>text(c.id)||canonical(c.canonicalUrl??c.url)||(sourceOf(c)+':'+titleKey(c)+':'+i);
function profileSignals(profile={},intentions=[]){
 const active=[...(Array.isArray(profile.activeIntentions)?profile.activeIntentions:[]),...(Array.isArray(profile.intentions)?profile.intentions:[]),...(Array.isArray(intentions)?intentions:[])].filter(x=>typeof x==='string'||!x?.status||x.status==='active');
 const interests=Array.isArray(profile.interests)?profile.interests:[],exclusions=Array.isArray(profile.exclusions)?profile.exclusions:[];
 return {interests:interests.map(x=>typeof x==='string'?x:x?.name??x?.title??'').filter(Boolean),exclusions:exclusions.map(x=>typeof x==='string'?x:x?.name??x?.title??'').filter(Boolean),active,location:profile.location??null};
}
function overlapGroup(candidate,interest){
 const content=[candidate.title,candidate.body,candidate.summary,candidate.description,candidate.category,candidate.tags].flat().filter(Boolean).join(' ');
 const {matchedTerms,coverage}=interestCoverage(interest,content),wanted=terms(interest);
 return {interest,matchedTerms,coverage,matched:coverage>=(wanted.length<=1?1:Math.max(2,Math.ceil(wanted.length*.5))/wanted.length)};
}
function personalMatch(candidate,profile,graphConnections=[]){
 const hay=wordsIn(candidate),blocked=profile.exclusions.filter(x=>terms(x).length&&terms(x).every(t=>hay.includes(t)));
 if(blocked.length)return {accepted:false,score:0,excluded:true,explanations:blocked.map(x=>'Исключено настройкой: '+x),interestGroups:[],intentionMatches:[],synergy:0};
 const groups=profile.interests.map(x=>overlapGroup(candidate,x)),hits=groups.filter(x=>x.matched),fullyMatched=hits.filter(x=>x.coverage===1),intentionMatches=[];
 for(const item of profile.active){
  const title=typeof item==='string'?item:item.title??item.description??'',keywords=typeof item==='string'?[]:(Array.isArray(item.keywords)?item.keywords:[]);
  const titleEvidence=interestCoverage(title,hay.join(' ')),keywordEvidence=interestCoverage(keywords,hay.join(' '));
  const evidence=keywordEvidence.coverage>titleEvidence.coverage?keywordEvidence:titleEvidence,found=evidence.matchedTerms,coverage=evidence.coverage;
  const location=typeof item==='object'&&item.location&&candidate.location&&norm(item.location)===norm(candidate.location);
  if(coverage>=.5||location)intentionMatches.push({title,matchedTerms:found,coverage,locationMatch:!!location,priority:clamp(Number(item?.priority??3)/5)});
 }
 // Partial matches contribute relevance, never cross-interest synergy.
 const lexicalBridgePairs=[];
 for(let i=0;i<fullyMatched.length;i++)for(let j=i+1;j<fullyMatched.length;j++){
  const left=fullyMatched[i],right=fullyMatched[j];
  if(interestBridgeEvidence(left.interest,right.interest,[candidate.title,candidate.body,candidate.summary,candidate.description].filter(Boolean)).matched)lexicalBridgePairs.push([left.interest,right.interest]);
 }
 const lexicalSynergyInterests=unique(lexicalBridgePairs.flat());
 const graphSynergyEdges=[];
 for(const edge of graphConnections){
  const fromText=[edge.fromName,...(edge.fromAliases??[])].filter(Boolean).join(' '),toText=[edge.toName,...(edge.toAliases??[])].filter(Boolean).join(' ');
  const fromInterest=profile.interests.find(interest=>interestCoverage(interest,fromText).coverage===1);
  const toInterest=profile.interests.find(interest=>interest!==fromInterest&&interestCoverage(interest,toText).coverage===1);
  if(fromInterest&&toInterest)graphSynergyEdges.push({relationshipId:edge.relationshipId??edge.id??null,type:edge.type,fromInterest,toInterest,fromName:edge.fromName,toName:edge.toName,evidenceObservationIds:edge.evidenceObservationIds??[]});
 }
 const graphInterestCount=unique(graphSynergyEdges.flatMap(x=>[x.fromInterest,x.toInterest])).length;
 const synergyCount=Math.max(lexicalSynergyInterests.length,graphInterestCount);
 const synergy=synergyCount>=2?clamp((synergyCount-1)/Math.max(1,profile.interests.length-1)):0,interestScore=hits.length/Math.max(1,profile.interests.length);
 const intentionScore=intentionMatches.reduce((m,x)=>Math.max(m,x.coverage*x.priority),0),score=clamp(.58*intentionScore+.27*interestScore+.15*synergy),explanations=[];
 if(intentionMatches.length)explanations.push({code:'active_intention',text:'Совпадает с намерением «'+intentionMatches[0].title+'»',evidence:intentionMatches[0].matchedTerms});
 if(hits.length)explanations.push({code:'interest_match',text:'Совпадают интересы: '+hits.map(x=>x.interest).join(', '),evidence:unique(hits.flatMap(x=>x.matchedTerms))});
 if(synergy)explanations.push({code:'cross_interest',text:'Пересечение '+synergyCount+' интересов: '+unique([...lexicalSynergyInterests,...graphSynergyEdges.flatMap(x=>[x.fromInterest,x.toInterest])]).join(' × '),evidence:unique([...hits.flatMap(x=>x.matchedTerms),...graphSynergyEdges.flatMap(x=>x.evidenceObservationIds)])});
 if(graphSynergyEdges.length)for(const edge of graphSynergyEdges)explanations.push({code:'graph_cross_interest',text:edge.fromInterest+' связан с '+edge.toInterest+' через подтверждённую связь «'+edge.type+'»',evidence:edge.evidenceObservationIds});
 if(candidate.location&&profile.location?.city&&norm(candidate.location)===norm(profile.location.city))explanations.push({code:'location_match',text:'Подходит по городу: '+candidate.location,evidence:[candidate.location]});
 return {accepted:score>0||(!profile.interests.length&&intentionMatches.length>0),score:Number(score.toFixed(4)),excluded:false,explanations,interestGroups:hits,intentionMatches,synergy,synergyEvidence:graphSynergyEdges};
}
function deduplicate(candidates){
 const exact=new Map(),out=[];
 for(const c of candidates){
  const url=canonical(c.canonicalUrl??c.url),title=titleKey(c),key=url?'url:'+url:title?'title:'+title:null,prior=key?exact.get(key):null;
  if(prior){prior.duplicateCount=(prior.duplicateCount??0)+1;prior.alternateSources=unique([...(prior.alternateSources??[]),c.provider??c.source??sourceOf(c)]);prior.alternatePublisherDomains=unique([...(prior.alternatePublisherDomains??[]),c.publisherDomain??sourceOf(c)]);prior.duplicateEvidence=[...(prior.duplicateEvidence??[]),{id:c.id??null,title:c.title??null,url:url??c.url??null,source:sourceOf(c),publishedAt:c.publishedAt??c.published_at??null}];continue;}
  const row={...c,canonicalUrl:url,duplicateCount:0,alternateSources:[],alternatePublisherDomains:[]};out.push(row);if(key)exact.set(key,row);
 }
 return {items:out,duplicateCount:candidates.length-out.length};
}
function makeClusters(items,threshold=.34,knowledgeGraph={}){
 const parent=items.map((_,i)=>i),find=x=>parent[x]===x?x:(parent[x]=find(parent[x])),join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent[b]=a;};
 const entityIds=new Map((knowledgeGraph.entities??[]).map(e=>[norm(e.name),e.id]));
 const geoTypes=new Set(['place','location','city','country','region','address','geographic_area','landmark','district','state','province']);
 const geoEntityIds=new Set((knowledgeGraph.entities??[]).filter(e=>geoTypes.has(String(e.type??'').toLowerCase().replaceAll(' ','_'))).map(e=>e.id));
 const relations=(knowledgeGraph.relationships??[]).filter(r=>(r.evidenceObservationIds??[]).length>0).map(r=>{const from=(knowledgeGraph.entities??[]).find(e=>e.id===r.fromEntityId),to=(knowledgeGraph.entities??[]).find(e=>e.id===r.toEntityId);return{...r,fromType:from?.type,toType:to?.type,fromName:from?.name??r.fromEntityId,toName:to?.name??r.toEntityId,fromAliases:from?.aliases??[],toAliases:to?.aliases??[]};}).filter(r=>!geoTypes.has(String(r.fromType??'').toLowerCase().replaceAll(' ','_'))&&!geoTypes.has(String(r.toType??'').toLowerCase().replaceAll(' ','_')));
 const entitiesByObservation=new Map();for(const entity of knowledgeGraph.entities??[])if(!geoTypes.has(String(entity.type??'').toLowerCase().replaceAll(' ','_')))for(const observationId of [...(entity.evidenceObservationIds??[]),...(entity.knowledgeEvidenceObservationIds??[])]){const list=entitiesByObservation.get(observationId)??[];list.push(entity.id);entitiesByObservation.set(observationId,list);}
 const features=items.map(c=>({words:wordsIn(c),entities:unique((c.entities??[]).filter(x=>typeof x==='object'&&x?.name&&!geoTypes.has(String(x.type??'').toLowerCase().replaceAll(' ','_'))).map(x=>norm(x.name)).filter(Boolean)),entityIds:unique([...(c.entityIds??[]).filter(id=>!geoEntityIds.has(id)),...(c.entities??[]).filter(x=>typeof x==='object'&&x?.name&&!geoTypes.has(String(x.type??'').toLowerCase().replaceAll(' ','_'))).map(x=>x.id??entityIds.get(norm(x.name))).filter(Boolean),...(entitiesByObservation.get(c.id)??[]),...(c.observationIds??[]).flatMap(id=>entitiesByObservation.get(id)??[])]),place:norm(c.location??''),time:dateOf(c)}));
 const graphEdges=[],relationsByEntity=new Map();
 for(const relation of relations){for(const [entityId,otherEntityId] of [[relation.fromEntityId,relation.toEntityId],[relation.toEntityId,relation.fromEntityId]]){const list=relationsByEntity.get(entityId)??[];list.push({relation,otherEntityId});relationsByEntity.set(entityId,list);}}
 const itemIndex=new Map(items.map((item,index)=>[item,index]));
 for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){
  const a=features[i],b=features[j],lexical=jaccard(a.words,b.words),entity=a.entities.length&&b.entities.length?jaccard(a.entities,b.entities):0;

  const bEntityIds=new Set(b.entityIds),graphLinks=[];for(const entityId of a.entityIds)for(const link of relationsByEntity.get(entityId)??[])if(bEntityIds.has(link.otherEntityId))graphLinks.push(link.relation);
  const graphSignal=graphLinks.reduce((m,r)=>Math.max(m,clamp(Number(r.confidence))*.38),0);
  const relation=clamp(lexical*.72+entity*.4+graphSignal);
  if(relation>=threshold){join(i,j);for(const edge of graphLinks)graphEdges.push({left:i,right:j,relationshipId:edge.id,type:edge.type,fromEntityId:edge.fromEntityId,toEntityId:edge.toEntityId,fromName:edge.fromName,toName:edge.toName,fromAliases:edge.fromAliases??[],toAliases:edge.toAliases??[],confidence:edge.confidence,evidenceObservationIds:edge.evidenceObservationIds??[]});}
 }
 const groups=new Map();items.forEach((c,i)=>{const root=find(i);if(!groups.has(root))groups.set(root,[]);groups.get(root).push(c);});return [...groups.entries()].map(([root,group])=>{const indices=group.map(c=>itemIndex.get(c));group.graphConnections=graphEdges.filter(e=>indices.includes(e.left)&&indices.includes(e.right));return group;});
}
function scoreDimensions(cluster,match,feedback,now,temporal){
 const sources=unique(cluster.flatMap(sourceList));
 const freshness=Math.max(...cluster.map(c=>{const d=dateOf(c);return d===null||d>now ? .35 : clamp(Math.exp(-(now-d)/(14*86400000)));}));
 const sourceDiversity=clamp(sources.length/3),quality=cluster.reduce((m,c)=>Math.max(m,clamp(Number(c.qualityScore??c.quality?.score??.45))),0);
 const seenCounts=cluster.map(seenCountOf).filter(Number.isFinite),knownNew=cluster.some(c=>c.isNew===true),novelty=knownNew?1:seenCounts.length?clamp(1/(1+Math.max(...seenCounts))*.72):.5;
 const actionability=clamp(Number(cluster[0].actionabilityScore??(cluster.some(c=>c.url||c.canonicalUrl)?.55:.25)));
 const feedbackPenalty=clamp(Math.max(0,-Number(feedback??0))/.3),confidence=clamp(.5*quality+.3*sourceDiversity+.2*match.score);
 const graphConnectivity=clamp((cluster.graphConnections??[]).reduce((m,e)=>Math.max(m,Number(e.confidence??0)),0));
 const total=clamp(.24*match.score+.10*match.synergy+.09*freshness+.08*sourceDiversity+.07*novelty+.07*actionability+.07*confidence+.10*graphConnectivity+.08*temporal.weakSignalScore+.08*temporal.trendStrength+.12*temporal.corroboration-.18*feedbackPenalty-.16*temporal.noiseRisk);
 return {relevance:match.score,synergy:match.synergy,graphConnectivity,freshness,sourceDiversity,novelty,actionability,confidence,weakSignal:temporal.weakSignalScore,trendStrength:temporal.trendStrength,corroboration:temporal.corroboration,noiseRisk:temporal.noiseRisk,feedbackPenalty,total:Number(total.toFixed(4))};
}
function explain(cluster,match,dimensions){
 const reasons=[...match.explanations],sources=unique(cluster.flatMap(sourceList));
 if(cluster.temporal?.eligibleForEmergingTrend)reasons.push({code:'emerging_trend',text:'Формируется направление: '+cluster.temporal.emergingTopics.slice(0,4).map(x=>x.term).join(', '),evidence:cluster.temporal.eventTimeline.map(x=>x.id).filter(Boolean)});
 if(cluster.temporal?.weakSignalScore>=.45)reasons.push({code:'weak_signal',text:'Слабые сигналы складываются в устойчивый паттерн',evidence:cluster.temporal.eventTimeline.map(x=>x.id).filter(Boolean)});
 if(cluster.temporal?.forecast?.impact>=.4)reasons.push({code:'forecast_potential',text:'Оценка потенциальной значимости на горизонте '+cluster.temporal.forecast.horizonDays+' дней: '+cluster.temporal.forecast.label,evidence:cluster.temporal.eventTimeline.map(x=>x.id).filter(Boolean)});
 if((cluster.graphConnections??[]).length)for(const edge of cluster.graphConnections)reasons.push({code:'knowledge_graph_link',text:edge.fromName+' '+edge.type+' '+edge.toName+' (confidence '+Number(edge.confidence).toFixed(2)+')',evidence:edge.evidenceObservationIds});
 if(cluster.length>1)reasons.push({code:'clustered_evidence',text:'Объединено связанных публикаций: '+cluster.length,evidence:cluster.map(c=>c.title).filter(Boolean).slice(0,4)});
 if(sources.length>1)reasons.push({code:'independent_sources',text:'Подтверждается '+sources.length+' разными источниками',evidence:sources});
 if(dimensions.freshness>.75)reasons.push({code:'fresh',text:'Материал свежий',evidence:[]});
 if(cluster.some(c=>c.isNew===true||seenCountOf(c)===0))reasons.push({code:'novel',text:'Похоже на новую находку, а не повтор уже просмотренного',evidence:[]});
 return reasons;
}
/** enrichers: async ({candidate,profile}) => grounded candidate fields
 * scorers: ({cluster,match,dimensions,score}) => {score,explanation}
 */
export function createDiscoveryEngine({enrichers=[],scorers=[],clusterThreshold=.34}={}){
 return {async discover({candidates=[],profile={},intentions=[],knowledgeGraph={},feedbackByCandidate={},rankingModel=null,now=Date.now(),limit=20}={}){
  const started=Date.now(),signals=profileSignals(profile,intentions),adapterErrors=[],inputRows=Array.isArray(candidates)?candidates:[];let enriched=inputRows.filter(c=>c&&typeof c==='object'&&!Array.isArray(c)).map((c,i)=>normalizeObservation({...c,title:c.title??c.content?.title,body:c.body??c.content?.body,summary:c.summary??c.content?.summary,url:c.url??c.provenance?.url,canonicalUrl:c.canonicalUrl??c.provenance?.canonicalUrl,publishedAt:c.publishedAt??c.temporal?.publishedAt,location:c.location??c.geo?.label},i)).filter(c=>c.title||c.body||c.summary);const invalidCandidateCount=inputRows.length-enriched.length;
  for(const enrich of enrichers)enriched=await Promise.all(enriched.map(async candidate=>{try{const patch=await enrich({candidate,profile});return patch?normalizeObservation({...candidate,...patch}):candidate;}catch(error){adapterErrors.push({adapter:enrich.name??'enricher',candidateId:candidate.id??null,error:String(error?.message??error)});return candidate;}}));
  const dedup=deduplicate(enriched),clusters=makeClusters(dedup.items,clusterThreshold,knowledgeGraph),items=[];let delegatedOpportunityCount=0,consentBlockedCount=0;
  for(const cluster of clusters){
   const ranked=cluster.map(c=>({candidate:c,match:personalMatch(c,signals,cluster.graphConnections??[])})).sort((a,b)=>b.match.score-a.match.score),representative=ranked[0],match=representative.match;
   if(match.excluded||!match.accepted)continue;
   const ids=cluster.map((c,i)=>idOf(c,i)),feedback=ids.reduce((sum,id)=>sum+Number(feedbackByCandidate[id]??0),0),temporal=analyzeTemporalSignals(cluster,{now}),dimensions=scoreDimensions(cluster,match,feedback,now,temporal);cluster.temporal=temporal;
   let score=applyRankingLearning(dimensions.total,explain(cluster,match,dimensions),representative.candidate.provider??representative.candidate.source,rankingModel);const custom=[];
   for(const scorer of scorers)try{const result=scorer({cluster,match,dimensions,score});if(Number.isFinite(result?.score)){score=clamp(result.score);custom.push(result.explanation??scorer.name??'custom_score');}}catch(error){adapterErrors.push({adapter:scorer.name??'scorer',error:String(error?.message??error)});}
   const record={id:idOf(representative.candidate,0),title:representative.candidate.title??'Без названия',summary:representative.candidate.summary??representative.candidate.description??representative.candidate.body??'',url:representative.candidate.canonicalUrl??representative.candidate.url??null,source:sourceOf(representative.candidate),sources:unique(cluster.flatMap(sourceList)),location:representative.candidate.location??null,publishedAt:representative.candidate.publishedAt??representative.candidate.published_at??null,type:representative.candidate.discoveryType??representative.candidate.type??'general',consent:representative.candidate.consent===true,visibility:representative.candidate.visibility??null,explanations:[...explain(cluster,match,dimensions),...custom.map(x=>({code:'extension_score',text:String(x),evidence:[]}))],evidence:cluster.flatMap(c=>[{id:c.id??null,title:c.title??null,url:c.canonicalUrl??c.url??null,source:sourceOf(c),publishedAt:c.publishedAt??c.published_at??null},...(c.duplicateEvidence??[])])};
   const envelope=buildDiscoveryEnvelope(record,dimensions,now);
   if(envelope.utility.delegated){delegatedOpportunityCount++;continue;}if(envelope.utility.reasons.includes('social_requires_consent_and_public_visibility')){consentBlockedCount++;continue;}if(!envelope.utility.eligible)continue;
   // Extension scorers may penalize a candidate, but cannot bypass type policy or inflate its utility.
   const finalScore=custom.length?Math.min(score,envelope.utility.score):envelope.utility.score;
   items.push({...record,score:Number(finalScore.toFixed(4)),dimensions,temporal,match:{...match,explanations:envelope.explanations},clusterSize:cluster.length,graphConnections:cluster.graphConnections??[],duplicateCount:cluster.reduce((n,c)=>n+Number(c.duplicateCount??0),0),provenance:envelope.provenance,actions:envelope.actions,utility:envelope.utility,sourceStrategy:envelope.sourceStrategy,discoveryContractVersion:envelope.discoveryContractVersion});
  }
  items.sort((a,b)=>b.score-a.score||b.dimensions.confidence-a.dimensions.confidence);
  return {items:items.slice(0,Number.isFinite(Number(limit))?Math.max(1,Math.min(100,Math.floor(Number(limit)))):20),diagnostics:{inputCount:inputRows.length,invalidCandidateCount,afterEnrichment:enriched.length,afterDeduplication:dedup.items.length,duplicateCount:dedup.duplicateCount,clusters:clusters.length,discoveries:items.length,emergingTrends:items.filter(x=>x.temporal.eligibleForEmergingTrend).length,adapterErrors,delegatedOpportunityCount,consentBlockedCount,elapsedMs:Date.now()-started,engineVersion:'1.1.0'}};
 }};
}
export function matchDiscoveryCandidate(candidate,profile={},intentions=[]){return personalMatch(candidate,profileSignals(profile,intentions));}
export {deduplicate as deduplicateCandidates,makeClusters as clusterRelatedCandidates};
