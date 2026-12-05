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
