import {spawn as nodeSpawn} from 'node:child_process';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {HeadObjectCommand} from '@aws-sdk/client-s3';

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
  const uploaded=await storage.putObject({key,body,contentType:'application/vnd.postgresql.custom'});
  return{status:'uploaded',key,bytes:info.size,uploaded};
 }finally{
  await rm(dir,{recursive:true,force:true});
 }
}
export async function hasDailyBackup({client,bucket,key}={}){
 if(!client||!bucket||!key)throw new Error('backup_check_missing_configuration');
 try{await client.send(new HeadObjectCommand({Bucket:bucket,Key:key}));return true;}
 catch(error){if(error?.$metadata?.httpStatusCode===404||error?.name==='NotFound'||error?.name==='NoSuchKey')return false;throw error;}
}
