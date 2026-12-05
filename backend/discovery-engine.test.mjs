import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiscoveryEngine,deduplicateCandidates,clusterRelatedCandidates} from './discovery-engine.mjs';

test('cross-interest matches surface an explicit synergy explanation',async()=>{
 const engine=createDiscoveryEngine();
 const out=await engine.discover({profile:{interests:['photography','cycling']},candidates:[{id:'a',provider:'web',title:'Photography workshop at cycling races',body:'Learn to photograph local bike events',url:'https://a.test/1'}]});
 assert.equal(out.items.length,1);
 assert.ok(out.items[0].match.synergy>0);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='cross_interest'));
});

test('duplicate URLs collapse while retaining source evidence and duplicate count',()=>{
 const out=deduplicateCandidates([{id:'a',provider:'web',title:'One',url:'https://x.test/story?utm_source=a'},{id:'b',provider:'news',title:'Same story',url:'https://x.test/story?utm_source=b'}]);
 assert.equal(out.items.length,1);
 assert.equal(out.duplicateCount,1);
 assert.equal(out.items[0].duplicateCount,1);
});

test('related stories form a single evidence cluster using shared entities and topic overlap',()=>{
 const clusters=clusterRelatedCandidates([
  {id:'a',title:'Nha Trang opens new marine research center',body:'Marine science and coral reef research',entities:['Nha Trang','Marine Center']},
  {id:'b',title:'Marine center launches coral reef project',body:'Research project in Nha Trang',entities:['Nha Trang','Marine Center']},
  {id:'c',title:'New football season begins',body:'Local football teams prepare'}
 ]);
 assert.equal(clusters.length,2);
 assert.equal(clusters.find(x=>x.length===2).length,2);
});

test('multi-source cluster is explained and receives source-diversity credit',async()=>{
 const engine=createDiscoveryEngine();
 const out=await engine.discover({profile:{interests:['coral reefs']},candidates:[
  {id:'a',provider:'web',title:'Coral reefs face rising heat',body:'Coral reefs in coastal waters',url:'https://a.test/a'},
  {id:'b',provider:'news',title:'Coral reefs face rising heat',body:'Coral reefs in coastal waters',url:'https://b.test/b'}
 ]});
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].clusterSize,2);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='independent_sources'));
 assert.ok(out.items[0].dimensions.sourceDiversity>0);
});

test('user exclusions are hard blocks, not ranking penalties',async()=>{
 const out=await createDiscoveryEngine().discover({profile:{interests:['boxing'],exclusions:['boxing']},candidates:[{id:'a',title:'Boxing training camp',body:'Boxing for beginners',url:'https://a.test'}]});
 assert.equal(out.items.length,0);
});

test('extension adapters add capabilities and fail independently',async()=>{
 const engine=createDiscoveryEngine({
  enrichers:[async({candidate})=>({entities:['OpenAI']}),async()=>{throw new Error('offline');}],
  scorers:[()=>({score:.99,explanation:'experimental boost'}),()=>{throw new Error('scorer offline');}]
 });
 const out=await engine.discover({profile:{interests:['AI research']},candidates:[{id:'a',provider:'web',title:'AI research update',body:'Research advances',url:'https://a.test'}]});
 assert.equal(out.items[0].score,.99);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='extension_score'));
 assert.equal(out.diagnostics.adapterErrors.length,2);
});

test('feed is prioritized by composite score and bounded by limit',async()=>{
 const labels=['beginner','advanced','portrait','wildlife','street','event','studio','travel'];const candidates=labels.map((label,i)=>({id:String(i),provider:'web',title:'Photography opportunity for '+label,body:'Photography workshop and community',url:'https://x.test/'+i,qualityScore:i/8}));
 const out=await createDiscoveryEngine({clusterThreshold:.9}).discover({profile:{interests:['photography']},candidates,limit:3});
 assert.equal(out.items.length,3);
 assert.ok(out.items[0].score>=out.items[1].score);
});

test('verified knowledge-graph edges connect otherwise unrelated source observations',async()=>{
 const engine=createDiscoveryEngine();
 const graph={entities:[{id:'entity-acme',name:'Acme Corporation',evidenceObservationIds:['a']},{id:'entity-lab',name:'Quantum Research Lab',evidenceObservationIds:['b']}],relationships:[{id:'rel-1',fromEntityId:'entity-acme',toEntityId:'entity-lab',type:'funded',confidence:.9,evidenceObservationIds:['obs-proof']}]};
 const out=await engine.discover({profile:{interests:['Acme Corporation']},knowledgeGraph:graph,candidates:[
  {id:'a',provider:'web',title:'Acme Corporation announces strategic investment',body:'Corporate investment details',url:'https://a.test/investment'},
  {id:'b',provider:'news',title:'Quantum Research Lab opens new materials facility',body:'New materials research program',url:'https://b.test/lab'}
 ]});
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].clusterSize,2);
 assert.equal(out.items[0].graphConnections.length,1);
 assert.equal(out.items[0].graphConnections[0].type,'funded');
 assert.ok(out.items[0].dimensions.graphConnectivity>=.9);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='knowledge_graph_link'));
});
