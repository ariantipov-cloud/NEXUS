/**
 * Provider adapters for NEXUS.
 * No keys are embedded. Inject fetchImpl for tests.
 */
export class ProviderError extends Error {
 constructor(provider,message,status=null){super(message);this.name='ProviderError';this.provider=provider;this.status=status;}
}
const clean = v => String(v??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const safeHttpUrl = raw => {try{const u=new URL(String(raw??''));return ['http:','https:'].includes(u.protocol)&&!!u.hostname;}catch{return false;}};
const canonicalize = raw => {
 try {
  const u=new URL(raw); u.hash='';
  for(const k of [...u.searchParams.keys()]) if(/^(utm_|fbclid|gclid|ref$|source$)/i.test(k))u.searchParams.delete(k);
  u.hostname=u.hostname.toLowerCase(); return u.toString().replace(/\/$/,'');
 } catch {return String(raw??'').trim();}
};
export function normalizeCandidate(provider,row={}){
 const url=row.url??row.link??row.href??'';
 const title=clean(row.title??row.name??'');
 const body=clean(row.description??row.snippet??row.content??row.text??'');
 return {provider,source:provider,title,body,url,canonicalUrl:canonicalize(url),publishedAt:row.publishedAt??row.published_at??row.age??row.date??null,category:row.category??null,location:row.location??row.city??null,raw:row};
}
async function requestJson(fetchImpl,url,init,provider,timeoutMs,externalSignal=null){
 const controller=new AbortController(); const abort=()=>controller.abort(externalSignal?.reason); if(externalSignal?.aborted)abort();else externalSignal?.addEventListener('abort',abort,{once:true}); const timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const res=await fetchImpl(url,{...init,signal:controller.signal});
  if(!res.ok)throw new ProviderError(provider,`HTTP ${res.status}`,res.status);
  return await res.json();
 }catch(e){
  if(e instanceof ProviderError)throw e;
  throw new ProviderError(provider,e.name==='AbortError'?'request_timeout':String(e.message??e));
 }finally{clearTimeout(timer);externalSignal?.removeEventListener('abort',abort);}
}
export function createBraveProvider({apiKey,fetchImpl=fetch,timeoutMs=9000,country='ALL',searchLang=null}={}){
 if(!apiKey)throw new Error('Brave API key is required');
 return {name:'brave',async search(query,{limit=10,freshness=null,language=null,signal=null}={}){
  const url='https://api.search.brave.com/res/v1/web/search';
  const requestedLanguage=String(language??'').trim().toLowerCase().split(/[-_]/)[0];
  const effectiveLanguage=/^[a-z]{2}$/.test(requestedLanguage)&&requestedLanguage!=='un'?requestedLanguage:searchLang;
  const body={q:query,count:Math.min(20,Math.max(1,limit)),country,...(effectiveLanguage?{search_lang:effectiveLanguage}:{}),extra_snippets:true,text_decorations:false};
  if(freshness)body.freshness=freshness;
  const data=await requestJson(fetchImpl,url,{method:'POST',headers:{'Content-Type':'application/json','X-Subscription-Token':apiKey},body:JSON.stringify(body)},'brave',timeoutMs,signal);
  return (data.web?.results??[]).map(r=>normalizeCandidate('brave',{title:r.title,url:r.url,description:[r.description,...(r.extra_snippets??[])].filter(Boolean).join(' '),publishedAt:r.page_age??r.age??null}));
 }};
}
export function createTavilyProvider({apiKey,fetchImpl=fetch,timeoutMs=9000,searchDepth='basic'}={}){
 if(!apiKey)throw new Error('Tavily API key is required');
 return {name:'tavily',maxQueriesPerRun:1,async search(query,{limit=10,topic='general',days=null,signal=null}={}){
  const data=await requestJson(fetchImpl,'https://api.tavily.com/search',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${apiKey}`},body:JSON.stringify({query,max_results:Math.min(20,Math.max(1,limit)),search_depth:searchDepth,topic,...(days?{days}:{}),include_answer:false,include_raw_content:false})},'tavily',timeoutMs,signal);
  return (data.results??[]).map(r=>normalizeCandidate('tavily',{title:r.title,url:r.url,description:r.content,publishedAt:r.published_date??null}));
 }};
}

/** Public GitHub issues and repository discovery. Unauthenticated public API; cache and throttle in production. */
export function createGitHubProvider({fetchImpl=fetch,timeoutMs=9000}={}){
 return {name:'github',maxQueriesPerRun:1,async search(query,{limit=8,signal=null}={}){
  const url=new URL('https://api.github.com/search/issues');
  url.searchParams.set('q',String(query).slice(0,180)+' is:public');
  url.searchParams.set('per_page',String(Math.min(10,Math.max(1,limit))));
  const data=await requestJson(fetchImpl,url.toString(),{headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}},'github',timeoutMs,signal);
  return (data.items??[]).map(r=>normalizeCandidate('github',{title:r.title,url:r.html_url,description:r.body??'',publishedAt:r.created_at}));
 }};
}
/** Hacker News public Algolia search, useful for projects, launches and help requests. */
export function createHackerNewsProvider({fetchImpl=fetch,timeoutMs=9000}={}){
 return {name:'hackernews',maxQueriesPerRun:1,async search(query,{limit=8,days=null,signal=null}={}){
  const url=new URL('https://hn.algolia.com/api/v1/search_by_date');
  url.searchParams.set('query',String(query).slice(0,180));
  url.searchParams.set('tags','story');
  url.searchParams.set('hitsPerPage',String(Math.min(10,Math.max(1,limit))));
  if(days)url.searchParams.set('numericFilters',`created_at_i>${Math.floor(Date.now()/1000)-days*86400}`);
  const data=await requestJson(fetchImpl,url.toString(),{headers:{Accept:'application/json'}},'hackernews',timeoutMs,signal);
  return (data.hits??[]).map(r=>normalizeCandidate('hackernews',{title:r.title??r.story_title,url:r.url??(r.objectID?`https://news.ycombinator.com/item?id=${r.objectID}`:''),description:r.story_text??r.comment_text??'',publishedAt:r.created_at})).filter(r=>r.url);
 }};
}


/**
 * Bounded OpenStreetMap discovery via Nominatim + Overpass.
 * Requires an explicit location in the query plan; never runs a global scan.
 * Public endpoints are throttled and results are cached in-process.
 */
export function createOsmProvider({fetchImpl=fetch,timeoutMs=15000,radiusMeters=5000,maxElements=60,cacheTtlMs=15*60*1000,minIntervalMs=1000,nominatimUrl='https://nominatim.openstreetmap.org/search',overpassUrl='https://overpass-api.de/api/interpreter',userAgent='NEXUS/0.1'}={}){
 const cache=new Map(); let lastRequestAt=0;
 const pause=async(signal=null)=>{const wait=Math.max(0,minIntervalMs-(Date.now()-lastRequestAt));if(signal?.aborted)throw signal.reason??new ProviderError('osm','request_aborted');if(wait)await new Promise((resolve,reject)=>{const timer=setTimeout(done,wait);function cleanup(){clearTimeout(timer);signal?.removeEventListener('abort',abort);}function done(){cleanup();lastRequestAt=Date.now();resolve();}function abort(){cleanup();reject(signal.reason??new ProviderError('osm','request_aborted'));}signal?.addEventListener('abort',abort,{once:true});});else lastRequestAt=Date.now();};
 const getJson=async(url,init={},signal=null)=>requestJson(fetchImpl,url,{...init,headers:{'User-Agent':userAgent,Accept:'application/json',...(init.headers??{})}},'osm',timeoutMs,signal);
 const geocode=async(location,signal=null)=>{
  const key='geo:'+location.toLowerCase();
  const cached=cache.get(key);if(cached&&cached.expires>Date.now())return cached.value;
  if(signal?.aborted)throw new ProviderError('osm','request_aborted');await pause(signal);const url=new URL(nominatimUrl);url.searchParams.set('q',location);url.searchParams.set('format','jsonv2');url.searchParams.set('limit','1');
  const rows=await getJson(url.toString(),{},signal);const row=rows?.[0];
  if(!row||!Number.isFinite(Number(row.lat))||!Number.isFinite(Number(row.lon)))return null;
  const value={lat:Number(row.lat),lon:Number(row.lon),label:clean(row.display_name??location).split(',').slice(0,3).join(', ')};
  cache.set(key,{value,expires:Date.now()+cacheTtlMs});return value;
 };
 return {name:'osm',maxQueriesPerRun:1,async search(query,{locations=[],limit=8,signal=null}={}){
  const location=Array.isArray(locations)?locations.find(x=>typeof x==='string'&&x.trim()):null;
  if(!location)return [];
  const place=String(location).replace(/[_-]+/g,' ').trim();if(!place)return [];
  if(signal?.aborted)throw new ProviderError('osm','request_aborted');const center=await geocode(place,signal);if(!center)return [];
  const radius=Math.min(10000,Math.max(500,Number(radiusMeters)||5000));
  const count=Math.min(100,Math.max(1,Number(maxElements)||60));
  const q=`[out:json][timeout:15];(nwr(around:${radius},${center.lat},${center.lon})[tourism];nwr(around:${radius},${center.lat},${center.lon})[leisure];nwr(around:${radius},${center.lat},${center.lon})[amenity];nwr(around:${radius},${center.lat},${center.lon})[natural];nwr(around:${radius},${center.lat},${center.lon})[route]; );out center ${count};`;
  const key='pois:'+place.toLowerCase()+':'+radius;let rows=cache.get(key);
  if(rows&&rows.expires>Date.now())return rows.value.slice(0,limit);
  await pause(signal);const data=await getJson(overpassUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({data:q}).toString()},signal);
  const results=(data.elements??[]).map(el=>{
   const tags=el.tags??{},name=clean(tags.name??tags.brand??tags.operator??'');
   if(!name)return null;
   const lat=Number(el.lat??el.center?.lat),lon=Number(el.lon??el.center?.lon);
   const details=Object.entries(tags).filter(([k])=>['tourism','leisure','amenity','natural','route','sport','access','opening_hours'].includes(k)).map(([k,v])=>`${k}: ${v}`).join('; ');
   const semanticTags=[];
   if(tags.leisure==='park'||tags.leisure==='garden')semanticTags.push('park green space outdoor recreation nature walking picnic парк сад зелёная зона прогулки отдых');
   if(tags.natural==='beach'||tags.sport==='swimming')semanticTags.push('beach coast swimming sea outdoor recreation пляж море побережье плавание купание');
   if(tags.route==='bicycle'||tags.route==='mtb'||tags.bicycle==='yes')semanticTags.push('cycling bicycle bike route велосипед велосипедный маршрут велопрогулка');
   if(tags.tourism==='attraction'||tags.tourism==='viewpoint')semanticTags.push('tourist attraction sightseeing viewpoint достопримечательность экскурсия смотровая площадка');
   if(tags.leisure==='sports_centre'||tags.leisure==='pitch')semanticTags.push('sports fitness activity спорт фитнес тренировка спортивная площадка');
   if(tags.amenity==='restaurant'||tags.amenity==='cafe')semanticTags.push('food restaurant cafe dining еда ресторан кафе обед');
   const type=el.type??'node',id=el.id;
   return normalizeCandidate('osm',{title:name,url:`https://www.openstreetmap.org/${type}/${id}`,description:[details,...semanticTags].filter(Boolean).join('; ')||'OpenStreetMap map feature',location:center.label,category:null});
  }).filter(Boolean);
  cache.set(key,{value:results,expires:Date.now()+cacheTtlMs});
  return results.slice(0,limit);
 }};
}

/** Inject the existing Telegram MTProto search function; do not scrape private data. */
export function createTelegramProvider(searchFn){
 if(typeof searchFn!=='function')throw new Error('Telegram search function is required');
 return {name:'telegram',async search(query,options={}){if(options.signal?.aborted)throw new ProviderError('telegram','request_aborted');const rows=await searchFn(query,options);return (rows??[]).map(r=>normalizeCandidate('telegram',{...r,url:r.url??r.messageUrl??r.link,description:r.body??r.text??r.message,publishedAt:r.publishedAt??r.date,category:r.category,location:r.location}));}};
}
export async function searchProviders({plan,providers,limitPerVariant=8,timeoutMs=10000,signal=null}){
 const tasks=[],providerCalls=new Map();
 for(const variant of plan.execution??[]){
  const scope=plan.intent?.sourceScope??'all';
  const eligible=providers.filter(p=>(scope==='telegram'?p.name==='telegram':scope==='web'?p.name!=='telegram':true)&&(!Number.isSafeInteger(p.maxQueriesPerRun)||(providerCalls.get(p.name)??0)<p.maxQueriesPerRun));
  for(const provider of eligible){providerCalls.set(provider.name,(providerCalls.get(provider.name)??0)+1);tasks.push((async()=>{
   let timer;const controller=new AbortController(),abortExternal=()=>controller.abort(signal?.reason);if(signal?.aborted)abortExternal();else signal?.addEventListener('abort',abortExternal,{once:true});
   try{
    const dateFilter=plan.intent?.dateFilter??'none';
    const days=dateFilter==='48h'?2:dateFilter==='7d'?7:dateFilter==='30d'?30:null;
    const freshness=dateFilter==='48h'?'pd':dateFilter==='7d'?'pw':dateFilter==='30d'?'pm':null;
    const providerOptions={signal:controller.signal,limit:limitPerVariant,topic:plan.intent?.category==='news'?'news':'general',days,freshness,category:plan.intent?.category??'general',locations:plan.intent?.locations??[],language:plan.language??'und',sourceScope:plan.intent?.sourceScope??'all'};
    const timeout=new Promise((_,rej)=>{timer=setTimeout(()=>{controller.abort(new Error('Provider orchestration timed out'));rej(new ProviderError(provider.name,'orchestrator_timeout'));},timeoutMs);});
    const cancelled=new Promise((_,rej)=>{if(signal?.aborted){controller.abort(signal.reason);rej(signal.reason??new ProviderError(provider.name,'request_aborted'));return;}const onAbort=()=>{controller.abort(signal.reason);rej(signal.reason??new ProviderError(provider.name,'request_aborted'));};signal?.addEventListener('abort',onAbort,{once:true});controller.signal.addEventListener('abort',()=>signal?.removeEventListener('abort',onAbort),{once:true});});
    const received=await Promise.race([provider.search(variant.query,providerOptions),timeout,cancelled]);
    if(!Array.isArray(received))throw new ProviderError(provider.name,'invalid_provider_response');
    const results=received.filter(row=>row&&typeof row==='object'&&!Array.isArray(row)&&safeHttpUrl(row.url??row.canonicalUrl)&&(String(row.title??'').trim()||String(row.body??row.description??'').trim()));
    return {provider:provider.name,query:variant.query,results,rejectedCount:received.length-results.length};
   }catch(error){return {provider:provider.name,query:variant.query,results:[],rejectedCount:0,error:{name:error.name,message:error.message,status:error.status??null}};}
   finally{if(timer)clearTimeout(timer);if(!controller.signal.aborted)controller.abort();signal?.removeEventListener('abort',abortExternal);}
  })());}
 }
 const batches=await Promise.all(tasks);
 const byIdentity=new Map(),results=[];
 for(const batch of batches)for(const row of batch.results){
  const normalizedUrl=canonicalize(row.url??row.canonicalUrl);
  const key=normalizedUrl||`${row.title}|${row.body}`;
  if(!key)continue;
  const sourceEvidence={provider:batch.provider,matchedQuery:batch.query,url:row.url??null,publisherDomain:row.publisherDomain??row.sourceDomain??null,title:String(row.title??'').slice(0,1000)||null,snippet:String(row.body??'').slice(0,1000)||null,publishedAt:row.publishedAt??null};
  const existingIndex=byIdentity.get(key);
  if(existingIndex!==undefined){
   const existing=results[existingIndex];
   const evidenceKey=JSON.stringify(sourceEvidence);
   if(!existing.sourceProvenance.some(item=>JSON.stringify(item)===evidenceKey))existing.sourceProvenance.push(sourceEvidence);
   if(!existing.sourceProviders.includes(batch.provider))existing.sourceProviders.push(batch.provider);
   if(!existing.matchedQueries.includes(batch.query))existing.matchedQueries.push(batch.query);
   continue;
  }
  byIdentity.set(key,results.length);
  results.push({...row,canonicalUrl:normalizedUrl,matchedQuery:batch.query,matchedQueries:[batch.query],sourceProviders:[batch.provider],sourceProvenance:[sourceEvidence]});
 }
 return {results,providerRuns:batches.map(({provider,query,results,error,rejectedCount=0})=>({provider,query,count:results.length,rejectedCount,error:error??null}))};
}
