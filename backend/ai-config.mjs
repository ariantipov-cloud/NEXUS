/**
 * Environment-driven AI adapter setup. Never pass these values to Android.
 */
import {createOpenAICompatibleIntelligence,createResilientIntelligence} from './ai-runtime.mjs';
import {understandQueryFree,rankCandidatesFree} from './free-intelligence.mjs';
export function createFreeIntelligence(){
 return {provider:'free-baseline',model:'deterministic',async understandQuery({query,profile={}}){return {data:understandQueryFree(query,profile),usage:null,responseId:null};},async rerankCandidates({query,intent,profile={},candidates=[]}){
  const ranked=rankCandidatesFree(query,intent,candidates,profile).map(c=>({id:String(c.id),relevance:c.freeRelevance,reason:'Deterministic relevance ranking',matchedNeeds:[],risks:[]}));
  return {ranked,usage:null,responseId:null};
 }};
}
export function createIntelligenceFromEnv({env=process.env,fetchImpl=fetch,createPaid=null,budgetStore=null,userId='anonymous'}={}){
 const free=createFreeIntelligence(),mode=String(env.NEXUS_AI_MODE??'free').toLowerCase();
 const local=env.NEXUS_AI_MODEL?createOpenAICompatibleIntelligence({baseUrl:env.NEXUS_AI_BASE_URL??'http://127.0.0.1:11434/v1',apiKey:env.NEXUS_AI_API_KEY??'',model:env.NEXUS_AI_MODEL,allowUnauthenticated:true,fetchImpl}):null;
 const paid=typeof createPaid==='function'?createPaid({env,fetchImpl}):null;
 return createResilientIntelligence({free,local,paid,mode,budgetStore,userId});
}
