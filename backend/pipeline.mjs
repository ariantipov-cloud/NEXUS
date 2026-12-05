import {buildQueryPlan,rankCandidates} from './query-planner.mjs';
import {searchProviders} from './providers.mjs';

const words=value=>String(value??'').normalize('NFKC').toLocaleLowerCase().match(/[\\p{L}\\p{N}]+/gu)??[];
const hasPhrase=(text,phrase)=>{
 const target=words(phrase),haystack=words(text);
 if(!target.length)return false;
 return haystack.join(' ').includes(target.join(' '))||target.every(token=>haystack.includes(token));
};
function enforceIntentConstraints(candidate,intent={},profile={}){
 const text=[candidate.title,candidate.body,candidate.category,candidate.location].filter(Boolean).join(' ');
 const missing=(intent.mustHave??[]).filter(term=>!hasPhrase(text,term));
 const forbidden=(intent.mustNotHave??[]).filter(term=>hasPhrase(text,term));
 const excluded=(profile.exclusions??[]).filter(term=>hasPhrase(text,term));
 return {accepted:!missing.length&&!forbidden.length&&!excluded.length,missing,forbidden,excluded};
}

/**
 * Retrieval pipeline: AI interprets and judges; deterministic code owns hard constraints.
 * AI may reorder eligible evidence, but can never resurrect a rejected candidate.
 */
export async function runNexusSearch({query,profile={},activeIntent=null,intelligence,providers,limit=10}){
 if(!intelligence)throw new Error('NEXUS intelligence adapter is required');
 const understanding=await intelligence.understandQuery({query,profile,activeIntent});
 const intent=understanding.data??{};
 const semanticVariants=(intent.discoveryAngles??[]).map(angle=>{
  if(typeof angle==='string')return `${query} ${angle}`;
  const topic=typeof angle?.topic==='string'?angle.topic:'';
  return topic?`${query} ${topic}`:null;
 }).filter(Boolean);
 const plan=buildQueryPlan(query,{intent,requiredLocation:intent.location??null,semanticVariants});
 const retrieval=await searchProviders({plan,providers,limitPerVariant:10});
 const ranked=rankCandidates(plan,retrieval.results,{limit:100});
 const decisions=ranked.map(candidate=>({...candidate,intentConstraints:enforceIntentConstraints(candidate,intent,profile)}));
 const deterministic=decisions.filter(candidate=>candidate.intentConstraints.accepted).slice(0,40);
 let judged={ranked:[],usage:null};
 if(deterministic.length){
  try{judged=await intelligence.rerankCandidates({query,intent,profile,candidates:deterministic.map((candidate,index)=>({...candidate,id:String(index)}))});}
  catch(error){judged={ranked:[],usage:null,error:String(error?.message??error)};}
 }
 const byId=new Map(deterministic.map((candidate,index)=>[String(index),candidate]));
 const aiRows=(judged.ranked??[]).filter(row=>byId.has(String(row.id))&&Number(row.relevance)>=0.35);
 const aiResults=aiRows.map(row=>({...byId.get(String(row.id)),aiRelevance:row.relevance,aiReason:row.reason,matchedNeeds:row.matchedNeeds,risks:row.risks}));
 const final=(aiResults.length?aiResults:deterministic.map(candidate=>({...candidate,aiRelevance:null,aiReason:null,rankingFallback:'deterministic'}))).slice(0,limit);
 return {query,intent,discoveryAngles:intent.discoveryAngles??[],results:final,diagnostics:{
  providerRuns:retrieval.providerRuns,retrieved:retrieval.results.length,lexicallyEligible:ranked.length,
  deterministicEligible:deterministic.length,rejectedByIntent:decisions.length-deterministic.length,
  finalCount:final.length,aiModel:intelligence.model,rankingMode:aiResults.length?'ai':'deterministic_fallback',
  rerankError:judged.error??null,usage:{understanding:understanding.usage,reranking:judged.usage}
 }};
}
