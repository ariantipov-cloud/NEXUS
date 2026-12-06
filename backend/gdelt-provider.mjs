import{normalizeCandidate,ProviderError}from'./providers.mjs';
const normalizeSeenDate=v=>{const s=String(v??'');return /^\\d{14}$/.test(s)?`${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}T${s.slice(8,10)}:${s.slice(10,12)}:${s.slice(12,14)}Z`:v??null;};
export function createGdeltProvider({fetchImpl=fetch,timeoutMs=10000,minIntervalMs=5000,cacheTtlMs=30000,clock=()=>Date.now()}={}){
 let lastRequestAt=0,queue=Promise.resolve();
 const cache=new Map();
 const wait=async(ms,signal)=>{
  if(signal?.aborted)throw signal.reason??new ProviderError('gdelt','request_aborted');
  if(ms<=0)return;
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(done,ms);
   function cleanup(){clearTimeout(timer);signal?.removeEventListener('abort',abort);}
   function done(){cleanup();resolve();}
   function abort(){cleanup();reject(signal.reason??new ProviderError('gdelt','request_aborted'));}
   signal?.addEventListener('abort',abort,{once:true});
  });
 };
 async function request(url,query,signal){
  const cached=cache.get(query);
  if(cached&&cached.expires>clock())return cached.rows;
  const task=queue.then(async()=>{
   if(signal?.aborted)throw signal.reason??new ProviderError('gdelt','request_aborted');
   const secondCache=cache.get(query);
   if(secondCache&&secondCache.expires>clock())return secondCache.rows;
   await wait(Math.max(0,minIntervalMs-(clock()-lastRequestAt)),signal);
   if(signal?.aborted)throw signal.reason??new ProviderError('gdelt','request_aborted');
   const controller=new AbortController(),abort=()=>controller.abort(signal?.reason);
   if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
   const timer=setTimeout(()=>controller.abort(new Error('GDELT request timed out')),timeoutMs);
   try{
    const r=await fetchImpl(url,{headers:{accept:'application/json'},redirect:'error',signal:controller.signal});
    lastRequestAt=clock();
    if(r.status===429)throw new ProviderError('gdelt','rate_limited',429);
    if(!r.ok)throw new ProviderError('gdelt','HTTP '+r.status,r.status);
    const type=r.headers?.get?.('content-type')??'';
    if(type&&!/json/i.test(type))throw new ProviderError('gdelt','unexpected_content_type');
    const data=await r.json();
    if(!Array.isArray(data.articles))throw new ProviderError('gdelt','invalid_article_response');
    cache.set(query,{rows:data.articles,expires:clock()+cacheTtlMs});
    return data.articles;
   }catch(e){
    if(e instanceof ProviderError)throw e;
    if(signal?.aborted)throw signal.reason??new ProviderError('gdelt','request_aborted');
    throw new ProviderError('gdelt',e.name==='AbortError'?'request_timeout':String(e.message??e));
   }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  });
  queue=task.catch(()=>{});
  return task;
 }
 return{name:'gdelt',costClass:'free',maxQueriesPerRun:1,async search(query,{limit=10,days=7,signal=null}={}){
  const url=new URL('https://api.gdeltproject.org/api/v2/doc/doc');
  url.searchParams.set('query',String(query).slice(0,400));
  url.searchParams.set('mode','ArtList');url.searchParams.set('format','json');
  url.searchParams.set('maxrecords',String(Math.min(50,Math.max(1,limit))));
  const timespanDays=days==null?7:Number(days);
  url.searchParams.set('timespan',Math.min(90,Math.max(1,Number.isFinite(timespanDays)?timespanDays:7))+'d');
  url.searchParams.set('sort','HybridRel');
  const articles=await request(url.toString(),String(query),signal);
  return articles.map(a=>({...normalizeCandidate('gdelt',{title:a.title,url:a.url,description:a.seendate?'Seen '+a.seendate+' · '+(a.domain??''):a.domain??'',publishedAt:normalizeSeenDate(a.seendate)}),attribution:'Data: The GDELT Project',attributionUrl:'https://www.gdeltproject.org/'}));
 }};
}
