import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTypedKnowledgeGraph,findEvidencePaths} from './knowledge-graph-engine.mjs';

const observations=[
 {id:'o1',title:'A company announces a new capability',provider:'news'},
 {id:'o2',title:'Customers report an unmet need',provider:'forum'},
 {id:'o3',title:'A product addresses the need',provider:'vendor'}
];
const entities=[{id:'company-1',name:'Example Company'},{id:'product-1',name:'Example Product'}];
const graphInput={
 observations,entities,
 events:[{id:'event-1',title:'Product launch'}],
 needs:[{id:'need-1',name:'Multilingual support'}],
 capabilities:[{id:'cap-1',name:'Translation API'}],
 opportunities:[{id:'opp-1',name:'Automated multilingual support'}],
 observationEntityLinks:[{observationId:'o1',entityId:'company-1',confidence:.9}],
 eventLinks:[{fromKind:'observation',fromId:'o1',toKind:'event',toId:'event-1',type:'describes_event',confidence:.8,evidenceObservationIds:['o1'],sourceDomains:['news.example']}],
 needCapabilityLinks:[{fromKind:'need',fromId:'need-1',toKind:'capability',toId:'cap-1',type:'addresses',confidence:.75,evidenceObservationIds:['o2','o3'],sourceDomains:['forum.example','vendor.example']}],
 opportunityLinks:[{fromKind:'capability',fromId:'cap-1',toKind:'opportunity',toId:'opp-1',type:'supports',confidence:.7,evidenceObservationIds:['o3'],sourceDomains:['vendor.example']}]
};

test('typed graph keeps heterogeneous node types and provenance per edge',()=>{
 const graph=buildTypedKnowledgeGraph(graphInput);
 assert.deepEqual(new Set(graph.nodes.map(x=>x.kind)),new Set(['observation','entity','event','need','capability','opportunity']));
 assert.ok(graph.edges.every(x=>x.evidenceObservationIds.length>0));
 assert.ok(graph.edges.some(x=>x.from.kind==='need'&&x.to.kind==='capability'));
 assert.equal(graph.diagnostics.causalityProven,false);
});

test('multi-hop path exposes every transition, evidence set and conservative confidence',()=>{
 const graph=buildTypedKnowledgeGraph(graphInput);
 const paths=findEvidencePaths(graph,{from:{kind:'need',id:'need-1'},to:{kind:'opportunity',id:'opp-1'},maxDepth:3});
 assert.equal(paths.length,1);
 assert.deepEqual(paths[0].nodes.map(x=>x.kind),['need','capability','opportunity']);
 assert.equal(paths[0].edges.length,2);
 assert.deepEqual(paths[0].evidenceObservationIds,['o2','o3']);
 assert.ok(paths[0].confidence<=.75);
 assert.equal(paths[0].interpretation,'multi_hop_association_not_causation');
});

test('edges with missing nodes or unresolvable evidence are rejected',()=>{
 const graph=buildTypedKnowledgeGraph({...graphInput,additionalEdges:[
  {fromKind:'need',fromId:'need-1',toKind:'opportunity',toId:'missing',type:'supports',evidenceObservationIds:['o1']},
  {fromKind:'need',fromId:'need-1',toKind:'capability',toId:'cap-1',type:'addresses',evidenceObservationIds:['not-an-observation']}
 ]});
 assert.equal(graph.edges.length,4);
 assert.equal(graph.diagnostics.rejectedEdgeCount,2);
});

test('cycles do not create infinite paths and undirected edges are traversable both ways',()=>{
 const graph=buildTypedKnowledgeGraph({...graphInput,additionalEdges:[
  {fromKind:'capability',fromId:'cap-1',toKind:'need',toId:'need-1',type:'related_to',direction:'undirected',evidenceObservationIds:['o1']}
 ]});
 const paths=findEvidencePaths(graph,{from:{kind:'capability',id:'cap-1'},to:{kind:'need',id:'need-1'},maxDepth:4});
 assert.equal(paths.length,1);
 assert.equal(paths[0].depth,1);
});

test('same logical edge merges evidence without multiplying graph topology',()=>{
 const graph=buildTypedKnowledgeGraph({...graphInput,additionalEdges:[
  {fromKind:'need',fromId:'need-1',toKind:'capability',toId:'cap-1',type:'addresses',confidence:.9,evidenceObservationIds:['o1'],sourceDomains:['independent.example']}
 ]});
 const edges=graph.edges.filter(x=>x.from.kind==='need'&&x.to.kind==='capability');
 assert.equal(edges.length,1);
 assert.deepEqual(new Set(edges[0].evidenceObservationIds),new Set(['o1','o2','o3']));
 assert.equal(edges[0].confidence,.9);
});

test('observation evidence links connect separate observations through a shared entity',()=>{const graph=buildTypedKnowledgeGraph({...graphInput,observationEntityLinks:[{observationId:'o1',entityId:'company-1',sourceDomains:['news.example']},{observationId:'o2',entityId:'company-1',sourceDomains:['forum.example']}]});const paths=findEvidencePaths(graph,{from:{kind:'observation',id:'o1'},to:{kind:'observation',id:'o2'},maxDepth:2});assert.equal(paths.length,1);assert.deepEqual(paths[0].nodes.map(x=>x.kind),['observation','entity','observation']);assert.equal(paths[0].independentSourceCount,2);});

test('typed graph preserves persisted direction, temporal validity and attributed claim status',()=>{const graph=buildTypedKnowledgeGraph({...graphInput,relationships:[{fromEntityId:'company-1',toEntityId:'product-1',type:'funded',confidence:.8,evidenceObservationIds:['o1'],direction:'undirected',validFrom:'2026-12-01T00:00:00Z',validTo:'2026-12-31T00:00:00Z',sourceDomains:['news.example'],claimStatus:'attributed_claim'}]});const edge=graph.edges.find(x=>x.type==='funded');assert.equal(edge.direction,'undirected');assert.equal(edge.temporal.start,'2026-12-01T00:00:00.000Z');assert.equal(edge.temporal.end,'2026-12-31T00:00:00.000Z');assert.equal(edge.claimStatus,'attributed_claim');});

test('duplicate edge evidence merges without erasing temporal or direction metadata',()=>{const graph=buildTypedKnowledgeGraph({...graphInput,additionalEdges:[{fromKind:'company',fromId:'company-1',toKind:'entity',toId:'product-1',type:'funded'}]});assert.ok(graph.diagnostics.rejectedEdgeCount>0);const merged=buildTypedKnowledgeGraph({...graphInput,relationships:[{fromEntityId:'company-1',toEntityId:'product-1',type:'funded',evidenceObservationIds:['o1'],direction:'undirected',validFrom:'2026-12-01T00:00:00Z',claimStatus:'attributed_claim'},{fromEntityId:'company-1',toEntityId:'product-1',type:'funded',evidenceObservationIds:['o2']}]});const edge=merged.edges.find(x=>x.type==='funded');assert.equal(edge.direction,'undirected');assert.equal(edge.temporal.start,'2026-12-01T00:00:00.000Z');assert.equal(edge.claimStatus,'attributed_claim');assert.deepEqual(new Set(edge.evidenceObservationIds),new Set(['o1','o2']));});


test('graph provenance collapses publisher families and exact syndicated copies',()=>{
 const rows=[
  {id:'family-a',provider:'feed-a',publisherDomain:'daily.example',publisherFamily:'same-network',title:'Daily report about market activity',body:'A sufficiently long detailed report about market activity, customers, production, investment, and the wider regional economy.'},
  {id:'family-b',provider:'feed-b',publisherDomain:'regional.example',publisherFamily:'same-network',title:'Regional report about market activity',body:'A different detailed report with separate information about customers and regional activity, investment, production, and the wider economy.'},
  {id:'mirror-a',provider:'feed-c',publisherDomain:'mirror-a.example',title:'Identical syndicated article about the market',body:'This is an identical long article about demand, market activity, production, customer adoption, investment, pricing, and the business environment. The detailed report repeats the same market facts, customer evidence, deployment examples and commercial figures in full. It contains the same source narrative, numeric findings, attributed statements, named examples, and explanatory paragraphs, with no additional independent reporting or original analysis.'},
  {id:'mirror-b',provider:'feed-d',publisherDomain:'mirror-b.example',title:'A rewritten headline on the same market report',body:'This is an identical long article about demand, market activity, production, customer adoption, investment, pricing, and the business environment. The detailed report repeats the same market facts, customer evidence, deployment examples and commercial figures in full. It contains the same source narrative, numeric findings, attributed statements, named examples, and explanatory paragraphs, with no additional independent reporting or original analysis.'}
 ];
 const graph=buildTypedKnowledgeGraph({
  observations:rows,
  entities:[{id:'e',name:'Shared entity'}],
  observationEntityLinks:rows.map(x=>({observationId:x.id,entityId:'e'}))
 });
 const sourceIdentities=[...new Set(graph.edges.flatMap(edge=>edge.sourceIdentities))];
 const independentEvidenceKeys=[...new Set(graph.edges.flatMap(edge=>edge.independentEvidenceKeys))];
 assert.equal(sourceIdentities.length,3);
 assert.equal(independentEvidenceKeys.length,2);
 const path=findEvidencePaths(graph,{from:{kind:'observation',id:'family-a'},to:{kind:'observation',id:'mirror-b'},maxDepth:2});
 assert.equal(path.length,1);
 assert.equal(path[0].independentSourceCount,2);
});
