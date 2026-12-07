import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,rm,writeFile,readFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPostgresBackup,runDailyPostgresBackup,verifyPostgresBackupObject} from './postgres-backup.mjs';

function fakeSpawn({dump=Buffer.from('PGDMP-test-archive'),dumpExit=0,restoreExit=0}={}){
 const calls=[];
 const spawn=(command,args)=>{
  calls.push({command,args});
  const child=new EventEmitter();
  child.stderr=new EventEmitter();
  queueMicrotask(async()=>{
   if(command==='pg_dump'&&dumpExit===0){
    const file=args[args.indexOf('--file')+1];
    await writeFile(file,dump);
   }
   child.emit('close',command==='pg_dump'?dumpExit:restoreExit);
  });
  return child;
 };
 return {spawn,calls};
}

test('PostgreSQL backup refuses missing database configuration',async()=>{
 await assert.rejects(()=>createPostgresBackup({databaseUrl:'',storage:{putObject:async()=>({})}}),/backup_missing_DATABASE_URL/);
});

test('PostgreSQL backup refuses missing R2 storage',async()=>{
 await assert.rejects(()=>createPostgresBackup({databaseUrl:'postgres://localhost/db'}),/backup_missing_R2_storage/);
});

test('PostgreSQL backup dumps, validates, and uploads a custom archive',async()=>{
 const root=await mkdtemp(join(tmpdir(),'nexus-backup-test-'));
 const {spawn,calls}=fakeSpawn();
 let uploaded=null;
 try{
  const result=await createPostgresBackup({
   databaseUrl:'postgres://user:pass@localhost/db',
   storage:{putObject:async value=>{uploaded=value;return{key:value.key};}},
   now:new Date('2026-12-06T10:00:00.000Z'),
   spawn,workingDirectory:root
  });
  assert.equal(result.status,'uploaded');
  assert.equal(result.key,'postgres/daily/nexus-2026-12-06.dump');
  assert.equal(result.bytes,Buffer.byteLength('PGDMP-test-archive'));
  assert.equal(uploaded.contentType,'application/vnd.postgresql.custom');
  assert.deepEqual(uploaded.body,Buffer.from('PGDMP-test-archive'));
  assert.deepEqual(calls.map(x=>x.command),['pg_dump','pg_restore']);
  assert.ok(calls[0].args.includes('--format=custom'));
  assert.ok(calls[1].args.includes('--list'));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('PostgreSQL backup rejects an empty or oversized dump before upload',async()=>{
 for(const options of [{dump:Buffer.alloc(0)},{dump:Buffer.from('too-large'),maxBytes:2}]){
  const root=await mkdtemp(join(tmpdir(),'nexus-backup-test-'));
  const {spawn}=fakeSpawn(options);
  let uploads=0;
  try{
   await assert.rejects(()=>createPostgresBackup({
    databaseUrl:'postgres://localhost/db',storage:{putObject:async()=>{uploads++;}},
    spawn,workingDirectory:root,maxBytes:options.maxBytes??1024
   }),options.dump.length===0?/backup_dump_empty/:/backup_dump_exceeds_limit/);
   assert.equal(uploads,0);
  }finally{await rm(root,{recursive:true,force:true});}
 }
});

test('PostgreSQL backup does not upload when archive validation fails', async () => {
 const root = await mkdtemp(join(tmpdir(), 'nexus-backup-test-'));
 const { spawn } = fakeSpawn({ restoreExit: 1 });
 let uploads = 0;
 try {
  await assert.rejects(
   () => createPostgresBackup({
    databaseUrl: 'postgres://localhost/db',
    storage: { putObject: async () => { uploads++; } },
    spawn,
    workingDirectory: root
   }),
   /pg_restore_failed_1/
  );
  assert.equal(uploads, 0);
 } finally {
  await rm(root, { recursive: true, force: true });
 }
});

test('daily backup uploads once to R2 and skips when today's object already exists',async()=>{
 const root=await mkdtemp(join(tmpdir(),'nexus-daily-backup-test-'));
 const {spawn}=fakeSpawn();
 let uploaded=0,unlocked=false;
 const objects=new Map();
 const client={query:async(sql)=>{if(sql.includes('pg_try_advisory_lock'))return{rows:[{locked:true}]};if(sql.includes('pg_advisory_unlock')){unlocked=true;return{rows:[]};}return{rows:[]};}};
 const env={DATABASE_URL:'postgres://user:pass@localhost/db',R2_ACCOUNT_ID:'account',R2_ACCESS_KEY_ID:'access',R2_SECRET_ACCESS_KEY:'secret',R2_BUCKET_NAME:'nexus-backups',R2_ENDPOINT:'https://account.r2.cloudflarestorage.com'};
 const storageFactory=()=>({
  hasObject:async key=>objects.has(key),
  putObject:async({key,body})=>{objects.set(key,Buffer.from(body));if(key.endsWith('.dump'))uploaded++;return{};},
  getObject:async key=>objects.get(key),
  destroy:()=>{}
 });
 const toolchain={available:true,pgDump:true,pgRestore:true};
 try{
  const first=await runDailyPostgresBackup({client,env,now:new Date('2026-12-07T00:00:00Z'),spawn,workingDirectory:root,toolchain,storageFactory});
  assert.equal(first.status,'uploaded_and_verified');
  assert.equal(first.key,'postgres/daily/nexus-2026-12-07.dump');
  assert.ok(first.bytes>0);
  assert.equal(uploaded,1);
  assert.equal(unlocked,true);
  unlocked=false;
  const second=await runDailyPostgresBackup({client,env,now:new Date('2026-12-07T00:30:00Z'),spawn,workingDirectory:root,toolchain,storageFactory});
  assert.equal(second.status,'already_backed_up_verified');
  assert.equal(uploaded,1);
  assert.equal(unlocked,true);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('daily backup refuses to run when the pg toolchain is unavailable',async()=>{
 const client={query:async()=>({rows:[{locked:true}]})};
 const result=await runDailyPostgresBackup({client,env:{DATABASE_URL:'postgres://localhost/db',R2_ACCOUNT_ID:'a',R2_ACCESS_KEY_ID:'b',R2_SECRET_ACCESS_KEY:'c',R2_BUCKET_NAME:'d',R2_ENDPOINT:'https://example.test'},toolchain:{available:false,pgDump:false,pgRestore:false}});
 assert.equal(result.status,'toolchain_unavailable');
});


test('R2 readback verification checks checksum, size and archive readability',async()=>{
 const root=await mkdtemp(join(tmpdir(),'nexus-backup-verify-test-'));
 const body=Buffer.from('PGDMP-readback');
 const {spawn,calls}=fakeSpawn();
 try{
  const result=await verifyPostgresBackupObject({storage:{getObject:async()=>body},key:'postgres/daily/test.dump',expectedBytes:body.length,spawn,workingDirectory:root});
  assert.equal(result.status,'verified');
  assert.equal(result.bytes,body.length);
  assert.equal(calls.length,1);
  assert.equal(calls[0].command,'pg_restore');
  assert.ok(calls[0].args.includes('--list'));
  await assert.rejects(()=>verifyPostgresBackupObject({storage:{getObject:async()=>body},key:'x',expectedBytes:body.length+1,spawn,workingDirectory:root}),/backup_verify_size_mismatch/);
  await assert.rejects(()=>verifyPostgresBackupObject({storage:{getObject:async()=>body},key:'x',expectedSha256:'wrong',spawn,workingDirectory:root}),/backup_verify_checksum_mismatch/);
 }finally{await rm(root,{recursive:true,force:true});}
});
