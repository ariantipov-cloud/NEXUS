import {createHash} from 'node:crypto';
import {spawn as nodeSpawn} from 'node:child_process';
import {mkdtemp,rm,writeFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {S3Client,GetObjectCommand,HeadObjectCommand} from '@aws-sdk/client-s3';

const {Pool}=pg;
const dateKey=date=>date.toISOString().slice(0,10);
const sha256=body=>createHash('sha256').update(body).digest('hex');

export function postgresDatabaseIdentity(raw){
 if(typeof raw!=='string'||!raw.trim())throw new Error('restore_drill_database_url_required');
 let url;
 try{url=new URL(raw);}catch{throw new Error('restore_drill_invalid_database_url');}
 if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('restore_drill_invalid_database_protocol');
 return {host:url.hostname.toLowerCase(),port:url.port||'5432',database:decodeURIComponent(url.pathname.replace(/^\//,'')),username:decodeURIComponent(url.username)};
}

export function assertRestoreTargetIsIsolated({sourceUrl,targetUrl}={}){
 if(!sourceUrl)throw new Error('restore_drill_source_database_url_required');
 if(!targetUrl)throw new Error('restore_drill_test_database_url_required');
 const source=postgresDatabaseIdentity(sourceUrl),target=postgresDatabaseIdentity(targetUrl);
 if(source.database.toLowerCase()===target.database.toLowerCase()||
    (source.host===target.host&&source.port===target.port&&source.database===target.database))
  throw new Error('restore_drill_source_target_database_match');
 if(!/(^|[-_])(test|restore|drill|disposable)([-_]|$)/i.test(target.database))
  throw new Error('restore_drill_target_name_not_disposable');
 return {source:{host:source.host,port:source.port,database:source.database},target:{host:target.host,port:target.port,database:target.database}};
}

export async function assertDatabaseIsEmpty(client){
 const result=await client.query(`
  SELECT
   (SELECT count(*)::int FROM pg_class c
     JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname NOT IN ('pg_catalog','information_schema')
       AND n.nspname NOT LIKE 'pg_toast%') AS relations,
   (SELECT count(*)::int FROM pg_namespace
     WHERE nspname NOT IN ('pg_catalog','information_schema','public')
       AND nspname NOT LIKE 'pg_toast%') AS extra_schemas
 `);
 const row=result.rows?.[0]??{};
 if(Number(row.relations??0)!==0||Number(row.extra_schemas??0)!==0)throw new Error('restore_drill_target_database_not_empty');
}

export async function inspectRestoredDatabase(client){
 const [db,tables,constraints,extensions,controlTable]=await Promise.all([
  client.query('SELECT current_database() AS database, current_user AS database_user'),
  client.query(`SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`),
  client.query(`SELECT count(*)::int AS count FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public'`),
  client.query(`SELECT count(*)::int AS count FROM pg_extension`),
  client.query(`SELECT to_regclass('public.nexus_observations') IS NOT NULL AS exists`)
 ]);
 const tableCount=Number(tables.rows?.[0]?.count??0),constraintCount=Number(constraints.rows?.[0]?.count??0);
 if(tableCount===0)throw new Error('restore_drill_no_public_tables_restored');
 if(constraintCount===0)throw new Error('restore_drill_no_constraints_restored');
 if(!controlTable.rows?.[0]?.exists)throw new Error('restore_drill_control_table_missing');
 const control=await client.query('SELECT EXISTS(SELECT 1 FROM public.nexus_observations) AS has_rows');
 if(!control.rows?.[0]?.has_rows)throw new Error('restore_drill_control_data_missing');
 return {database:db.rows?.[0]?.database??null,tables:tableCount,constraints:constraintCount,extensions:Number(extensions.rows?.[0]?.count??0),controlData:{table:'nexus_observations',hasRows:true}};
}

function runCommand(command,args,{spawn=nodeSpawn,env={}}={}){
 return new Promise((resolve,reject)=>{
  let child;
  try{child=spawn(command,args,{stdio:['ignore','ignore','pipe'],env:{...process.env,...env}});}catch(error){reject(error);return;}
  let stderr='';
  child.stderr?.on('data',chunk=>{if(stderr.length<5000)stderr+=chunk.toString();});
  child.once('error',reject);
  child.once('close',code=>code===0?resolve():reject(new Error(command+'_failed_'+code+':'+stderr.slice(0,1600))));
 });
}

export function postgresRestoreConnectionOptions(raw){
 const url=new URL(raw);
 if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('restore_drill_invalid_database_protocol');
 const password=decodeURIComponent(url.password);
 url.password='';
 return {connectionString:url.toString(),password};
}

async function bodyToBuffer(body){
 if(Buffer.isBuffer(body))return body;
 if(body instanceof Uint8Array)return Buffer.from(body);
 if(body&&typeof body.transformToByteArray==='function')return Buffer.from(await body.transformToByteArray());
 const chunks=[];for await(const chunk of body)chunks.push(Buffer.from(chunk));return Buffer.concat(chunks);
}

export function createR2BackupReader(env=process.env){
 const required=['R2_ACCOUNT_ID','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_BUCKET_NAME','R2_ENDPOINT'];
 const missing=required.filter(name=>!env[name]);
 if(missing.length)throw new Error('restore_drill_missing_R2_configuration:'+missing.join(','));
 const client=new S3Client({region:'auto',endpoint:env.R2_ENDPOINT,forcePathStyle:true,credentials:{accessKeyId:env.R2_ACCESS_KEY_ID,secretAccessKey:env.R2_SECRET_ACCESS_KEY}});
 return {
  async download(key){
   const head=await client.send(new HeadObjectCommand({Bucket:env.R2_BUCKET_NAME,Key:key}));
   const object=await client.send(new GetObjectCommand({Bucket:env.R2_BUCKET_NAME,Key:key}));
   return {body:await bodyToBuffer(object.Body),metadata:head.Metadata??{},contentLength:Number(head.ContentLength??0)};
  },
  destroy(){client.destroy();}
 };
}

export async function runPostgresRestoreDrill({
 sourceUrl=process.env.NEXUS_RESTORE_SOURCE_DATABASE_URL,targetUrl=process.env.NEXUS_RESTORE_TEST_DATABASE_URL,
 env=process.env,now=new Date(),storageFactory=createR2BackupReader,spawn=nodeSpawn,workingDirectory=tmpdir(),
 targetPoolFactory=url=>new Pool({connectionString:url,ssl:{rejectUnauthorized:false},max:1,connectionTimeoutMillis:10000}),
 commandRunner=runCommand
}={}){
 const identities=assertRestoreTargetIsIsolated({sourceUrl,targetUrl});
 const key='postgres/daily/nexus-'+dateKey(now)+'.dump';
 const dir=await mkdtemp(join(workingDirectory,'nexus-pg-restore-drill-')),archive=join(dir,'nexus.dump');
 let storage,targetPool;
 try{
  storage=storageFactory(env);
  const downloaded=await storage.download(key);
  if(!downloaded.body?.length)throw new Error('restore_drill_archive_empty');
  if(downloaded.contentLength&&downloaded.contentLength!==downloaded.body.length)throw new Error('restore_drill_archive_size_mismatch');
  const digest=sha256(downloaded.body),expected=String(downloaded.metadata?.sha256??'').toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(expected))throw new Error('restore_drill_archive_sha256_metadata_missing');
  if(digest!==expected)throw new Error('restore_drill_archive_sha256_mismatch');
  await writeFile(archive,downloaded.body,{flag:'wx'});
  const info=await stat(archive);
  if(info.size!==downloaded.body.length)throw new Error('restore_drill_local_archive_size_mismatch');
  targetPool=targetPoolFactory(targetUrl);
  const client=await targetPool.connect();
  try{
   const current=await client.query('SELECT current_database() AS database');
   if(current.rows?.[0]?.database!==identities.target.database)throw new Error('restore_drill_connected_database_identity_mismatch');
   await assertDatabaseIsEmpty(client);
  }finally{client.release();}
  const restoreConnection=postgresRestoreConnectionOptions(targetUrl);
  await commandRunner('pg_restore',['--exit-on-error','--no-owner','--no-privileges','--dbname',restoreConnection.connectionString,archive],{spawn,env:restoreConnection.password?{PGPASSWORD:restoreConnection.password}:{}});
  const verifyClient=await targetPool.connect();
  let verification;
  try{verification=await inspectRestoredDatabase(verifyClient);}finally{verifyClient.release();}
  return {status:'restored_and_verified',key,bytes:info.size,sha256:digest,source:identities.source,target:identities.target,verification};
 }finally{
  try{await targetPool?.end();}catch{}
  try{storage?.destroy?.();}catch{}
  await rm(dir,{recursive:true,force:true});
 }
}

if(import.meta.url===new URL(process.argv[1]??'', 'file://').href){
 runPostgresRestoreDrill().then(result=>console.log('NEXUS_RESTORE_DRILL '+JSON.stringify(result))).catch(error=>{console.error('NEXUS_RESTORE_DRILL_FAILED '+String(error?.message??error));process.exitCode=1;});
}
