import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {
 postgresDatabaseIdentity,assertRestoreTargetIsIsolated,assertDatabaseIsEmpty,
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
 assert.doesNotThrow(()=>assertRestoreTargetIsIsolated({sourceUrl,targetUrl}));
});

test('restore drill refuses a target containing relations or extra schemas',async()=>{
 await assertDatabaseIsEmpty({query:async()=>({rows:[{relations:0,extra_schemas:0}]})});
 await assert.rejects(()=>assertDatabaseIsEmpty({query:async()=>({rows:[{relations:1,extra_schemas:0}]})}),/target_database_not_empty/);
 await assert.rejects(()=>assertDatabaseIsEmpty({query:async()=>({rows:[{relations:0,extra_schemas:1}]})}),/target_database_not_empty/);
});

test('restore verification requires tables and constraints',async()=>{
 const client={query:async(sql)=>{
  if(sql.includes('current_database'))return{rows:[{database:'nexus_restore_test'}]};
  if(sql.includes('information_schema.tables'))return{rows:[{count:12}]};
  if(sql.includes('pg_constraint'))return{rows:[{count:19}]};
  return{rows:[{count:1}]};
 }};
 assert.deepEqual(await inspectRestoredDatabase(client),{database:'nexus_restore_test',tables:12,constraints:19,extensions:1});
 await assert.rejects(()=>inspectRestoredDatabase({...client,query:async sql=>sql.includes('information_schema.tables')?{rows:[{count:0}]}:sql.includes('pg_constraint')?{rows:[{count:0}]}:{rows:[{database:'x',count:0}]}}),/no_public_tables_restored/);
});

test('restore drill downloads, hashes, restores into an empty isolated DB and verifies it',async()=>{
 const body=Buffer.from('PGDMP-test-restore-archive');
 const hash=digest(body);
 const calls=[];
 const client={query:async sql=>{
  if(sql.includes('current_database'))return{rows:[{database:'nexus_restore_test'}]};
  if(sql.includes('AS relations'))return{rows:[{relations:0,extra_schemas:0}]};
  if(sql.includes('information_schema.tables'))return{rows:[{count:12}]};
  if(sql.includes('pg_constraint'))return{rows:[{count:19}]};
  return{rows:[{count:1}]};
 },release(){}};
 const pool={connect:async()=>client,end:async()=>{}};
 const result=await runPostgresRestoreDrill({
  sourceUrl,targetUrl,now:new Date('2026-12-07T00:00:00Z'),
  env:{},
  storageFactory:()=>({download:async key=>({body,metadata:{sha256:hash},contentLength:body.length}),destroy(){}}),
  targetPoolFactory:url=>{assert.equal(url,targetUrl);return pool;},
  commandRunner:async(command,args)=>{calls.push({command,args});}
 });
 assert.equal(result.status,'restored_and_verified');
 assert.equal(result.key,'postgres/daily/nexus-2026-12-07.dump');
 assert.equal(result.sha256,hash);
 assert.equal(result.verification.tables,12);
 assert.equal(calls.length,1);
 assert.equal(calls[0].command,'pg_restore');
 assert.ok(calls[0].args.includes('--exit-on-error'));
 assert.ok(calls[0].args.includes('--dbname'));
 assert.ok(calls[0].args.includes(targetUrl));
});

test('restore drill rejects archive without SHA-256 metadata before connecting to target',async()=>{
 const body=Buffer.from('archive');
 let connected=false;
 await assert.rejects(()=>runPostgresRestoreDrill({
  sourceUrl,targetUrl,now:new Date('2026-12-07T00:00:00Z'),env:{},
  storageFactory:()=>({download:async()=>({body,metadata:{},contentLength:body.length}),destroy(){}}),
  targetPoolFactory:()=>{connected=true;throw new Error('must_not_connect');}
 }),/sha256_metadata_missing/);
 assert.equal(connected,false);
});

test('restore drill rejects SHA-256 mismatch before restore',async()=>{
 const body=Buffer.from('archive');
 let restored=false;
 await assert.rejects(()=>runPostgresRestoreDrill({
  sourceUrl,targetUrl,now:new Date('2026-12-07T00:00:00Z'),env:{},
  storageFactory:()=>({download:async()=>({body,metadata:{sha256:'0'.repeat(64)},contentLength:body.length}),destroy(){}}),
  targetPoolFactory:()=>{throw new Error('must_not_connect');},
  commandRunner:async()=>{restored=true;}
 }),/sha256_mismatch/);
 assert.equal(restored,false);
});
