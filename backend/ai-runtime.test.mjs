import test from 'node:test';
import assert from 'node:assert/strict';
import {createOpenAICompatibleIntelligence} from './ai-runtime.mjs';

const response=(content,usage={prompt_tokens:100,completion_tokens:20})=>new Response(JSON.stringify({id:'resp-test',choices:[{message:{content:JSON.stringify(content)}}],usage}),{status:200,headers:{'content-type':'application/json'}});
const intent={goal:'track battery diagnostics',category:'technology',sourceScope:'all',location:null,dateFilter:'none',topicAnchors:['battery'],mustHave:[],mustNotHave:[],discoveryAngles:[{topic:'battery health',whyRelevant:'related to the requested research',queries:['battery health diagnostics']}],confidence:.8};

test('OpenAI-compatible intent response is validated, bounded and reports usage cost',async()=>{
 let request;
 const ai=createOpenAICompatibleIntelligence({provider:'openai',baseUrl:'https://api.openai.test/v1',apiKey:'must-not-leak',model:'unit-model',inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:500,fetchImpl:async(url,init)=>{request={url:String(url),init};return response(intent);}});
 const result=await ai.understandQuery({query:'track battery diagnostics'});
 assert.equal(request.url,'https://api.openai.test/v1/chat/completions');assert.equal(request.init.headers.authorization,'Bearer must-not-leak');
 assert.equal(result.provider,'openai');assert.deepEqual(result.data.discoveryAngles[0].queries,['battery health diagnostics']);
 assert.deepEqual(result.usage,{prompt_tokens:100,completion_tokens:20,total_tokens:120});
 assert.ok(Number.isSafeInteger(result.cost.estimatedMicroUsd));assert.equal(result.cost.actualMicroUsd,20);assert.equal(result.cost.confirmed,true);
 assert.equal(JSON.stringify(result).includes('must-not-leak'),false);
});

test('ranking drops unknown IDs and ungrounded or fabricated evidence quotes',async()=>{
 const candidates=[{id:'good',title:'Impedance measurements detect early battery degradation before failure',body:'The method flags risk before the battery loses capacity.'},{id:'bad',title:'A new launch for energy software',body:'A product update.'}];
 const ai=createOpenAICompatibleIntelligence({provider:'xai',baseUrl:'https://api.x.ai/v1',apiKey:'test',model:'grok-4.7',fetchImpl:async()=>response({ranked:[
  {id:'good',relevance:.91,reason:'Evidence supports diagnostics',matchedNeeds:['battery diagnostics'],evidenceQuotes:[{text:'Impedance measurements detect early battery degradation',supports:'early degradation detection'}]},
  {id:'bad',relevance:.99,reason:'fabricated',evidenceQuotes:[{text:'A paid market with thousands of users',supports:'demand'}]},
  {id:'unknown',relevance:1,evidenceQuotes:[{text:'invented source evidence',supports:'anything'}]}
 ]})});
 const result=await ai.rerankCandidates({query:'battery diagnostics',intent:{},candidates});
 assert.deepEqual(result.ranked.map(row=>row.id),['good']);assert.deepEqual(result.ranked[0].evidenceQuotes,[{text:'Impedance measurements detect early battery degradation',supports:'early degradation detection'}]);assert.deepEqual(result.judgedIds,['good','bad'],'valid candidate IDs remain marked judged even when their source quote is invalid');
});

test('AI retries a bounded rate-limit response and never includes provider response text in errors',async()=>{
 let calls=0;
 const ai=createOpenAICompatibleIntelligence({provider:'xai',baseUrl:'https://api.x.ai/v1',apiKey:'test',model:'grok-4.7',maxAttempts:2,retryBaseMs:1,maxRetryWaitMs:10,fetchImpl:async()=>{calls++;return calls===1?new Response('secret echoed by upstream',{status:429,headers:{'retry-after':'0'}}):response(intent);}});
 const result=await ai.understandQuery({query:'battery'});assert.equal(calls,2);assert.equal(result.unreportedAttempts,1);assert.equal(result.cost.confirmed,false);
 const broken=createOpenAICompatibleIntelligence({provider:'openai',baseUrl:'https://api.openai.test/v1',apiKey:'test',model:'unit-model',maxAttempts:1,fetchImpl:async()=>new Response('provider echoed private data',{status:401})});
 await assert.rejects(()=>broken.understandQuery({query:'battery'}),error=>error.message==='openai_http_401'&&!error.message.includes('private data'));
});

test('AI requests obey a per-provider concurrency limit and abort on timeout',async()=>{
 let active=0,peak=0,calls=0,releaseFirst;
 const ai=createOpenAICompatibleIntelligence({provider:'openai',baseUrl:'https://api.openai.test/v1',apiKey:'test',model:'unit-model',maxConcurrency:1,timeoutMs:1000,fetchImpl:async()=>{calls++;active++;peak=Math.max(peak,active);if(calls===1)await new Promise(resolve=>{releaseFirst=resolve;});active--;return response(intent);}});
 const one=ai.understandQuery({query:'one'});await new Promise(resolve=>setTimeout(resolve,5));const two=ai.understandQuery({query:'two'});await new Promise(resolve=>setTimeout(resolve,5));assert.equal(peak,1);releaseFirst();await Promise.all([one,two]);assert.equal(peak,1);
 const timeout=createOpenAICompatibleIntelligence({provider:'xai',baseUrl:'https://api.x.ai/v1',apiKey:'test',model:'grok-4.7',timeoutMs:10,maxAttempts:1,fetchImpl:async(_url,init)=>new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'}))))});
 await assert.rejects(()=>timeout.understandQuery({query:'timeout'}),error=>error.code==='timeout'&&error.provider==='xai'&&error.requestStarted===true);
});

test('unauthenticated local model calls are allowed only on loopback and omit authorization',async()=>{
 let request;
 const local=createOpenAICompatibleIntelligence({provider:'local',baseUrl:'http://127.0.0.1:11434/v1',apiKey:'',allowUnauthenticated:true,model:'llama-test',fetchImpl:async(url,init)=>{request={url:String(url),headers:init.headers};return response(intent);}});
 await local.understandQuery({query:'battery diagnostics'});assert.equal(request.url,'http://127.0.0.1:11434/v1/chat/completions');assert.equal(request.headers.authorization,undefined);
 assert.throws(()=>createOpenAICompatibleIntelligence({baseUrl:'http://remote.example/v1',apiKey:'',allowUnauthenticated:true,model:'local-test'}),/HTTP is allowed only for loopback/);
});

test('malformed structured output keeps usage accounting metadata but never leaks response text',async()=>{
 const ai=createOpenAICompatibleIntelligence({provider:'openai',baseUrl:'https://api.openai.test/v1',apiKey:'private-test-key',model:'unit-model',fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:'not json'}}],usage:{prompt_tokens:44,completion_tokens:7}}),{status:200})});
 await assert.rejects(()=>ai.understandQuery({query:'battery'}),error=>error.code==='invalid_structured_response'&&error.requestStarted===true&&error.usage.prompt_tokens===44&&!error.message.includes('private-test-key')&&!error.message.includes('not json'));
});
