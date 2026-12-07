import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {
 postgresDatabaseIdentity,postgresRestoreConnectionOptions,assertRestoreTargetIsIsolated,assertDatabaseIsEmpty,
 inspectRestoredDatabase,runPostgresRestoreDrill
} from './postgres-restore-drill.mjs';

const sourceUrl='postgres://source:secret@postgres.railway.internal:5432/nexus';
const targetUrl='postgres://test:secret@postgres-test.railway.internal:5432/nexus_restore_test';
const digest=body=>createHash('sha256').update(body).digest('hex');

test('database identity parser normalizes PostgreSQL URLs',()=>{
 assert.deepEqual(postgresDatabaseIdentity('postgresql://u:p@DB.example:5432/nexus_restore_test'),{host:'db.example',port:'5432',database:'nexus_restore_test',username:'u'});
});

test('restore drill rejects missing, same, and non-disposable targets',()=>{
 assert.throws(()=>assertRestoreTargetIsIsolated({sourceUrl,targetUrl:''}),/test_database_url_required/);
 assert.throws(()=>assertRestoreTargetIsIsolated({sourceUrl,targetUrl:sourceUrl}),/source_target_database_match/);
 assert.throws(()=>assertRestoreTargetIsIsolated({sourceUrl,targetUrl:'postgres://u:p@other:5432/nexus'}),/target_name_not_disposable/);
 assert.throws(()=>assertRestoreTargetIsIsolated({sourceUrl,targetUrl:'postgres://u:p@other:5432/nexus_restore_test'}),/source_target_database_match/);
 assert.doesNotThrow(()=>assertRestoreTargetIsIsolated({sourceUrl,targetUrl}));
});

test('restore connection options keep passwords out of process arguments',()=>{
 const options=postgresRestoreConnectionOptions('postgres://test:p%40ssword@db.example:5432/nexus_restore_test?sslmode=require');
 assert.equal(options.password,'p@ssword');
 assert.equal(new URL(options.connectionString).password,'');
 assert.equal(options.connectionString.includes('p%40ssword'),false);
});

test('restore drill refuses a target containing relations or extra schemas',async()=>{
 await assertDatabaseIsEmpty({query:async()=>({rows:[{relations:0,extra_schemas:0}]})});
 await assert.rejects(()=>assertDatabaseIsEmpty({query:async()=>({rows:[{relations:1,extra_schemas:0}]})}),/target_database_not_empty/);
 await assert.rejects(()=>assertDatabaseIsEmpty({query:async()=>({rows:[{relations:0,extra_schemas:1}]})}),/target_database_not_empty/);
});

function verificationClient({tables=12,constraints=19,controlTable=true,controlRows=true}={}){
 return {query:async sql=>{
  if(sql.includes('current_database'))return{rows:[{database:'nexus_restore_test'}]};
  if(sql.includes('information_schema.tables'))return{rows:[{count:tables}]};
  if(sql.includes('pg_constraint'))return{rows:[{count:constraints}]};
  if(sql.includes('pg_extension'))return{rows:[{count:1}]};
  if(sql.includes('to_regclass'))return{rows:[{exists:controlTable}]};
  if(sql.includes('SELECT EXISTS'))return{rows:[{has_rows:controlRows}]};
  return{rows:[{count:0}]};
 }};
}

test('restore verification requires tables, constraints, and control data',async()=>{
 assert.deepEqual(await inspectRestoredDatabase(verificationClient()),{
  database:'nexus_restore_test',tables:12,constraints:19,extensions:1,
  controlData:{table:'nexus_observations',hasRows:true}
 });
 await assert.rejects(()=>inspectRestoredDatabase(verificationClient({tables:0})),/no_public_tables_restored/);
 await assert.rejects(()=>inspectRestoredDatabase(verificationClient({constraints:0})),/no_constraints_restored/);
 await assert.rejects(()=>inspectRestoredDatabase(verificationClient({controlTable:false})),/control_table_missing/);
 await assert.rejects(()=>inspectRestoredDatabase(verificationClient({controlRows:false})),/control_data_missing/);
});

test('restore drill downloads, hashes, restores into an empty isolated DB and verifies it',async()=>{
 const body=Buffer.from('PGDMP-test-restore-archive'),hash=digest(body),calls=[];
 const emptyClient={query:async sql=>sql.includes('current_database')?{rows:[{database:'nexus_restore_test'}]}:{rows:[{relations:0,extra_schemas:0}]},release(){}};
 const pool={connect:async()=>emptyClient,end:async()=>{}};
 const result=await runPostgresRestoreDrill({
  sourceUrl,targetUrl,now:new Date('2026-12-07T00:00:00Z'),env:{},
  storageFactory:()=>({download:async key=>({body,metadata:{sha256:hash},contentLength:body.length}),destroy(){}}),
  targetPoolFactory:url=>{assert.equal(url,targetUrl);return{
   connect:async()=>{if(calls.length===0)return emptyClient;return verificationClient();},end:async()=>{}
  };},
  commandRunner:async(command,args,options)=>{calls.push({command,args,options});}
 });
 assert.equal(result.status,'restored_and_verified');
 assert.equal(result.key,'postgres/daily/nexus-2026-12-07.dump');
 assert.equal(result.sha256,hash);
 assert.equal(result.verification.tables,12);
 assert.equal(result.verification.controlData.table,'nexus_observations');
 assert.equal(calls.length,1);
 assert.equal(calls[0].command,'pg_restore');
 assert.ok(calls[0].args.includes('--exit-on-error'));
 assert.ok(calls[0].args.includes('--dbname'));
 const dbArg=calls[0].args[calls[0].args.indexOf('--dbname')+1];
 assert.equal(new URL(dbArg).password,'');
 assert.equal(calls[0].options.env.PGPASSWORD,'secret');
 assert.equal(calls[0].args.includes(targetUrl),false);
});

test('restore drill rejects archive without SHA-256 metadata before connecting to target',async()=>{
 const body=Buffer.from('archive');let connected=false;
 await assert.rejects(()=>runPostgresRestoreDrill({
  sourceUrl,targetUrl,now:new Date('2026-12-07T00:00:00Z'),env:{},
  storageFactory:()=>({download:async()=>({body,metadata:{},contentLength:body.length}),destroy(){}}),
  targetPoolFactory:()=>{connected=true;throw new Error('must_not_connect');}
 }),/sha256_metadata_missing/);
 assert.equal(connected,false);
});

test('restore drill rejects SHA-256 mismatch before restore',async()=>{
 const body=Buffer.from('archive');let restored=false;
 await assert.rejects(()=>runPostgresRestoreDrill({
  sourceUrl,targetUrl,now:new Date('2026-12-07T00:00:00Z'),env:{},
  storageFactory:()=>({download:async()=>({body,metadata:{sha256:'0'.repeat(64)},contentLength:body.length}),destroy(){}}),
  targetPoolFactory:()=>{throw new Error('must_not_connect');},
  commandRunner:async()=>{restored=true;}
 }),/sha256_mismatch/);
 assert.equal(restored,false);
});
