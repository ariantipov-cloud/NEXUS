import test from 'node:test';
import assert from 'node:assert/strict';
import {runNexusSearch} from './pipeline.mjs';
test('pipeline runs intent, retrieval, deterministic filters, then AI rerank',async()=>{
 const calls=[];
 const intelligence={model:'mock-reasoner',understandQuery:async()=>({data:{goal:'find cycling club',category:'communities',sourceScope:'all',location:'Nha Trang',dateFilter:'none',topicAnchors:['cycling','club'],mustHave:[],mustNotHave:[],discoveryAngles:['beginner rides'],confidence:.9},usage:{input_tokens:1}}),rerankCandidates:async({candidates})=>{calls.push(candidates.length);return {ranked:candidates.map(c=>({id:c.id,relevance:.95,reason:'direct',matchedNeeds:['cycling'],risks:[]})),usage:{output_tokens:1}}}};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club Nha Trang',body:'Group rides',url:'https://x.test/1',location:'Nha Trang'},{title:'Cycling club Hanoi',body:'Group rides',url:'https://x.test/2',location:'Hanoi'}]}];
 const out=await runNexusSearch({query:'cycling club Nha Trang',intelligence,providers,clock:()=>Date.parse('2026-12-05T00:00:00Z')});
 assert.equal(out.results.length,1); assert.equal(out.results[0].url,'https://x.test/1'); assert.equal(calls[0],1); assert.equal(out.discoveryAngles[0],'beginner rides');assert.equal(out.observations.length,1);assert.equal(out.results[0].observationId,out.observations[0].id);assert.equal(out.diagnostics.personalContextApplied,false);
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
test('personal interests and active intentions influence deterministic discovery order',async()=>{
 const intelligence={model:'stable-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9}))})};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club community',body:'Weekly rides',url:'https://x.test/general'},{title:'Cycling club AI startup community',body:'Founders building AI tools for cycling',url:'https://x.test/cross-interest'}]}];
 const out=await runNexusSearch({query:'cycling club',profile:{interests:['artificial intelligence']},activeIntent:{title:'Find AI startup opportunities',keywords:['AI','startup'],status:'active',priority:5},intelligence,providers});
 assert.equal(out.diagnostics.personalContextApplied,true);assert.equal(out.results[0].url,'https://x.test/cross-interest');assert.ok(out.results[0].personalMatch.score>out.results[1].personalMatch.score);
});
