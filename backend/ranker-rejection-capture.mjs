import {constants,createCipheriv,createPublicKey,publicEncrypt,randomBytes} from 'node:crypto';

export const MAX_RANKER_REJECTION_CAPTURE_SAMPLES=10;
export const MAX_RANKER_REJECTION_SAMPLE_BYTES=16*1024;
export const MAX_RANKER_REJECTION_PAIR_OFFSET=1_000_000;
export const RANKER_REJECTION_CAPTURE_FLAG='NEXUS_RANKER_REJECTION_CAPTURE_ENABLED';
export const RANKER_REJECTION_CAPTURE_PUBLIC_KEY='NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY';

const CAPTURE_QUERY_KINDS=new Set(['pair_primary','pair_expanded']);
const CAPTURE_REASONS=new Set(['score_insufficient_topic_evidence','score_topic_not_visible_in_title']);
const byteLength=value=>Buffer.byteLength(JSON.stringify(value),'utf8');

export function isRankerRejectionCaptureEnabled(env=process.env){
 if(env?.RAILWAY_ENVIRONMENT_NAME!=='staging'||env?.[RANKER_REJECTION_CAPTURE_FLAG]!=='true')return false;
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
 if(!CAPTURE_QUERY_KINDS.has(queryKind)||!Number.isSafeInteger(pairOffset)||pairOffset<0||pairOffset>MAX_RANKER_REJECTION_PAIR_OFFSET)return null;
 if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_RANKER_REJECTION_CAPTURE_SAMPLES)return null;
 return{queryKind,pairOffset,limit};
}

export function appendRankerRejectionSample(samples,{candidate,queryKind,reasonCode,pairOffset},limit=MAX_RANKER_REJECTION_CAPTURE_SAMPLES){
 const cap=Number.isSafeInteger(limit)?Math.min(MAX_RANKER_REJECTION_CAPTURE_SAMPLES,Math.max(0,limit)):0;
 if(!Array.isArray(samples)||samples.length>=cap||!CAPTURE_QUERY_KINDS.has(queryKind)||!CAPTURE_REASONS.has(reasonCode))return false;
 if(!Number.isSafeInteger(pairOffset)||pairOffset<0||pairOffset>MAX_RANKER_REJECTION_PAIR_OFFSET)return false;
 const title=candidate?.title??null,body=candidate?.body??null;
 if((title!==null&&typeof title!=='string')||(body!==null&&typeof body!=='string'))return false;
 const sample={pairOffset,queryKind,reasonCode,title,body};
 if(byteLength(sample)>MAX_RANKER_REJECTION_SAMPLE_BYTES)return false;
 samples.push(sample);
 return true;
}

export function createWorkerRankerRejectionSample(sample,{interestA,interestB,queryKind}={}){
 if(!sample||!CAPTURE_QUERY_KINDS.has(queryKind)||sample.queryKind!==queryKind||!CAPTURE_REASONS.has(sample.reasonCode)||!Number.isSafeInteger(sample.pairOffset)||sample.pairOffset<0||sample.pairOffset>MAX_RANKER_REJECTION_PAIR_OFFSET)return null;
 if(typeof interestA!=='string'||!interestA.trim()||Buffer.byteLength(interestA,'utf8')>500)return null;
 if(typeof interestB!=='string'||!interestB.trim()||Buffer.byteLength(interestB,'utf8')>500)return null;
 const title=sample.title??null,body=sample.body??null;
 if((title!==null&&typeof title!=='string')||(body!==null&&typeof body!=='string'))return null;
 const payload={pairOffset:sample.pairOffset,queryKind,reasonCode:sample.reasonCode,interestA,interestB,title,body};
 return byteLength(payload)<=MAX_RANKER_REJECTION_SAMPLE_BYTES?payload:null;
}

export function encryptRankerRejectionSample(sample,publicKey){
 const expected=['body','interestA','interestB','pairOffset','queryKind','reasonCode','title'];
 if(!sample||Object.keys(sample).sort().join('|')!==expected.join('|')||!CAPTURE_QUERY_KINDS.has(sample.queryKind)||!CAPTURE_REASONS.has(sample.reasonCode)||!Number.isSafeInteger(sample.pairOffset)||sample.pairOffset<0||sample.pairOffset>MAX_RANKER_REJECTION_PAIR_OFFSET||typeof sample.interestA!=='string'||typeof sample.interestB!=='string'||(sample.title!==null&&typeof sample.title!=='string')||(sample.body!==null&&typeof sample.body!=='string')||typeof publicKey!=='string'||!publicKey.trim()||byteLength(sample)>MAX_RANKER_REJECTION_SAMPLE_BYTES)throw new TypeError('invalid_rejection_capture_sample');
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
