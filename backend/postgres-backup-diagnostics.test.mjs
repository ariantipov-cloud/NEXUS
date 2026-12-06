import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {checkPostgresBackupTools} from './postgres-backup.mjs';

function fakeSpawn(missing=[]){
 const calls=[];
 const spawn=(command,args)=>{
  calls.push({command,args});
  if(missing.includes(command)){const error=new Error('not found');error.code='ENOENT';throw error;}
  const child=new EventEmitter();
  queueMicrotask(()=>child.emit('close',0));
  return child;
 };
 return{spawn,calls};
}

test('backup diagnostics report both required PostgreSQL client tools',async()=>{
 const {spawn,calls}=fakeSpawn();
 const result=await checkPostgresBackupTools({spawn});
 assert.deepEqual(result,{available:true,pgDump:true,pgRestore:true});
 assert.deepEqual(calls.map(x=>x.command).sort(),['pg_dump','pg_restore']);
 assert.ok(calls.every(x=>x.args[0]==='--version'));
});

test('backup diagnostics fail closed when either PostgreSQL client tool is missing',async()=>{
 const {spawn}=fakeSpawn(['pg_dump']);
 const result=await checkPostgresBackupTools({spawn});
 assert.deepEqual(result,{available:false,pgDump:false,pgRestore:true});
});
