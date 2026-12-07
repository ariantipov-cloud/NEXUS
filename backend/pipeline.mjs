import {buildQueryPlan,rankCandidates,evaluateCandidateConstraints} from './query-planner.mjs';
import {searchProviders} from './providers.mjs';
import {matchCandidate} from './matching.mjs';
import {normalizeObservation} from './information-model.mjs';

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
export async function runNexusSearch({query,profile={},activeIntent=null,intelligence,providers,limit=10,clock=()=>Date.now()}){
 if(!intelligence)throw new Error('NEXUS intelligence adapter is required');
 const understanding=await intelligence.understandQuery({query,profile,activeIntent});
 const intent=understanding.data;
 const semanticVariants=(intent.discoveryAngles??[]).map(angle=>{
  if(typeof angle==='string')return `${query} ${angle}`;
  const topic=typeof angle?.topic==='string'?angle.topic:'';
  return topic?`${query} ${topic}`:null;
 }).filter(Boolean);
 const plan=buildQueryPlan(query,{intent,requiredLocation:intent.location??null,semanticVariants});
 const retrieval=await searchProviders({plan,providers,limitPerVariant:10});
 const intentions=[...(Array.isArray(profile.activeIntentions)?profile.activeIntentions:[]),...(Array.isArray(profile.intentions)?profile.intentions:[]),...(activeIntent?[activeIntent]:[])];
 const geoRows=retrieval.results.filter(candidate=>candidate.provider==='osm');
 const ordinaryRows=retrieval.results.filter(candidate=>candidate.provider!=='osm');
 const rejectedByIntent=ordinaryRows.filter(candidate=>!evaluateCandidateConstraints(plan,candidate,clock()).accepted).length;
 const queryEligible=rankCandidates(plan,ordinaryRows,{limit:40});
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
 let judged={ranked:[],usage:null};
 if(deterministic.length){
  try{judged=await intelligence.rerankCandidates({query,intent,profile,candidates:deterministic.map((c,i)=>({...c,id:String(i)}))});}
  catch(error){judged={ranked:[],usage:null,error:String(error?.message??error)};}
 }
 const byId=new Map(deterministic.map((c,i)=>[String(i),c]));
 const aiRows=(judged.ranked??[]).filter(r=>byId.has(String(r.id))&&Number(r.relevance)>=0.35);
 const aiResults=aiRows.map(r=>({...byId.get(String(r.id)),aiRelevance:r.relevance,aiReason:r.reason,matchedNeeds:r.matchedNeeds,risks:r.risks}));
 // The judge is a reranker, not a second retrieval filter. If it returns only a
 // partial ranking, append every omitted deterministic candidate in stable order.
 const rankedIds=new Set(aiRows.map(r=>String(r.id)));
 const unranked=deterministic.map((candidate,index)=>({candidate,id:String(index)}))
  .filter(entry=>!rankedIds.has(entry.id))
  .map(entry=>({...entry.candidate,aiRelevance:null,aiReason:null,rankingFallback:'deterministic_unranked'}));
 const selected=(aiResults.length?[...aiResults,...unranked]:deterministic.map(c=>({...c,aiRelevance:null,aiReason:null,rankingFallback:'deterministic'}))).slice(0,limit);
 const observedAt=new Date(clock()).toISOString();
 const observations=selected.map(c=>normalizeObservation({provider:c.provider??c.source??'unknown',sourceId:c.url?null:`${c.provider??c.source??'unknown'}:${c.title??'untitled'}`,url:c.url,canonicalUrl:c.canonicalUrl,title:c.title,body:c.body,publishedAt:c.publishedAt,language:intent.language??null,contentType:c.category??'document'},{observedAt}));
 const results=selected.map((c,i)=>({...c,observationId:observations[i].id}));
 return {query,intent,discoveryAngles:intent.discoveryAngles??[],results,observations,diagnostics:{providerRuns:retrieval.providerRuns,retrieved:retrieval.results.length,rejectedByIntent,deterministicEligible:deterministic.length,geoContextRetrieved:geoRows.length,geoContextMatched:geoEligible.length,finalCount:results.length,personalContextApplied:hasPersonalContext,aiModel:intelligence.model,rankingMode:aiResults.length?'ai':'deterministic_fallback',rerankError:judged.error??null,usage:{understanding:understanding.usage,reranking:judged.usage}}};
}
