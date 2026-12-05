/**
 * Provider adapters for NEXUS.
 * No keys are embedded. Inject fetchImpl for tests.
 */
export class ProviderError extends Error {
 constructor(provider,message,status=null){super(message);this.name='ProviderError';this.provider=provider;this.status=status;}
}
const clean = v => String(v??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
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
async function requestJson(fetchImpl,url,init,provider,timeoutMs){
 const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{
  const res=await fetchImpl(url,{...init,signal:controller.signal});
  if(!res.ok)throw new ProviderError(provider,`HTTP ${res.status}`,res.status);
  return await res.json();
 }catch(e){
  if(e instanceof ProviderError)throw e;
  throw new ProviderError(provider,e.name==='AbortError'?'request_timeout':String(e.message??e));
 }finally{clearTimeout(timer);}
}
export function createBraveProvider({apiKey,fetchImpl=fetch,timeoutMs=9000,country='ALL',searchLang='ru'}={}){
 if(!apiKey)throw new Error('Brave API key is required');
 return {name:'brave',async search(query,{limit=10,freshness=null}={}){
  const url='https://api.search.brave.com/res/v1/web/search';
  const body={q:query,count:Math.min(20,Math.max(1,limit)),country,search_lang:searchLang,extra_snippets:true,text_decorations:false};
  if(freshness)body.freshness=freshness;
  const data=await requestJson(fetchImpl,url,{method:'POST',headers:{'Content-Type':'application/json','X-Subscription-Token':apiKey},body:JSON.stringify(body)},'brave',timeoutMs);
  return (data.web?.results??[]).map(r=>normalizeCandidate('brave',{title:r.title,url:r.url,description:[r.description,...(r.extra_snippets??[])].filter(Boolean).join(' '),publishedAt:r.page_age??r.age??null}));
 }};
}
export function createTavilyProvider({apiKey,fetchImpl=fetch,timeoutMs=9000,searchDepth='basic'}={}){
 if(!apiKey)throw new Error('Tavily API key is required');
 return {name:'tavily',maxQueriesPerRun:1,async search(query,{limit=10,topic='general',days=null}={}){
  const data=await requestJson(fetchImpl,'https://api.tavily.com/search',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${apiKey}`},body:JSON.stringify({query,max_results:Math.min(20,Math.max(1,limit)),search_depth:searchDepth,topic,...(days?{days}:{}),include_answer:false,include_raw_content:false})},'tavily',timeoutMs);
  return (data.results??[]).map(r=>normalizeCandidate('tavily',{title:r.title,url:r.url,description:r.content,publishedAt:r.published_date??null}));
 }};
}

/** Public GitHub issues and repository discovery. Unauthenticated public API; cache and throttle in production. */
export function createGitHubProvider({fetchImpl=fetch,timeoutMs=9000}={}){
 return {name:'github',maxQueriesPerRun:1,async search(query,{limit=8}={}){
  const url=new URL('https://api.github.com/search/issues');
  url.searchParams.set('q',String(query).slice(0,180)+' is:public');
  url.searchParams.set('per_page',String(Math.min(10,Math.max(1,limit))));
  const data=await requestJson(fetchImpl,url.toString(),{headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}},'github',timeoutMs);
  return (data.items??[]).map(r=>normalizeCandidate('github',{title:r.title,url:r.html_url,description:r.body??'',publishedAt:r.created_at,category:'community_issue'}));
 }};
}
/** Hacker News public Algolia search, useful for projects, launches and help requests. */
export function createHackerNewsProvider({fetchImpl=fetch,timeoutMs=9000}={}){
 return {name:'hackernews',maxQueriesPerRun:1,async search(query,{limit=8,days=null}={}){
  const url=new URL('https://hn.algolia.com/api/v1/search_by_date');
  url.searchParams.set('query',String(query).slice(0,180));
  url.searchParams.set('tags','story');
  url.searchParams.set('hitsPerPage',String(Math.min(10,Math.max(1,limit))));
  if(days)url.searchParams.set('numericFilters',`created_at_i>${Math.floor(Date.now()/1000)-days*86400}`);
  const data=await requestJson(fetchImpl,url.toString(),{headers:{Accept:'application/json'}},'hackernews',timeoutMs);
  return (data.hits??[]).map(r=>normalizeCandidate('hackernews',{title:r.title??r.story_title,url:r.url??(r.objectID?`https://news.ycombinator.com/item?id=${r.objectID}`:''),description:r.story_text??r.comment_text??'',publishedAt:r.created_at,category:'technology_discussion'})).filter(r=>r.url);
 }};
}

/** Inject the existing Telegram MTProto search function; do not scrape private data. */
export function createTelegramProvider(searchFn){
 if(typeof searchFn!=='function')throw new Error('Telegram search function is required');
 return {name:'telegram',async search(query,options={}){const rows=await searchFn(query,options);return (rows??[]).map(r=>normalizeCandidate('telegram',{...r,url:r.url??r.messageUrl??r.link,description:r.body??r.text??r.message,publishedAt:r.publishedAt??r.date,category:r.category,location:r.location}));}};
}
export async function searchProviders({plan,providers,limitPerVariant=8,timeoutMs=10000}){
 const tasks=[],providerCalls=new Map();
 for(const variant of plan.execution??[]){
  const eligible=providers.filter(p=>(plan.intent?.sourceScope!=='telegram'||p.name==='telegram')&&(!Number.isSafeInteger(p.maxQueriesPerRun)||(providerCalls.get(p.name)??0)<p.maxQueriesPerRun));
  for(const provider of eligible){providerCalls.set(provider.name,(providerCalls.get(provider.name)??0)+1);tasks.push((async()=>{
   let timer;
   try{
    const dateFilter=plan.intent?.dateFilter??'none';
    const days=dateFilter==='48h'?2:dateFilter==='7d'?7:dateFilter==='30d'?30:null;
    const freshness=dateFilter==='48h'?'pd':dateFilter==='7d'?'pw':dateFilter==='30d'?'pm':null;
    const providerOptions={limit:limitPerVariant,topic:plan.intent?.category==='news'?'news':'general',days,freshness,category:plan.intent?.category??'general',locations:plan.intent?.locations??[],language:plan.language??'und',sourceScope:plan.intent?.sourceScope??'all'};
    const timeout=new Promise((_,rej)=>{timer=setTimeout(()=>rej(new ProviderError(provider.name,'orchestrator_timeout')),timeoutMs);});
    const results=await Promise.race([provider.search(variant.query,providerOptions),timeout]);
    return {provider:provider.name,query:variant.query,results};
   }catch(error){return {provider:provider.name,query:variant.query,results:[],error:{name:error.name,message:error.message,status:error.status??null}};}
   finally{if(timer)clearTimeout(timer);}
  })());}
 }
 const batches=await Promise.all(tasks);
 const seen=new Set(),results=[];
 for(const batch of batches)for(const row of batch.results){
  const key=row.canonicalUrl||canonicalize(row.url)||`${row.title}|${row.body}`;
  if(!key||seen.has(key))continue; seen.add(key); results.push({...row,matchedQuery:batch.query});
 }
 return {results,providerRuns:batches.map(({provider,query,results,error})=>({provider,query,count:results.length,error:error??null}))};
}
