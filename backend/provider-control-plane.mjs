import {createBraveProvider,createTavilyProvider} from './providers.mjs';
import {createOpenAICompatibleIntelligence} from './ai-runtime.mjs';
const PROVIDER_SPECS=Object.freeze({
 brave:{capability:'web_search',costClass:'paid_or_quota',credentialEnv:['BRAVE_API_KEY'],adapter:'search'},
 tavily:{capability:'agentic_search',costClass:'paid_or_quota',credentialEnv:['TAVILY_API_KEY'],adapter:'search'},
 openai:{capability:'query_understanding_and_reranking',costClass:'paid',credentialEnv:['OPENAI_API_KEY','OPENAI_MODEL'],adapter:'intelligence'},
 compatible_ai:{capability:'query_understanding_and_reranking',costClass:'unknown',credentialEnv:['NEXUS_AI_MODEL'],adapter:'intelligence'},
 image_generation:{capability:'image_generation',costClass:'paid_or_quota',credentialEnv:['IMAGE_API_KEY'],adapter:'not_implemented'}
});
const safeError=e=>String(e?.message??e??'unknown_error').slice(0,240),nowIso=clock=>new Date(clock()).toISOString();
function hasCredentials(spec,env){return spec.credentialEnv.every(key=>typeof env[key]==='string'&&env[key].trim().length>0);}
function createAdapters({env,fetchImpl,adapters}){const out={...adapters};if(!out.brave&&env.BRAVE_API_KEY)out.brave=createBraveProvider({apiKey:env.BRAVE_API_KEY,fetchImpl});if(!out.tavily&&env.TAVILY_API_KEY)out.tavily=createTavilyProvider({apiKey:env.TAVILY_API_KEY,fetchImpl});if(!out.openai&&env.OPENAI_API_KEY&&env.OPENAI_MODEL)out.openai=createOpenAICompatibleIntelligence({baseUrl:env.OPENAI_BASE_URL??'https://api.openai.com/v1',apiKey:env.OPENAI_API_KEY,model:env.OPENAI_MODEL,fetchImpl});if(!out.compatible_ai&&env.NEXUS_AI_MODEL)out.compatible_ai=createOpenAICompatibleIntelligence({baseUrl:env.NEXUS_AI_BASE_URL??'http://127.0.0.1:11434/v1',apiKey:env.NEXUS_AI_API_KEY??'',model:env.NEXUS_AI_MODEL,fetchImpl});return out;}
export function createProviderControlPlane({env=process.env,fetchImpl=fetch,adapters={},configStore,metricsStore=null,budgetStore=null,userId='operator',clock=()=>Date.now(),timeoutMs=12000}={}){
 if(!configStore||typeof configStore.get!=='function'||typeof configStore.set!=='function')throw new Error('Provider config store with get/set is required');
 const runtimeAdapters=createAdapters({env,fetchImpl,adapters});
 async function config(){return(await configStore.get())??{mode:'free',providers:{}};}
 function describe(id,spec,cfg){const configured=hasCredentials(spec,env)&&!!runtimeAdapters[id],state=cfg.providers?.[id]??{};return{id,capability:spec.capability,costClass:spec.costClass,configured,implemented:spec.adapter!=='not_implemented'&&!!runtimeAdapters[id],enabled:state.enabled===true&&configured&&spec.adapter!=='not_implemented',mode:cfg.mode==='hybrid'?'hybrid':'free',missingCredentials:spec.credentialEnv.filter(key=>!(typeof env[key]==='string'&&env[key].trim())),lastTestAt:state.lastTestAt??null,lastTestStatus:state.lastTestStatus??'not_tested',lastLatencyMs:state.lastLatencyMs??null,lastError:state.lastError??null};}
 async function list(){const cfg=await config();return{mode:cfg.mode==='hybrid'?'hybrid':'free',providers:Object.entries(PROVIDER_SPECS).map(([id,spec])=>describe(id,spec,cfg))};}
 async function setMode(mode){if(!['free','hybrid'].includes(mode))throw new Error('mode must be free or hybrid');const cfg=await config();await configStore.set({...cfg,mode});return list();}
 async function activate(id,enabled=true){const spec=PROVIDER_SPECS[id];if(!spec)throw new Error('unknown_provider');if(typeof enabled!=='boolean')throw new Error('enabled must be boolean');const cfg=await config(),current=cfg.providers?.[id]??{};if(enabled&&(spec.adapter==='not_implemented'||!runtimeAdapters[id]||!hasCredentials(spec,env)||current.lastTestStatus!=='ok'))throw new Error('provider_not_ready');await configStore.set({...cfg,providers:{...(cfg.providers??{}),[id]:{...current,enabled}}});return list();}
 async function test(id){
  const spec=PROVIDER_SPECS[id];if(!spec)throw new Error('unknown_provider');const adapter=runtimeAdapters[id],started=clock();let status='failed',error=null;
  try{
   if(!adapter||!hasCredentials(spec,env)||spec.adapter==='not_implemented')throw new Error('provider_not_ready');
   const metered=['paid','paid_or_quota'].includes(spec.costClass);let reservation=null;
   if(metered){if(!budgetStore)throw new Error('provider_test_budget_unavailable');reservation=await budgetStore.reserve({userId,operation:`provider_test:${id}`,estimatedUnits:1});if(!reservation)throw new Error('provider_test_budget_exhausted');}
   let timer;try{const probe=spec.adapter==='search'?adapter.search('NEXUS provider connection verification',{limit:1}):adapter.understandQuery({query:'provider connection verification',profile:{}});await Promise.race([probe,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('connection_test_timeout')),timeoutMs);})]);if(metered)await budgetStore.settle(reservation,{actualUnits:1});}catch(e){if(metered&&reservation){try{await budgetStore.release(reservation);}catch{}}throw e;}finally{if(timer)clearTimeout(timer);}
   status='ok';
  }catch(e){error=safeError(e);}
  const latencyMs=Math.max(0,clock()-started),cfg=await config(),providers={...(cfg.providers??{}),[id]:{...(cfg.providers?.[id]??{}),lastTestAt:nowIso(clock),lastTestStatus:status,lastLatencyMs:latencyMs,lastError:error}};
  await configStore.set({...cfg,providers});if(metricsStore?.record)await metricsStore.record({provider:id,operation:'connection_test',status,latencyMs,error});return{provider:id,status,latencyMs,error};
 }
 async function getEnabledAdapters(capability=null){const snapshot=await list();return snapshot.providers.filter(p=>p.enabled&&(!capability||p.capability===capability)).map(p=>({id:p.id,capability:p.capability,costClass:PROVIDER_SPECS[p.id].costClass,adapter:runtimeAdapters[p.id]}));}
 return{list,setMode,activate,test,getEnabledAdapters};
}
export const PROVIDER_CATALOG=PROVIDER_SPECS;
