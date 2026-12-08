const integer=(value,fallback,min,max)=>Number.isInteger(Number(value))?Math.max(min,Math.min(max,Number(value))):fallback;
const safeError=(provider,code,status=null)=>Object.assign(new Error(provider+'_'+code+(status===null?'':'_'+status)),{code,status,provider});
const usageOf=value=>{
 const input=Number(value?.prompt_tokens??value?.input_tokens),output=Number(value?.completion_tokens??value?.output_tokens);
 if(!Number.isSafeInteger(input)||input<0||!Number.isSafeInteger(output)||output<0)return null;
 return{prompt_tokens:input,completion_tokens:output,total_tokens:Number.isSafeInteger(Number(value?.total_tokens))?Number(value.total_tokens):input+output};
};
function createSemaphore(limit,maxQueue){
 let active=0;const queue=[];
 return{async acquire(signal){
  if(signal?.aborted)throw safeError('ai','operation_aborted');
  if(active<limit){active++;return release;}
  if(queue.length>=maxQueue)throw safeError('ai','concurrency_queue_full');
  await new Promise((resolve,reject)=>{
   const item={resolve,reject,signal,onAbort:null};
   item.onAbort=()=>{const index=queue.indexOf(item);if(index>=0)queue.splice(index,1);reject(safeError('ai','operation_aborted'));};
   signal?.addEventListener('abort',item.onAbort,{once:true});queue.push(item);
  });
  return release;
 },get active(){return active;},get queued(){return queue.length;}};
 function release(){const next=queue.shift();if(next){next.signal?.removeEventListener('abort',next.onAbort);next.resolve();}else active--;}
}
const retryAfterMs=response=>{
 const raw=response.headers?.get?.('retry-after');if(!raw)return null;
 const seconds=Number(raw);if(Number.isFinite(seconds)&&seconds>=0)return seconds*1000;
 const date=Date.parse(raw);return Number.isFinite(date)?Math.max(0,date-Date.now()):null;
};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

/** Bounded OpenAI-compatible JSON chat client shared by NEXUS model adapters. */
export function createOpenAICompatibleChatClient({
 provider='openai-compatible',baseUrl,apiKey,model,fetchImpl=fetch,timeoutMs=30000,
 maxAttempts=2,maxConcurrency=2,maxQueue=20,maxInputBytes=24000,maxOutputTokens=512,
 tokenLimitField='max_tokens',inputMicroUsdPer1kTokens=null,outputMicroUsdPer1kTokens=null,
 retryBaseMs=200,maxRetryWaitMs=1200,allowUnauthenticated=false
}={}){
 if(!model)throw new TypeError('AI model is required');
 if(typeof apiKey!=='string'||(!apiKey.trim()&&!allowUnauthenticated))throw new TypeError('AI API key is required');
 let parsed;try{parsed=new URL(String(baseUrl));}catch{throw new TypeError('AI base URL must be an absolute HTTP URL');}
 if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password)throw new TypeError('AI base URL must be an absolute HTTP URL without embedded credentials');
 if(parsed.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(parsed.hostname))throw new TypeError('AI over HTTP is allowed only for loopback hosts');
 if(!['max_tokens','max_completion_tokens'].includes(tokenLimitField))throw new TypeError('Unsupported AI token limit field');
 const inputRate=Number(inputMicroUsdPer1kTokens),outputRate=Number(outputMicroUsdPer1kTokens);
 const pricingConfigured=Number.isSafeInteger(inputRate)&&inputRate>0&&Number.isSafeInteger(outputRate)&&outputRate>0;
 const attempts=integer(maxAttempts,2,1,3),outputCap=integer(maxOutputTokens,512,64,2048),inputBytesCap=integer(maxInputBytes,24000,1024,64000);
 const gate=createSemaphore(integer(maxConcurrency,2,1,8),integer(maxQueue,20,0,100));
 const endpoint=parsed.toString().replace(/\/+$/,'')+'/chat/completions';
 const maximumCostPerAttemptMicroUsd=pricingConfigured?Math.ceil((inputBytesCap*inputRate+outputCap*outputRate)/1000):null;
 const estimateCostMicroUsd=({messages,maxOutputTokens:requested=outputCap}={})=>{
  if(!pricingConfigured)return null;
  const bytes=Buffer.byteLength(JSON.stringify({model,temperature:0,response_format:{type:'json_object'},messages,[tokenLimitField]:integer(requested,outputCap,64,outputCap)}),'utf8');
  if(bytes>inputBytesCap)return null;
  return Math.ceil((bytes*inputRate+integer(requested,outputCap,64,outputCap)*outputRate)/1000)*attempts;
 };
 const costForUsage=(usage,{unreportedAttempts=0}={})=>{
  const normalized=usageOf(usage);if(!pricingConfigured||!normalized)return null;
  return Math.ceil((normalized.prompt_tokens*inputRate+normalized.completion_tokens*outputRate)/1000)+Math.max(0,Math.min(attempts,Number(unreportedAttempts)||0))*maximumCostPerAttemptMicroUsd;
 };
 async function complete(messages,{signal=null,operation='chat_completion',maxOutputTokens:requested=outputCap}={}){
  const release=await gate.acquire(signal),limit=integer(requested,outputCap,64,outputCap);
  const body=JSON.stringify({model,temperature:0,response_format:{type:'json_object'},messages,[tokenLimitField]:limit});
  const requestBytes=Buffer.byteLength(body,'utf8');
  if(requestBytes>inputBytesCap){release();throw Object.assign(safeError(provider,'input_too_large'),{requestStarted:false,requestBytes,maxInputBytes:inputBytesCap});}
  let attempt=0,promptTokens=0,completionTokens=0,usageResponses=0,unreportedAttempts=0,lastError=null;
  try{
   while(attempt<attempts){
    if(signal?.aborted)throw Object.assign(safeError(provider,'operation_aborted'),{requestStarted:false});
    attempt++;
    const controller=new AbortController();let timedOut=false,timer=null,abortListener=null;
    if(signal){abortListener=()=>controller.abort(signal.reason);signal.addEventListener('abort',abortListener,{once:true});}
    timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
    try{
     const headers={'content-type':'application/json'};if(apiKey.trim())headers.authorization='Bearer '+apiKey;
     const response=await fetchImpl(endpoint,{method:'POST',headers,body,signal:controller.signal});
     if(!response.ok){
      const error=safeError(provider,'http',response.status);error.requestStarted=true;error.retryable=[429,500,502,503,504].includes(response.status);error.retryAfterMs=retryAfterMs(response);unreportedAttempts++;lastError=error;
      const backoff=error.retryAfterMs===null?retryBaseMs*Math.pow(2,attempt-1):error.retryAfterMs;
      if(!error.retryable||attempt>=attempts||backoff>maxRetryWaitMs)throw error;
      if(signal?.aborted)throw Object.assign(safeError(provider,'operation_aborted'),{requestStarted:true,usage:null,unreportedAttempts});
      await wait(Math.min(maxRetryWaitMs,backoff));continue;
     }
     let data;try{data=await response.json();}catch{throw Object.assign(safeError(provider,'invalid_json_response'),{requestStarted:true});}
     const content=data?.choices?.[0]?.message?.content;if(typeof content!=='string')throw Object.assign(safeError(provider,'empty_content'),{requestStarted:true});
     const usage=usageOf(data.usage);if(usage){promptTokens+=usage.prompt_tokens;completionTokens+=usage.completion_tokens;usageResponses++;}
     return{content,usage:usageResponses?{prompt_tokens:promptTokens,completion_tokens:completionTokens,total_tokens:promptTokens+completionTokens}:null,responseId:typeof data.id==='string'?data.id:null,provider,model,operation,attempts:attempt,unreportedAttempts,requestBytes,usageConfirmed:unreportedAttempts===0&&usageResponses===attempt};
    }catch(error){
     if(error?.requestStarted){lastError=error;throw error;}
     if(timedOut){lastError=Object.assign(safeError(provider,'timeout'),{requestStarted:true,unreportedAttempts});throw lastError;}
     if(signal?.aborted){lastError=Object.assign(safeError(provider,'operation_aborted'),{requestStarted:true,unreportedAttempts});throw lastError;}
     lastError=Object.assign(safeError(provider,'network_error'),{requestStarted:true,unreportedAttempts});throw lastError;
    }finally{clearTimeout(timer);if(abortListener)signal.removeEventListener('abort',abortListener);}
   }
   throw lastError??safeError(provider,'request_failed');
  }catch(error){
   const failure=error?.provider?error:safeError(provider,'request_failed');
   failure.usage=usageResponses?{prompt_tokens:promptTokens,completion_tokens:completionTokens,total_tokens:promptTokens+completionTokens}:null;
   failure.unreportedAttempts=Math.min(attempts,Math.max(unreportedAttempts,Number(failure.unreportedAttempts)||0));
   failure.attempts=attempt;failure.operation=operation;
   throw failure;
  }finally{release();}
 }
 return{provider,model,endpoint,maxAttempts:attempts,maxInputBytes:inputBytesCap,maxOutputTokens:outputCap,pricingConfigured,maximumCostPerAttemptMicroUsd,estimateCostMicroUsd,costForUsage,complete,getConcurrency:()=>({active:gate.active,queued:gate.queued})};
}
