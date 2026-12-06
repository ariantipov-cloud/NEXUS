import test from 'node:test';
import assert from 'node:assert/strict';
import {REQUIRED_SCHEMA} from './schema-audit.mjs';
import {MIGRATION_REQUIREMENTS,auditMigrationReadiness} from './migration-readiness-audit.mjs';

function completeClient({omitColumn=null,omitColumns=[],omitIndex=null}={}){
 const tableNames=[...new Set(Object.values(MIGRATION_REQUIREMENTS).flatMap(x=>x.tables??[]))];
 const columns=tableNames.flatMap(table=>(REQUIRED_SCHEMA[table]??[]).map(column=>({table_name:table,column_name:column})));
 for(const [name,requirements] of Object.entries(MIGRATION_REQUIREMENTS)){
  for(const [table,extra] of Object.entries(requirements.columns??{}))for(const column of extra)columns.push({table_name:table,column_name:column});
 }
 return{async query(sql){
  if(sql.includes('information_schema.columns'))return{rows:columns.filter(x=>!(omitColumn&&x.table_name===omitColumn.table&&x.column_name===omitColumn.column)&&!omitColumns.some(y=>x.table_name===y.table&&x.column_name===y.column))};
  if(sql.includes('pg_indexes'))return{rows:[...new Set(Object.values(MIGRATION_REQUIREMENTS).flatMap(x=>x.indexes??[]))].filter(x=>x!==omitIndex).map(indexname=>({indexname}))};
  if(sql.includes('pg_constraint'))return{rows:[...new Set(Object.values(MIGRATION_REQUIREMENTS).flatMap(x=>x.constraints??[]))].map(conname=>({conname}))};
  if(sql.includes('pg_extension'))return{rows:[{extname:'pgcrypto'}]};
  throw new Error('Unexpected query: '+sql);
 }};
}

test('migration readiness audit is read-only and reports all complete schema groups',async()=>{
 const statements=[];
 const client=completeClient();
 const query=client.query;
 client.query=async sql=>{statements.push(sql);return query.call(client,sql);};
 const report=await auditMigrationReadiness(client);
 assert.equal(report.readOnly,true);
 assert.equal(report.mode,'structural-readiness-not-checksum-proof');
 assert.equal(report.status,'ready');
 assert.equal(report.migrations.length,11);
 assert.ok(report.migrations.every(x=>x.status==='complete'));
 assert.ok(statements.every(sql=>sql.trimStart().startsWith('SELECT')));
});

test('migration readiness marks an incomplete migration when one required column is absent',async()=>{
 const report=await auditMigrationReadiness(completeClient({omitColumn:{table:'nexus_opportunities',column:'fingerprint'}}));
 const migration=report.migrations.find(x=>x.name==='009_opportunities.sql');
 assert.equal(migration.status,'partial');
 assert.ok(migration.missing.columns.some(x=>x.table==='nexus_opportunities'&&x.column==='fingerprint'));
 assert.equal(report.status,'incomplete');
});

test('migration readiness distinguishes an absent migration schema from a partial one',async()=>{
 const client={async query(sql){
  if(sql.includes('information_schema.columns')||sql.includes('pg_indexes')||sql.includes('pg_constraint')||sql.includes('pg_extension'))return{rows:[]};
  throw new Error('Unexpected query');
 }};
 const report=await auditMigrationReadiness(client);
 assert.equal(report.migrations.find(x=>x.name==='009_opportunities.sql').status,'absent');
 assert.ok(report.absent.includes('009_opportunities.sql'));
});


test('later migration columns are not incorrectly required by the earlier knowledge-graph migration',async()=>{
 const metadataColumns=['direction','valid_from','valid_to','source_domains','claim_status'];
 const report=await auditMigrationReadiness(completeClient({omitColumns:metadataColumns.map(column=>({table:'nexus_knowledge_relationships',column}))}));
 assert.equal(report.migrations.find(x=>x.name==='007_knowledge_graph.sql').status,'complete');
 assert.equal(report.migrations.find(x=>x.name==='011_knowledge_relationship_metadata.sql').status,'partial');
});
