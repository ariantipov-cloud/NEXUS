import test from 'node:test';
import assert from 'node:assert/strict';
import {createBridgeDiscovery as createBridgeDiscoveryImpl,lexicalFallback,hasSemanticConflict,hashPrimarySourceText} from './bridge-discovery.mjs';

const testBudgetStore={async reserve(){return{id:'test-reservation'};},async settle(){return{settled:true,overBudget:false};},async release(){return true;}};
const createBridgeDiscovery=options=>createBridgeDiscoveryImpl({budgetStore:testBudgetStore,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200,...options});

test('primary source fingerprint hashes normalized judge text and changes with source content',()=>{
 const normalized='The source body supports the stated interest.';
 const fingerprint=hashPrimarySourceText('  The source <b>body</b> supports\n the stated interest.  ');
 assert.match(fingerprint,/^[a-f0-9]{64}$/);
 assert.equal(fingerprint,hashPrimarySourceText(normalized));
 assert.notEqual(fingerprint,hashPrimarySourceText(normalized+' Updated.'));
 assert.equal(hashPrimarySourceText('  <p> </p>  '),null);
});

test('lexical fallback requires evidence from both interests',()=>{
 const rows=[{title:'Photography workshop',snippet:'Learn photography',primarySourceText:'The workshop teaches photography.'},{title:'Cycling club',snippet:'Weekly rides',primarySourceText:'The club organizes weekly cycling rides.'},{title:'Photography at cycling races',snippet:'Shoot local bike events',primarySourceText:'Photography coverage appears at cycling races and local bike events.'}];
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
 const rows=[{title:'Photo cycling event',snippet:'Photography for bike race',primarySourceText:'The event pairs photography coverage with cycling races.',url:'https://example.test/a'}];
 const judged=await planner.judge({interestA:'photography',interestB:'cycling',candidates:rows});
 assert.equal(judged.length,1);
 assert.equal(judged[0].bridgeScore,0.91);
 assert.equal(judged[0].bridgeMode,'groq');
 assert.equal(planner.getStats().judgeGroqSuccess,1);
});

test('records Groq judge failures instead of hiding fallback mode',async()=>{
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>{throw new Error('groq_timeout');}});
 const rows=await planner.judge({interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Local event coverage',primarySourceText:'Photography coverage at cycling races.'}]});
 assert.equal(rows[0].bridgeMode,'lexical_fallback');
 assert.match(planner.getStats().judgeFallbackReasons[0],/groq_timeout/);
});

test('batch bridge planning uses one Groq request for multiple pairs',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async(_url,init)=>{calls++;const body=JSON.parse(init.body);assert.equal(body.max_tokens,4096);assert.equal(body.messages[1].content.includes('photography'),true);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({plans:[
  {id:'0',bridge:'Photographers cover cycling events',queries:['photographers at cycling races']},
  {id:'1',bridge:'Boxing media projects',queries:['boxing gym video production']}
 ]})}}]}),{status:200});}});
 const plans=await planner.generatePlans([{id:'0',interestA:'photography',interestB:'cycling'},{id:'1',interestA:'boxing',interestB:'video editing'}]);
 assert.equal(calls,1);
 assert.equal(plans[0].mode,'groq',JSON.stringify(planner.getStats()));
 assert.equal(plans[1].queries[0],'boxing gym video production');
 assert.equal(planner.getStats().queryGroqSuccess,1);
});
test('non-English bridge plans request a faithful English equivalent without broadening the pair',async()=>{
 let systemPrompt='';
 const queries=[
  'как ИИ-автоматизация сокращает нагрузку основателя малого бизнеса',
  'how AI automation reduces workload for a small business founder'
 ];
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async(_url,init)=>{
  const request=JSON.parse(init.body);systemPrompt=request.messages[0].content;
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({plans:[{id:'p',bridge:'AI automation reduces founder workload',queries}]})}}]}),{status:200});
 }});
 const plans=await planner.generatePlans([{id:'p',interestA:'ИИ-инструменты для бизнеса',interestB:'предпринимательство и нагрузка основателя'}]);
 assert.match(systemPrompt,/non-English language.*pair language.*faithful English semantic equivalent/i);
 assert.match(systemPrompt,/concrete meaning of both interests.*specific relationship or mechanism/i);
 assert.match(systemPrompt,/do not replace either with broad generic keywords/i);
 assert.deepEqual(plans[0].queries,queries);
});
test('batch bridge judging uses one Groq request and preserves pair labels',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>{calls++;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[
  {id:'0',relevant:true,score:0.94,reason:'The source covers photographers at cycling races.'}
 ]})}}]}),{status:200});}});
 const rows=await planner.judgeBatch([{id:'2',interestA:'photography',interestB:'cycling',bridge:'Photography at cycling events',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',primarySourceText:'Photography coverage appears at cycling races.',url:'https://example.test/race'}]}]);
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
 const candidates=Array.from({length:10},(_,i)=>({title:'Source '+i,snippet:'Evidence '+i,primarySourceText:'Photography and cycling evidence '+i,url:'https://example.test/'+i}));
 await planner.judgeBatch([{id:'p1',interestA:'photography',interestB:'cycling',candidates}]);
 assert.equal(submitted,6);
});

test('lexical fallback tolerates partial morphology-free evidence from both interests but rejects single-interest matches',()=>{
 const rows=[
  {title:'Photography at a cycling race',snippet:'Local event coverage',primarySourceText:'Photography at a cycling race.'},
  {title:'Photography workshop',snippet:'Portrait lighting',primarySourceText:'A photography workshop on portrait lighting.'},
  {title:'Cycling race calendar',snippet:'Upcoming road events',primarySourceText:'A calendar of upcoming cycling race events.'}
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
 const group=(id,a,b)=>({id,interestA:a,interestB:b,candidates:Array.from({length:5},(_,i)=>({title:id+' candidate '+i,snippet:'source evidence '+i,primarySourceText:a+' and '+b+' in a source statement '+i,url:'https://'+id+'.example/'+i}))});
 await planner.judgeBatch([group('p1','photography','cycling'),group('p2','boxing','video editing'),group('p3','tea','history')]);
 assert.equal(submitted.length,6);
 assert.deepEqual(submitted.map(x=>x.id),['0','1','2','3','4','5']);
 assert.deepEqual(submitted.map(x=>x.interestA),['photography','boxing','tea','photography','boxing','tea']);
});

test('Russian morphology allows cross-interest fallback without single-interest leakage',()=>{
 const rows=[
  {title:'Велосипедные экскурсии на рассвете',snippet:'Маршрут для велосипедистов по горам',primarySourceText:'Велосипедная экскурсия проходит на рассвете по горам.'},
  {title:'Фотографы на рассвете',snippet:'Съёмка портретов',primarySourceText:'Фотографы снимают портреты на рассвете.'},
  {title:'Велосипедный маршрут',snippet:'Поездки по городу',primarySourceText:'Велосипедный маршрут для поездок по городу.'}
 ];
 const accepted=lexicalFallback('велосипеды','экскурсии',rows);
 assert.equal(accepted.length,1);
 assert.equal(accepted[0].title,rows[0].title);
});

test('batch judge telemetry distinguishes the six AI budget from full lexical fallback evaluation',async()=>{
 const planner=createBridgeDiscovery({apiKey:'test',fetchImpl:async()=>new Response('rate limited',{status:429})});
 const group=(id,a,b)=>({id,interestA:a,interestB:b,candidates:Array.from({length:5},(_,i)=>({title:a+' '+b+' evidence '+i,snippet:'direct source evidence',primarySourceText:a+' '+b+' are directly connected in source statement '+i,url:'https://'+id+'.example/'+i}))});
 const accepted=await planner.judgeBatch([group('p1','photography','cycling'),group('p2','boxing','video editing')]);
 const stats=planner.getStats();
 assert.equal(stats.judgeCandidatesSubmitted,6);
 assert.equal(stats.judgeCandidatesFallback,10);
 assert.equal(stats.judgeCandidatesEvaluated,10);
 assert.equal(stats.judgeCandidatesAccepted,accepted.length);
});

test('lexical fallback accepts direct evidence for both interests without domain aliases',()=>{
 const rows=[{title:'Велосипеды и горы Нячанг',snippet:'Велосипеды и горы в одном маршруте',primarySourceText:'Велосипедный маршрут проходит по горам Нячанга.',url:'https://example.test/route'}];
 const accepted=lexicalFallback('Велосипеды','Горы Нячанг',rows);
 assert.equal(accepted.length,1);
 assert.equal(accepted[0].bridgeMode,'lexical_fallback');
});

test('lexical fallback rejects a location-only partial match for a compound interest',()=>{
 const rows=[{title:'Рассветы над Нячангом',snippet:'Красивое утро у моря',primarySourceText:'Красивое утро у моря.',url:'https://example.test/sunrise'}];
 assert.equal(lexicalFallback('Горы Нячанг','Рассветы',rows).length,0);
});

test('lexical fallback rejects interests mentioned in separate source statements',async()=>{
 const engine=createBridgeDiscovery({apiKey:''});
 const rows=await engine.judgeBatch([{id:'p',interestA:'photography',interestB:'cycling',candidates:[
  {title:'Photography exhibition. Cycling event schedule.',snippet:'Two separate announcements.',primarySourceText:'Photography exhibition. Cycling event schedule.',url:'https://example.test/split'}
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
  {title:'Photography at cycling races',snippet:'Local event coverage',primarySourceText:'Photography coverage appears at cycling races.',url:'https://example.test/race'}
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
 const judged=await planner.judge({interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',primarySourceText:'Photography coverage appears at cycling races.'}]});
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
 assert.equal(calls[0][1].provider,'grok');
 assert.ok(calls[0][1].estimatedUnits>2600,'reservation covers the maximum response size before the request');
 assert.equal(calls[1][0],'settle');
 assert.equal(calls[1][2].actualUnits,2600);
 assert.equal(planner.getStats().providerSpendMicroUsd,2600);
 assert.deepEqual(planner.getStats().providerInputTokensByName,{grok:1000});assert.deepEqual(planner.getStats().providerOutputTokensByName,{grok:100});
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

test('paid provider request is not sent when the atomic budget ledger errors',async()=>{
 let calls=0;
 const budgetStore={async reserve(){throw Object.assign(new Error('project monthly ledger schema is unavailable'),{code:'42P01'});},async settle(){throw Error('must not settle');},async release(){throw Error('must not release');}};
 const planner=createBridgeDiscovery({apiKey:'test',provider:'grok',budgetStore,inputMicroUsdPer1kTokens:2000,outputMicroUsdPer1kTokens:6000,fetchImpl:async()=>{calls++;throw Error('must not call provider');}});
 const plans=await planner.generatePlans([{id:'0',interestA:'battery storage',interestB:'grid balancing'}]);
 assert.equal(plans[0].mode,'lexical_fallback');
 assert.equal(calls,0);
 assert.equal(planner.getStats().providerCalls,0);
});

test('paid provider call fails closed without a reservation store or explicit price rates',async()=>{
 let calls=0;
 const noStore=createBridgeDiscoveryImpl({apiKey:'test',provider:'grok',inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200,fetchImpl:async()=>{calls++;throw Error('must not call without budget');}});
 await noStore.generatePlans([{id:'p',interestA:'battery storage',interestB:'grid balancing'}]);
 const noRates=createBridgeDiscoveryImpl({apiKey:'test',provider:'grok',budgetStore:testBudgetStore,fetchImpl:async()=>{calls++;throw Error('must not call without rates');}});
 await noRates.generatePlans([{id:'p',interestA:'battery storage',interestB:'grid balancing'}]);
 assert.equal(calls,0);
 assert.ok(noStore.getStats().queryFallbackReasons.some(reason=>reason.includes('provider_budget_unavailable')));
 assert.ok(noRates.getStats().queryFallbackReasons.some(reason=>reason.includes('provider_cost_configuration_unavailable')));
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
  {title:'Красивый закат с вершины горы Ку Лао',snippet:'Панорамный вид на побережье',primarySourceText:'На вершине горы Ку Лао посетители наблюдают закат.',url:'https://example.test/sunset'}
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
 const rows=await planner.judgeBatch([{id:'p',interestA:'Рассветы',interestB:'Экскурсии',bridge:'Рассветные экскурсии',location:'Nha Trang, Vietnam',candidates:[{title:'Экскурсия на рассвете в Риме',snippet:'Rome dawn walking tour',primarySourceText:'A Rome walking tour starts at dawn.',url:'https://example.test/rome'}]}]);
 assert.equal(userPayload.candidates[0].location,'Nha Trang, Vietnam');
 assert.match(system,/different city, region or country/);
 assert.equal(rows.length,0);
});

test('Grok prepares plans and OpenAI independently judges original source evidence within shared budget',async()=>{
 const requests=[],ledger=[];
 const budgetStore={
  async reserve(args){ledger.push(['reserve',args]);return{id:'r'+ledger.length};},
  async settle(reservation,args){ledger.push(['settle',reservation,args]);return{settled:true,overBudget:false};},
  async release(reservation){ledger.push(['release',reservation]);}
 };
 const sourceText='Seattle research labs announced a $5 million battery storage pilot for grid balancing.';
 const planner=createBridgeDiscovery({
  apiKey:'grok-test-secret',baseUrl:'https://api.x.ai/v1',model:'grok-test',provider:'grok',
  estimatedCallUnits:1000,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200,
  judgeProviderConfig:{provider:'openai',apiKey:'openai-test-secret',baseUrl:'https://api.openai.com/v1',model:'gpt-5.4-mini',reasoningEffort:'none',estimatedCallUnits:2000,inputMicroUsdPer1kTokens:300,outputMicroUsdPer1kTokens:600},
  maxCallsPerRun:2,budgetStore,
  fetchImpl:async(url,init)=>{
    const body=JSON.parse(init.body),provider=String(url).includes('x.ai')?'grok':'openai';
    assert.equal(body[provider==='openai'?'max_completion_tokens':'max_tokens'],4096);
    assert.equal(Object.hasOwn(body,provider==='openai'?'max_tokens':'max_completion_tokens'),false);
    if(provider==='grok')assert.equal(body.temperature,0.1);
   requests.push({url:String(url),authorization:init.headers.authorization,body});
   if(provider==='grok'){
    assert.equal(body.model,'grok-test');
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({plans:[{id:'pair-1',bridge:'Grid balancing and battery storage research',queries:['battery storage grid balancing research']} ]})}}],usage:{prompt_tokens:1000,completion_tokens:100}}),{status:200});
   }
   assert.equal(body.model,'gpt-5.4-mini');
   assert.equal(body.reasoning_effort,'none');
   assert.equal(Object.hasOwn(body,'temperature'),false);
   assert.match(body.messages[1].content,/second, independent evaluator/);
   assert.match(body.messages[0].content,/evidenceQuote:string/);
   assert.match(body.messages[1].content,/own top-level result field, never only inside reason/);
   const submitted=JSON.parse(body.messages.at(-1).content).candidates[0];
   assert.equal(submitted.sourceText,sourceText);
   assert.equal(Object.hasOwn(submitted,'title'),false,'OpenAI cannot use a title as evidence');
   assert.equal(Object.hasOwn(submitted,'snippet'),false,'OpenAI cannot use a search snippet as evidence');
   assert.equal(Object.hasOwn(submitted,'bridge'),false,'the independent evaluator must not see Grok\'s proposed bridge');
   assert.equal(submitted.url,'https://example.test/battery-pilot');
   assert.equal(submitted.provider,'hackernews');
   assert.equal(submitted.publishedAt,'2026-12-01T00:00:00Z');
   assert.match(body.messages[1].content,/exact, contiguous/);
   return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:true,score:.91,reason:'The source describes a battery storage pilot intended for grid balancing.',evidenceQuote:'battery storage pilot for grid balancing'}]})}}],usage:{prompt_tokens:500,completion_tokens:100}}),{status:200});
  }
 });
 const plans=await planner.generatePlans([{id:'pair-1',interestA:'energy storage',interestB:'commercial opportunities'}],{userId:'tenant-1'});
 const candidates=[{title:'Energy storage pilot',snippet:'Summary: a storage demonstration.',body:sourceText,primarySourceText:sourceText,url:'https://example.test/battery-pilot',provider:'hackernews',publishedAt:'2026-12-01T00:00:00Z'}];
 const accepted=await planner.judgeBatch([{id:'pair-1',interestA:'energy storage',interestB:'commercial opportunities',bridge:plans[0].bridge,candidates}],{userId:'tenant-1'});
 assert.equal(plans[0].mode,'grok');
 assert.equal(requests.length,2);
 assert.equal(requests[0].url,'https://api.x.ai/v1/chat/completions');
 assert.equal(requests[1].url,'https://api.openai.com/v1/chat/completions');
 assert.deepEqual(requests.map(row=>row.authorization),['Bearer grok-test-secret','Bearer openai-test-secret']);
 assert.equal(accepted.length,1);
 assert.equal(accepted[0].bridgeMode,'openai');
 assert.equal(accepted[0].bridgeEvidenceQuote,'battery storage pilot for grid balancing');
 assert.equal(planner.getStats().judgeOpenaiSuccess,1);
 assert.deepEqual(planner.getStats().providerCallsByName,{grok:1,openai:1});
 assert.deepEqual(planner.getStats().providerSpendMicroUsdByName,{grok:120,openai:210});
 assert.deepEqual(planner.getStats().providerConfirmedSpendMicroUsdByName,{grok:120,openai:210});
 assert.deepEqual(planner.getStats().providerEstimatedSpendMicroUsdByName,{});
 assert.deepEqual(ledger.filter(row=>row[0]==='reserve').map(row=>row[1].operation),['bridge_plan','bridge_judge']);
 assert.deepEqual(ledger.filter(row=>row[0]==='settle').map(row=>row[2].actualUnits),[120,210]);
});

test('independent OpenAI judge accepts a source grounded in one active intention and reserves its configured output cap',async()=>{
 const sourceText='This voice AI assistant can spin up an agent to research something and another for code review.';
 const reservations=[];let submitted=null,requestBytes=0;
 const planner=createBridgeDiscovery({apiKey:'grok-test-secret',provider:'grok',maxOutputTokens:1024,
  budgetStore:{async reserve(args){reservations.push(args);return{id:'single-intent-reservation'};},async settle(){return{settled:true,overBudget:false};},async release(){return true;}},
  judgeProviderConfig:{provider:'openai',apiKey:'openai-test-secret',model:'gpt-test',inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200},
  fetchImpl:async(_url,init)=>{requestBytes=Buffer.byteLength(init.body,'utf8');const body=JSON.parse(init.body);assert.equal(body.max_completion_tokens,1024);assert.match(body.messages[0].content,/If interestB is empty, decide whether that text directly supports interestA/);assert.match(body.messages[1].content,/supplied interest or interests/);submitted=JSON.parse(body.messages.at(-1).content).candidates[0];return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:true,score:.84,reason:'The source directly describes an AI assistant for research and code review.',evidenceQuote:'an agent to research something and another for code review'}]})}}],usage:{prompt_tokens:400,completion_tokens:80}}),{status:200});}
 });
 const rows=await planner.judgeBatch([{id:'intent-1',interestA:'AI assistants for research and coding',interestB:'',candidates:[{title:'AI voice assistant',url:'https://heyatom.ai/',provider:'hackernews',publishedAt:'2026-12-03T01:53:54Z',primarySourceText:sourceText}]}]);
 assert.equal(submitted.interestA,'AI assistants for research and coding');assert.equal(submitted.interestB,'');assert.equal(submitted.sourceText,sourceText);
 assert.equal(rows.length,1);assert.equal(rows[0].bridgeMode,'openai');assert.equal(rows[0].bridgeEvidenceQuote,'an agent to research something and another for code review');
 assert.equal(reservations[0].estimatedUnits,Math.ceil((requestBytes*100+1024*200)/1000));assert.equal(planner.getStats().budgetReservations,1);
});

test('GPT-6 OpenAI judge omits temperature when using the model default reasoning effort',async()=>{
 let submittedBody=null;
 const planner=createBridgeDiscovery({apiKey:'grok-test-secret',provider:'grok',maxCallsPerRun:1,maxOutputTokens:128,
  budgetStore:{async reserve(){return{id:'gpt6-judge'};},async settle(){return{settled:true};},async release(){return true;}},
  judgeProviderConfig:{provider:'openai',apiKey:'openai-test-secret',model:'gpt-6.1-terra',inputMicroUsdPer1kTokens:1000,outputMicroUsdPer1kTokens:5000,maxOutputTokens:128},
  fetchImpl:async(_url,init)=>{submittedBody=JSON.parse(init.body);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:false,score:.1,reason:'The source does not establish the interest.',evidenceQuote:''}]})}}],usage:{prompt_tokens:180,completion_tokens:40}}),{status:200});}
 });
 const rows=await planner.judgeBatch([{id:'intent',interestA:'AI assistants for research and coding',interestB:'',candidates:[{url:'https://example.test/ai',primarySourceText:'This source discusses an AI coding assistant for research.'}]}]);
 assert.deepEqual(rows,[]);
 assert.equal(submittedBody.model,'gpt-6.1-terra');
 assert.equal(submittedBody.max_completion_tokens,128);
 assert.equal(Object.hasOwn(submittedBody,'temperature'),false);
 assert.equal(Object.hasOwn(submittedBody,'reasoning_effort'),false,'GPT-6.1 Terra keeps its documented default medium reasoning effort');
});

test('optional provider error logger reports only sanitized code and parameter metadata',async()=>{
 const errors=[];
 const planner=createBridgeDiscovery({apiKey:'grok-test-secret',provider:'grok',maxCallsPerRun:1,
  budgetStore:{async reserve(){return{id:'provider-error'};},async settle(){return{settled:true};},async release(){return true;}},
  judgeProviderConfig:{provider:'openai',apiKey:'openai-test-secret',model:'gpt-6.1-terra',inputMicroUsdPer1kTokens:1000,outputMicroUsdPer1kTokens:5000},
  providerErrorLogger:error=>errors.push(error),
  fetchImpl:async()=>new Response(JSON.stringify({error:{type:'invalid_request_error',code:'unsupported_parameter',param:'temperature',message:'secret-value-must-not-be-logged'}}),{status:400})
 });
 await planner.judgeBatch([{id:'intent',interestA:'AI research',interestB:'',candidates:[{url:'https://example.test/research',primarySourceText:'This source describes AI research work.'}]}]);
 assert.deepEqual(errors,[{provider:'openai',status:400,code:'unsupported_parameter',param:'temperature',type:'invalid_request_error'}]);
 assert.equal(JSON.stringify(errors).includes('secret-value-must-not-be-logged'),false);
});

test('judge decision callback captures fixed outcomes for accepted and rejected source candidates',async()=>{
 const decisions=[],rejectedText='A GitHub issue proposes a feature unrelated to the stated topic.',acceptedText='The report describes a battery storage pilot for grid balancing.';
 const planner=createBridgeDiscovery({apiKey:'planner-test',provider:'grok',maxCallsPerRun:1,
  budgetStore:{async reserve(){return{id:'decision-capture'};},async settle(){return{settled:true};},async release(){return true;}},
  judgeProviderConfig:{provider:'openai',apiKey:'judge-test',model:'gpt-test',inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200,maxOutputTokens:128},
  fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[
   {id:'0',relevant:false,score:.12,reason:'The source does not establish the stated topic.',evidenceQuote:''},
   {id:'1',relevant:true,score:.91,reason:'The source directly connects the pilot with grid balancing.',evidenceQuote:'battery storage pilot for grid balancing'}
  ]})}}],usage:{prompt_tokens:100,completion_tokens:40}}),{status:200})
 });
 const accepted=await planner.judgeBatch([{id:'group',interestA:'battery storage',interestB:'',candidates:[
  {url:'https://github.com/example/project/issues/7',primarySourceText:rejectedText},
  {url:'https://example.test/report',primarySourceText:acceptedText}
 ]}],{onDecision:decision=>decisions.push(decision)});
 assert.equal(accepted.length,1);
 assert.deepEqual(decisions,[
  {sourceUrl:'https://github.com/example/project/issues/7',sourceTextHash:hashPrimarySourceText(rejectedText),relevant:false,score:.12,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected'},
  {sourceUrl:'https://example.test/report',sourceTextHash:hashPrimarySourceText(acceptedText),relevant:true,score:.91,quoteMatchesSource:true,accepted:true,reasonCode:'accepted'}
 ]);
 assert.equal(Object.hasOwn(decisions[0],'reason'),false,'run-level diagnostics retain a fixed reason code, not model text');
});

test('judge diagnostics mark quote matching unknown when no independent quote check applies',async()=>{
 const runDecisions=[],loggedDecisions=[];
 const planner=createBridgeDiscovery({apiKey:'planner-test',provider:'grok',model:'grok-test-model',maxCallsPerRun:1,maxOutputTokens:128,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200,estimatedCallUnits:100,
  budgetStore:{async reserve(){return{id:'same-provider-decision'};},async settle(){return{settled:true};},async release(){return true;}},
  decisionLogger:decision=>loggedDecisions.push(decision),
  fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:true,score:.9,reason:'The source directly supports the interest.'}]})}}],usage:{prompt_tokens:100,completion_tokens:40}}),{status:200})
 });
 const accepted=await planner.judgeBatch([{id:'one',interestA:'AI research',interestB:'',candidates:[{url:'https://example.test/research',primarySourceText:'This source describes AI research.'}]}],{onDecision:decision=>runDecisions.push(decision)});
 assert.equal(accepted.length,1);
 assert.equal(runDecisions[0].quoteMatchesSource,null);
 assert.equal(loggedDecisions[0].quoteMatchesSource,null);
});

test('decision logger receives fixed outcome codes instead of free-form judge explanations',async()=>{
 const decisions=[],sourceText='A voice AI assistant helps developers with coding and research.';
 const planner=createBridgeDiscovery({
  apiKey:'planner-test',baseUrl:'https://api.x.ai/v1',model:'grok-4.7',provider:'grok',
  judgeProviderConfig:{provider:'openai',apiKey:'judge-test',model:'gpt-6.1-terra',inputMicroUsdPer1kTokens:1000,outputMicroUsdPer1kTokens:5000,maxOutputTokens:256},
  maxOutputTokens:256,maxCallsPerRun:1,decisionLogger:decision=>decisions.push(decision),
  fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:false,score:.45,reason:'The text supports coding but does not establish the requested research use.',evidenceQuote:''}]})}}],usage:{prompt_tokens:300,completion_tokens:60}}),{status:200})
 });
 const rows=await planner.judgeBatch([{id:'intention-1',interestA:'AI assistants for research and coding',interestB:'',bridge:'ignored by the independent judge',candidates:[{url:'https://heyatom.ai/',title:'Show HN: HeyAtom',primarySourceText:sourceText}]}],{userId:'test-owner'});
 assert.equal(rows.length,0);
 assert.deepEqual(decisions,[{sourceUrl:'https://heyatom.ai/',sourceTextHash:hashPrimarySourceText(sourceText),relevant:false,score:.45,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected'}]);
 assert.equal(Object.hasOwn(decisions[0],'reason'),false);
 assert.equal(JSON.stringify(decisions).includes('coding but does not establish'),false);
 assert.equal(planner.getStats().judgeCandidatesAccepted,0);
});

test('separate OpenAI judge fails closed when configuration is missing instead of asking Grok to judge',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'grok-test-secret',provider:'grok',judgeProviderConfig:{provider:'openai'},fetchImpl:async()=>{calls++;throw Error('must not call either provider');}});
 const rows=await planner.judgeBatch([{id:'p',interestA:'photography',interestB:'cycling',bridge:'planned bridge',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',primarySourceText:'Photography coverage appears at cycling races.',url:'https://example.test/race'}]}]);
 assert.equal(calls,0);
 assert.equal(rows.length,1);
 assert.equal(rows[0].bridgeMode,'lexical_fallback');
 assert.ok(planner.getStats().judgeFallbackReasons.includes('openai_judge_configuration_incomplete'));
});

test('single-candidate judge uses the separate OpenAI policy and fails closed too',async()=>{
 let calls=0;
 const planner=createBridgeDiscovery({apiKey:'grok-test-secret',provider:'grok',judgeProviderConfig:{provider:'openai'},fetchImpl:async()=>{calls++;throw Error('must not call Grok');}});
 const rows=await planner.judge({interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',primarySourceText:'Photography coverage appears at cycling races.'}]});
 assert.equal(calls,0);
 assert.equal(rows[0].bridgeMode,'lexical_fallback');
 assert.ok(planner.getStats().judgeFallbackReasons.includes('openai_judge_configuration_incomplete'));
});

test('separate OpenAI judge requires explicit per-token rates',async()=>{
 let fetchCalls=0;
 const planner=createBridgeDiscovery({apiKey:'grok-test',provider:'grok',budgetStore:{async reserve(){return{id:'r'};},async settle(){return{settled:true};},async release(){}},judgeProviderConfig:{provider:'openai',apiKey:'openai-test',model:'gpt-test'},fetchImpl:async()=>{fetchCalls++;throw Error('must not call without dedicated rates');}});
 const rows=await planner.judgeBatch([{id:'p',interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',primarySourceText:'Photography coverage appears at cycling races.',url:'https://example.test/race'}]}]);
 assert.equal(fetchCalls,0);
 assert.equal(rows[0].bridgeMode,'lexical_fallback');
 assert.ok(planner.getStats().judgeFallbackReasons.includes('openai_judge_configuration_incomplete'));
});

test('title-only Pantsyr candidate is dropped before OpenAI and cannot pass as verified',async()=>{
 let fetchCalls=0,reservations=0;
 const planner=createBridgeDiscovery({apiKey:'grok-test',provider:'grok',budgetStore:{async reserve(){reservations++;return{id:'r'};},async settle(){return{settled:true};},async release(){}},judgeProviderConfig:{provider:'openai',apiKey:'openai-test',model:'gpt-test',estimatedCallUnits:1000,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200},fetchImpl:async()=>{fetchCalls++;throw Error('title-only candidate must not be sent');}});
 const rows=await planner.judgeBatch([{id:'p',interestA:'Pantsyr development',interestB:'air defense software',candidates:[{title:'Pantsyr developers add air defense software',snippet:'Pantsyr developers add air defense software',body:'Pantsyr developers add air defense software',provider:'hackernews',url:'https://news.ycombinator.com/item?id=999'}]}]);
 assert.deepEqual(rows,[]);
 assert.equal(fetchCalls,0);
 assert.equal(reservations,0);
 assert.equal(planner.getStats().judgeCandidatesMissingPrimaryText,1);
});

test('single-provider judge also refuses title and snippet when primary source text is missing',async()=>{
 let fetchCalls=0;
 const planner=createBridgeDiscovery({apiKey:'openai-test',provider:'openai',fetchImpl:async()=>{fetchCalls++;throw Error('must not judge title-only evidence');}});
 const rows=await planner.judge({interestA:'Pantsyr development',interestB:'air defense software',candidates:[{title:'Pantsyr developers add air defense software',snippet:'Pantsyr developers add air defense software',body:'Pantsyr developers add air defense software'}]});
 assert.deepEqual(rows,[]);assert.equal(fetchCalls,0);assert.equal(planner.getStats().judgeCandidatesMissingPrimaryText,1);
});

test('separate OpenAI judge rejects an evidence quote not copied from the supplied source',async()=>{
 const planner=createBridgeDiscovery({apiKey:'grok-test-secret',provider:'grok',budgetStore:{async reserve(){return{id:'r'};},async settle(){return{settled:true};},async release(){}},judgeProviderConfig:{provider:'openai',apiKey:'openai-test-secret',model:'gpt-test',estimatedCallUnits:1000,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200},fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:true,score:.99,reason:'The source has a useful relationship between both topics.',evidenceQuote:'fabricated evidence absent from source'}]})}}]}),{status:200})});
 const rows=await planner.judgeBatch([{id:'p',interestA:'energy storage',interestB:'commercial opportunities',candidates:[{title:'Battery pilot',snippet:'A source excerpt with no matching quote.',primarySourceText:'The article describes a battery pilot.',url:'https://example.test/pilot'}]}]);
 assert.deepEqual(rows,[]);
 assert.equal(planner.getStats().judgeProviderSuccess,1);
 assert.equal(planner.getStats().judgeCandidatesAccepted,0);
});

test('separate OpenAI judge fails closed when the quote appears only inside the reason',async()=>{
 const quote='every single developer is being asked to update dependencies';
 const planner=createBridgeDiscovery({apiKey:'grok-test-secret',provider:'grok',budgetStore:{async reserve(){return{id:'r'};},async settle(){return{settled:true};},async release(){}},judgeProviderConfig:{provider:'openai',apiKey:'openai-test-secret',model:'gpt-5.4-mini',reasoningEffort:'none',estimatedCallUnits:1000,inputMicroUsdPer1kTokens:750,outputMicroUsdPer1kTokens:4500},fetchImpl:async(url,init)=>{
  const request=JSON.parse(init.body);assert.match(request.messages[0].content,/evidenceQuote:string/);assert.match(request.messages[1].content,/never only inside reason/);
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:true,score:.84,reason:'Direct link. evidenceQuote: "'+quote+'"'}]})}}],usage:{prompt_tokens:20,completion_tokens:20}}),{status:200});
 }});
 const rows=await planner.judgeBatch([{id:'p',interestA:'developer tools',interestB:'dependency security monitoring',candidates:[{title:'Helpful security tool for developers',snippet:quote,primarySourceText:quote,url:'https://news.ycombinator.com/item?id=50808548'}]}]);
 assert.deepEqual(rows,[]);
 assert.equal(planner.getStats().judgeProviderSuccess,1);
 assert.equal(planner.getStats().judgeCandidatesAccepted,0);
});

test('OpenAI judge accepts at most one response for each submitted source ID',async()=>{
 const source='Local developers share an open source security scanner that checks dependency updates.';
 const result={id:'0',relevant:true,score:0.94,reason:'The source identifies a scanner for developers and security checks.',evidenceQuote:'security scanner that checks dependency updates'};
 const planner=createBridgeDiscovery({apiKey:'grok-test',provider:'grok',maxCallsPerRun:1,budgetStore:{async reserve(){return{id:'r'};},async settle(){return{settled:true};},async release(){}},judgeProviderConfig:{provider:'openai',apiKey:'openai-test',model:'gpt-5.4-mini',reasoningEffort:'none',estimatedCallUnits:1000,inputMicroUsdPer1kTokens:750,outputMicroUsdPer1kTokens:4500},fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[result,result]})}}],usage:{prompt_tokens:200,completion_tokens:80}}),{status:200})});
 const rows=await planner.judgeBatch([{id:'p',interestA:'developer tools',interestB:'security tools',candidates:[{title:'Open source security scanner',snippet:source,primarySourceText:source,url:'https://example.test/scanner',provider:'test'}]}]);
 assert.equal(rows.length,1);
 assert.equal(rows[0].bridgeEvidenceQuote,result.evidenceQuote);
 assert.equal(planner.getStats().judgeCandidatesSubmitted,1);
 assert.equal(planner.getStats().judgeCandidatesAccepted,1);
});

test('a started paid evaluator request settles its conservative reservation on transport failure',async()=>{
 const ledger=[];let requestBytes=0;
 const budgetStore={async reserve(args){ledger.push(['reserve',args]);return{id:'reservation'};},async settle(_reservation,usage){ledger.push(['settle',usage.actualUnits]);return{settled:true};},async release(){ledger.push(['release']);}};
 const planner=createBridgeDiscovery({
  apiKey:'grok-test-secret',provider:'grok',budgetStore,
  judgeProviderConfig:{provider:'openai',apiKey:'openai-test-secret',model:'gpt-test',estimatedCallUnits:3200,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200},
  fetchImpl:async(_url,init)=>{requestBytes=Buffer.byteLength(init.body,'utf8');throw Error('openai_connection_reset');}
 });
 const rows=await planner.judgeBatch([{id:'p',interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',primarySourceText:'Photography coverage appears at cycling races.',url:'https://example.test/race'}]}]);
 assert.equal(rows[0].bridgeMode,'lexical_fallback');
 assert.equal(ledger[0][0],'reserve');assert.equal(ledger[0][1].provider,'openai');
 assert.deepEqual(ledger[1],['settle',ledger[0][1].estimatedUnits]);
 assert.equal(ledger[1][1],Math.ceil((requestBytes*100+4096*200)/1000),'settles the full bounded request cost when usage is unavailable');
 assert.deepEqual(planner.getStats().providerSpendMicroUsdByName,{openai:ledger[1][1]});
 assert.deepEqual(planner.getStats().providerEstimatedSpendMicroUsdByName,{openai:ledger[1][1]});
 assert.deepEqual(planner.getStats().providerConfirmedSpendMicroUsdByName,{});
});

test('OpenAI judge never sends its credential to a non-loopback HTTP endpoint',async()=>{
 let fetchCalls=0,reservations=0;
 const planner=createBridgeDiscovery({apiKey:'planner-fixture',provider:'grok',budgetStore:{async reserve(){reservations++;return{id:'r'};},async settle(){return{settled:true};},async release(){}},judgeProviderConfig:{provider:'openai',apiKey:'openai-test-secret',baseUrl:'http://attacker.example/v1',model:'gpt-test',estimatedCallUnits:1000,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200},fetchImpl:async()=>{fetchCalls++;throw Error('must not send credentials');}});
 const rows=await planner.judgeBatch([{id:'p',interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',primarySourceText:'Photography coverage appears at cycling races.',url:'https://example.test/race'}]}]);
 assert.equal(rows[0].bridgeMode,'lexical_fallback');
 assert.equal(fetchCalls,0);
 assert.equal(reservations,0);
 assert.ok(planner.getStats().judgeFallbackReasons.some(reason=>reason.includes('ai_base_url_insecure_http')));
});

test('OpenAI rate limit cools down only OpenAI while Grok planning can continue',async()=>{
 const calls=[];
 const planner=createBridgeDiscovery({
  apiKey:'grok-test',baseUrl:'https://api.x.ai/v1',provider:'grok',model:'grok-test',maxCallsPerRun:3,
  judgeProviderConfig:{provider:'openai',apiKey:'openai-test',model:'gpt-test',estimatedCallUnits:1000,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200},
  budgetStore:{async reserve(){return{id:'r'};},async settle(){return{settled:true};},async release(){}},
  fetchImpl:async(url,init)=>{
   const isGrok=String(url).includes('x.ai'),body=JSON.parse(init.body);calls.push(isGrok?'grok':'openai');
   if(!isGrok)return new Response('ignored response body',{status:429,headers:{'retry-after':'300'}});
   const pairId=JSON.parse(body.messages[1].content).pairs[0].id;
   return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({plans:[{id:pairId,queries:['battery storage research'],bridge:'planned'}]})}}]}),{status:200});
  }
 });
 await planner.generatePlans([{id:'p',interestA:'energy storage',interestB:'commercial opportunities'}]);
 const judged=await planner.judgeBatch([{id:'p',interestA:'photography',interestB:'cycling',candidates:[{title:'Photography at cycling races',snippet:'Event coverage',primarySourceText:'Photography coverage appears at cycling races.',url:'https://example.test/race'}]}]);
 const later=await planner.generatePlans([{id:'p2',interestA:'battery storage',interestB:'grid balancing'}]);
 assert.deepEqual(calls,['grok','openai','grok']);
 assert.equal(judged[0].bridgeMode,'lexical_fallback');
 assert.equal(later[0].mode,'grok',JSON.stringify({later,stats:planner.getStats(),calls}));
 assert.ok(planner.getStats().judgeFallbackReasons.some(reason=>/openai_http_429/.test(reason)));
});

function memoryJudgeRejectionCache(){
 const entries=new Set(),calls={reads:0,writes:0,lookups:[],stores:[]};
 const key=({userId,fingerprint})=>String(userId)+'\0'+fingerprint;
 return{calls,async hasRejected(input){calls.reads++;calls.lookups.push({...input});return entries.has(key(input));},async recordRejected(input){calls.writes++;calls.stores.push({...input});entries.add(key(input));return true;}};
}
function openAiRejectionResponse(body){
 const request=JSON.parse(body),payload=JSON.parse(request.messages.at(-1).content);
 return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:payload.candidates.map(candidate=>({id:candidate.id,relevant:false,score:.18,reason:'The source does not directly support both supplied interests.',evidenceQuote:''}))})}}],usage:{prompt_tokens:200,completion_tokens:40}}),{status:200});
}
function openAiRejectionGroup({id='group-a',candidate={},interestA='small business automation',interestB='founder operations',location='Berlin, Germany'}={}){
 return{id,interestA,interestB,location,bridge:'ignored by judge',candidates:[{url:'https://WWW.example.test/reports/ai?utm_source=feed#top',primarySourceText:'The <b>startup</b> uses AI automation for support and reduces manual work.',provider:'github',publishedAt:'2026-12-09T00:00:00.000Z',...candidate}]};
}
function openAiRejectionEngine({cache,fetchImpl,budgetStore,model='gpt-5.4-mini',provider='openai',baseUrl,policyVersion,maxOutputTokens=4096}={}){
 return createBridgeDiscovery({apiKey:'planner-fixture',provider:'grok',judgeProviderConfig:{provider,apiKey:'judge-fixture',model,...(baseUrl?{baseUrl}:{}),maxOutputTokens,estimatedCallUnits:1000,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200},judgeRejectionCache:cache,judgePolicyVersion:policyVersion,maxCallsPerRun:8,fetchImpl:fetchImpl??fetch,budgetStore:budgetStore??testBudgetStore});
}

test('tenant-scoped OpenAI rejection cache skips an exact normalized evaluation repeat only',async()=>{
 const cache=memoryJudgeRejectionCache(),reservations=[],outbound=[];let fetchCalls=0;
 const budgetStore={async reserve(args){reservations.push(args);return{id:'reservation-'+reservations.length};},async settle(){return{settled:true};},async release(){return true;}};
 const fetchImpl=async(url,init)=>{fetchCalls++;outbound.push({endpoint:String(url),body:JSON.parse(init.body)});return openAiRejectionResponse(init.body);};
 const evaluate=async({userId='tenant-a',group=openAiRejectionGroup(),model,provider='openai',baseUrl,policyVersion,maxOutputTokens}={})=>openAiRejectionEngine({cache,fetchImpl,budgetStore,model,provider,baseUrl,policyVersion,maxOutputTokens}).judgeBatch([group],{userId});
 const first=openAiRejectionEngine({cache,fetchImpl,budgetStore});
 assert.deepEqual(await first.judgeBatch([openAiRejectionGroup()],{userId:'tenant-a'}),[]);
 assert.equal(fetchCalls,1,JSON.stringify(first.getStats()));
 assert.equal(JSON.parse(outbound[0].body.messages.at(-1).content).candidates[0].url,'https://WWW.example.test/reports/ai?utm_source=feed#top');
 assert.equal(cache.calls.reads,1);
 assert.equal(cache.calls.writes,1);
 const equivalent=openAiRejectionGroup({id:'different-group-id',candidate:{primarySourceText:'The startup uses AI automation for support and reduces manual work.',title:'Different display title'}});
 assert.deepEqual(await evaluate({group:equivalent}),[]);
 assert.equal(fetchCalls,1,'the exact request URL, normalized source text and stable judge context reuse the same tenant cache entry; group/index ids are excluded');
 assert.equal(cache.calls.lookups[0].fingerprint,cache.calls.lookups[1].fingerprint,'an identical compact judge payload produces the exact same cache fingerprint');
 assert.equal(reservations.length,1,'a cache hit skips the OpenAI budget reservation and request');
 const changed=[
  {userId:'tenant-b'},
  {group:openAiRejectionGroup({candidate:{primarySourceText:'The startup now automates warehouse operations with AI.'}})},
  {group:openAiRejectionGroup({interestA:'retail inventory automation'})},
  {group:openAiRejectionGroup({location:'Paris, France'})},
  {group:openAiRejectionGroup({candidate:{url:'https://example.test/reports/ai'}})},
  {group:openAiRejectionGroup({candidate:{provider:'hackernews'}})},
  {group:openAiRejectionGroup({candidate:{publishedAt:'2026-12-10T00:00:00.000Z'}})},
  {model:'gpt-5.4'},
  {baseUrl:'https://judge-proxy.example/v1'},
  {maxOutputTokens:2048},
  {policyVersion:'nexus-openai-bridge-relevance-v2'},
  {provider:'grok'}
 ];
 for(const variant of changed){const before=fetchCalls;await evaluate(variant);assert.equal(fetchCalls,before+1,'changed tenant, source, exact request URL, judge context, model, endpoint, provider or policy must not be suppressed');if(variant.group?.candidates?.[0]?.url)assert.equal(JSON.parse(outbound.at(-1).body.messages.at(-1).content).candidates[0].url,variant.group.candidates[0].url);if(variant.baseUrl)assert.equal(outbound.at(-1).endpoint,'https://judge-proxy.example/v1/chat/completions');}
 const lookups=cache.calls.lookups,baselineFingerprint=lookups[0].fingerprint;
 assert.equal(lookups[2].userId,'tenant-b');
 assert.equal(lookups[2].fingerprint,baselineFingerprint,'tenant isolation is carried by the tenant scope, while the exact evaluation fingerprint stays equal');
 assert.notEqual(lookups[4].fingerprint,baselineFingerprint,'a changed intent changes the evaluation fingerprint');
 assert.notEqual(lookups[9].fingerprint,baselineFingerprint,'a changed model changes the evaluation fingerprint');
 assert.notEqual(lookups[10].fingerprint,baselineFingerprint,'a changed evaluator endpoint changes the evaluation fingerprint');
 assert.notEqual(lookups[12].fingerprint,baselineFingerprint,'a changed policy version changes the evaluation fingerprint');
 assert.equal(fetchCalls,1+changed.length);
 assert.equal(reservations.length,fetchCalls);
 assert.equal(cache.calls.writes,changed.length,'each changed OpenAI evaluation is stored, while a non-OpenAI provider is never cached');
});

test('OpenAI rejection cache does not store missing or invalid decisions, API errors, cooldowns or budget denials',async()=>{
 const group=openAiRejectionGroup(),missingCache=memoryJudgeRejectionCache();let missingCalls=0;
 const missing=()=>openAiRejectionEngine({cache:missingCache,fetchImpl:async()=>{missingCalls++;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[]})}}],usage:{prompt_tokens:100,completion_tokens:20}}),{status:200});}});
 await missing().judgeBatch([group],{userId:'tenant-a'});
 await missing().judgeBatch([group],{userId:'tenant-a'});
 assert.equal(missingCalls,2);
 assert.equal(missingCache.calls.writes,0);

 const invalidCache=memoryJudgeRejectionCache();let invalidCalls=0;
 const invalid=()=>openAiRejectionEngine({cache:invalidCache,fetchImpl:async()=>{invalidCalls++;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:false,score:'low',reason:'invalid score type'}]})}}]}),{status:200});}});
 await invalid().judgeBatch([group],{userId:'tenant-a'});
 await invalid().judgeBatch([group],{userId:'tenant-a'});
 assert.equal(invalidCalls,2);
 assert.equal(invalidCache.calls.writes,0);

 const apiErrorCache=memoryJudgeRejectionCache();let apiErrorCalls=0;
 const apiError=openAiRejectionEngine({cache:apiErrorCache,fetchImpl:async()=>{apiErrorCalls++;return new Response('unavailable',{status:503});}});
 await apiError.judgeBatch([group],{userId:'tenant-a'});
 assert.equal(apiErrorCalls,1);
 assert.equal(apiErrorCache.calls.writes,0);

 const cooldownCache=memoryJudgeRejectionCache();let cooldownCalls=0;
 const cooldown=openAiRejectionEngine({cache:cooldownCache,fetchImpl:async()=>{cooldownCalls++;return new Response('rate limited',{status:429,headers:{'retry-after':'300'}});}});
 await cooldown.judgeBatch([group],{userId:'tenant-a'});
 await cooldown.judgeBatch([group],{userId:'tenant-a'});
 assert.equal(cooldownCalls,1);
 assert.equal(cooldownCache.calls.writes,0);

 const deniedCache=memoryJudgeRejectionCache();let deniedCalls=0;
 const denied=openAiRejectionEngine({cache:deniedCache,budgetStore:{async reserve(){return null;},async settle(){throw Error('unexpected');},async release(){}},fetchImpl:async()=>{deniedCalls++;throw Error('budget denial must not call OpenAI');}});
 await denied.judgeBatch([group],{userId:'tenant-a'});
 assert.equal(deniedCalls,0);
 assert.equal(deniedCache.calls.writes,0);
});

test('OpenAI rejection cache lookup errors fail closed before budget reservation or provider request',async()=>{
 let fetchCalls=0,reservations=0;
 const planner=openAiRejectionEngine({cache:{async hasRejected(){throw Error('cache unavailable');},async recordRejected(){throw Error('unexpected cache write');}},budgetStore:{async reserve(){reservations++;return{id:'unexpected'};},async settle(){return{settled:true};},async release(){}},fetchImpl:async()=>{fetchCalls++;throw Error('provider request must not start');}});
 const rows=await planner.judgeBatch([openAiRejectionGroup()],{userId:'tenant-a'});
 assert.equal(fetchCalls,0);
 assert.equal(reservations,0);
 assert.equal(planner.getStats().judgeRejectionCacheErrors,1);
 assert.ok(planner.getStats().judgeFallbackReasons.includes('openai_judge_rejection_cache_unavailable'));
 assert.ok(rows.every(row=>row.bridgeMode==='lexical_fallback'));
});
