import {buildQueryPlan,rankCandidates,evaluateCandidateConstraints,RANK_CANDIDATE_REJECTION_CODES} from './query-planner.mjs';
import {searchProviders} from './providers.mjs';
import {matchCandidate} from './matching.mjs';
import {normalizeObservation} from './information-model.mjs';
import {createRankerRejectionSampler,MAX_RANKER_REJECTION_CAPTURE_SAMPLES,MAX_RANKER_REJECTION_PAIR_OFFSET} from './ranker-rejection-capture.mjs';

const normalizedEvidence=value=>String(value??'').normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,' ').trim();
const hasSafeLink=candidate=>{try{const url=new URL(String(candidate.canonicalUrl??candidate.url??''));return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;}catch{return false;}};
function groundedQuotes(candidate,quotes=[]){
 const source=normalizedEvidence([candidate.title,candidate.body,candidate.summary,candidate.snippet].filter(Boolean).join(' '));
 return (Array.isArray(quotes)?quotes:[]).filter(item=>{
  const quote=normalizedEvidence(typeof item==='string'?item:item?.text);return quote.length>=8&&source.includes(quote);
 }).slice(0,3);
}
function candidateKey(candidate){return String(candidate.canonicalUrl??candidate.url??`${candidate.title}|${candidate.body}`).split('#')[0].replace(/[?&](utm_[^=]+|ref|fbclid)=[^&]*/gi,'').toLowerCase();}

function scoreGeoContext(candidate,profile,intentions){
 const hasProfile=(profile.interests?.length??0)>0||(intentions??[]).some(x=>(x?.status??'active')==='active');
 if(!hasProfile)return {accepted:false,score:0,reason:'no_personal_context',explanations:[]};
 const result=matchCandidate(candidate,profile,intentions);
 return {...result,accepted:result.accepted&&result.score>=0.12};
}

/**
 * Retrieval proposes candidates; deterministic query constraints and personal context
 * score them; AI may reorder eligible IDs but cannot create or resurrect evidence.
 */
export async function runNexusSearch({query,profile={},activeIntent=null,intelligence,providers,limit=10,clock=()=>Date.now(),rankerRejectionCapture=null}){
 if(!intelligence)throw new Error('NEXUS intelligence adapter is required');
 const understanding=await intelligence.understandQuery({query,profile,activeIntent});
 const intent=understanding.data;
 const semanticVariants=(intent.discoveryAngles??[]).flatMap(angle=>{
  if(typeof angle==='string')return [`${query} ${angle}`];
  const queries=Array.isArray(angle?.queries)?angle.queries.filter(value=>typeof value==='string'&&value.trim()):[];
  if(queries.length)return queries.slice(0,3);
  const topic=typeof angle?.topic==='string'?angle.topic:'';
  return topic?[`${query} ${topic}`]:[];
 });
 const plan=buildQueryPlan(query,{maxVariants:5,intent,requiredLocation:intent.location??null,semanticVariants});
 const retrieval=await searchProviders({plan,providers,limitPerVariant:10});
 const intentions=[...(Array.isArray(profile.activeIntentions)?profile.activeIntentions:[]),...(Array.isArray(profile.intentions)?profile.intentions:[]),...(activeIntent?[activeIntent]:[])];
 const safeRows=retrieval.results.filter(hasSafeLink),rejectedInvalidUrl=retrieval.results.length-safeRows.length;
 const geoRows=safeRows.filter(candidate=>candidate.provider==='osm');
 const ordinaryRows=safeRows.filter(candidate=>candidate.provider!=='osm');
 const rejectedByIntent=ordinaryRows.filter(candidate=>!evaluateCandidateConstraints(plan,candidate,clock()).accepted).length;
 const rankRejectionCounts=Object.fromEntries(RANK_CANDIDATE_REJECTION_CODES.map(code=>[code,0]));
 const captureEnabled=rankerRejectionCapture&&['pair_primary','pair_expanded'].includes(rankerRejectionCapture.queryKind)&&Number.isSafeInteger(rankerRejectionCapture.pairOffset)&&rankerRejectionCapture.pairOffset>=0&&rankerRejectionCapture.pairOffset<=MAX_RANKER_REJECTION_PAIR_OFFSET&&Number.isSafeInteger(rankerRejectionCapture.limit)&&rankerRejectionCapture.limit>0&&rankerRejectionCapture.limit<=MAX_RANKER_REJECTION_CAPTURE_SAMPLES;
 const rankRejectionSampler=captureEnabled?createRankerRejectionSampler({limit:rankerRejectionCapture.limit}):null;
 const rankRejectionSamples=rankRejectionSampler?.samples??[];
 const queryEligible=rankCandidates(plan,ordinaryRows,{limit:40,onReject:(code,candidate)=>{rankRejectionCounts[code]=Math.min(1000000,rankRejectionCounts[code]+1);rankRejectionSampler?.add({candidate,query,queryKind:rankerRejectionCapture.queryKind,reasonCode:code,pairOffset:rankerRejectionCapture.pairOffset});}});
 const directKeys=new Set(queryEligible.map(candidateKey));
 const semanticQueries=new Set(plan.variants.filter(variant=>variant.source==='semantic').map(variant=>variant.query.toLocaleLowerCase()));
 const semanticCandidates=ordinaryRows.filter(candidate=>semanticQueries.has(String(candidate.matchedQuery??'').toLocaleLowerCase())&&!directKeys.has(candidateKey(candidate))&&hasSafeLink(candidate))
  .filter(candidate=>evaluateCandidateConstraints(plan,candidate,clock()).accepted)
  .filter(candidate=>matchCandidate(candidate,profile,intentions).reason!=='excluded_by_user')
  .slice(0,4)
  .map(candidate=>({...candidate,semanticRetrieved:true,discoveryScore:0,personalMatch:matchCandidate(candidate,profile,intentions)}));
 // OSM features are geographic context, not keyword-search documents. Admit them only
 // when their mapped tags match the user's saved interests or active intentions.
 const geoEligible=geoRows.map(candidate=>({...candidate,match:scoreGeoContext(candidate,profile,intentions)}))
  .filter(candidate=>candidate.match.accepted)
  .map(candidate=>({...candidate,discoveryScore:candidate.match.score,personalMatch:candidate.match,geoContext:true}));
 const hasPersonalContext=(profile.interests?.length??0)>0||intentions.some(x=>(x?.status??'active')==='active');
 const deterministic=[...queryEligible.map(candidate=>{
  const personalMatch=matchCandidate(candidate,profile,intentions);
  const discoveryScore=hasPersonalContext?candidate.match.score*.7+personalMatch.score*.3:candidate.match.score;
  return{...candidate,personalMatch,discoveryScore:Number(discoveryScore.toFixed(4))};
 }),...geoEligible].sort((a,b)=>b.discoveryScore-a.discoveryScore).slice(0,40);
 const judgePool=[...deterministic.slice(0,20),...semanticCandidates];
 let judged={ranked:[],usage:null};
 if(judgePool.length){
  try{judged=await intelligence.rerankCandidates({query,intent,profile,candidates:judgePool.map((c,i)=>({...c,id:String(i)}))});}
  catch(error){judged={ranked:[],usage:null,error:String(error?.message??error)};}
 }
 const byId=new Map(judgePool.map((c,i)=>[String(i),c]));
 const aiRows=(judged.ranked??[]).filter(r=>byId.has(String(r.id))&&Number(r.relevance)>=0.35);
 const explicitlyJudgedIds=new Set((Array.isArray(judged.judgedIds)?judged.judgedIds:(judged.ranked??[]).map(row=>row?.id)).map(String));
 const acceptedAiIds=new Set();
 const aiResults=aiRows.flatMap(row=>{
  const candidate=byId.get(String(row.id));
  if(candidate.semanticRetrieved){
   const quotes=groundedQuotes(candidate,row.evidenceQuotes);
   if(Number(row.relevance)<0.78||!quotes.length||String(row.nextAction??'').trim().length<8)return[];
   acceptedAiIds.add(String(row.id));
   return[{...candidate,aiRelevance:row.relevance,aiReason:row.reason,matchedNeeds:row.matchedNeeds,risks:row.risks,evidenceQuotes:quotes,nextAction:row.nextAction}];
  }
  acceptedAiIds.add(String(row.id));
  const quotes=groundedQuotes(candidate,row.evidenceQuotes);
  return[{...candidate,aiRelevance:row.relevance,aiReason:quotes.length?row.reason:null,matchedNeeds:quotes.length?row.matchedNeeds:[],risks:quotes.length?row.risks:[],evidenceQuotes:quotes,nextAction:quotes.length?row.nextAction??null:'Откройте первоисточник и проверьте детали.'}];
 });
 // A partial ranking preserves omitted deterministic candidates; an explicit
 // low-relevance verdict is authoritative and must not be restored as fallback.
 const unranked=deterministic.map((candidate,index)=>({candidate,id:String(index)}))
  .filter(entry=>!acceptedAiIds.has(entry.id)&&!explicitlyJudgedIds.has(entry.id))
  .map(entry=>({...entry.candidate,aiRelevance:null,aiReason:null,rankingFallback:'deterministic_unranked'}));
 const fallback=deterministic.map((candidate,index)=>({candidate,id:String(index)})).filter(entry=>!explicitlyJudgedIds.has(entry.id)).map(entry=>({...entry.candidate,aiRelevance:null,aiReason:null,rankingFallback:'deterministic'}));
 const selected=(aiResults.length?[...aiResults,...unranked]:fallback).slice(0,limit);
 const observedAt=new Date(clock()).toISOString();
 const observations=selected.map(c=>normalizeObservation({provider:c.provider??c.source??'unknown',sourceId:c.url?null:`${c.provider??c.source??'unknown'}:${c.title??'untitled'}`,url:c.url,canonicalUrl:c.canonicalUrl,title:c.title,body:c.body,publishedAt:c.publishedAt,language:c.language??c.lang??null,contentType:c.category??'document'},{observedAt}));
 const results=selected.map((c,i)=>({...c,observationId:observations[i].id}));
 return {query,intent,discoveryAngles:intent.discoveryAngles??[],results,observations,diagnostics:{providerRuns:retrieval.providerRuns,retrieved:retrieval.results.length,rejectedInvalidUrl,rejectedByIntent,rankRejectionCounts,...(captureEnabled?{rankRejectionSamples}:{}),deterministicEligible:deterministic.length,semanticRetrieved:ordinaryRows.filter(candidate=>semanticQueries.has(String(candidate.matchedQuery??'').toLocaleLowerCase())).length,semanticEligible:semanticCandidates.length,semanticAccepted:aiResults.filter(candidate=>candidate.semanticRetrieved).length,geoContextRetrieved:geoRows.length,geoContextMatched:geoEligible.length,finalCount:results.length,personalContextApplied:hasPersonalContext,aiModel:intelligence.model,aiProviders:{query:understanding.runtime?.provider??intelligence.provider??null,evaluator:judged.runtime?.provider??intelligence.provider??null},rankingMode:(judged.runtime?.provider??intelligence.provider)==='free-baseline'?'deterministic_fallback':aiResults.length?'ai':explicitlyJudgedIds.size?'ai_rejected':'deterministic_fallback',rerankError:judged.error??null,usage:{understanding:understanding.usage,reranking:judged.usage}}};
}
