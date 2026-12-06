import test from 'node:test';
import assert from 'node:assert/strict';
import {createR2Storage} from './r2-storage.mjs';

test('R2 configuration fails closed and reports missing variable names only',()=>{
 assert.throws(()=>createR2Storage({}),/r2_missing_configuration:R2_ACCOUNT_ID/);
});

test('R2 storage performs a write-read-delete round trip without exposing credentials',async()=>{
 const objects=new Map();
 const client={send:async command=>{
  const input=command.input;
  if(command.constructor.name==='PutObjectCommand'){objects.set(input.Key,{body:Buffer.from(input.Body),contentType:input.ContentType});return{};}
  if(command.constructor.name==='GetObjectCommand'){
   const item=objects.get(input.Key);
   if(!item)throw new Error('NoSuchKey');
   return{Body:{transformToByteArray:async()=>item.body},ContentType:item.contentType,Metadata:{}};
  }
  if(command.constructor.name==='DeleteObjectCommand'){objects.delete(input.Key);return{};}
  throw new Error('unexpected_s3_command');
 }};
 const storage=createR2Storage({
  accountId:'account-id',accessKeyId:'not-a-real-key',secretAccessKey:'not-a-real-secret',
  bucket:'nexus-backups',endpoint:'https://account-id.r2.cloudflarestorage.com',client
 });
 const result=await storage.checkConnection();
 assert.deepEqual(result,{ok:true,bucket:'nexus-backups',roundTripBytes:11});
 assert.equal(objects.size,0);
});

test('R2 rejects non-HTTPS or non-R2 endpoints',()=>{
 assert.throws(()=>createR2Storage({accountId:'a',accessKeyId:'b',secretAccessKey:'c',bucket:'d',endpoint:'http://example.com'}),/r2_invalid_endpoint/);
});

test('R2 rejects unsafe object keys',async()=>{
 const storage=createR2Storage({accountId:'a',accessKeyId:'b',secretAccessKey:'c',bucket:'nexus-backups',endpoint:'https://a.r2.cloudflarestorage.com',client:{send:async()=>({})}});
 await assert.rejects(()=>storage.putObject({key:'/absolute',body:'x'}),/r2_invalid_object_key/);
});
