import test from 'node:test';
import assert from 'node:assert/strict';
import {assertNexusSchema} from './server-app.mjs';

const tables=['nexus_user_profiles','nexus_intentions','nexus_observations','nexus_candidate_matches','nexus_feedback','nexus_opportunities','nexus_opportunity_feedback','nexus_opportunity_evidence','nexus_knowledge_observations','nexus_knowledge_entities','nexus_knowledge_relationships','nexus_knowledge_relationship_evidence','nexus_knowledge_entity_evidence'];
const columns=['direction','valid_from','valid_to','source_domains','claim_status'];
const mockDb=(missingColumn=null)=>({async query(sql){if(sql.includes('information_schema.tables'))return{rows:tables.map(table_name=>({table_name}))};if(sql.includes('information_schema.columns'))return{rows:columns.filter(x=>x!==missingColumn).map(column_name=>({column_name}))};throw Error('Unexpected schema query');}});
test('production schema guard requires all knowledge graph tables and typed edge metadata',async()=>{const result=await assertNexusSchema(mockDb());assert.equal(result.ready,true);assert.ok(result.tables.includes('nexus_knowledge_relationships'));assert.deepEqual(result.relationshipColumns,columns);});
test('production schema guard rejects a partially applied typed graph migration',async()=>{await assert.rejects(()=>assertNexusSchema(mockDb('claim_status')),error=>error.code==='NEXUS_SCHEMA_NOT_READY'&&error.missingColumns.includes('claim_status'));});
