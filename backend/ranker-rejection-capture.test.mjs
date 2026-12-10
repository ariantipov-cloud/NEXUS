import test from 'node:test';
import assert from 'node:assert/strict';
import {constants,createDecipheriv,generateKeyPairSync,privateDecrypt} from 'node:crypto';
import {appendRankerRejectionSample,createRankerRejectionSampler,createWorkerRankerRejectionSample,encryptRankerRejectionSample,isRankerRejectionCaptureEnabled,MAX_RANKER_REJECTION_CAPTURE_SAMPLES,MAX_RANKER_REJECTION_SAMPLE_BYTES,MAX_RANKER_REJECTION_PAIR_OFFSET,MAX_RANKER_REJECTION_QUERY_CHARS,MAX_RANKER_REJECTION_URL_BYTES,parseRankerRejectionCaptureRequest} from './ranker-rejection-capture.mjs';

const enabledEnv=publicKey=>({RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'true',NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:publicKey,NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET:'5'});
const gateKeyPair=generateKeyPairSync('rsa',{modulusLength:2048});
const validPublicPem=gateKeyPair.publicKey.export({type:'spki',format:'pem'}).toString();

test('ranker rejection capture is off by default and fails closed outside staging or without a public key',()=>{
 assert.equal(isRankerRejectionCaptureEnabled({}),false);
 assert.equal(isRankerRejectionCaptureEnabled({...enabledEnv('public'),RAILWAY_ENVIRONMENT_NAME:'production'}),false);
 assert.equal(isRankerRejectionCaptureEnabled({...enabledEnv('public'),NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'false'}),false);
 assert.equal(isRankerRejectionCaptureEnabled({...enabledEnv('public'),NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:''}),false);
 const missingOffset=enabledEnv(validPublicPem);delete missingOffset.NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET;
 assert.equal(isRankerRejectionCaptureEnabled(missingOffset),false,'an unset pair scope disables capture');
 for(const offset of ['','-1','05','1000001'])assert.equal(isRankerRejectionCaptureEnabled({...enabledEnv(validPublicPem),NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET:offset}),false,`invalid pair scope ${offset} disables capture`);
 assert.equal(isRankerRejectionCaptureEnabled(enabledEnv(validPublicPem)),true);
 assert.equal(isRankerRejectionCaptureEnabled(enabledEnv(gateKeyPair.privateKey.export({type:'pkcs8',format:'pem'}).toString())),false,'a private key must never be accepted in a Railway environment variable');
});

test('Search API capture request accepts up to ten samples only for the configured pair offset and query kind',()=>{
 const env=enabledEnv(validPublicPem),headers={
  'x-nexus-ranker-rejection-capture':'true',
  'x-nexus-query-kind':'pair_expanded',
  'x-nexus-pair-offset':'5',
  'x-nexus-rejection-sample-limit':'10'
 };
 assert.deepEqual(parseRankerRejectionCaptureRequest(headers,env),{queryKind:'pair_expanded',pairOffset:5,limit:10});
 assert.deepEqual(parseRankerRejectionCaptureRequest({...headers,'x-nexus-rejection-sample-limit':'2'},env),{queryKind:'pair_expanded',pairOffset:5,limit:2});
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-rejection-sample-limit':'11'},env),null);
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-query-kind':'interest'},env),null);
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-pair-offset':'4'},env),null,'the Search API rejects an offset outside the configured scope');
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-pair-offset':'6'},env),null);
 assert.equal(parseRankerRejectionCaptureRequest({...headers,'x-nexus-pair-offset':String(MAX_RANKER_REJECTION_PAIR_OFFSET+1)},env),null);
 assert.equal(parseRankerRejectionCaptureRequest(headers,{...env,RAILWAY_ENVIRONMENT_NAME:'production'}),null);
 const missingOffset={...env};delete missingOffset.NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET;
 assert.equal(parseRankerRejectionCaptureRequest(headers,missingOffset),null);
 for(const offset of ['','-1','05','1000001'])assert.equal(parseRankerRejectionCaptureRequest(headers,{...env,NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET:offset}),null);
});

test('request-level reservoir sample is uniform across provider and rejection order',()=>{
 const rows=[
  {pairOffset:2,queryKind:'pair_primary',reasonCode:'score_insufficient_topic_evidence',query:'alpha beta',candidate:{provider:'github',title:'First title',body:'First body',url:'https://one.test/a',match:{score:.1,anchorCoverage:0,titleCoverage:0,bodyCoverage:0,topicCoverage:0}}},
  {pairOffset:2,queryKind:'pair_primary',reasonCode:'score_topic_not_visible_in_title',query:'alpha beta',candidate:{provider:'gdelt',title:'Second title',body:'Second body',url:'https://two.test/b',match:{score:.2,anchorCoverage:.5,titleCoverage:0,bodyCoverage:1,topicCoverage:1}}},
  {pairOffset:2,queryKind:'pair_primary',reasonCode:'score_insufficient_topic_evidence',query:'alpha beta',candidate:{provider:'hackernews',title:'Third title',body:'Third body',url:'https://three.test/c',match:{score:.3,anchorCoverage:.25,titleCoverage:0,bodyCoverage:.5,topicCoverage:.5}}}
 ];
 const selectedCounts=new Map(rows.map(row=>[row.candidate.provider,0]));
 const permutations=[
  [0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]
 ];
 for(const permutation of permutations)for(const thirdChoice of [0,1,2]){
  const reservoir=createRankerRejectionSampler({limit:2,randomIntForTest:(min,max)=>{assert.equal(min,0);assert.equal(max,3);return thirdChoice;}});
  assert.equal(reservoir.add({...rows[0],reasonCode:'constraint_must_have_missing'}),false,'non-allowlisted reasons do not enter the sampling population');
  for(const index of permutation)assert.equal(reservoir.add(rows[index]),true);
  assert.equal(reservoir.samples.length,2);
  for(const sample of reservoir.samples)selectedCounts.set(sample.provider,selectedCounts.get(sample.provider)+1);
 }
 assert.deepEqual([...selectedCounts.entries()].sort(),[['gdelt',12],['github',12],['hackernews',12]],'each provider is equally likely across all candidate orders and random outcomes');
});

test('sample capture allowlists diagnostic context, caps at ten, and skips oversized fields without truncation',()=>{
 const samples=[];
 for(let index=0;index<12;index++)assert.equal(appendRankerRejectionSample(samples,{
  pairOffset:2,
  queryKind:index%2?'pair_expanded':'pair_primary',
  reasonCode:index%2?'score_topic_not_visible_in_title':'score_insufficient_topic_evidence',
  query:'battery storage',
  candidate:{provider:'github',title:`source title ${index}`,body:`exact body ${index}`,url:`https://www.private.test/${index}?utm_source=fixture`,matchedQuery:'battery storage',match:{score:.2,anchorCoverage:.5,titleCoverage:0,bodyCoverage:1,topicCoverage:1,locationCoverage:null,matchedAnchors:['battery'],privateScore:'exclude'},relevance:.99,query:'private query',userId:'private-user',apiKey:'never-copy'}
 }),index<MAX_RANKER_REJECTION_CAPTURE_SAMPLES);
 assert.equal(samples.length,10);
 assert.deepEqual(Object.keys(samples[0]).sort(),['anchorCoverage','body','bodyCoverage','canonicalUrl','matchedQuery','pairOffset','provider','query','queryKind','reasonCode','score','title','titleCoverage','topicCoverage']);
 assert.equal(samples[0].body,'exact body 0');
 assert.equal(samples[0].canonicalUrl,'https://private.test/0');
 assert.equal(samples[0].provider,'github');
 assert.equal(samples[0].query,'battery storage');
 assert.equal(samples[0].matchedQuery,'battery storage');
 assert.deepEqual([samples[0].score,samples[0].anchorCoverage,samples[0].titleCoverage,samples[0].bodyCoverage,samples[0].topicCoverage],[.2,.5,0,1,1]);
 assert.equal(Object.hasOwn(samples[0],'locationCoverage'),false,'null coverage is omitted instead of serialized as a non-numeric field');
 assert.equal(Object.hasOwn(samples[0],'userId'),false);
 assert.equal(Object.hasOwn(samples[0],'apiKey'),false);
 assert.equal(appendRankerRejectionSample(samples,{pairOffset:0,queryKind:'pair_primary',reasonCode:'score_weak_overall_match',candidate:{title:'other',body:'body'}}),false);
 const largeBody='x'.repeat(MAX_RANKER_REJECTION_SAMPLE_BYTES);
 const oversized=[];
 assert.equal(appendRankerRejectionSample(oversized,{pairOffset:0,queryKind:'pair_primary',reasonCode:'score_insufficient_topic_evidence',query:'battery storage',candidate:{provider:'github',url:'https://example.test/source',title:'full title',body:largeBody,match:{score:.1,anchorCoverage:0,titleCoverage:0,bodyCoverage:0,topicCoverage:0}}}),false);
 assert.deepEqual(oversized,[],'the capture skips the full field instead of logging a truncated substitute');
 const complete={provider:'github',url:'https://example.test/source',title:'Title',body:'Body',match:{score:.1,anchorCoverage:0,titleCoverage:0,bodyCoverage:0,topicCoverage:0}};
 for(const bad of [
  {query:'q'.repeat(MAX_RANKER_REJECTION_QUERY_CHARS+1)},
  {candidate:{...complete,matchedQuery:'q'.repeat(MAX_RANKER_REJECTION_QUERY_CHARS+1)}},
  {candidate:{...complete,url:'https://example.test/source?access_token=secret'}},
  {candidate:{...complete,url:'https://example.test/source?auth_token=secret'}},
  {candidate:{...complete,url:'https://example.test/'+('x'.repeat(MAX_RANKER_REJECTION_URL_BYTES))}},
  {candidate:{...complete,provider:'unlisted-provider'}},
  {candidate:{...complete,match:{...complete.match,score:NaN}}}
 ])assert.equal(appendRankerRejectionSample([],{
  pairOffset:0,queryKind:'pair_primary',reasonCode:'score_insufficient_topic_evidence',query:'battery storage',candidate:complete,...bad
 }),false,'out-of-bound, unsafe, unallowlisted, or non-finite context is omitted');
});

test('hybrid encrypted payload decrypts to only the allowlisted sample fields',()=>{
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const pub=publicKey.export({type:'spki',format:'pem'}).toString();
 const sourceSamples=[];
 assert.equal(appendRankerRejectionSample(sourceSamples,{pairOffset:1,queryKind:'pair_expanded',reasonCode:'score_topic_not_visible_in_title',query:'whale songs seismic imaging',candidate:{provider:'github',title:'Exact source title',body:'Exact full source body',url:'https://private.test/a?utm_source=test',matchedQuery:'whale songs seismic imaging',match:{score:.1,anchorCoverage:.5,titleCoverage:0,bodyCoverage:1,topicCoverage:.5,locationCoverage:.25},userId:'excluded',sourceText:'excluded'}}),true);
 const sourceSample=sourceSamples[0];
 const payload=createWorkerRankerRejectionSample(sourceSample,{queryKind:'pair_expanded',interestA:'interest A',interestB:'interest B'});
 assert.deepEqual(Object.keys(payload).sort(),['anchorCoverage','body','bodyCoverage','canonicalUrl','interestA','interestB','locationCoverage','matchedQuery','pairOffset','provider','query','queryKind','reasonCode','score','title','titleCoverage','topicCoverage']);
 const envelope=encryptRankerRejectionSample(payload,pub);
 assert.deepEqual(Object.keys(envelope).sort(),['algorithm','ciphertext','encryptedKey','nonce','tag']);
 assert.equal(envelope.algorithm,'RSA-OAEP-256+A256GCM');
 const aesKey=privateDecrypt({key:privateKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(envelope.encryptedKey,'base64'));
 const decipher=createDecipheriv('aes-256-gcm',aesKey,Buffer.from(envelope.nonce,'base64'));
 decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
 const clear=Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()]).toString('utf8');
 assert.deepEqual(JSON.parse(clear),payload);
 assert.equal(payload.query,'whale songs seismic imaging');
 assert.equal(payload.matchedQuery,'whale songs seismic imaging');
 assert.equal(payload.canonicalUrl,'https://private.test/a');
 assert.deepEqual([payload.score,payload.anchorCoverage,payload.titleCoverage,payload.bodyCoverage,payload.topicCoverage,payload.locationCoverage],[.1,.5,0,1,.5,.25]);
 for(const forbidden of ['userId','sourceText','excluded'])assert.equal(clear.includes(forbidden),false,forbidden);
 assert.equal(createWorkerRankerRejectionSample({...sourceSample,userId:'must-be-rejected'},{queryKind:'pair_expanded',interestA:'interest A',interestB:'interest B'}),null,'the Worker rejects unsanitized Search API sample fields');
 assert.throws(()=>encryptRankerRejectionSample({...payload,rawDiagnostic:{private:true}},pub),/invalid_rejection_capture_sample/);
});
