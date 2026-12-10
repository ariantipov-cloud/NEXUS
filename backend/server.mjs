import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {createNexusProviderStack} from './provider-stack.mjs';
import {createTelegramProvider} from './providers.mjs';
import {createNexusProductionServer} from './server-app.mjs';
import {postgresPoolOptions} from './postgres-ssl.mjs';
import {appendRankerRejectionSample,parseRankerRejectionCaptureRequest} from './ranker-rejection-capture.mjs';

const {Pool}=pg;
const isMainModule=Boolean(process.argv[1])&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1]);
const PUBLIC_DIR=resolve(dirname(fileURLToPath(import.meta.url)),'public');
const STATIC_ASSETS=new Map([['/','index.html'],['/index.html','index.html'],['/app.js','app.js'],['/feed-status.mjs','feed-status.mjs'],['/styles.css','styles.css'],['/manifest.webmanifest','manifest.webmanifest'],['/sw.js','sw.js']]);
const STATIC_TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json','.json':'application/json'};
async function staticAsset(pathname){const name=STATIC_ASSETS.get(pathname);if(!name)return null;try{const body=await readFile(resolve(PUBLIC_DIR,name));return{name,body};}catch{return null;}}
const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
function tokenMatches(expected,provided){
 if(!expected||!provided)return false;
 const a=Buffer.from(String(expected)),b=Buffer.from(String(provided));
 return a.length===b.length&&timingSafeEqual(a,b);
}
export function mapLegacySearchResults(result){
 const rows=Array.isArray(result?.results)?result.results:[];
 const openAiEvaluated=result?.diagnostics?.aiProviders?.evaluator==='openai'&&result?.diagnostics?.rankingMode==='ai';
 return rows.map(row=>{
  const provider=String(row.provider??row.source??'unknown');
  const primarySourceText=['hackernews','github'].includes(provider)?String(row.body??''):'';
  const mapped={
   url:row.url??row.canonicalUrl??null,
   title:String(row.title??''),
   snippet:String(row.body??row.summary??row.snippet??''),
   provider,
   publishedAt:row.publishedAt??null,
   relevance:Number(row.discoveryScore??row.match?.score??row.score??0)
  };
  if(primarySourceText.trim())mapped.primarySourceText=primarySourceText;
  if(openAiEvaluated&&Array.isArray(row.evidenceQuotes)){
   const quotes=row.evidenceQuotes.slice(0,3).map(item=>({text:String(typeof item==='string'?item:item?.text??'').slice(0,280),supports:String(typeof item==='object'?item?.supports??'':'').slice(0,160)})).filter(item=>item.text);
   const reason=String(row.aiReason??'').trim().slice(0,400),score=Number(row.aiRelevance);
   if(quotes.length&&reason.length>=10&&Number.isFinite(score)&&score>=.35&&score<=1)mapped.openAiEvaluation={evaluator:'openai',reason,score,quotes};
  }
  return mapped;
 }).filter(row=>typeof row.url==='string'&&/^https?:\/\//i.test(row.url));
}
export function createNexusHttpServer({api,providerRuntime,internalToken,logger=console,env=process.env}){
 if(!api?.handle||typeof providerRuntime?.discover!=='function')throw new TypeError('API handler and provider runtime are required');
 const server=createServer(async(req,res)=>{
  try{
   const host=req.headers.host??'localhost',url=new URL(req.url??'/',`http://${host}`);
   if((req.method==='GET'||req.method==='HEAD')&&STATIC_ASSETS.has(url.pathname)){
    const asset=await staticAsset(url.pathname);if(!asset){res.writeHead(404,{'content-type':'text/plain; charset=utf-8'});res.end('Not found');return;}
    const ext=asset.name.slice(asset.name.lastIndexOf('.'));
    res.writeHead(200,{'content-type':STATIC_TYPES[ext]??'application/octet-stream','cache-control':asset.name==='index.html'||asset.name==='sw.js'?'no-cache':'public, max-age=3600','x-content-type-options':'nosniff','referrer-policy':'strict-origin-when-cross-origin','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: https:; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'"});
    res.end(req.method==='HEAD'?undefined:asset.body);return;
   }
   if(req.method==='GET'&&url.pathname==='/health'){
    res.writeHead(200,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
    res.end(JSON.stringify({ok:true,service:'NEXUS Search API v2'}));return;
   }
   if(req.method==='GET'&&url.pathname==='/api/search'){
    if(!tokenMatches(internalToken,req.headers['x-nexus-internal-token'])){res.writeHead(401,{'content-type':'application/json'});res.end(JSON.stringify({error:'unauthorized'}));return;}
    const query=(url.searchParams.get('q')??'').trim();
    if(query.length<3||query.length>500){res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:'invalid_query'}));return;}
    const rankerRejectionCapture=parseRankerRejectionCaptureRequest(req.headers,env);
    const result=await providerRuntime.discover({query,profile:{},limit:20,persistKnowledge:false,...(rankerRejectionCapture?{rankerRejectionCapture}:{})});
    const diagnostics={...(result.diagnostics??{})};
    delete diagnostics.rankRejectionSamples;
    if(rankerRejectionCapture){
     const rankRejectionSamples=[];
     for(const sample of Array.isArray(result.diagnostics?.rankRejectionSamples)?result.diagnostics.rankRejectionSamples:[]){
      appendRankerRejectionSample(rankRejectionSamples,{candidate:{title:sample?.title??null,body:sample?.body??null},queryKind:rankerRejectionCapture.queryKind,reasonCode:sample?.reasonCode,pairOffset:rankerRejectionCapture.pairOffset},rankerRejectionCapture.limit);
     }
     if(rankRejectionSamples.length)diagnostics.rankRejectionSamples=rankRejectionSamples;
    }
    const body={query,results:mapLegacySearchResults(result),diagnostics};
    res.writeHead(200,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));return;
   }
   const chunks=[];let size=0;
   for await(const chunk of req){size+=chunk.length;if(size>1024*1024){res.writeHead(413,{'content-type':'application/json'});res.end(JSON.stringify({error:'request_too_large'}));return;}chunks.push(chunk);}
   const body=Buffer.concat(chunks);
   const headers=new Headers();
   for(const [key,value] of Object.entries(req.headers)){if(Array.isArray(value))for(const item of value)headers.append(key,item);else if(value!==undefined)headers.set(key,String(value));}
   headers.set('x-nexus-client-ip',String(req.socket.remoteAddress??'unknown').slice(0,128));
   const request=new Request(url,{method:req.method,headers,...(body.length?{body}: {})});
   const response=await api.handle(request);
   const responseHeaders=Object.fromEntries(response.headers.entries());
   res.writeHead(response.status,responseHeaders);
   res.end(Buffer.from(await response.arrayBuffer()));
  }catch(error){
   logger?.error?.('NEXUS HTTP request failed',{name:error?.name??'Error'});
   if(!res.headersSent){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:'internal_error'}));}
   else res.destroy();
  }
 });
 return server;
}

export function createTelegramProviderFromEnv({env=process.env,fetchImpl=fetch}={}){
 if(!env.NEXUS_MTPROTO_URL||!env.NEXUS_CONNECT_KEY)return null;
 const provider=createTelegramProvider(async(query,{limit=10,signal=null}={})=>{
  const endpoint=new URL('/api/search',env.NEXUS_MTPROTO_URL);
  endpoint.searchParams.set('q',String(query).slice(0,500));
  endpoint.searchParams.set('limit',String(Math.min(40,Math.max(1,Number(limit)||10))));
  const timeoutSignal=AbortSignal.timeout(12000);
  const requestSignal=signal?AbortSignal.any([signal,timeoutSignal]):timeoutSignal;
  const response=await fetchImpl(endpoint.toString(),{headers:{'x-nexus-connect-key':env.NEXUS_CONNECT_KEY,accept:'application/json'},signal:requestSignal});
  if(!response.ok)throw new Error('MTProto HTTP '+response.status);
  const data=await response.json();
  if(data?.ok!==true||!Array.isArray(data.items))throw new Error('MTProto returned an invalid search response');
  return data.items;
 });
 provider.costClass='free';
 return provider;
}

export async function createNexusRuntime({env=process.env,logger=console,fetchImpl=fetch}={}){
 if(!env.DATABASE_URL)throw new Error('DATABASE_URL is required');
 if(!env.NEXUS_INTERNAL_TOKEN)throw new Error('NEXUS_INTERNAL_TOKEN is required');
 if(!env.NEXUS_AUTH_SECRET&&env.NEXUS_AUTH_MODE!=='jwks')throw new Error('NEXUS_AUTH_SECRET is required for HS256 auth');
 const db=new Pool({...postgresPoolOptions(env,env.DATABASE_URL),max:10,connectionTimeoutMillis:10000,idleTimeoutMillis:30000});
 try{
  const telegramProvider=createTelegramProviderFromEnv({env,fetchImpl});
  const stack=createNexusProviderStack({db,env,fetchImpl,freeProviders:telegramProvider?[telegramProvider]:[],logger});
  const sources={async listPublicStatus(){const state=await stack.providerControlPlane.list();return state.providers.map(({id,capability,costClass,configured,implemented,enabled,lastTestStatus})=>({id,capability,costClass,configured,implemented,enabled,lastTestStatus}));}};
  const api=await createNexusProductionServer({db,env,sources,providerControlPlane:stack.providerControlPlane,providerRuntime:stack.providerRuntime,logger});
  const server=createNexusHttpServer({api,providerRuntime:stack.providerRuntime,internalToken:env.NEXUS_INTERNAL_TOKEN,logger,env});
  return{db,server,stack};
 }catch(error){await db.end().catch(()=>{});throw error;}
}
if(isMainModule){
 const {server,db}=await createNexusRuntime();
 const port=Number(process.env.PORT??3000);
 server.listen(port,'0.0.0.0',()=>console.log('NEXUS Search API v2 listening on '+port));
 const shutdown=async()=>{server.close();await db.end();};
 process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
}
