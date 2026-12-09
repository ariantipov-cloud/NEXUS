/**
 * Provider adapters for NEXUS.
 * No keys are embedded. Inject fetchImpl for tests.
 */
export class ProviderError extends Error {
 constructor(provider,message,status=null){super(message);this.name='ProviderError';this.provider=provider;this.status=status;}
}
const clean = v => String(v??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const htmlEntities=Object.freeze(Object.assign(Object.create(null),{amp:'&',apos:"'",quot:'"',lt:'<',gt:'>',nbsp:' ',copy:'©',reg:'®',trade:'™',hellip:'…',ndash:'–',mdash:'—',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”'}));
function decodeHtmlEntities(value){
 let text=String(value??'');
 for(let pass=0;pass<4;pass++){
  let changed=false;
  const decoded=text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]+);/gi,(entity,code)=>{
   let replacement;
   if(code[0]==='#'){
    const point=code[1]?.toLowerCase()==='x'?Number.parseInt(code.slice(2),16):Number.parseInt(code.slice(1),10);
    if(!Number.isInteger(point)||point<1||point>0x10ffff||(point>=0xd800&&point<=0xdfff))return entity;
    replacement=String.fromCodePoint(point);
   }else replacement=htmlEntities[code.toLowerCase()];
   if(replacement===undefined)return entity;
   if(replacement!==entity)changed=true;
   return replacement;
  });
  text=decoded;
  if(!changed)break;
 }
 return text;
}
const safeWebUrl = raw => {
 try {
  const url=new URL(String(raw??''));
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;
  return url;
 } catch {return null;}
};
const canonicalize = raw => {
 const u=safeWebUrl(raw);
 if(!u)return null;
 u.hash='';
 u.hostname=u.hostname.toLowerCase().replace(/^www\./,'');
 for(const k of [...u.searchParams.keys()]) if(/^(utm_|fbclid|gclid|dclid|mc_cid|mc_eid|ref$|source$)/i.test(k))u.searchParams.delete(k);
 u.searchParams.sort();
 return u.toString().replace(/\/$/,'');
};
export function normalizeCandidate(provider,row={}){
 const rawUrl=row.url??row.link??row.href??'';
 const url=safeWebUrl(rawUrl)?.toString()??'';
 const title=clean(row.title??row.name??'');
 const body=clean(row.description??row.snippet??row.content??row.text??'');
 return {provider,source:provider,title,body,url,canonicalUrl:canonicalize(url),publishedAt:row.publishedAt??row.published_at??row.age??row.date??null,language:row.language??row.lang??null,category:row.category??null,location:row.location??row.city??null,raw:row};
}
async function requestJson(fetchImpl,url,init,provider,timeoutMs,externalSignal=null){
 const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),timeoutMs);
 const signal=externalSignal?AbortSignal.any([controller.signal,externalSignal]):controller.signal;
 try{
  const res=await fetchImpl(url,{...init,signal});
  if(!res.ok)throw new ProviderError(provider,`HTTP ${res.status}`,res.status);
  return await res.json();
 }catch(e){
  if(e instanceof ProviderError)throw e;
  throw new ProviderError(provider,e.name==='AbortError'?'request_timeout':String(e.message??e));
 }finally{clearTimeout(timer);}
}
export function createBraveProvider({apiKey,fetchImpl=fetch,timeoutMs=9000,country='ALL',searchLang='ru'}={}){
 if(!apiKey)throw new Error('Brave API key is required');
 return {name:'brave',async search(query,{limit=10,freshness=null,language=null,signal=null}={}){
  const url='https://api.search.brave.com/res/v1/web/search';
  const requestedLanguage=typeof language==='string'&&/^[a-z]{2}$/i.test(language)?language.toLowerCase():searchLang;
  const body={q:query,count:Math.min(20,Math.max(1,limit)),country,search_lang:requestedLanguage,extra_snippets:true,text_decorations:false};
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
  const freshnessDays=Number.isSafeInteger(days)&&days>0?Math.min(365,days):30;
  url.searchParams.set('numericFilters',`created_at_i>${Math.floor(Date.now()/1000)-freshnessDays*86400}`);
  const data=await requestJson(fetchImpl,url.toString(),{headers:{Accept:'application/json'}},'hackernews',timeoutMs,signal);
  return (data.hits??[]).map(r=>{
   const candidate=normalizeCandidate('hackernews',{title:r.title??r.story_title,url:r.url??(r.objectID?`https://news.ycombinator.com/item?id=${r.objectID}`:''),description:r.story_text??r.comment_text??'',publishedAt:r.created_at});
   candidate.body=decodeHtmlEntities(candidate.body);
   return candidate;
  }).filter(r=>r.url);
 }};
}


/**
 * Bounded OpenStreetMap discovery via Nominatim + Overpass.
 * Requires an explicit location in the query plan; never runs a global scan.
 * Public endpoints are throttled and results are cached in-process.
 */
const OSM_QUERY_RULES=[
 {id:'food',pattern:/\b(?:restaurant|restaurants|cafe|cafes|food|dining|eatery|lunch)\b|ресторан|кафе|ед[аыу]|поест|обед|кухн/u,filters:[{key:'amenity',values:['restaurant','cafe','fast_food','food_court']}]},
 {id:'beach',pattern:/\b(?:beach|beaches|swim|swimming|sea|shore|pool)\b|пляж|мор|куп|плав/u,filters:[{key:'natural',values:['beach']},{key:'sport',values:['swimming']},{key:'leisure',values:['swimming_pool']},{key:'tourism',values:['beach_resort']}]},
 {id:'nature',pattern:/\b(?:park|parks|garden|gardens|nature|forest|hiking|trail|trails)\b|парк|сад|природ|лес|поход|троп|зелён|зелен/u,filters:[{key:'leisure',values:['park','garden','nature_reserve']},{key:'natural',values:['wood','forest']},{key:'route',values:['hiking']},{key:'tourism',values:['viewpoint']}]},
 {id:'cycling',pattern:/\b(?:bike|bikes|bicycle|cycling|cycleway)\b|велосипед|велопрокат|веломаршрут|велодорож/u,filters:[{key:'route',values:['bicycle','mtb']},{key:'amenity',values:['bicycle_rental']},{key:'shop',values:['bicycle']},{key:'cycleway',values:['lane','track','shared_lane']}]},
 {id:'accommodation',pattern:/\b(?:hotel|hotels|hostel|hostels|guesthouse|accommodation|resort|camping)\b|отел|гостиниц|хостел|жиль|размещ|курорт|кемпинг/u,filters:[{key:'tourism',values:['hotel','hostel','guest_house','apartment','resort','camp_site']}]},
 {id:'sights',pattern:/\b(?:attraction|attractions|sightseeing|museum|museums|temple|church|viewpoint|monument)\b|достопримеч|музей|храм|пагод|церк|смотров|экскурс|памятник/u,filters:[{key:'tourism',values:['attraction','museum','viewpoint']},{key:'historic',values:['castle','monument','archaeological_site']},{key:'amenity',values:['place_of_worship']}]},
 {id:'sport',pattern:/\b(?:fitness|gym|boxing|sport|sports|workout)\b|спорт|фитнес|тренаж|бокс|единоборств/u,filters:[{key:'leisure',values:['sports_centre','fitness_centre','pitch']},{key:'sport',values:['boxing','fitness']},{key:'amenity',values:['dojo']}]},
 {id:'shopping',pattern:/\b(?:shop|shopping|market|supermarket|mall|store)\b|магазин|торгов|рынок|супермаркет/u,filters:[{key:'shop',values:['supermarket','convenience','mall','department_store','marketplace']}]},
 {id:'diving',pattern:/\b(?:diving|snorkeling|snorkelling|scuba)\b|дайв|сноркел|подводн/u,filters:[{key:'sport',values:['scuba_diving','diving']},{key:'amenity',values:['diving_centre']}]}
];
function classifyOsmQuery(query){
 const text=String(query??'').normalize('NFKC').toLocaleLowerCase().replace(/ё/g,'е');
 const matched=OSM_QUERY_RULES.filter(rule=>rule.pattern.test(text));
 if(!matched.length)return null;
 const merged=new Map();
 for(const rule of matched)for(const filter of rule.filters){
  const values=merged.get(filter.key)??new Set();
  for(const value of filter.values)values.add(value);
  merged.set(filter.key,values);
 }
 const filters=[...merged].map(([key,values])=>({key,values:[...values].sort()})).sort((a,b)=>a.key.localeCompare(b.key));
 const signature=filters.map(filter=>filter.key+'='+filter.values.join(',')).join('|');
 return {categories:matched.map(rule=>rule.id),filters,signature};
}
function osmFilterMatches(tags,filters){
 return filters.some(({key,values})=>values.includes(String(tags?.[key]??'').toLocaleLowerCase()));
}
/**
 * Bounded, query-aware OpenStreetMap discovery via Nominatim + Overpass.
 * Requires an explicit location and a recognized place category; never runs a global or all-POI scan.
 */
export function createOsmProvider({fetchImpl=fetch,timeoutMs=15000,radiusMeters=5000,maxElements=60,cacheTtlMs=15*60*1000,minIntervalMs=1000,nominatimUrl='https://nominatim.openstreetmap.org/search',overpassUrl='https://overpass-api.de/api/interpreter',userAgent='NEXUS/0.1'}={}){
 const cache=new Map(); let lastRequestAt=0;
 const pause=async()=>{const wait=Math.max(0,minIntervalMs-(Date.now()-lastRequestAt));if(wait)await new Promise(r=>setTimeout(r,wait));lastRequestAt=Date.now();};
 const getJson=async(url,init={},signal=null)=>requestJson(fetchImpl,url,{...init,headers:{'User-Agent':userAgent,Accept:'application/json',...(init.headers??{})}},'osm',timeoutMs,signal);
 const geocode=async (location,signal)=>{
  const key='geo:'+location.toLowerCase();
  const cached=cache.get(key);if(cached&&cached.expires>Date.now())return cached.value;
  await pause();const url=new URL(nominatimUrl);url.searchParams.set('q',location);url.searchParams.set('format','jsonv2');url.searchParams.set('limit','1');
  const rows=await getJson(url.toString(),{},signal);const row=rows?.[0];
  if(!row||!Number.isFinite(Number(row.lat))||!Number.isFinite(Number(row.lon)))return null;
  const value={lat:Number(row.lat),lon:Number(row.lon),label:clean(row.display_name??location).split(',').slice(0,3).join(', ')};
  cache.set(key,{value,expires:Date.now()+cacheTtlMs});return value;
 };
 return {name:'osm',maxQueriesPerRun:1,async search(query,{locations=[],limit=8,signal=null}={}){
  const category=classifyOsmQuery(query);
  if(!category)return [];
  const location=Array.isArray(locations)?locations.find(x=>typeof x==='string'&&x.trim()):null;
  if(!location)return [];
  const place=String(location).replace(/[_-]+/g,' ').trim();if(!place)return [];
  const center=await geocode(place,signal);if(!center)return [];
  const radius=Math.min(10000,Math.max(500,Number(radiusMeters)||5000));
  const count=Math.min(100,Math.max(1,Number(maxElements)||60));
  const clauses=category.filters.map(({key,values})=>`nwr(around:${radius},${center.lat},${center.lon})["${key}"~"^(${values.join('|')})$"];`).join('');
  const q=`[out:json][timeout:15];(${clauses});out center ${count};`;
  const key='pois:'+place.toLowerCase()+':'+radius+':'+category.signature;let rows=cache.get(key);
  if(rows&&rows.expires>Date.now())return rows.value.slice(0,limit);
  await pause();const data=await getJson(overpassUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({data:q}).toString()},signal);
  const results=(data.elements??[]).filter(el=>osmFilterMatches(el.tags??{},category.filters)).map(el=>{
   const tags=el.tags??{},name=clean(tags.name??tags.brand??tags.operator??'');
   if(!name)return null;
   const details=Object.entries(tags).filter(([k])=>['tourism','leisure','amenity','natural','route','sport','access','opening_hours','historic','shop','cycleway','bicycle'].includes(k)).map(([k,v])=>`${k}: ${v}`).join('; ');
   const semanticTags=[];
   if(tags.leisure==='park'||tags.leisure==='garden'||tags.leisure==='nature_reserve'||tags.natural==='wood'||tags.natural==='forest'||tags.route==='hiking')semanticTags.push('park green space outdoor recreation nature walking hiking picnic парк сад зелёная зона прогулки отдых поход');
   if(tags.natural==='beach'||tags.sport==='swimming'||tags.leisure==='swimming_pool'||tags.tourism==='beach_resort')semanticTags.push('beach coast swimming sea outdoor recreation пляж море побережье плавание купание');
   if(tags.route==='bicycle'||tags.route==='mtb'||tags.amenity==='bicycle_rental'||tags.shop==='bicycle'||tags.cycleway)semanticTags.push('cycling bicycle bike route велоспорт велосипед велосипедный маршрут велопрокат');
   if(tags.tourism==='attraction'||tags.tourism==='viewpoint'||tags.tourism==='museum'||tags.historic||tags.amenity==='place_of_worship')semanticTags.push('tourist attraction sightseeing viewpoint museum temple достопримечательность экскурсия смотровая площадка музей храм');
   if(tags.leisure==='sports_centre'||tags.leisure==='fitness_centre'||tags.leisure==='pitch'||tags.amenity==='dojo'||tags.sport==='boxing'||tags.sport==='fitness')semanticTags.push('sports fitness activity спорт фитнес тренировка спортивная площадка бокс');
   if(['restaurant','cafe','fast_food','food_court'].includes(tags.amenity))semanticTags.push('food restaurant cafe dining еда ресторан кафе обед');
   if(['hotel','hostel','guest_house','apartment','resort','camp_site'].includes(tags.tourism))semanticTags.push('hotel accommodation stay отель гостиница проживание жильё');
   if(tags.shop)semanticTags.push('shopping market store магазин покупки рынок торговля');
   if(tags.amenity==='diving_centre'||tags.sport==='scuba_diving'||tags.sport==='diving')semanticTags.push('diving scuba snorkeling дайвинг подводное плавание снорклинг');
   const type=el.type??'node',id=el.id;
   return normalizeCandidate('osm',{title:name,url:`https://www.openstreetmap.org/${type}/${id}`,description:[details,...semanticTags].filter(Boolean).join('; ')||'OpenStreetMap map feature',location:center.label,category:category.categories.join(',')});
  }).filter(Boolean);
  cache.set(key,{value:results,expires:Date.now()+cacheTtlMs});
  return results.slice(0,limit);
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
   const startedAt=Date.now();
   const controller=new AbortController();
   try{
    const dateFilter=plan.intent?.dateFilter??'none';
    const days=dateFilter==='48h'?2:dateFilter==='7d'?7:dateFilter==='30d'?30:null;
    const freshness=dateFilter==='48h'?'pd':dateFilter==='7d'?'pw':dateFilter==='30d'?'pm':null;
    const providerOptions={limit:limitPerVariant,topic:plan.intent?.category==='news'?'news':'general',days,freshness,category:plan.intent?.category??'general',locations:plan.intent?.locations??[],language:plan.language??'und',sourceScope:plan.intent?.sourceScope??'all',signal:controller.signal};
    const budget=Number.isFinite(provider.orchestrationTimeoutMs)?Math.max(250,provider.orchestrationTimeoutMs):timeoutMs;
    const timeout=new Promise((_,rej)=>{timer=setTimeout(()=>{controller.abort();rej(new ProviderError(provider.name,'orchestrator_timeout'));},budget);});
    const results=await Promise.race([provider.search(variant.query,providerOptions),timeout]);
    return {provider:provider.name,query:variant.query,results,durationMs:Math.max(0,Date.now()-startedAt)};
   }catch(error){return {provider:provider.name,query:variant.query,results:[],durationMs:Math.max(0,Date.now()-startedAt),error:{name:error.name,message:error.message,status:error.status??null}};}
   finally{if(timer)clearTimeout(timer);}
  })());}
 }
 const batches=await Promise.all(tasks);
 const seen=new Set(),results=[];
 for(const batch of batches)for(const row of batch.results){
  const key=row.canonicalUrl||canonicalize(row.url)||`${row.title}|${row.body}`;
  if(!key||seen.has(key))continue; seen.add(key); results.push({...row,matchedQuery:batch.query});
 }
 return {results,providerRuns:batches.map(({provider,query,results,error,durationMs})=>({provider,query,count:results.length,durationMs,error:error??null}))};
}
