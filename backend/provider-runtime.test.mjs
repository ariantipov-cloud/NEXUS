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

test('an already-aborted search cannot reserve paid providers or persist knowledge',async()=>{let reserves=0,persisted=0;const controller=new AbortController();controller.abort(new Error('client disconnected'));const paid={search:async()=>{throw Error('must not call');}},cp=control({mode:'hybrid',search:[{id:'brave',costClass:'paid',adapter:paid}]}),runtime=createProviderRuntime({controlPlane:cp,budgetStore:{reserve:async()=>{reserves++;return{id:'r'};},settle:async()=>{},release:async()=>{}},searchCostUnits:{brave:10},knowledgeStore:{persistGraph:async()=>{persisted++;return{};}}});await assert.rejects(runtime.discover({query:'cycling club',signal:controller.signal}),/client disconnected/);assert.equal(reserves,0);assert.equal(persisted,0);});
