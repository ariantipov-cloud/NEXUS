/**
 * NEXUS AI runtime: free fallback + optional local and paid adapters.
 * Local adapter speaks OpenAI-compatible /chat/completions. It does not imply compute is free.
 * Paid adapters require explicit mode, credentials, and a durable budget reservation.
 */
const clamp01 = n => Math.max(0, Math.min(1, Number(n) || 0));
function parseJsonContent(content) {
 if (typeof content !== 'string') throw new Error('AI response content is not text');
 const cleaned=content.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
 return JSON.parse(cleaned);
}
function validateIntent(value) {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid intent object');
 return {goal:String(value.goal??''),category:String(value.category??'general'),sourceScope:['all','telegram','web','official'].includes(value.sourceScope)?value.sourceScope:'all',location:typeof value.location==='string'?value.location:null,dateFilter:['48h','7d','30d','none'].includes(value.dateFilter)?value.dateFilter:'none',topicAnchors:Array.isArray(value.topicAnchors)?value.topicAnchors.filter(x=>typeof x==='string').slice(0,12):[],mustHave:Array.isArray(value.mustHave)?value.mustHave.filter(x=>typeof x==='string').slice(0,12):[],mustNotHave:Array.isArray(value.mustNotHave)?value.mustNotHave.filter(x=>typeof x==='string').slice(0,12):[],discoveryAngles:Array.isArray(value.discoveryAngles)?value.discoveryAngles.slice(0,4):[],confidence:clamp01(value.confidence)};
}
function validateRanking(value,allowedIds) {
 if(!value||!Array.isArray(value.ranked))throw new Error('Invalid ranking response');
 const seen=new Set(),ranked=[];
 for(const row of value.ranked){const id=String(row?.id??'');if(!allowedIds.has(id)||seen.has(id))continue;seen.add(id);ranked.push({id,relevance:clamp01(row.relevance),reason:String(row.reason??'').slice(0,500),matchedNeeds:Array.isArray(row.matchedNeeds)?row.matchedNeeds.filter(x=>typeof x==='string').slice(0,8):[],risks:Array.isArray(row.risks)?row.risks.filter(x=>typeof x==='string').slice(0,8):[]});}
 return ranked.sort((a,b)=>b.relevance-a.relevance);
}
function schemaPrompt(kind,payload){
 if(kind==='intent')return `Return only JSON with fields: goal(string), category(string), sourceScope(all|telegram|web|official), location(string|null), dateFilter(48h|7d|30d|none), topicAnchors(string[]), mustHave(string[]), mustNotHave(string[]), discoveryAngles(string[]), confidence(number 0..1). Preserve hard constraints. Never invent facts. Input: ${JSON.stringify(payload)}`;
 return `Return only JSON: {"ranked":[{"id":"existing id","relevance":0..1,"reason":"short","matchedNeeds":[],"risks":[]}]}. Only use supplied IDs. Never override hard constraints. Input: ${JSON.stringify(payload)}`;
}
export function createOpenAICompatibleIntelligence({baseUrl='http://127.0.0.1:11434/v1',apiKey='',model,fetchImpl=fetch,timeoutMs=30000}={}){
 if(!model)throw new Error('NEXUS_AI_MODEL is required for compatible AI adapter');
 const endpoint=`${baseUrl.replace(/\/+$/,'')}/chat/completions`;
 async function ask(kind,payload,externalSignal=null){
  const controller=new AbortController(),abort=()=>controller.abort(externalSignal?.reason);if(externalSignal?.aborted)abort();else externalSignal?.addEventListener('abort',abort,{once:true});const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(apiKey?{Authorization:`Bearer ${apiKey}`}:{})},body:JSON.stringify({model,temperature:0.1,response_format:{type:'json_object'},messages:[{role:'system',content:'You are NEXUS, a careful personal opportunity-discovery intelligence engine. Output valid JSON only.'},{role:'user',content:schemaPrompt(kind,payload)}]}),signal:controller.signal});
   if(!response.ok)throw new Error(`AI endpoint HTTP ${response.status}`);
   const data=await response.json(),content=data.choices?.[0]?.message?.content;
   return {data:parseJsonContent(content),usage:data.usage??null,responseId:data.id??null};
  }finally{clearTimeout(timer);externalSignal?.removeEventListener('abort',abort);}
 }
 return {model,provider:'openai-compatible',async understandQuery(args){const result=await ask('intent',args,args?.signal);return {...result,data:validateIntent(result.data)};},async rerankCandidates({query,intent,profile={},candidates=[]}){
  const compact=candidates.slice(0,40).map((c,i)=>({id:String(c.id??i),title:c.title,body:String(c.body??'').slice(0,1000),url:c.url,provider:c.provider,publishedAt:c.publishedAt,location:c.location,category:c.category}));
  const result=await ask('ranking',{query,intent,profile,candidates:compact},arguments[0]?.signal);
  return {...result,ranked:validateRanking(result.data,new Set(compact.map(c=>c.id)))};
 }};
}
/** Paid budget contract: reserve -> call -> settle; release on failure. */
export function createResilientIntelligence({free,local=null,paid=null,mode='free',budgetStore=null,userId='anonymous',estimateUnits=()=>1,estimateActualUnits=(method,args,result)=>estimateUnits(method,args),onError=()=>{}}={}){
 if(!free)throw new Error('Free intelligence fallback is required');
 const paidEnabled=['hybrid','premium'].includes(mode)&&!!paid&&!!budgetStore;
 const primary=mode==='local'&&local?local:null;
 const candidates=primary?[primary,free]:mode==='free'?[free]:[...(paidEnabled?[paid]:[]),...(local?[local]:[]),free];
 const active=new Map();
 async function invoke(method,args){
  let lastError=null;
  for(const adapter of candidates){
   const isPaid=adapter===paid;let reservation=null,upstreamSucceeded=false;
   try{
    if(args?.signal?.aborted)throw args.signal.reason??new Error('Search aborted');
    if(isPaid){reservation=await budgetStore.reserve({userId,operation:method,estimatedUnits:estimateUnits(method,args)});if(!reservation)continue;}
    if(args?.signal?.aborted)throw args.signal.reason??new Error('Search aborted');
    const result=await adapter[method](args);
    if(isPaid)upstreamSucceeded=true;
    if(isPaid)await budgetStore.settle(reservation,{actualUnits:estimateActualUnits(method,args,result)});
    active.set(method,adapter.provider??adapter.model??(isPaid?'paid':'free'));
    return {...result,runtime:{provider:adapter.provider??adapter.model??(isPaid?'paid':'free'),fallback:adapter!==candidates[0]}};
   }catch(error){if(args?.signal?.aborted){if(isPaid&&reservation&&!upstreamSucceeded){try{await budgetStore.release(reservation);}catch{}}throw error;}lastError=error;onError({provider:adapter.provider??adapter.model??'unknown',method,message:String(error?.message??error)});if(isPaid&&reservation&&!upstreamSucceeded){try{await budgetStore.release(reservation);}catch{}}}
  }
  if(lastError)throw lastError;throw new Error(`No available NEXUS AI adapter for ${method}`);
 }
 return {get model(){return [...active.values()].at(-1)??(mode==='free'?'free-baseline':'uninitialized');},async understandQuery(args){return invoke('understandQuery',args);},async rerankCandidates(args){return invoke('rerankCandidates',args);}};
}
