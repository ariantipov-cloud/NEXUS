import test from 'node:test';
import assert from 'node:assert/strict';
import {runNexusSearch} from './pipeline.mjs';
test('pipeline runs intent, retrieval, deterministic filters, then AI rerank',async()=>{
 const calls=[];
 const intelligence={model:'mock-reasoner',understandQuery:async()=>({data:{goal:'find cycling club',category:'communities',sourceScope:'all',location:'Nha Trang',dateFilter:'none',topicAnchors:['cycling','club'],mustHave:[],mustNotHave:[],discoveryAngles:['beginner rides'],confidence:.9},usage:{input_tokens:1}}),rerankCandidates:async({candidates})=>{calls.push(candidates.length);return {ranked:candidates.map(c=>({id:c.id,relevance:.95,reason:'direct',matchedNeeds:['cycling'],risks:[]})),usage:{output_tokens:1}}}};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club Nha Trang',body:'Group rides',url:'https://x.test/1',location:'Nha Trang'},{title:'Cycling club Hanoi',body:'Group rides',url:'https://x.test/2',location:'Hanoi'}]}];
 const out=await runNexusSearch({query:'cycling club Nha Trang',intelligence,providers});
 assert.equal(out.results.length,1); assert.equal(out.results[0].url,'https://x.test/1'); assert.equal(calls[0],1); assert.equal(out.discoveryAngles[0],'beginner rides');
});
test('pipeline carries deduplicated publisher evidence into normalized observations',async()=>{
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.95}))})};
 const providers=[{name:'publisher-a',search:async()=>[{title:'Cycling club opens new route',body:'First report',url:'https://example.test/route'}]},{name:'publisher-b',search:async()=>[{title:'Cycling club opens new route',body:'Independent report',url:'https://example.test/route?utm_source=publisher-b'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers});
 assert.equal(out.results.length,1);
 assert.equal(out.observations.length,1);
 assert.deepEqual(out.observations[0].provenance.sourceEvidence.map(x=>x.provider),['publisher-a','publisher-b']);
 assert.equal(out.observations[0].provenance.sourceEvidence[1].snippet,'Independent report');
});

test('pipeline stores detected query language when the intent model omits it',async()=>{
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9}))})};
 const providers=[{name:'web',search:async()=>[{title:'English cycling club',body:'Group rides',url:'https://example.test/en'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers});
 assert.equal(out.observations[0].content.language,'en');
});

test('pipeline expands using a profile angle without dropping original anchors',async()=>{
 const seen=[]; const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[{topic:'beginner rides'}]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9}))})};
 const providers=[{name:'web',search:async q=>{seen.push(q);return[];}}]; await runNexusSearch({query:'cycling club',intelligence,providers}); assert.ok(seen.includes('cycling club beginner rides'));
});
test('deterministic candidates survive an empty AI ranking',async()=>{
 const intelligence={model:'empty-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async()=>({ranked:[]})};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club',body:'Group cycling rides',url:'https://x.test/club'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers}); assert.equal(out.results.length,1); assert.equal(out.diagnostics.rankingMode,'deterministic_fallback');
});
test('deterministic candidates survive AI provider failure',async()=>{
 const intelligence={model:'broken-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async()=>{throw new Error('AI unavailable');}};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club',body:'Group cycling rides',url:'https://x.test/club'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers}); assert.equal(out.results.length,1); assert.equal(out.diagnostics.rankingMode,'deterministic_fallback'); assert.equal(out.diagnostics.rerankError,'AI unavailable');
});


test('hard must-have and must-not-have constraints are enforced before AI ranking',async()=>{
 let judged=0;
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[],mustHave:['beginner'],mustNotHave:['paid']}}),rerankCandidates:async({candidates})=>{judged=candidates.length;return {ranked:candidates.map(c=>({id:c.id,relevance:.95,reason:'eligible'}))};}};
 const providers=[{name:'web',search:async()=>[
  {title:'Cycling club for beginners',body:'Free group rides',url:'https://x.test/good'},
  {title:'Cycling club for beginners',body:'Paid membership',url:'https://x.test/paid'},
  {title:'Cycling club',body:'Free group rides',url:'https://x.test/no-beginner'}
 ]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers});
 assert.deepEqual(out.results.map(x=>x.url),['https://x.test/good']);
 assert.equal(judged,1);
 assert.equal(out.diagnostics.rejectedByIntent,2);
});

test('OSM geographic context is matched against saved interests instead of keyword anchors',async()=>{
 const intelligence={model:'free',understandQuery:async()=>({data:{category:'general',sourceScope:'all',location:'Nha Trang',locations:['nha_trang'],dateFilter:'none',discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9,reason:'matched profile context'}))})};
 const providers=[{name:'osm',search:async(q,opts)=>[{provider:'osm',title:'Hon Chong Beach Park',body:'natural: beach; leisure: park; beach coast swimming sea outdoor recreation nature walking picnic',url:'https://www.openstreetmap.org/node/42',location:'Nha Trang'}]},{name:'web',search:async()=>[]}];
 const out=await runNexusSearch({query:'найди интересные места',profile:{interests:['nature','swimming'],location:{city:'Nha Trang'}},intelligence,providers});
 assert.equal(out.results.length,1);assert.equal(out.results[0].geoContext,true);assert.equal(out.diagnostics.geoContextMatched,1);
});
test('OSM context is not promoted without a matching personal interest',async()=>{
 const intelligence={model:'free',understandQuery:async()=>({data:{category:'general',sourceScope:'all',location:'Nha Trang',locations:['nha_trang'],dateFilter:'none',discoveryAngles:[]}}),rerankCandidates:async()=>({ranked:[]})};
 const providers=[{name:'osm',search:async()=>[{provider:'osm',title:'Hon Chong Beach Park',body:'natural: beach; leisure: park; nature walking',url:'https://www.openstreetmap.org/node/42',location:'Nha Trang'}]}];
 const out=await runNexusSearch({query:'интересные места',profile:{interests:['cryptocurrency trading']},intelligence,providers});
 assert.equal(out.results.length,0);assert.equal(out.diagnostics.geoContextMatched,0);
});

test('saved active intentions from authenticated profile context participate in matching',async()=>{
 const intelligence={model:'free',understandQuery:async()=>({data:{category:'general',sourceScope:'all',location:null,dateFilter:'none',discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9,reason:'matched saved intention'}))})};
 const providers=[{name:'web',search:async()=>[{title:'Local bicycle repair workshop',body:'Mechanics offering weekend maintenance classes',url:'https://example.test/repair-class'}]}];
 const profile={interests:[],activeIntentions:[{title:'Find a bicycle repair course',description:'Learn to maintain my bike',keywords:['bicycle','repair','course'],category:'learning',status:'active',priority:4}]};
 const out=await runNexusSearch({query:'bicycle repair course',profile,intelligence,providers});
 assert.equal(out.results.length,1);
 assert.equal(out.results[0].personalMatch.matchedIntentions.length,1);
 assert.match(out.results[0].personalMatch.explanations.join(' '),/Find a bicycle repair course/);
});

test('pipeline does not start AI or retrieval after request cancellation',async()=>{let aiCalls=0,providerCalls=0;const controller=new AbortController();controller.abort(new Error('client disconnected'));const intelligence={understandQuery:async()=>{aiCalls++;return{data:{}};},rerankCandidates:async()=>({ranked:[]})};const providers=[{name:'web',search:async()=>{providerCalls++;return[];}}];await assert.rejects(runNexusSearch({query:'global technology',intelligence,providers,signal:controller.signal}),/client disconnected/);assert.equal(aiCalls,0);assert.equal(providerCalls,0);});

test('pipeline propagates cancellation during AI reranking instead of returning fallback results',async()=>{
 const controller=new AbortController();
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async()=>{controller.abort(new Error('client disconnected'));throw new Error('request aborted');}};
 const providers=[{name:'web',search:async()=>[{title:'Global technology report',body:'Technology research',url:'https://example.test/report'}]}];
 await assert.rejects(runNexusSearch({query:'global technology',intelligence,providers,signal:controller.signal}),/client disconnected/);
});
