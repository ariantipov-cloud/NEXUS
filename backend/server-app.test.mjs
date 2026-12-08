import test from 'node:test';
import assert from 'node:assert/strict';
import {assertNexusSchema} from './server-app.mjs';
import {createNexusHttpServer} from './server.mjs';

const tables=['nexus_user_profiles','nexus_intentions','nexus_observations','nexus_candidate_matches','nexus_feedback','nexus_opportunities','nexus_opportunity_feedback','nexus_opportunity_evidence','nexus_knowledge_observations','nexus_knowledge_entities','nexus_knowledge_relationships','nexus_knowledge_relationship_evidence','nexus_knowledge_entity_evidence'];
const columns=['direction','valid_from','valid_to','source_domains','claim_status'];
const mockDb=(missingColumn=null,missingFeedback=false)=>({async query(sql){if(sql.includes('information_schema.tables'))return{rows:tables.map(table_name=>({table_name}))};if(sql.includes('information_schema.columns'))return{rows:columns.filter(x=>x!==missingColumn).map(column_name=>({column_name}))};if(sql.includes('pg_constraint'))return{rows:missingFeedback?[]:[{definition:"CHECK (feedback_type IN ('useful','not_relevant','already_seen','outdated','opened','hide_source','save','dismiss'))"}]};throw Error('Unexpected schema query');}});
test('production schema guard requires all knowledge graph tables and typed edge metadata',async()=>{const result=await assertNexusSchema(mockDb());assert.equal(result.ready,true);assert.ok(result.tables.includes('nexus_knowledge_relationships'));assert.deepEqual(result.relationshipColumns,columns);assert.deepEqual(result.feedbackOutcomes,['outdated','opened']);});
test('production schema guard rejects a partially applied typed graph migration',async()=>{await assert.rejects(()=>assertNexusSchema(mockDb('claim_status')),error=>error.code==='NEXUS_SCHEMA_NOT_READY'&&error.missingColumns.includes('claim_status'));});
test('production schema guard requires the discovery feedback outcome migration',async()=>{await assert.rejects(()=>assertNexusSchema(mockDb(null,true)),error=>error.code==='NEXUS_SCHEMA_NOT_READY'&&error.missingFeedbackTypes.includes('opened'));});

test('HTTP server overwrites client-supplied rate-limit identity with socket peer address',async()=>{
 const server=createNexusHttpServer({api:{handle:async request=>new Response(request.headers.get('x-nexus-client-ip')??'missing')},providerRuntime:{discover:async()=>({results:[]})},internalToken:'test-only-token'});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 try{
  const address=server.address();
  const response=await fetch(`http://127.0.0.1:${address.port}/api/v1/health`,{headers:{'x-nexus-client-ip':'203.0.113.10'}});
  assert.equal(response.status,200);
  assert.equal(await response.text(),'127.0.0.1');
 }finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
