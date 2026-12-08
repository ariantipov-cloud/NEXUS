import {spawn as nodeSpawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {S3Client,HeadObjectCommand,PutObjectCommand,GetObjectCommand} from '@aws-sdk/client-s3';

const dateKey=(date)=>date.toISOString().slice(0,10);

export async function checkPostgresBackupTools({spawn=nodeSpawn,timeoutMs=3000}={}){
 const check=command=>new Promise(resolve=>{
  let settled=false,child;
  const finish=available=>{if(settled)return;settled=true;clearTimeout(timer);resolve(available);};
  const timer=setTimeout(()=>{try{child?.kill('SIGKILL');}catch{}finish(false);},Math.max(250,Math.min(10000,timeoutMs)));
  try{
   child=spawn(command,['--version'],{stdio:['ignore','ignore','ignore']});
   child.once('error',()=>finish(false));
   child.once('close',code=>finish(code===0));
  }catch{finish(false);}
 });
 const [pgDump,pgRestore]=await Promise.all([check('pg_dump'),check('pg_restore')]);
 return{available:pgDump&&pgRestore,pgDump,pgRestore};
}

function runCommand(command,args,{spawn=nodeSpawn}={}){
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{stdio:['ignore','ignore','pipe']});
  let stderr='';
  child.stderr?.on('data',chunk=>{if(stderr.length<4000)stderr+=chunk.toString();});
  child.once('error',reject);
  child.once('close',code=>code===0?resolve():reject(new Error(command+'_failed_'+code+':'+stderr.slice(0,1200))));
 });
}
export async function createPostgresBackup({
 databaseUrl=process.env.DATABASE_URL,
 storage,
 now=new Date(),
 spawn=nodeSpawn,
 workingDirectory=tmpdir(),
 maxBytes=1024*1024*1024
}={}){
 if(!databaseUrl)throw new Error('backup_missing_DATABASE_URL');
 if(!storage||typeof storage.putObject!=='function')throw new Error('backup_missing_R2_storage');
 const key='postgres/daily/nexus-'+dateKey(now)+'.dump';
 const dir=await mkdtemp(join(workingDirectory,'nexus-pg-backup-'));
 const file=join(dir,'nexus.dump');
 try{
  await runCommand('pg_dump',['--format=custom','--no-owner','--no-privileges','--dbname',databaseUrl,'--file',file],{spawn});
  const info=await stat(file);
  if(!info.size)throw new Error('backup_dump_empty');
  if(info.size>maxBytes)throw new Error('backup_dump_exceeds_limit');
  await runCommand('pg_restore',['--list',file],{spawn});
  const body=await readFile(file);
  const sha256=createHash('sha256').update(body).digest('hex');
  const uploaded=await storage.putObject({key,body,contentType:'application/vnd.postgresql.custom'});
  return{status:'uploaded',key,bytes:info.size,sha256,uploaded};
 }finally{
  await rm(dir,{recursive:true,force:true});
 }
}
export async function verifyPostgresBackupObject({storage,key,expectedBytes,expectedSha256,spawn=nodeSpawn,workingDirectory=tmpdir()}={}){
 if(!storage||typeof storage.getObject!=='function'||!key)throw new Error('backup_verify_missing_storage_or_key');
 const object=await storage.getObject(key);
 const body=Buffer.from(object);
 if(!body.length)throw new Error('backup_verify_empty_object');
 if(Number.isFinite(expectedBytes)&&body.length!==expectedBytes)throw new Error('backup_verify_size_mismatch');
 const sha256=createHash('sha256').update(body).digest('hex');
 if(expectedSha256&&sha256!==expectedSha256)throw new Error('backup_verify_checksum_mismatch');
 const dir=await mkdtemp(join(workingDirectory,'nexus-pg-verify-'));
 const file=join(dir,'downloaded.dump');
 try{
  await writeFile(file,body);
  await runCommand('pg_restore',['--list',file],{spawn});
  return{status:'verified',key,bytes:body.length,sha256};
 }finally{await rm(dir,{recursive:true,force:true});}
}

export async function hasDailyBackup({client,bucket,key}={}){
 if(!client||!bucket||!key)throw new Error('backup_check_missing_configuration');
 try{await client.send(new HeadObjectCommand({Bucket:bucket,Key:key}));return true;}
 catch(error){if(error?.$metadata?.httpStatusCode===404||error?.name==='NotFound'||error?.name==='NoSuchKey')return false;throw error;}
}


export function createR2BackupStorage(env=process.env){
 const required=['R2_ACCOUNT_ID','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_BUCKET_NAME','R2_ENDPOINT'];
 const missing=required.filter(name=>!env[name]);
 if(missing.length)throw new Error('backup_missing_R2_configuration:'+missing.join(','));
 const bucket=env.R2_BUCKET_NAME;
 const client=new S3Client({
  region:'auto',
  endpoint:env.R2_ENDPOINT||('https://'+env.R2_ACCOUNT_ID+'.r2.cloudflarestorage.com'),
  forcePathStyle:true,
  credentials:{accessKeyId:env.R2_ACCESS_KEY_ID,secretAccessKey:env.R2_SECRET_ACCESS_KEY}
 });
 return {
  hasObject:key=>hasDailyBackup({client,bucket,key}),
  putObject:({key,body,contentType})=>client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:body,ContentType:contentType})),
  getObject:async key=>{
   const response=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}));
   if(!response.Body)throw new Error('backup_r2_object_body_missing');
   return Buffer.from(await response.Body.transformToByteArray());
  },
  destroy:()=>client.destroy()
 };
}

export async function runDailyPostgresBackup({
 client,env=process.env,now=new Date(),spawn=nodeSpawn,workingDirectory=tmpdir(),
 toolchain=null,storageFactory=createR2BackupStorage
}={}){
 if(!client||typeof client.query!=='function')throw new Error('backup_missing_postgres_client');
 if(!env.DATABASE_URL)return{status:'not_configured',reason:'database_url_missing'};
 const r2Names=['R2_ACCOUNT_ID','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_BUCKET_NAME','R2_ENDPOINT'];
 const missingR2=r2Names.filter(name=>!env[name]);
 if(missingR2.length)return{status:'not_configured',reason:'r2_configuration_missing',missing:missingR2};
 const available=toolchain??await checkPostgresBackupTools({spawn});
 if(!available.available)return{status:'toolchain_unavailable',toolchain:available};
 const lock=await client.query("SELECT pg_try_advisory_lock(hashtext('nexus-postgres-daily-backup')) AS locked");
 if(!lock.rows?.[0]?.locked)return{status:'skipped_locked'};
 let storage;
 try{
  storage=storageFactory(env);
  const day=dateKey(now);
  const key='postgres/daily/nexus-'+day+'.dump';
  const markerKey='postgres/verified/nexus-'+day+'.json';
  if(await storage.hasObject(markerKey))return{status:'already_backed_up_verified',key};
  let result;
  if(await storage.hasObject(key)){
   result={status:'already_backed_up',key};
  }else{
   result=await createPostgresBackup({
   databaseUrl:env.DATABASE_URL,
   storage:{putObject:({key:objectKey,body,contentType})=>storage.putObject({key:objectKey,body,contentType})},
   now,spawn,workingDirectory
   });
  }
  const verification=await verifyPostgresBackupObject({storage,key,expectedBytes:result.bytes,expectedSha256:result.sha256,spawn,workingDirectory});
  await storage.putObject({key:markerKey,body:Buffer.from(JSON.stringify({verifiedAt:now.toISOString(),...verification})),contentType:'application/json'});
  return{status:result.status==='uploaded'?'uploaded_and_verified':'existing_backup_verified',key,bytes:verification.bytes,sha256:verification.sha256,verification:'pg_restore_list_passed'};
 }finally{
  try{storage?.destroy?.();}catch{}
  await client.query("SELECT pg_advisory_unlock(hashtext('nexus-postgres-daily-backup'))").catch(()=>{});
 }
}
