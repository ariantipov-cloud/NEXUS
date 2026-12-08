import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';

export function createR2Storage({
  accountId=process.env.R2_ACCOUNT_ID,
  accessKeyId=process.env.R2_ACCESS_KEY_ID,
  secretAccessKey=process.env.R2_SECRET_ACCESS_KEY,
  bucket=process.env.R2_BUCKET_NAME,
  endpoint=process.env.R2_ENDPOINT,
  client=null
}={}){
  const missing=[];
  if(!accountId)missing.push('R2_ACCOUNT_ID');
  if(!accessKeyId)missing.push('R2_ACCESS_KEY_ID');
  if(!secretAccessKey)missing.push('R2_SECRET_ACCESS_KEY');
  if(!bucket)missing.push('R2_BUCKET_NAME');
  if(!endpoint)missing.push('R2_ENDPOINT');
  if(missing.length)throw new Error('r2_missing_configuration:'+missing.join(','));
  const url=new URL(endpoint);
  if(url.protocol!=='https:'||!url.hostname.endsWith('.r2.cloudflarestorage.com'))throw new Error('r2_invalid_endpoint');
  const s3=client??new S3Client({
    region:'auto',
    endpoint:url.origin,
    forcePathStyle:false,
    credentials:{accessKeyId,secretAccessKey},
    maxAttempts:3
  });
  return Object.freeze({
    bucket,
    async putObject({key,body,contentType='application/octet-stream',metadata={}}){
      if(typeof key!=='string'||!key||key.startsWith('/'))throw new Error('r2_invalid_object_key');
      const bytes=Buffer.isBuffer(body)?body:Buffer.from(body);
      await s3.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentType:contentType,Metadata:metadata}));
      return {bucket,key,bytes:bytes.length};
    },
    async getObject({key}){
      const response=await s3.send(new GetObjectCommand({Bucket:bucket,Key:key}));
      if(!response.Body)throw new Error('r2_empty_object_body');
      const body=Buffer.from(await response.Body.transformToByteArray());
      return {body,contentType:response.ContentType??null,metadata:response.Metadata??{}};
    },
    async deleteObject({key}){
      await s3.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));
      return {bucket,key,deleted:true};
    },
    async checkConnection(){
      const key='healthchecks/nexus-r2-'+Date.now()+'.txt';
      const expected=Buffer.from('nexus-r2-ok');
      try{
        await this.putObject({key,body:expected,contentType:'text/plain'});
        const actual=await this.getObject({key});
        if(!actual.body.equals(expected))throw new Error('r2_roundtrip_mismatch');
        return {ok:true,bucket,roundTripBytes:actual.body.length};
      }finally{
        await this.deleteObject({key}).catch(()=>{});
      }
    }
  });
}
