import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiscoveryService} from './discovery-service.mjs';

test('discovery service uses unified engine and persists the selected evidence match',async()=>{
 const writes=[];
 const service=createDiscoveryService({
  profiles:{get:async()=>({userId:'u1',interests:['cycling'],exclusions:[]}),upsert:async(_,p)=>p},
  intentions:{list:async()=>[],get:async()=>null,insert:async(_,x)=>x,update:async()=>({})},
  observations:{listRecent:async()=>[{id:'obs-1',provider:'web',content:{title:'Cycling club for beginners',body:'Weekly group rides'},provenance:{url:'https://example.test/cycling'},temporal:{publishedAt:new Date().toISOString()}}]},
  matches:{upsert:async(userId,candidateId,score,explanations)=>{writes.push({userId,candidateId,score,explanations});return{id:'match-1'};},getForUser:async()=>null},
  feedback:{insert:async(_,x)=>x}
 });
 const out=await service.discover('u1',{limit:5});
 assert.equal(out.scanned,1);
 assert.equal(out.matched,1);
 assert.equal(out.items[0].candidate.id,'obs-1');
 assert.equal(out.items[0].matchRecordId,'match-1');
 assert.equal(writes[0].candidateId,'obs-1');
 assert.ok(out.diagnostics.engineVersion);
});

test('discovery service still requires an authenticated user',async()=>{
 const service=createDiscoveryService({profiles:{},intentions:{},observations:{},matches:{},feedback:{}});
 await assert.rejects(()=>service.discover('',{}),/Authenticated userId/);
});

test('discovery service loads a tenant-scoped knowledge graph for bridge matching',async()=>{
 let requestedUser=null,receivedGraph=null;
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:[]}),upsert:async()=>({})},
  intentions:{list:async()=>[],get:async()=>null,insert:async()=>({}),update:async()=>({})},
  observations:{listRecent:async()=>[]},
  matches:{upsert:async()=>({id:'match'}),getForUser:async()=>null},
  feedback:{insert:async()=>({})},
  knowledge:{listGraph:async(userId)=>{requestedUser=userId;return{entities:[{id:'e1'}],relationships:[]};}},
  engine:{discover:async(input)=>{receivedGraph=input.knowledgeGraph;return{items:[],diagnostics:{}};}}
 });
 await service.discover('tenant-graph');
 assert.equal(requestedUser,'tenant-graph');
 assert.deepEqual(receivedGraph.entities,[{id:'e1'}]);
});
