import test from 'node:test';
import assert from 'node:assert/strict';
import {createBridgeDiscovery,lexicalFallback} from './bridge-discovery.mjs';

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
