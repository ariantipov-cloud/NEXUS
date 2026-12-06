import test from 'node:test';
import assert from 'node:assert/strict';
import {auditSchema,REQUIRED_SCHEMA} from './schema-audit.mjs';

test('schema audit reports missing tables and columns without issuing writes',async()=>{
 const statements=[];
 const client={async query(sql,args){
  statements.push(sql);
  assert.deepEqual(args,[Object.keys(REQUIRED_SCHEMA)]);
  if(sql.includes('information_schema.tables'))return{rows:[{table_name:'nexus_observations'},{table_name:'nexus_opportunities'}]};
  if(sql.includes('information_schema.columns'))return{rows:[
   ...REQUIRED_SCHEMA.nexus_observations.map(column_name=>({table_name:'nexus_observations',column_name})),
   ...REQUIRED_SCHEMA.nexus_opportunities.filter(x=>x!=='confidence').map(column_name=>({table_name:'nexus_opportunities',column_name}))
  ]};
  throw new Error('Unexpected query');
 }};
 const report=await auditSchema(client);
 assert.equal(report.readOnly,true);
 assert.equal(report.status,'incomplete');
 assert.ok(report.missingTables.includes('nexus_opportunity_evidence'));
 assert.ok(report.incompleteTables.some(x=>x.table==='nexus_opportunities'&&x.missingColumns.includes('confidence')));
 assert.equal(statements.length,2);
 assert.ok(statements.every(sql=>sql.includes('information_schema')));
});

test('schema audit reports ready only when all required objects and columns exist',async()=>{
 const client={async query(sql){
  if(sql.includes('information_schema.tables'))return{rows:Object.keys(REQUIRED_SCHEMA).map(table_name=>({table_name}))};
  if(sql.includes('information_schema.columns'))return{rows:Object.entries(REQUIRED_SCHEMA).flatMap(([table,columns])=>columns.map(column_name=>({table_name:table,column_name})))};
  throw new Error('Unexpected query');
 }};
 const report=await auditSchema(client);
 assert.equal(report.status,'ready');
 assert.deepEqual(report.missingTables,[]);
 assert.deepEqual(report.incompleteTables,[]);
});
