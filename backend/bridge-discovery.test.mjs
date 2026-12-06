import test from 'node:test';
import assert from 'node:assert/strict';
import {createBridgeDiscovery,lexicalFallback,hasSemanticConflict} from './bridge-discovery.mjs';

test('lexical fallback requires evidence from both interests',()=>{
 const rows=[{title:'Photography workshop',snippet:'Learn photography'},{title:'Cycling club',snippet:'Weekly rides'},{title:'Photography at cycling races',snippet:'Shoot local bike events'}];
 assert.deepEqual(lexicalFallback('photography','cycling',rows).map(x=>x.title),['Photography at cycling races']);
});
test('bridge planner uses deterministic fallback without a key',async()=>{
 const planner=createBridgeDiscovery({apiKey:''});
 const result=await planner.generateQueries({interestA:'photography',interestB:'cycling'});
 assert.equal(result.mode,'lexical_fallback');
 assert.equal(result.queries.length,1);
 assert.equal(planner.getStats().queryFallback,1);
});
test('bridge planner accepts only grounded IDs and strong judgments',async()=>{
 const fetchImpl=async(_url,init)=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({results:[
  {id:'0',relevant:true,score:0.91,reason:'The page describes photographers covering cycling races.'},
  {id:'1',relevant:true,score:0.99,reason:'fabricated id'}
 ]})}}]})});
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl});
 const rows=[{title:'Photo cycling event',snippet:'Photography for bike race',url:'https://example.test/a'}];
 const judged=await planner.judge({interestA:'photography',interestB:'cycling',candidates:rows});
 assert.equal(judged.length,1);
 assert.equal(judged[0].bridgeScore,0.91);
 assert.equal(judged[0].bridgeMode,'groq');
 assert.equal(planner.getStats().judgeGroqSuccess,1);
});

test('records Groq judge failures instead of hiding fallback mode',async()=>{
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>{throw new Error('groq_timeout');}});
 const rows=await planner.judge({interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Local event coverage'}]});
 assert.equal(rows[0].bridgeMode,'lexical_fallback');
 assert.match(planner.getStats().judgeFallbackReasons[0],/groq_timeout/);
});

test('batch bridge planning uses one Groq request for multiple pairs',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async(_url,init)=>{calls++;const body=JSON.parse(init.body);assert.equal(body.max_tokens,512);assert.equal(body.messages[1].content.includes('photography'),true);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({plans:[
  {id:'0',bridge:'Photographers cover cycling events',queries:['photographers at cycling races']},
  {id:'1',bridge:'Boxing media projects',queries:['boxing gym video production']}
 ]})}}]}),{status:200});}});
 const plans=await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'},{id:'1',interestA:'boxing',interestB:'video editing'}]);
 assert.equal(calls,1);
 assert.equal(plans[0].mode,'groq',JSON.stringify(planner.getStats()));
 assert.equal(plans[1].queries[0],'boxing gym video production');
 assert.equal(planner.getStats().queryGroqSuccess,1);
});
test('batch bridge judging uses one Groq request and preserves pair labels',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>{calls++;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[
  {id:'0',relevant:true,score:0.94,reason:'The source covers photographers at cycling races.'}
 ]})}}]}),{status:200});}});
 const rows=await planner.judgeBatch([{id:'2',interestA:'photography',interestB:'cycling',bridge:'Photography at cycling events',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',url:'https://example.test/race'}]}]);
 assert.equal(calls,1);
 assert.equal(rows[0].pairId,'2');
 assert.equal(rows[0].bridge,'Photography at cycling events');
 assert.equal(rows[0].bridgeMode,'groq');
 assert.equal(planner.getStats().judgeGroqSuccess,1);
 assert.equal(planner.getStats().judgeCandidatesSubmitted,1);
 assert.equal(planner.getStats().judgeCandidatesEvaluated,1);
 assert.equal(planner.getStats().judgeCandidatesAccepted,1);
});

test('deterministic bridge plans avoid spending Groq calls on query generation',async()=>{
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>{throw new Error('must not call Groq');}});
 const plans=await planner.generateDeterministicPlans([{id:'0',interestA:'photography',interestB:'cycling'}]);
 assert.equal(plans[0].mode,'deterministic');
 assert.equal(plans[0].queries.length,2);
 assert.equal(planner.getStats().queryGroqSuccess,0);
 assert.equal(planner.getStats().queryDeterministicPlans,1);
});


test('batch judge enforces a six-source budget before calling the model',async()=>{
 let submitted=0;
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async(_url,init)=>{const body=JSON.parse(init.body);submitted=JSON.parse(body.messages[1].content).candidates.length;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[]})}}]}),{status:200});}});
 const candidates=Array.from({length:10},(_,i)=>({title:'Source '+i,snippet:'Evidence '+i,url:'https://example.test/'+i}));
 await planner.judgeBatch([{id:'p1',interestA:'photography',interestB:'cycling',candidates}]);
 assert.equal(submitted,6);
});

test('lexical fallback tolerates partial morphology-free evidence from both interests but rejects single-interest matches',()=>{
 const rows=[
  {title:'Photography at a cycling race',snippet:'Local event coverage'},
  {title:'Photography workshop',snippet:'Portrait lighting'},
  {title:'Cycling race calendar',snippet:'Upcoming road events'}
 ];
 const accepted=lexicalFallback('photography','cycling',rows);
 assert.deepEqual(accepted.map(x=>x.title),['Photography at a cycling race']);
 assert.ok(accepted[0].bridgeScore>=0.5);
 assert.match(accepted[0].bridgeReason,/Both interests/);
});
test('batch judge round-robins pairs within the six-candidate evidence budget',async()=>{
 let submitted=[];
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async(_url,init)=>{
  submitted=JSON.parse(JSON.parse(init.body).messages[1].content).candidates;
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[]})}}]}),{status:200});
 }});
 const group=(id,a,b)=>({id,interestA:a,interestB:b,candidates:Array.from({length:5},(_,i)=>({title:id+' candidate '+i,snippet:'source evidence '+i,url:'https://'+id+'.example/'+i}))});
 await planner.judgeBatch([group('p1','photography','cycling'),group('p2','boxing','video editing'),group('p3','tea','history')]);
 assert.equal(submitted.length,6);
 assert.deepEqual(submitted.map(x=>x.id),['0','1','2','3','4','5']);
 assert.deepEqual(submitted.map(x=>x.interestA),['photography','boxing','tea','photography','boxing','tea']);
});

test('Russian morphology allows cross-interest fallback without single-interest leakage',()=>{
 const rows=[
  {title:'Велосипедные экскурсии на рассвете',snippet:'Маршрут для велосипедистов по горам'},
  {title:'Фотографы на рассвете',snippet:'Съёмка портретов'},
  {title:'Велосипедный маршрут',snippet:'Поездки по городу'}
 ];
 const accepted=lexicalFallback('велосипеды','экскурсии',rows);
 assert.equal(accepted.length,1);
 assert.equal(accepted[0].title,rows[0].title);
});

test('batch judge telemetry distinguishes the six AI budget from full lexical fallback evaluation',async()=>{
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>new Response('rate limited',{status:429})});
 const group=(id,a,b)=>({id,interestA:a,interestB:b,candidates:Array.from({length:5},(_,i)=>({title:a+' '+b+' evidence '+i,snippet:'direct source evidence',url:'https://'+id+'.example/'+i}))});
 const accepted=await planner.judgeBatch([group('p1','photography','cycling'),group('p2','boxing','video editing')]);
 const stats=planner.getStats();
 assert.equal(stats.judgeCandidatesSubmitted,6);
 assert.equal(stats.judgeCandidatesFallback,10);
 assert.equal(stats.judgeCandidatesEvaluated,10);
 assert.equal(stats.judgeCandidatesAccepted,accepted.length);
});

test('lexical fallback accepts direct evidence for both interests without domain aliases',()=>{
 const rows=[{title:'Велосипеды и горы Нячанг',snippet:'Велосипеды и горы в одном маршруте',url:'https://example.test/route'}];
 const accepted=lexicalFallback('Велосипеды','Горы Нячанг',rows);
 assert.equal(accepted.length,1);
 assert.equal(accepted[0].bridgeMode,'lexical_fallback');
});

test('lexical fallback rejects a location-only partial match for a compound interest',()=>{
 const rows=[{title:'Рассветы над Нячангом',snippet:'Красивое утро у моря',url:'https://example.test/sunrise'}];
 assert.equal(lexicalFallback('Горы Нячанг','Рассветы',rows).length,0);
});

test('lexical fallback rejects interests mentioned in separate source statements',async()=>{
 const engine=createBridgeDiscovery({apiKey:''});
 const rows=await engine.judgeBatch([{id:'p',interestA:'photography',interestB:'cycling',candidates:[
  {title:'Photography exhibition. Cycling event schedule.',snippet:'Two separate announcements.',url:'https://example.test/split'}
 ]}]);
 assert.equal(rows.length,0);
});


test('batch bridge judge skips a second Groq request after planner receives HTTP 429',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>{
  calls++;
  return new Response('daily token limit',{status:429,headers:{'retry-after':'300'}});
 }});
 const plans=await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'}]);
 assert.equal(plans[0].mode,'lexical_fallback');
 const accepted=await planner.judgeBatch([{id:'0',interestA:'photography',interestB:'cycling',bridge:'Photography at cycling events',candidates:[
  {title:'Photography at cycling races',snippet:'Local event coverage',url:'https://example.test/race'}
 ]}]);
 assert.equal(calls,1);
 assert.equal(accepted.length,1);
 assert.equal(accepted[0].bridgeMode,'lexical_fallback');
 assert.ok(planner.getStats().judgeFallbackReasons.includes('groq_cooldown_active'));
});


test('all Groq operations honor the same cooldown after a rate limit',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>{
  calls++;
  return new Response('daily token limit',{status:429,headers:{'retry-after':'300'}});
 }});
 const plans=await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'}]);
 assert.equal(plans[0].mode,'lexical_fallback');
 const query=await planner.generateQueries({interestA:'boxing',interestB:'video editing'});
 assert.equal(query.mode,'lexical_fallback');
 const judged=await planner.judge({interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Event coverage'}]});
 assert.equal(judged[0].bridgeMode,'lexical_fallback');
 assert.equal(calls,1);
 assert.ok(planner.getStats().queryFallbackReasons.some(x=>/groq_cooldown_active/.test(x)));
 assert.ok(planner.getStats().judgeFallbackReasons.some(x=>/groq_cooldown_active/.test(x)));
});

test('xAI-compatible endpoint and provider labels are configurable',async()=>{
 let requestedUrl='';
 const planner=createBridgeDiscovery({apiKey:'test',baseUrl:'https://api.x.ai/v1',provider:'grok',model:'grok-4.7',fetchImpl:async(url,init)=>{
  requestedUrl=String(url);
  assert.equal(init.headers.authorization,'Bearer test');
  const body=JSON.parse(init.body);
  assert.equal(body.model,'grok-4.7');
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({plans:[{id:'0',bridge:'Photo coverage for cycling events',queries:['photographers at cycling races']}]})}}]}),{status:200});
 }});
 const plans=await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'}]);
 assert.equal(requestedUrl,'https://api.x.ai/v1/chat/completions');
 assert.equal(plans[0].mode,'grok');
 assert.equal(planner.getStats().provider,'grok');
 assert.equal(planner.getStats().providerCalls,1);
});

test('provider call cap prevents unbounded paid calls and keeps lexical fallback',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'test',provider:'grok',maxCallsPerRun:1,fetchImpl:async()=>{
  calls++;
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({plans:[{id:'0',bridge:'Photo coverage',queries:['photographers at cycling races']}]})}}]}),{status:200});
 }});
 const first=await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'}]);
 const second=await planner.generateQueries({interestA:'boxing',interestB:'video editing'});
 assert.equal(first[0].mode,'grok');
 assert.equal(second.mode,'lexical_fallback');
 assert.equal(calls,1);
 assert.equal(planner.getStats().providerCalls,1);
 assert.match(planner.getStats().queryFallbackReasons.at(-1),/provider_call_cap_reached/);
});


test('paid provider calls reserve and settle actual token cost in the durable budget ledger',async()=>{
 const calls=[];
 const budgetStore={async reserve(args){calls.push(['reserve',args]);return{id:'reservation-1'};},async settle(reservation,args){calls.push(['settle',reservation,args]);return{settled:true,overBudget:false};},async release(reservation){calls.push(['release',reservation]);}};
 const planner=createBridgeDiscovery({apiKey:'test',provider:'grok',budgetStore,estimatedCallUnits:5000,inputMicroUsdPer1kTokens:2000,outputMicroUsdPer1kTokens:6000,fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({plans:[{id:'0',bridge:'Photography at cycling events',queries:['photographers at cycling races']}]})}}],usage:{prompt_tokens:1000,completion_tokens:100}}),{status:200})});
 const plans=await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'}],{userId:'user-1'});
 assert.equal(plans[0].mode,'grok');
 assert.equal(calls[0][0],'reserve');
 assert.equal(calls[0][1].userId,'user-1');
 assert.equal(calls[1][0],'settle');
 assert.equal(calls[1][2].actualUnits,2600);
 assert.equal(planner.getStats().providerSpendMicroUsd,2600);
 assert.equal(planner.getStats().queryProviderSuccess,1);
});

test('paid provider call is skipped when durable budget reservation is denied',async()=>{
 let calls=0;
 const budgetStore={async reserve(){return null;},async settle(){throw Error('must not settle');},async release(){}};
 const planner=createBridgeDiscovery({apiKey:'test',provider:'grok',budgetStore,fetchImpl:async()=>{calls++;throw Error('must not call provider');}});
 const plans=await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'}]);
 assert.equal(plans[0].mode,'lexical_fallback');
 assert.equal(calls,0);
 assert.equal(planner.getStats().budgetRejected,1);
});

test('semantic contradiction guard distinguishes sunrise from sunset',()=>{
 assert.equal(hasSemanticConflict('Рассветы','Красивый закат с вершины горы'),true);
 assert.equal(hasSemanticConflict('sunrise','Sunset viewpoint above the coast'),true);
 assert.equal(hasSemanticConflict('рассвет','Рассвет и закат над морем'),false);
 assert.equal(hasSemanticConflict('велосипеды','Велосипедный маршрут по северному склону'),false);
});
test('batch AI judge cannot override an explicit semantic contradiction',async()=>{
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[
  {id:'0',relevant:true,score:0.99,reason:'The page describes a beautiful sunrise excursion.'}
 ]})}}]}),{status:200})});
 const rows=await planner.judgeBatch([{id:'sunrise',interestA:'Рассветы',interestB:'Горы Нячанг',bridge:'Sunrise mountain viewpoint',candidates:[
  {title:'Красивый закат с вершины горы Ку Лао',snippet:'Панорамный вид на побережье',url:'https://example.test/sunset'}
 ]}]);
 assert.equal(rows.length,0);
 assert.equal(planner.getStats().judgeProviderSuccess,1);
 assert.equal(planner.getStats().judgeCandidatesAccepted,0);
});


test('batch bridge judge receives coarse user location and guards against remote local listings',async()=>{
 let system='',userPayload=null;
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async(_url,init)=>{
  const body=JSON.parse(init.body);system=body.messages[0].content;userPayload=JSON.parse(body.messages[1].content);
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:false,score:0.2,reason:'Rome is outside the supplied local area.'}]})}}]}),{status:200});
 }});
 const rows=await planner.judgeBatch([{id:'p',interestA:'Рассветы',interestB:'Экскурсии',bridge:'Рассветные экскурсии',location:'Nha Trang, Vietnam',candidates:[{title:'Экскурсия на рассвете в Риме',snippet:'Rome dawn walking tour',url:'https://example.test/rome'}]}]);
 assert.equal(userPayload.candidates[0].location,'Nha Trang, Vietnam');
 assert.match(system,/different city, region or country/);
 assert.equal(rows.length,0);
});

test('rate-limit telemetry classifies TPM, RPD and honors provider reset headers',async()=>{
 const cases=[
  {body:{error:{type:'tokens per minute rate limit exceeded'}},headers:{'x-ratelimit-reset-tokens':'2m'},type:'tpm',cooldown:120},
  {body:{error:{code:'requests_per_day_exceeded'}},headers:{'x-ratelimit-reset-requests':'1h'},type:'rpd',cooldown:3600},
  {body:{error:{message:'daily token limit reached'}},headers:{'retry-after':'300'},type:'tpd',cooldown:300}
 ];
 for(const item of cases){
  const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>new Response(JSON.stringify(item.body),{status:429,headers:item.headers})});
  await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'}]);
  const stats=planner.getStats();
  assert.equal(stats.rateLimitLastType,item.type);
  assert.equal(stats.rateLimitLastCooldownSeconds,item.cooldown);
  assert.equal(stats.rateLimitCount,1);
  assert.ok(stats.queryFallbackReasons.some(x=>/http_429/.test(x)));
 }
});
