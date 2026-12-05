import {buildQueryPlan,rankCandidates} from './query-planner.mjs';
import {searchProviders} from './providers.mjs';

/**
 * Safe pipeline: LLM interprets and judges; deterministic code owns hard constraints.
 * LLM may reorder eligible candidates, never resurrect rejected ones.
 */
export async function runNexusSearch({query,profile={},activeIntent=null,intelligence,providers,limit=10}){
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
 const deterministic=rankCandidates(plan,retrieval.results,{limit:40});
 let judged={ranked:[],usage:null};
 if(deterministic.length){
  try{judged=await intelligence.rerankCandidates({query,intent,profile,candidates:deterministic.map((c,i)=>({...c,id:String(i)}))});}
  catch(error){judged={ranked:[],usage:null,error:String(error?.message??error)};}
 }
 const byId=new Map(deterministic.map((c,i)=>[String(i),c]));
 const aiRows=(judged.ranked??[]).filter(r=>byId.has(String(r.id))&&Number(r.relevance)>=0.35);
 const aiResults=aiRows.map(r=>({...byId.get(String(r.id)),aiRelevance:r.relevance,aiReason:r.reason,matchedNeeds:r.matchedNeeds,risks:r.risks}));
 // A failed/empty judge must not erase deterministic discoveries. AI can improve ordering, not availability.
 const final=(aiResults.length?aiResults:deterministic.map(c=>({...c,aiRelevance:null,aiReason:null,rankingFallback:'deterministic'}))).slice(0,limit);
 return {query,intent,discoveryAngles:intent.discoveryAngles??[],results:final,diagnostics:{providerRuns:retrieval.providerRuns,retrieved:retrieval.results.length,deterministicEligible:deterministic.length,finalCount:final.length,aiModel:intelligence.model,rankingMode:aiResults.length?'ai':'deterministic_fallback',rerankError:judged.error??null,usage:{understanding:understanding.usage,reranking:judged.usage}}};
}
