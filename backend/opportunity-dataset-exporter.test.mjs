import test from 'node:test';
import assert from 'node:assert/strict';
import {mapPostgresRowsToEvaluationDataset} from './opportunity-dataset-exporter.mjs';

test('maps tenant observations and graph provenance into evaluator schema',()=>{
 const result=mapPostgresRowsToEvaluationDataset({userId:'tenant-a',observations:[
  {id:'o1',title:'A source title',body:'A source body',provider:'news',canonical_url:'https://www.news.example/story',published_at:'2026-12-01T00:00:00Z',sources:[{provider:'news',url:'https://news.example/story'}]}
 ],entities:[{id:'e1',name:'Example Entity',entity_type:'company',evidence_observation_ids:['o1']}],relationships:[
  {id:'r1',from_entity_id:'e1',to_entity_id:'e2',relationship_type:'partners_with',confidence:.8,evidence_observation_ids:['o1'],direction:'undirected',source_domains:['news.example']}
 ]});
 assert.equal(result.signals[0].publisherDomain,'news.example');
 assert.equal(result.signals[0].entities[0].name,'Example Entity');
 assert.deepEqual(result.knowledgeGraph.entities[0].evidenceObservationIds,['o1']);
 assert.equal(result.knowledgeGraph.relationships[0].direction,'undirected');
 assert.deepEqual(result.knowledgeGraph.relationships[0].evidenceObservationIds,['o1']);
});
test('requires explicit tenant identity and does not accept unscoped exports',()=>{
 assert.throws(()=>mapPostgresRowsToEvaluationDataset({observations:[]}),/explicit NEXUS_EVAL_USER_ID/);
});
