import test from 'node:test';
import assert from 'node:assert/strict';
import {constants,createDecipheriv,generateKeyPairSync,privateDecrypt} from 'node:crypto';
import {appendRankerRejectionSample,createWorkerRankerRejectionSample,encryptRankerRejectionSample,isRankerRejectionCaptureEnabled,MAX_RANKER_REJECTION_CAPTURE_SAMPLES,MAX_RANKER_REJECTION_SAMPLE_BYTES,MAX_RANKER_REJECTION_PAIR_OFFSET,parseRankerRejectionCaptureRequest} from './ranker-rejection-capture.mjs';

const enabledEnv=publicKey=>({RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'true',NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:publicKey});
const gateKeyPair=generateKeyPairSync('rsa',{modulusLength:2048});
const validPublicPem=gateKeyPair.publicKey.export({type:'spki',format:'pem'}).toString();

test('ranker rejection capture is off by default and fails closed outside staging or without a public key',()=>{
 assert.equal(isRankerRejectionCaptureEnabled({}),false);
 assert.equal(isRankerRejectionCaptureEnabled({...enabledEnv('public'),RAILWAY_ENVIRONMENT_NAME:'production'}),false);
 assert.equal(isRankerRejectionCaptureEnabled({...enabledEnv('public'),NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'false'}),false);
 assert.equal(isRankerRejectionCaptureEnabled({...enabledEnv('public'),NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:''}),false);
 assert.equal(isRankerRejectionCaptureEnabled(enabledEnv(validPublicPem)),true);
 assert.equal(isRankerRejectionCaptureEnabled(enabledEnv(gateKeyPair.privateKey.export({type:'pkcs8',format:'pem'}).toString())),false,'a private key must never be accepted in a Railway environment variable');
});

test('Search API capture request requires a bounded pair offset, pair query kind, and cap at ten',()=>{
 const env=enabledEnv(validPublicPem),headers={
  'x-nexus-ranker-rejection-capture':'true',
  'x-nexus-query-kind':'pair_expanded',
  'x-nexus-pair-offset':'5',
  'x-nexus-rejection-sample-limit':'10'
 };
 assert.deepEqual(parseRankerRejectionCaptureRequest(headers,env),{queryKind:'pair_expanded',pairOffset:5,limit:10});
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-rejection-sample-limit':'11'},env),null);
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-query-kind':'interest'},env),null);
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-pair-offset':'6'},env)?.pairOffset,6,'real Worker pair offsets can be greater than the displayed diagnostic slot count');
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-pair-offset':String(MAX_RANKER_REJECTION_PAIR_OFFSET+1)},env),null);
 assert.equal(parseRankerRejectionCaptureRequest(headers,{...env,RAILWAY_ENVIRONMENT_NAME:'production'}),null);
});

test('sample capture allowlists exact title/body and two rejection codes, caps at ten, and skips oversized bodies without truncation',()=>{
 const samples=[];
 for(let index=0;index<12;index++)assert.equal(appendRankerRejectionSample(samples,{
  pairOffset:2,
  queryKind:index%2?'pair_expanded':'pair_primary',
  reasonCode:index%2?'score_topic_not_visible_in_title':'score_insufficient_topic_evidence',
  candidate:{title:`source title ${index}`,body:`exact body ${index}`,url:`https://private.test/${index}`,relevance:.99,query:'private query',userId:'private-user'}
 }),index<MAX_RANKER_REJECTION_CAPTURE_SAMPLES);
 assert.equal(samples.length,10);
 assert.deepEqual(Object.keys(samples[0]).sort(),['body','pairOffset','queryKind','reasonCode','title']);
 assert.equal(samples[0].body,'exact body 0');
 assert.equal(appendRankerRejectionSample(samples,{pairOffset:0,queryKind:'pair_primary',reasonCode:'score_weak_overall_match',candidate:{title:'other',body:'body'}}),false);
 const largeBody='x'.repeat(MAX_RANKER_REJECTION_SAMPLE_BYTES);
 const oversized=[];
 assert.equal(appendRankerRejectionSample(oversized,{pairOffset:0,queryKind:'pair_primary',reasonCode:'score_insufficient_topic_evidence',candidate:{title:'full title',body:largeBody}}),false);
 assert.deepEqual(oversized,[],'the capture skips the full field instead of logging a truncated substitute');
});

test('hybrid encrypted payload decrypts to only the allowlisted sample fields',()=>{
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const pub=publicKey.export({type:'spki',format:'pem'}).toString();
 const sourceSample={pairOffset:1,queryKind:'pair_expanded',reasonCode:'score_topic_not_visible_in_title',title:'Exact source title',body:'Exact full source body',url:'https://private.test/a',score:.1};
 const payload=createWorkerRankerRejectionSample(sourceSample,{queryKind:'pair_expanded',interestA:'interest A',interestB:'interest B'});
 assert.deepEqual(Object.keys(payload).sort(),['body','interestA','interestB','pairOffset','queryKind','reasonCode','title']);
 const envelope=encryptRankerRejectionSample(payload,pub);
 assert.deepEqual(Object.keys(envelope).sort(),['algorithm','ciphertext','encryptedKey','nonce','tag']);
 assert.equal(envelope.algorithm,'RSA-OAEP-256+A256GCM');
 const aesKey=privateDecrypt({key:privateKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(envelope.encryptedKey,'base64'));
 const decipher=createDecipheriv('aes-256-gcm',aesKey,Buffer.from(envelope.nonce,'base64'));
 decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
 const clear=Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()]).toString('utf8');
 assert.deepEqual(JSON.parse(clear),payload);
 assert.equal(clear.includes('private.test'),false);
});
