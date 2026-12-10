import test from 'node:test';
import assert from 'node:assert/strict';
import {createProviderRuntime} from './provider-runtime.mjs';
function control({mode='free',search=[],ai=[]}={}){return {list:async()=>({mode}),getEnabledAdapters:async capability=>capability==='web_search'?search:capability==='agentic_search'?[]:ai};}
test('free mode uses only free providers and deterministic intelligence',async()=>{let freeCalls=0,paidCalls=0;const runtime=createProviderRuntime({controlPlane:control({search:[{id:'brave',costClass:'paid',adapter:{search:async()=>{paidCalls++;return[];}}}]}),freeProviders:[{name:'rss',costClass:'free',search:async()=>{freeCalls++;return[];}}]});const result=await runtime.discover({query:'community pottery workshop'});assert.ok(freeCalls>0);assert.equal(paidCalls,0);assert.equal(result.diagnostics.providerMode,'free');});
test('hybrid mode includes enabled paid search only with a budget store',async()=>{let paidCalls=0;const adapter={search:async()=>{paidCalls++;return[];}};const controlPlane=control({mode:'hybrid',search:[{id:'brave',costClass:'paid_or_quota',adapter}]});const withoutBudget=createProviderRuntime({controlPlane});await withoutBudget.discover({query:'community pottery workshop'});assert.equal(paidCalls,0);const withBudget=createProviderRuntime({controlPlane,budgetStore:{reserve:async()=>({id:'r'}),settle:async()=>{},release:async()=>{}},searchCostUnits:{brave:10}});await withBudget.discover({query:'community pottery workshop'});assert.ok(paidCalls>0);});
test('paid AI is never selected without budget reservation support',async()=>{let paidAiCalls=0;const ai={provider:'paid-test',understandQuery:async()=>{paidAiCalls++;throw Error('must not run');},rerankCandidates:async()=>({ranked:[]})};const runtime=createProviderRuntime({controlPlane:control({mode:'hybrid',ai:[{id:'openai',costClass:'paid',adapter:ai}]})});await runtime.discover({query:'community pottery workshop'});assert.equal(paidAiCalls,0);});
test('paid search reserves budget before making an upstream call',async()=>{let calls=0;const runtime=createProviderRuntime({controlPlane:control({mode:'hybrid',search:[{id:'brave',costClass:'paid',adapter:{search:async()=>{calls++;return[];}}}]}),budgetStore:{reserve:async()=>null,settle:async()=>{},release:async()=>{}},searchCostUnits:{brave:10}});await runtime.discover({query:'community pottery workshop'});assert.equal(calls,0);});

test('investor comparison runs free and hybrid passes for the same query',async()=>{const free={name:'gdelt',costClass:'free',search:async()=>[{title:'Cycling club meetup',url:'https://example.org/free',description:'Cycling community event'}]},paid={search:async()=>[{title:'Cycling club event',url:'https://example.org/paid',description:'Local cycling community'}]},cp={list:async()=>({mode:'free'}),getEnabledAdapters:async cap=>cap==='web_search'?[{id:'brave',costClass:'paid',adapter:paid}]:[]},budgetStore={reserve:async()=>({id:'r'}),settle:async()=>{},release:async()=>{}},runtime=createProviderRuntime({controlPlane:cp,freeProviders:[free],budgetStore,searchCostUnits:{brave:12}});const result=await runtime.compare({query:'cycling club event',userId:'operator-1'});assert.equal(result.baseline.diagnostics.providerMode,'free');assert.equal(result.enhanced.diagnostics.providerMode,'hybrid');assert.equal(result.comparison.qualityJudgment,'not_measured_requires_labeled_relevance_review');});

test('default free stack retrieves a GDELT result without any API key',async()=>{const {createProviderControlPlane}=await import('./provider-control-plane.mjs');const {createGdeltProvider}=await import('./gdelt-provider.mjs');const store={get:async()=>({mode:'free',providers:{}}),set:async()=>{}};const gdelt=createGdeltProvider({minIntervalMs:0,fetchImpl:async()=>({ok:true,status:200,headers:{get:()=> 'application/json'},json:async()=>({articles:[{title:'Cycling club meetup in Da Lat',url:'https://example.org/dalat-ride',domain:'example.org',seendate:'20261205120000'}]})})});const cp=createProviderControlPlane({env:{},configStore:store,adapters:{gdelt}});const runtime=createProviderRuntime({controlPlane:cp});const result=await runtime.discover({query:'cycling club meetup Da Lat'});assert.ok(result.diagnostics.enabledProviders.includes('gdelt'));assert.ok(result.results.some(x=>x.canonicalUrl==='https://example.org/dalat-ride'));});

test('search persists canonical observations to the authenticated user knowledge store',async()=>{let saved;const knowledgeStore={saveObservations:async(userId,observations)=>(saved={userId,observations},{observations:observations.length,entities:0,relationships:0})};const cp=control({search:[]});const runtime=createProviderRuntime({controlPlane:cp,freeProviders:[{name:'fixture',costClass:'free',search:async()=>[{title:'Cycling club meetup',description:'Weekly community ride',url:'https://example.org/ride'}]}],knowledgeStore});const result=await runtime.discover({query:'cycling club meetup',userId:'account-7'});assert.equal(saved.userId,'account-7');assert.equal(saved.observations.length,result.results.length);assert.equal(result.diagnostics.knowledgePersistence.status,'saved');assert.equal(result.diagnostics.knowledgePersistence.observations,result.results.length);});
test('knowledge persistence failure does not erase usable search results',async()=>{const runtime=createProviderRuntime({controlPlane:control(),freeProviders:[{name:'fixture',costClass:'free',search:async()=>[{title:'Cycling club meetup',url:'https://example.org/ride'}]}],knowledgeStore:{saveObservations:async()=>{throw Error('database unavailable');}}});const result=await runtime.discover({query:'cycling club meetup'});assert.equal(result.results.length,1);assert.equal(result.diagnostics.knowledgePersistence.status,'failed');});

test('knowledge extractor is not called unless explicitly free or budgeted',async()=>{let calls=0,saved;const source={name:'fixture',costClass:'free',search:async()=>[{title:'Acme partners with Beta Systems',url:'https://example.org/ab'}]};const extractor={extract:async()=>{calls++;return{entities:[],relationships:[]};}};const store={persistGraph:async(u,g)=>(saved=g,{observations:g.observations.length,entities:g.entities.length,relationships:g.relationships.length})};const runtime=createProviderRuntime({controlPlane:control(),freeProviders:[source],knowledgeStore:store,knowledgeExtractor:extractor});const result=await runtime.discover({query:'Acme Beta partnership'});assert.equal(calls,0);assert.equal(result.diagnostics.knowledgePersistence.extractionStatus,'skipped_budget_unavailable');assert.equal(saved.observations.length,1);});
test('metered knowledge extraction reserves and settles its budget before persistence',async()=>{let calls=0,reserved=0,settled=0;const source={name:'fixture',costClass:'free',search:async()=>[{title:'Acme partners with Beta Systems',url:'https://example.org/ab'}]};const extractor={costClass:'paid',extract:async()=>{calls++;return{entities:[],relationships:[]};}};const budgetStore={reserve:async()=>{reserved++;return{id:'extract-1'};},settle:async()=>{settled++;},release:async()=>{}};const knowledgeStore={persistGraph:async(u,g)=>({observations:g.observations.length,entities:g.entities.length,relationships:g.relationships.length})};const runtime=createProviderRuntime({controlPlane:control(),freeProviders:[source],knowledgeStore,knowledgeExtractor:extractor,knowledgeExtractionCostUnits:17,budgetStore});const result=await runtime.discover({query:'Acme Beta partnership'});assert.equal(calls,1);assert.equal(reserved,1);assert.equal(settled,1);assert.equal(result.diagnostics.knowledgePersistence.extractionStatus,'validated');});

test('does not release a paid search reservation when settlement fails after vendor success',async()=>{let calls=0,releases=0;const paid={search:async()=>{calls++;return[];}},budgetStore={reserve:async()=>({id:'r'}),settle:async()=>{throw Error('ledger unavailable');},release:async()=>{releases++;}};const runtime=createProviderRuntime({controlPlane:control({mode:'hybrid',search:[{id:'brave',costClass:'paid',adapter:paid}]}),budgetStore,searchCostUnits:{brave:10}});await runtime.discover({query:'cycling club'});assert.equal(calls,1);assert.equal(releases,0);});
test('does not release a knowledge extraction reservation after successful extraction if settlement fails',async()=>{let calls=0,releases=0,saved;const source={name:'fixture',costClass:'free',search:async()=>[{title:'Acme partners with Beta Systems',url:'https://example.org/ab'}]},extractor={costClass:'paid',extract:async()=>{calls++;return{entities:[],relationships:[]};}},budgetStore={reserve:async()=>({id:'r'}),settle:async()=>{throw Error('ledger unavailable');},release:async()=>{releases++;}},knowledgeStore={persistGraph:async(u,g)=>(saved=g,{observations:g.observations.length,entities:0,relationships:0})};const runtime=createProviderRuntime({controlPlane:control(),freeProviders:[source],knowledgeStore,knowledgeExtractor:extractor,knowledgeExtractionCostUnits:10,budgetStore});const result=await runtime.discover({query:'Acme partners with Beta Systems'});assert.equal(calls,1);assert.equal(releases,0);assert.equal(saved.observations.length,1);assert.equal(result.diagnostics.knowledgePersistence.extractionStatus,'rejected');});

test('internal bounded search can skip tenant knowledge persistence',async()=>{
 let persisted=0;
 const runtime=createProviderRuntime({
  controlPlane:control(),
  freeProviders:[{name:'gdelt',costClass:'free',search:async()=>[{title:'Cycling club community event',body:'Group rides',url:'https://example.test/cycling'}]}],
  knowledgeStore:{persistGraph:async()=>{persisted++;return{saved:1};}}
 });
 await runtime.discover({query:'cycling club',persistKnowledge:false});
 assert.equal(persisted,0);
});

test('internal staging rejection-capture context reaches the existing ranker without changing persistence settings',async()=>{
 const runtime=createProviderRuntime({controlPlane:control(),freeProviders:[{name:'github',costClass:'free',search:async()=>[
  {provider:'github',title:'Unrelated report',body:'The source discusses unrelated community programs.',url:'https://example.test/rejected'}
 ]}]});
 const result=await runtime.discover({query:'battery storage',persistKnowledge:false,rankerRejectionCapture:{queryKind:'pair_primary',pairOffset:1,limit:4}});
 assert.equal(result.diagnostics.rankRejectionSamples.length,1);
 assert.deepEqual(result.diagnostics.rankRejectionSamples[0],{pairOffset:1,queryKind:'pair_primary',reasonCode:'score_insufficient_topic_evidence',query:'battery storage',matchedQuery:'battery storage',provider:'github',canonicalUrl:'https://example.test/rejected',score:0,anchorCoverage:0,titleCoverage:0,bodyCoverage:0,topicCoverage:0,title:'Unrelated report',body:'The source discusses unrelated community programs.'});
});

test('hybrid intent planning stays on Grok instead of using OpenAI as its substitute',async()=>{
 const reservations=[],settlements=[],releases=[],events=[];
 const free={understandQuery:async()=>{throw Error('free adapter should not be used');},rerankCandidates:async()=>({ranked:[]})};
 const openai={provider:'openai',estimateCostMicroUsd:()=>120,async understandQuery(){throw Object.assign(Error('preflight failed'),{code:'input_too_large',requestStarted:false});}};
 const intent={goal:'battery diagnostics',category:'technology',sourceScope:'all',location:null,dateFilter:'none',topicAnchors:['battery'],mustHave:[],mustNotHave:[],discoveryAngles:[],confidence:.6};
 const xai={provider:'xai',estimateCostMicroUsd:()=>100,costForUsage:()=>47,understandQuery:async()=>({data:intent,usage:{prompt_tokens:20,completion_tokens:8,total_tokens:28},cost:{actualMicroUsd:47,confirmed:true}}),rerankCandidates:async()=>({ranked:[]})};
 const controlPlane=control({mode:'hybrid',ai:[{id:'openai',costClass:'paid',adapter:openai},{id:'xai',costClass:'paid',adapter:xai}]});
 const budgetStore={reserve:async request=>{reservations.push(request);return{id:'r'+reservations.length};},settle:async(reservation,amount)=>settlements.push({reservation,amount}),release:async reservation=>releases.push(reservation)};
 const metricsStore={record:async event=>events.push(event)};
 const runtime=createProviderRuntime({controlPlane,budgetStore,metricsStore});
 const result=await runtime.discover({query:'battery diagnostics'});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(result.diagnostics.aiModel,'xai');assert.equal(reservations.length,1);assert.equal(releases.length,0);assert.equal(settlements.length,1);assert.equal(settlements[0].amount.actualUnits,47);
 assert.equal(events.length,1);assert.equal(events[0].provider,'xai');assert.equal(events[0].actualCostMicroUsd,47);assert.equal(events[0].actualCostConfirmed,true);
});

test('custom AI pricing cannot reduce the adapter cost reservation or settlement',async()=>{
 const intent={goal:'battery diagnostics',category:'technology',sourceScope:'all',location:null,dateFilter:'none',topicAnchors:['battery'],mustHave:[],mustNotHave:[],discoveryAngles:[],confidence:.7},requests=[],settlements=[];
 const xai={provider:'xai',estimateCostMicroUsd:()=>500,costForUsage:()=>120,async understandQuery(){return{data:intent,usage:{prompt_tokens:20,completion_tokens:8}};},async rerankCandidates(){return{ranked:[]};}};
 const runtime=createProviderRuntime({controlPlane:control({mode:'hybrid',ai:[{id:'xai',costClass:'paid',adapter:xai}]}),budgetStore:{reserve:async args=>(requests.push(args),{id:'r'}),settle:async(_reservation,args)=>settlements.push(args),release:async()=>{}},aiCostEstimator:()=>1});
 await runtime.discover({query:'battery diagnostics'});
 assert.equal(requests[0].provider,'xai');assert.equal(requests[0].estimatedUnits,500);
 assert.deepEqual(settlements,[{actualUnits:120}]);
});

test('hybrid runtime routes intent planning and reranking to separately ordered providers',async()=>{
 const calls=[],intent={goal:'battery diagnostics',category:'technology',sourceScope:'all',location:null,dateFilter:'none',topicAnchors:['battery','diagnostics'],mustHave:[],mustNotHave:[],discoveryAngles:[],confidence:.7};
 const makeAdapter=provider=>({provider,estimateCostMicroUsd:()=>50,costForUsage:()=>25,async understandQuery(){calls.push(provider+':understandQuery');if(provider!=='xai')throw Error('wrong intent provider');return{data:intent,usage:{prompt_tokens:10,completion_tokens:4,total_tokens:14},cost:{actualMicroUsd:25,confirmed:true}};},async rerankCandidates({candidates}){calls.push(provider+':rerankCandidates');if(provider!=='openai')throw Error('wrong ranking provider');return{ranked:candidates.map(candidate=>({id:candidate.id,relevance:.91,reason:'direct evidence'})),usage:{prompt_tokens:20,completion_tokens:5,total_tokens:25},cost:{actualMicroUsd:25,confirmed:true}};}});
 const openai=makeAdapter('openai'),xai=makeAdapter('xai'),controlPlane={list:async()=>({mode:'hybrid'}),getEnabledAdapters:async(_capability,operation)=>operation==='understandQuery'?[{id:'xai',costClass:'paid',adapter:xai},{id:'openai',costClass:'paid',adapter:openai}]:[{id:'openai',costClass:'paid',adapter:openai},{id:'xai',costClass:'paid',adapter:xai}]};
 const budgetStore={reserve:async()=>({id:'r'}),settle:async()=>{},release:async()=>{}};
 const runtime=createProviderRuntime({controlPlane,budgetStore,freeProviders:[{name:'fixture',costClass:'free',search:async()=>[{title:'Battery diagnostics for edge devices',body:'Battery diagnostics tools detect early component wear.',url:'https://example.test/battery'}]}]});
 const result=await runtime.discover({query:'battery diagnostics'});assert.deepEqual(calls,['xai:understandQuery','openai:rerankCandidates']);assert.equal(result.results.length,1);assert.equal(result.diagnostics.aiModel,'openai');
});


test('OSM context flows through the real control plane and runtime into personal discovery',async()=>{
 const {createProviderControlPlane}=await import('./provider-control-plane.mjs');
 const {createOsmProvider}=await import('./providers.mjs');
 const calls=[];
 const fetchImpl=async(url,init={})=>{
  const target=String(url);calls.push(target);
  if(target.startsWith('https://nominatim.openstreetmap.org/search')){
   return{ok:true,status:200,json:async()=>[{lat:'12.2388',lon:'109.1967',display_name:'Nha Trang, Khanh Hoa, Vietnam'}]};
  }
  if(target==='https://overpass-api.de/api/interpreter'){
   return{ok:true,status:200,json:async()=>({elements:[{type:'node',id:42,lat:12.24,lon:109.19,tags:{name:'Nha Trang Green Park',leisure:'park'}}]})};
  }
  throw Error('unexpected provider request: '+target);
 };
 const store={get:async()=>({mode:'free',providers:{gdelt:{enabled:false},github:{enabled:false},hackernews:{enabled:false}}}),set:async()=>{}};
 const osm=createOsmProvider({fetchImpl,minIntervalMs:0,userAgent:'NEXUS-test'});
 const controlPlane=createProviderControlPlane({env:{},fetchImpl,configStore:store,adapters:{osm}});
 const runtime=createProviderRuntime({controlPlane});
 const result=await runtime.discover({query:'park Nha Trang',profile:{interests:['park walking nature']}});
 assert.ok(calls.some(x=>x.startsWith('https://nominatim.openstreetmap.org/search')));
 assert.ok(calls.includes('https://overpass-api.de/api/interpreter'));
 assert.ok(result.diagnostics.enabledProviders.includes('osm'));
 assert.equal(result.diagnostics.geoContextRetrieved,1);
 assert.equal(result.diagnostics.geoContextMatched,1);
 assert.equal(result.results[0]?.provider,'osm');
 assert.match(result.results[0]?.title??'',/Nha Trang Green Park/);
});

test('default hybrid roles route candidate generation to Grok and source evaluation to OpenAI',async()=>{
 const {createProviderControlPlane}=await import('./provider-control-plane.mjs');
 const calls=[],quote='Battery diagnostics detect early component wear.',source={title:'Battery diagnostic tools reveal early component wear',body:quote+' The report includes measured battery performance.',url:'https://example.test/research/battery',provider:'research-journal',publishedAt:'2026-12-07'};
 const intent={goal:'track battery diagnostics',category:'technology',sourceScope:'all',location:null,dateFilter:'none',topicAnchors:['battery','diagnostics'],mustHave:[],mustNotHave:[],discoveryAngles:[],confidence:.8};
 const usage={prompt_tokens:20,completion_tokens:8,total_tokens:28};
 const adapter=provider=>({
  provider,model:provider==='xai'?'grok-test':'gpt-test',estimateCostMicroUsd:()=>100,costForUsage:()=>40,
  async understandQuery(){calls.push(provider+':understandQuery');if(provider!=='xai')throw Error('OpenAI must not prepare this intent');return{data:intent,usage,cost:{actualMicroUsd:40,confirmed:true}};},
  async rerankCandidates({candidates}){calls.push(provider+':rerankCandidates');if(provider!=='openai')throw Error('Grok must not judge its own candidates');this.seenCandidates=candidates;return{ranked:candidates.map(candidate=>({id:candidate.id,relevance:.93,reason:'The source reports a battery diagnostic signal relevant to the monitoring goal.',matchedNeeds:['battery diagnostics'],risks:[],evidenceQuotes:[{text:quote,supports:'battery diagnostics'}],nextAction:'Compare the report with current battery monitoring data.'})),usage,cost:{actualMicroUsd:40,confirmed:true}};}
 });
 const xai=adapter('xai'),openai=adapter('openai');
 const env={OPENAI_API_KEY:'test-openai-key',OPENAI_MODEL:'gpt-test',NEXUS_AI_OPENAI_INPUT_MICRO_USD_PER_1K_TOKENS:'100',NEXUS_AI_OPENAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'200',XAI_API_KEY:'test-xai-key',XAI_MODEL:'grok-test',NEXUS_AI_XAI_INPUT_MICRO_USD_PER_1K_TOKENS:'100',NEXUS_AI_XAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'200'};
 const config={mode:'hybrid',providers:{gdelt:{enabled:false},github:{enabled:false},hackernews:{enabled:false},osm:{enabled:false},xai:{enabled:true,lastTestStatus:'ok'},openai:{enabled:true,lastTestStatus:'ok'}}};
 const controlPlane=createProviderControlPlane({env,configStore:{get:async()=>structuredClone(config),set:async()=>{}},adapters:{xai,openai}});
 let reservation=0;
 const budgetStore={reserve:async()=>({id:'r'+(++reservation)}),settle:async()=>{},release:async()=>{}};
 const runtime=createProviderRuntime({controlPlane,budgetStore,freeProviders:[{name:'fixture-source',costClass:'free',search:async()=>[source]}]});
 const result=await runtime.discover({query:'battery diagnostics',modeOverride:'hybrid'});
 assert.deepEqual(calls,['xai:understandQuery','openai:rerankCandidates']);
 assert.equal(openai.seenCandidates[0].url,source.url);
 assert.equal(openai.seenCandidates[0].title,source.title);
 assert.equal(openai.seenCandidates[0].body,source.body);
 assert.equal(result.results.length,1);
 assert.equal(result.results[0].url,source.url);
 assert.deepEqual(result.results[0].evidenceQuotes,[{text:quote,supports:'battery diagnostics'}]);
 assert.match(result.results[0].aiReason,/battery diagnostic signal/);
 assert.match(result.results[0].nextAction,/Compare the report/);
 assert.equal(result.diagnostics.aiModel,'openai');
});

test('OpenAI evaluator failure uses deterministic ranking and never falls back to Grok judging',async()=>{
 const {createProviderControlPlane}=await import('./provider-control-plane.mjs');
 const calls=[],errors=[];
 const intent={goal:'track battery diagnostics',category:'technology',sourceScope:'all',location:null,dateFilter:'none',topicAnchors:['battery','diagnostics'],mustHave:[],mustNotHave:[],discoveryAngles:[],confidence:.8};
 const openai={provider:'openai',model:'gpt-test',estimateCostMicroUsd:()=>80,costForUsage:()=>40,async understandQuery(){calls.push('openai:understandQuery');throw Error('OpenAI must not prepare');},async rerankCandidates(){calls.push('openai:rerankCandidates');throw Object.assign(Error('openai_timeout'),{code:'timeout',requestStarted:true});}};
 const xai={provider:'xai',model:'grok-test',estimateCostMicroUsd:()=>60,costForUsage:()=>30,async understandQuery(){calls.push('xai:understandQuery');return{data:intent,usage:{prompt_tokens:10,completion_tokens:4},cost:{actualMicroUsd:30,confirmed:true}};},async rerankCandidates(){calls.push('xai:rerankCandidates');throw Error('Grok must not evaluate its own candidates');}};
 const env={OPENAI_API_KEY:'openai-test',OPENAI_MODEL:'gpt-test',NEXUS_AI_OPENAI_INPUT_MICRO_USD_PER_1K_TOKENS:'100',NEXUS_AI_OPENAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'200',XAI_API_KEY:'xai-test',XAI_MODEL:'grok-test',NEXUS_AI_XAI_INPUT_MICRO_USD_PER_1K_TOKENS:'100',NEXUS_AI_XAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'200'};
 const config={mode:'hybrid',providers:{gdelt:{enabled:false},github:{enabled:false},hackernews:{enabled:false},osm:{enabled:false},xai:{enabled:true,lastTestStatus:'ok'},openai:{enabled:true,lastTestStatus:'ok'}}};
 const controlPlane=createProviderControlPlane({env,configStore:{get:async()=>structuredClone(config),set:async()=>{}},adapters:{openai,xai}});
 const budgetStore={reserve:async()=>({id:'reservation'}),settle:async()=>{},release:async()=>{}};
 const runtime=createProviderRuntime({controlPlane,budgetStore,onProviderError:event=>errors.push(event),freeProviders:[{name:'fixture-source',costClass:'free',search:async()=>[{title:'Battery diagnostic pilot',body:'A source reports battery diagnostics for grid storage.',url:'https://example.test/diagnostics'}]}]});
 const result=await runtime.discover({query:'battery diagnostics',modeOverride:'hybrid'});
 assert.deepEqual(calls,['xai:understandQuery','openai:rerankCandidates']);
 assert.equal(result.results.length,1);
 assert.equal(result.diagnostics.aiModel,'free-baseline');
 assert.equal(result.diagnostics.rankingMode,'deterministic_fallback');
 assert.ok(errors.some(event=>event.provider==='openai'&&event.method==='rerankCandidates'));
});
