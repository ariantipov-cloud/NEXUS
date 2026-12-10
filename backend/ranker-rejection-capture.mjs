import {constants,createCipheriv,createPublicKey,publicEncrypt,randomBytes,randomInt} from 'node:crypto';
import {canonicalizeEvidenceUrl} from './evidence-normalization.mjs';

export const MAX_RANKER_REJECTION_CAPTURE_SAMPLES=10;
export const MAX_RANKER_REJECTION_SAMPLE_BYTES=16*1024;
export const MAX_RANKER_REJECTION_PAIR_OFFSET=1_000_000;
export const MAX_RANKER_REJECTION_QUERY_CHARS=500;
export const MAX_RANKER_REJECTION_URL_BYTES=2048;
export const RANKER_REJECTION_CAPTURE_FLAG='NEXUS_RANKER_REJECTION_CAPTURE_ENABLED';
export const RANKER_REJECTION_CAPTURE_PUBLIC_KEY='NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY';
export const RANKER_REJECTION_CAPTURE_PAIR_OFFSET='NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET';

const CAPTURE_QUERY_KINDS=new Set(['pair_primary','pair_expanded']);
const CAPTURE_REASONS=new Set(['score_insufficient_topic_evidence','score_topic_not_visible_in_title']);
const CAPTURE_PROVIDERS=new Set(['brave','gdelt','github','hackernews','osm','rss','tavily']);
const REQUIRED_SAMPLE_FIELDS=['anchorCoverage','body','bodyCoverage','canonicalUrl','interestA','interestB','pairOffset','provider','query','queryKind','reasonCode','score','title','titleCoverage','topicCoverage'];
const OPTIONAL_SAMPLE_FIELDS=['locationCoverage','matchedQuery'];
const COVERAGE_FIELDS=['score','anchorCoverage','titleCoverage','bodyCoverage','topicCoverage','locationCoverage'];
const byteLength=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const validCoverage=value=>Number.isFinite(value)&&value>=0&&value<=1;
function capturedUrl(raw){
 if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>MAX_RANKER_REJECTION_URL_BYTES)return null;
 try{
  const parsed=new URL(raw);
  if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)return null;
  for(const name of parsed.searchParams.keys()){
   const key=name.toLowerCase().replace(/[^a-z0-9]/g,'');
   if(/^(?:(?:api|access|private|public|subscription|consumer|client))?key$/.test(key)||/(?:token|secret|password|passwd|pwd|authorization|auth|signature|credential|session)/.test(key))return null;
  }
  const canonical=canonicalizeEvidenceUrl(raw);
  return canonical&&Buffer.byteLength(canonical,'utf8')<=MAX_RANKER_REJECTION_URL_BYTES?canonical:null;
 }catch{return null;}
}
function validSampleFields(sample,{allowInterests=false}={}){
 if(!sample||typeof sample!=='object'||Array.isArray(sample))return false;
 const allowed=new Set([...REQUIRED_SAMPLE_FIELDS,...OPTIONAL_SAMPLE_FIELDS].filter(key=>allowInterests||!['interestA','interestB'].includes(key)));
 const required=REQUIRED_SAMPLE_FIELDS.filter(key=>allowInterests||!['interestA','interestB'].includes(key));
 const keys=Object.keys(sample);
 if(required.some(key=>!Object.hasOwn(sample,key))||keys.some(key=>!allowed.has(key)))return false;
 if(!CAPTURE_QUERY_KINDS.has(sample.queryKind)||!CAPTURE_REASONS.has(sample.reasonCode)||!Number.isSafeInteger(sample.pairOffset)||sample.pairOffset<0||sample.pairOffset>MAX_RANKER_REJECTION_PAIR_OFFSET)return false;
 if(typeof sample.query!=='string'||!sample.query.trim()||sample.query.length>MAX_RANKER_REJECTION_QUERY_CHARS)return false;
 if(typeof sample.matchedQuery==='string'&&(!sample.matchedQuery.trim()||sample.matchedQuery.length>MAX_RANKER_REJECTION_QUERY_CHARS))return false;
 if(sample.matchedQuery!==undefined&&typeof sample.matchedQuery!=='string')return false;
 if(!CAPTURE_PROVIDERS.has(sample.provider)||typeof sample.canonicalUrl!=='string'||capturedUrl(sample.canonicalUrl)!==sample.canonicalUrl)return false;
 if((sample.title!==null&&typeof sample.title!=='string')||(sample.body!==null&&typeof sample.body!=='string'))return false;
 if(COVERAGE_FIELDS.slice(0,5).some(key=>!validCoverage(sample[key])))return false;
 if(sample.locationCoverage!==undefined&&!validCoverage(sample.locationCoverage))return false;
 if(allowInterests&&(typeof sample.interestA!=='string'||!sample.interestA.trim()||Buffer.byteLength(sample.interestA,'utf8')>MAX_RANKER_REJECTION_QUERY_CHARS||typeof sample.interestB!=='string'||!sample.interestB.trim()||Buffer.byteLength(sample.interestB,'utf8')>MAX_RANKER_REJECTION_QUERY_CHARS))return false;
 return byteLength(sample)<=MAX_RANKER_REJECTION_SAMPLE_BYTES;
}

export function configuredRankerRejectionCapturePairOffset(env=process.env){
 const raw=env?.[RANKER_REJECTION_CAPTURE_PAIR_OFFSET];
 if(typeof raw!=='string'||!/^(?:0|[1-9]\d{0,6})$/.test(raw))return null;
 const pairOffset=Number(raw);
 return Number.isSafeInteger(pairOffset)&&pairOffset>=0&&pairOffset<=MAX_RANKER_REJECTION_PAIR_OFFSET?pairOffset:null;
}

export function isRankerRejectionCaptureEnabled(env=process.env){
 if(env?.RAILWAY_ENVIRONMENT_NAME!=='staging'||env?.[RANKER_REJECTION_CAPTURE_FLAG]!=='true')return false;
 if(configuredRankerRejectionCapturePairOffset(env)===null)return false;
 const value=env?.[RANKER_REJECTION_CAPTURE_PUBLIC_KEY];
 if(typeof value!=='string'||!value.trim()||/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value))return false;
 try{const key=createPublicKey(value);return key.asymmetricKeyType==='rsa'&&(key.asymmetricKeyDetails?.modulusLength??0)>=2048;}catch{return false;}
}

export function parseRankerRejectionCaptureRequest(headers,env=process.env){
 if(!isRankerRejectionCaptureEnabled(env)||headers?.['x-nexus-ranker-rejection-capture']!=='true')return null;
 const queryKind=headers?.['x-nexus-query-kind'];
 const rawPairOffset=headers?.['x-nexus-pair-offset'],rawLimit=headers?.['x-nexus-rejection-sample-limit'];
 if(!/^(?:0|[1-9]\d{0,6})$/.test(String(rawPairOffset??''))||!/^(?:[1-9]|10)$/.test(String(rawLimit??'')))return null;
 const pairOffset=Number(rawPairOffset),limit=Number(rawLimit);
 if(!CAPTURE_QUERY_KINDS.has(queryKind)||!Number.isSafeInteger(pairOffset)||pairOffset!==configuredRankerRejectionCapturePairOffset(env))return null;
 if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_RANKER_REJECTION_CAPTURE_SAMPLES)return null;
 return{queryKind,pairOffset,limit};
}

function createRankerRejectionSample({candidate,query,queryKind,reasonCode,pairOffset}){
 if(!CAPTURE_QUERY_KINDS.has(queryKind)||!CAPTURE_REASONS.has(reasonCode)||!Number.isSafeInteger(pairOffset)||pairOffset<0||pairOffset>MAX_RANKER_REJECTION_PAIR_OFFSET)return null;
 const title=candidate?.title??null,body=candidate?.body??null;
 if((title!==null&&typeof title!=='string')||(body!==null&&typeof body!=='string'))return null;
 const provider=candidate?.provider??candidate?.source;
 const canonicalUrl=capturedUrl(candidate?.canonicalUrl??candidate?.url);
 const matchedQuery=candidate?.matchedQuery;
 const match=candidate?.match??candidate;
 const sample={pairOffset,queryKind,reasonCode,query,...(matchedQuery!==undefined?{matchedQuery}:{}),provider,canonicalUrl,
  score:match?.score,anchorCoverage:match?.anchorCoverage,titleCoverage:match?.titleCoverage,bodyCoverage:match?.bodyCoverage,topicCoverage:match?.topicCoverage,
  ...(Number.isFinite(match?.locationCoverage)?{locationCoverage:match.locationCoverage}:{}),title,body};
 return validSampleFields(sample)?sample:null;
}

export function appendRankerRejectionSample(samples,input,limit=MAX_RANKER_REJECTION_CAPTURE_SAMPLES){
 const cap=Number.isSafeInteger(limit)?Math.min(MAX_RANKER_REJECTION_CAPTURE_SAMPLES,Math.max(0,limit)):0;
 if(!Array.isArray(samples)||samples.length>=cap)return false;
 const sample=createRankerRejectionSample(input??{});
 if(!sample)return false;
 samples.push(sample);
 return true;
}

export function createRankerRejectionSampler({limit=1,randomIntForTest=randomInt}={}){
 const cap=Number.isSafeInteger(limit)?Math.min(MAX_RANKER_REJECTION_CAPTURE_SAMPLES,Math.max(0,limit)):0;
 if(typeof randomIntForTest!=='function')throw new TypeError('invalid_rejection_capture_rng');
 const samples=[];let seen=0;
 return{samples,add(input){
  const sample=createRankerRejectionSample(input??{});
  if(!sample||cap===0||!Number.isSafeInteger(seen+1))return false;
  seen++;
  if(samples.length<cap){samples.push(sample);return true;}
  let slot;try{slot=randomIntForTest(0,seen);}catch{return false;}
  if(!Number.isSafeInteger(slot)||slot<0||slot>=seen)return false;
  if(slot<cap)samples[slot]=sample;
  return true;
 }};
}

export function createWorkerRankerRejectionSample(sample,{interestA,interestB,queryKind}={}){
 if(!CAPTURE_QUERY_KINDS.has(queryKind)||sample?.queryKind!==queryKind||!validSampleFields(sample))return null;
 const payload={...sample,interestA,interestB};
 return validSampleFields(payload,{allowInterests:true})?payload:null;
}

export function encryptRankerRejectionSample(sample,publicKey){
 if(!validSampleFields(sample,{allowInterests:true})||typeof publicKey!=='string'||!publicKey.trim())throw new TypeError('invalid_rejection_capture_sample');
 const aesKey=randomBytes(32),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',aesKey,nonce);
 const ciphertext=Buffer.concat([cipher.update(JSON.stringify(sample),'utf8'),cipher.final()]);
 const encryptedKey=publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},aesKey);
 return{
  algorithm:'RSA-OAEP-256+A256GCM',
  encryptedKey:encryptedKey.toString('base64'),
  nonce:nonce.toString('base64'),
  tag:cipher.getAuthTag().toString('base64'),
  ciphertext:ciphertext.toString('base64')
 };
}
