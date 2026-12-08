import {createBraveProvider,createTavilyProvider,createGitHubProvider,createHackerNewsProvider,createOsmProvider} from './providers.mjs';
import {createOpenAICompatibleIntelligence} from './ai-runtime.mjs';
import {createRssProvider} from './rss-provider.mjs';
import {createGdeltProvider} from './gdelt-provider.mjs';

const OPENAI_INPUT_RATE='NEXUS_AI_OPENAI_INPUT_MICRO_USD_PER_1K_TOKENS';
const OPENAI_OUTPUT_RATE='NEXUS_AI_OPENAI_OUTPUT_MICRO_USD_PER_1K_TOKENS';
const XAI_INPUT_RATE='NEXUS_AI_XAI_INPUT_MICRO_USD_PER_1K_TOKENS';
const XAI_OUTPUT_RATE='NEXUS_AI_XAI_OUTPUT_MICRO_USD_PER_1K_TOKENS';
const SPECS=Object.freeze({
 gdelt:{capability:'web_search',costClass:'free',credentialEnv:[],adapter:'search',defaultEnabled:true},
 github:{capability:'web_search',costClass:'free',credentialEnv:[],adapter:'search',defaultEnabled:true},
 hackernews:{capability:'web_search',costClass:'free',credentialEnv:[],adapter:'search',defaultEnabled:true},
 osm:{capability:'web_search',costClass:'free',credentialEnv:[],adapter:'search',defaultEnabled:true},
 rss:{capability:'web_search',costClass:'unknown',credentialEnv:['NEXUS_RSS_FEEDS'],adapter:'search'},
 brave:{capability:'web_search',costClass:'paid_or_quota',credentialEnv:['BRAVE_API_KEY'],adapter:'search'},
 tavily:{capability:'agentic_search',costClass:'paid_or_quota',credentialEnv:['TAVILY_API_KEY'],adapter:'search'},
 openai:{capability:'query_understanding_and_reranking',costClass:'paid',credentialEnv:['OPENAI_API_KEY','OPENAI_MODEL'],pricingEnv:[OPENAI_INPUT_RATE,OPENAI_OUTPUT_RATE],adapter:'intelligence'},
 xai:{capability:'query_understanding_and_reranking',costClass:'paid',credentialEnv:['XAI_API_KEY'],pricingEnv:[XAI_INPUT_RATE,XAI_OUTPUT_RATE],adapter:'intelligence'},
 compatible_ai:{capability:'query_understanding_and_reranking',costClass:'unknown',credentialEnv:['NEXUS_AI_MODEL'],adapter:'intelligence'},
 image_generation:{capability:'image_generation',costClass:'paid_or_quota',credentialEnv:['IMAGE_API_KEY'],adapter:'not_implemented'}
});
const configured=(spec,env,runtime)=>spec.credentialEnv.every(key=>typeof env[key]==='string'&&env[key].trim())&&!!runtime;
const rate=raw=>{const value=Number(raw);return Number.isSafeInteger(value)&&value>0?value:null;};
const safeMessage=(error,env)=>{
 let message=String(error?.code??error?.message??'unknown_error');
 for(const key of ['OPENAI_API_KEY','XAI_API_KEY','GROQ_API_KEY','BRAVE_API_KEY','TAVILY_API_KEY','NEXUS_AI_API_KEY']){
  const secret=typeof env[key]==='string'?env[key]:'';if(secret.length>=4)message=message.split(secret).join('[redacted]');
 }
 return message.slice(0,240);
};
const numericOption=(env,key,fallback,min,max)=>{
 const value=Number(env[key]);return Number.isFinite(value)?Math.max(min,Math.min(max,Math.floor(value))):fallback;
};

export function createProviderControlPlane({env=process.env,fetchImpl=fetch,adapters={},configStore,metricsStore=null,budgetStore=null,providerCostUnits={},userId='operator',clock=()=>Date.now(),timeoutMs=12000}={}){
 if(!configStore?.get||!configStore?.set)throw Error('Provider config store with get/set is required');
 const runtime={...adapters};
 if(!runtime.gdelt)runtime.gdelt=createGdeltProvider({fetchImpl});
 if(!runtime.github)runtime.github=createGitHubProvider({fetchImpl});
 if(!runtime.hackernews)runtime.hackernews=createHackerNewsProvider({fetchImpl});
 if(!runtime.osm)runtime.osm=createOsmProvider({fetchImpl,userAgent:env.NEXUS_OSM_USER_AGENT??'NEXUS/0.1'});
 if(!runtime.rss&&env.NEXUS_RSS_FEEDS)runtime.rss=createRssProvider({feeds:String(env.NEXUS_RSS_FEEDS).split(',').map(x=>x.trim()).filter(Boolean),fetchImpl});
 if(!runtime.brave&&env.BRAVE_API_KEY)runtime.brave=createBraveProvider({apiKey:env.BRAVE_API_KEY,fetchImpl});
 if(!runtime.tavily&&env.TAVILY_API_KEY)runtime.tavily=createTavilyProvider({apiKey:env.TAVILY_API_KEY,fetchImpl});
 const aiOptions={fetchImpl,timeoutMs:numericOption(env,'NEXUS_AI_TIMEOUT_MS',30000,250,120000),maxAttempts:numericOption(env,'NEXUS_AI_MAX_ATTEMPTS',2,1,3),maxConcurrency:numericOption(env,'NEXUS_AI_MAX_CONCURRENCY',2,1,8),maxOutputTokens:numericOption(env,'NEXUS_AI_MAX_OUTPUT_TOKENS',512,64,2048),maxInputBytes:numericOption(env,'NEXUS_AI_MAX_INPUT_BYTES',24000,1024,64000)};
 if(!runtime.openai&&env.OPENAI_API_KEY&&env.OPENAI_MODEL)runtime.openai=createOpenAICompatibleIntelligence({provider:'openai',baseUrl:env.OPENAI_BASE_URL??'https://api.openai.com/v1',apiKey:env.OPENAI_API_KEY,model:env.OPENAI_MODEL,tokenLimitField:'max_completion_tokens',inputMicroUsdPer1kTokens:rate(env[OPENAI_INPUT_RATE]),outputMicroUsdPer1kTokens:rate(env[OPENAI_OUTPUT_RATE]),...aiOptions});
 if(!runtime.xai&&env.XAI_API_KEY)runtime.xai=createOpenAICompatibleIntelligence({provider:'xai',baseUrl:env.XAI_BASE_URL??'https://api.x.ai/v1',apiKey:env.XAI_API_KEY,model:env.XAI_MODEL??'grok-4.7',tokenLimitField:'max_tokens',inputMicroUsdPer1kTokens:rate(env[XAI_INPUT_RATE]),outputMicroUsdPer1kTokens:rate(env[XAI_OUTPUT_RATE]),...aiOptions});
 if(!runtime.compatible_ai&&env.NEXUS_AI_MODEL)runtime.compatible_ai=createOpenAICompatibleIntelligence({provider:'compatible_ai',baseUrl:env.NEXUS_AI_BASE_URL??'http://127.0.0.1:11434/v1',apiKey:env.NEXUS_AI_API_KEY??'',allowUnauthenticated:true,model:env.NEXUS_AI_MODEL,...aiOptions});
 const tavilyDemo=env.TAVILY_DEMO_ENABLED==='true';
 const cost=id=>id==='rss'&&env.NEXUS_RSS_COMMERCIAL_APPROVED==='true'?'free':id==='tavily'&&tavilyDemo?'free':SPECS[id].costClass;
 const pricingReady=id=>!SPECS[id].pricingEnv||SPECS[id].pricingEnv.every(key=>rate(env[key])!==null);
 const missingConfig=id=>SPECS[id].pricingEnv?.filter(key=>rate(env[key])===null)??[];
 const isReady=id=>configured(SPECS[id],env,runtime[id])&&pricingReady(id);
 const get=async()=>(await configStore.get())??{mode:'free',providers:{}};
 const list=async()=>{
  const config=await get();
  return{mode:config.mode==='hybrid'?'hybrid':'free',providers:Object.entries(SPECS).map(([id,spec])=>{
   const state=config.providers?.[id]??{},ready=isReady(id),defaultEnabled=spec.defaultEnabled===true;
   return{id,capability:spec.capability,costClass:cost(id),configured:configured(spec,env,runtime[id]),pricingConfigured:pricingReady(id),implemented:spec.adapter!=='not_implemented'&&!!runtime[id],enabled:(id==='tavily'&&tavilyDemo?true:(typeof state.enabled==='boolean'?state.enabled:defaultEnabled))&&ready&&spec.adapter!=='not_implemented',missingCredentials:spec.credentialEnv.filter(key=>!(typeof env[key]==='string'&&env[key].trim())),missingConfiguration:missingConfig(id),model:runtime[id]?.model??null,lastTestAt:state.lastTestAt??null,lastTestStatus:state.lastTestStatus??'not_tested',lastLatencyMs:state.lastLatencyMs??null,lastError:state.lastError??null};
  })};
 };
 const setMode=async mode=>{if(!['free','hybrid'].includes(mode))throw Error('mode must be free or hybrid');const config=await get();await configStore.set({...config,mode});return list();};
 const activate=async(id,enabled=true)=>{
  const spec=SPECS[id];if(!spec)throw Error('unknown_provider');if(typeof enabled!=='boolean')throw Error('enabled must be boolean');
  const config=await get(),old=config.providers?.[id]??{};
  if(enabled&&(spec.adapter==='not_implemented'||!runtime[id]||!isReady(id)||(!['free'].includes(cost(id))&&old.lastTestStatus!=='ok')))throw Error('provider_not_ready');
  await configStore.set({...config,providers:{...(config.providers??{}),[id]:{...old,enabled}}});return list();
 };
 const test=async id=>{
  const spec=SPECS[id];if(!spec)throw Error('unknown_provider');const started=clock();let status='failed',error=null;
  try{
   if(!runtime[id]||!isReady(id)||spec.adapter==='not_implemented')throw Error('provider_not_ready');
   const metered=['paid','paid_or_quota'].includes(cost(id));let reservation=null;
   const estimate=runtime[id].estimateCostMicroUsd?.('understandQuery',{query:'NEXUS provider connection verification'}),budgetProvider=id==='openai'?'openai':id==='xai'?'grok':undefined;
   const configuredUnits=providerCostUnits[id],testUnits=Number.isSafeInteger(estimate)&&estimate>0?Math.max(estimate,Number.isSafeInteger(configuredUnits)&&configuredUnits>0?configuredUnits:0):configuredUnits;
   if(metered){if(!budgetStore)throw Error('provider_test_budget_unavailable');if(!Number.isSafeInteger(testUnits)||testUnits<=0)throw Error('provider_test_cost_unconfigured');reservation=await budgetStore.reserve({userId,operation:'provider_test:'+id,estimatedUnits:testUnits,...(budgetProvider?{provider:budgetProvider}:{})});if(!reservation)throw Error('provider_test_budget_exhausted');}
   const controller=new AbortController();let timer;
   try{
    const probe=spec.adapter==='search'?runtime[id].search('NEXUS provider connection verification',{limit:1,signal:controller.signal}):runtime[id].understandQuery({query:'NEXUS provider connection verification',profile:{},signal:controller.signal});
    const result=await Promise.race([probe,new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Object.assign(Error('connection_test_timeout'),{code:'connection_test_timeout'}));},timeoutMs);})]);
    if(metered){const actual=result?.cost?.actualMicroUsd;if(Number.isSafeInteger(actual)&&actual>0)await budgetStore.settle(reservation,{actualUnits:actual});else await budgetStore.settle(reservation,{actualUnits:testUnits});reservation=null;}
   }catch(failure){
    if(metered&&reservation){
     if(failure?.requestStarted){try{await budgetStore.settle(reservation,{actualUnits:testUnits});reservation=null;}catch{}}
     else{try{await budgetStore.release(reservation);reservation=null;}catch{}}
    }
    throw failure;
   }finally{if(timer)clearTimeout(timer);}
   status='ok';
  }catch(failure){error=safeMessage(failure,env);}
  const latencyMs=Math.max(0,clock()-started),config=await get();
  await configStore.set({...config,providers:{...(config.providers??{}),[id]:{...(config.providers?.[id]??{}),lastTestAt:new Date(clock()).toISOString(),lastTestStatus:status,lastLatencyMs:latencyMs,lastError:error}}});
  if(metricsStore?.record)await metricsStore.record({provider:id,operation:'connection_test',status,latencyMs,errorCode:error});
  return{provider:id,status,latencyMs,error};
 };
 const getEnabledAdapters=async(capability,operation=null)=>{
  let items=(await list()).providers.filter(provider=>provider.enabled&&(!capability||provider.capability===capability)).map(provider=>({id:provider.id,capability:provider.capability,costClass:cost(provider.id),adapter:runtime[provider.id]}));
  if(capability==='query_understanding_and_reranking'){
   // The evaluator must be independent from the xAI/Grok query planner.
   if(operation==='rerankCandidates')items=items.filter(item=>item.id==='openai');
   const operationKey=operation==='understandQuery'?'NEXUS_AI_UNDERSTAND_QUERY_PROVIDER_ORDER':operation==='rerankCandidates'?'NEXUS_AI_RERANK_CANDIDATES_PROVIDER_ORDER':null;
   const configuredOrder=operationKey?env[operationKey]??env.NEXUS_AI_PROVIDER_ORDER:env.NEXUS_AI_PROVIDER_ORDER;
   const defaultOrder=operation==='understandQuery'?'xai,openai':'openai';
   const order=String(configuredOrder??defaultOrder).split(',').map(name=>name.trim().toLowerCase()).filter((name,index,array)=>name in SPECS&&array.indexOf(name)===index);
   items=items.map((item,index)=>({...item,order:order.indexOf(item.id)<0?order.length+index:order.indexOf(item.id)})).sort((a,b)=>a.order-b.order).map(({order,...item})=>item);
  }
  return items;
 };
 return{list,setMode,activate,test,getEnabledAdapters};
}
export const PROVIDER_CATALOG=SPECS;
