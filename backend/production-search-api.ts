// Recovered and hardened Search API source. Migrated from the Railway inline runtime.
// Deploy only after Bun typecheck, regression tests, and explicit production approval.
// READ-ONLY SNAPSHOT of the live Railway Search API source, captured 2026-12-07.
// This file is not wired into a build or deployment. It is a recovery baseline for
// controlled migration from Railway's inline startCommand into version-controlled source.
// Do not deploy this snapshot without review, tests, and explicit approval.

import { withAbortableDeadline, normalizeProviderFetchError } from "./search-api-runtime.mjs";

type Intent={raw:string;normalized:string;terms:string[];language:string;category:"news"|"general"|"local_events"|"classifieds";location:string|null;searchQuery?:string;sourceScope:"telegram"|"web"|"all";dateFilter:"7d"|"30d"|"none"};
const PORT=Number(Bun.env.PORT??3000);
const INTERNAL_TOKEN=Bun.env.NEXUS_INTERNAL_TOKEN??"";
type Doc={url:string;title:string;body:string;publishedAt:string|null;imageUrl:string|null;provider:string;sourceKey:string;score:number};
const STOP=new Set(["the","and","for","with","from","latest","recent","news","listings","telegram","channel","channels","about","find","search","open","public","publication","publications","posts","post","в","во","на","и","или","что","как","где","когда","новости","последние","найди","поиск","телеграм","канал","каналы","публикации","посты","купить","продать","аренда","снять","по","с","ли","из","для","от","к","у","рядом","около","near","in","at","by","from","of","to","with"]);
const LOCATION_STOP=new Set(["в","во","на","по","с","из","для","от","к","у","около","рядом","near","in","at","by","from","to","of","with","сравнению","отношению","отличие","отличия","результате","зависимости","связи","мере"]);
function norm(s:string){return String(s??"").toLocaleLowerCase().normalize("NFKC").replace(/\s+/g," ").trim();}
function canonicalUrl(raw:any){
 try{
  const url=new URL(String(raw??"").trim());
  if(url.protocol!=="http:"&&url.protocol!=="https:")return "";
  url.hash="";
  url.hostname=url.hostname.toLowerCase().replace(/^www\./,"");
  for(const key of [...url.searchParams.keys()]){
   if(/^(utm_[a-z0-9_]+|fbclid|gclid|dclid|mc_cid|mc_eid)$/i.test(key))url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if(url.pathname.length>1)url.pathname=url.pathname.replace(/\/$/,"");
  return url.toString();
 }catch{return "";}
}
function intentOf(raw:string):Intent{
 const n=norm(raw),terms=[...new Set(n.match(/[\p{L}\p{N}]{2,}/gu)??[])].filter(t=>!STOP.has(t));
 const transaction=/(купить|покупка|продать|продаю|продажа|аренда|снять|сдаю|buy|buying|for sale|sell|selling|rent|for rent|велосипед|скутер|мотоцикл|квартира|недвижимость|автомобиль|машина|работа|вакансия|ноутбук|телефон|bike|scooter|motorcycle|apartment|real estate|car|job|laptop|phone)/i.test(n);
 const events=/(куда сходить|что делать|мероприят|афиша|событи|концерт|выставк|экскурс|тур\b|горы|пляж|водопад|поход|рассвет|закат|смотровая|достопримечательност|events?|things to do|activities|what to do|excursion|tour|mountain|beach|waterfall|hiking|sunrise|sunset|attraction)/i.test(n);
 const general=/(что такое|как работает|объясни|определение|история|факты|what is|how does|explain|definition|history|facts about)/i.test(n);
 const news=/(новост|сводк|заголов|сегодня|breaking|headlines|current affairs|news|latest|recent updates)/i.test(n);
 const category:Intent["category"]=transaction?"classifieds":events?"local_events":general?"general":news?"news":"general";
 const locationMatch=n.match(/(?<![\p{L}\p{N}])(?:в|во|около|рядом\s+с|near|in|at)(?![\p{L}\p{N}])\s+([\p{L}\p{N}-]+(?:\s+[\p{L}\p{N}-]+){0,2})/iu);
 const locationCandidate=locationMatch?.[1]??null;
 const location=/нячанг|nha trang/i.test(n)?"Nha Trang":/вьетнам|vietnam/i.test(n)?"Vietnam":/ханой|hanoi/i.test(n)?"Hanoi":/хошимин|ho chi minh/i.test(n)?"Ho Chi Minh City":locationCandidate&&!LOCATION_STOP.has(locationCandidate.split(/\s+/)[0])&&!LOCATION_STOP.has(locationCandidate.split(/\s+/).at(-1)??"")?locationCandidate:null;
 const sourceScope:Intent["sourceScope"]=/telegram|телеграм/i.test(n)?"telegram":/web|сайт|сайты|веб/i.test(n)?"web":"all";
 const dateFilter:Intent["dateFilter"]=/(за месяц|последние 30 дней|last month|past 30 days)/i.test(n)?"30d":/(за неделю|последние 7 дней|last week|past week|last 7 days)/i.test(n)?"7d":"none";
 const hasCyrillic=Array.from(raw).some(ch=>{const cp=ch.codePointAt(0)??0;return cp>=0x0400&&cp<=0x04FF;});
 return {raw,normalized:n,terms,language:hasCyrillic?"ru":/[a-z]/i.test(raw)?"en":"und",category,location,sourceScope,dateFilter};
}


const intentCache=new Map<string,{value:Intent;expiresAt:number}>();
const summaryCache=new Map<string,{summary:string;summaryBasis:string}>();
function validDate(value:any){
 if(!value)return null;
 const parsed=new Date(value);
 return Number.isFinite(parsed.getTime())?parsed.toISOString():null;
}
function decodeText(value:string){
 return String(value??"").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1")
  .replace(/&#(x[0-9a-f]+|\d+);/gi,(_m,n)=>{const cp=n[0].toLowerCase()==="x"?parseInt(n.slice(1),16):parseInt(n,10);return Number.isFinite(cp)&&cp>=0&&cp<=0x10ffff?String.fromCodePoint(cp):"";})
  .replace(/&(amp|lt|gt|quot|apos);/g,(_m,n)=>({amp:"&",lt:"<",gt:">",quot:'"',apos:"'"} as any)[n])
  .replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
}
function hostFor(raw:string){
 try{const u=new URL(raw);return u.hostname.toLowerCase().replace(/^www\./,"");}catch{return "unknown";}
}
function telegramSourceKey(row:any,url:string){
 const username=String(row.channelUsername??row.username??"").replace(/^@/,"").trim().toLowerCase();
 if(username&&/^[a-z0-9_]{3,64}$/.test(username))return "telegram:user:"+username;
 const channelId=String(row.channelId??row.peerId??"").trim();
 if(channelId&&/^-?\d+$/.test(channelId))return "telegram:id:"+channelId;
 try{
  const u=new URL(url),parts=u.pathname.split("/").filter(Boolean);
  const channel=parts[0]==="c"&&parts[1]?"c/"+parts[1]:parts[0]==="s"&&parts[1]?parts[1]:parts[0]??"";
  if(channel)return "telegram:path:"+u.hostname.toLowerCase()+"/"+channel.toLowerCase();
  return "telegram:url:"+u.hostname.toLowerCase()+u.pathname.toLowerCase();
 }catch{return "telegram:url:unknown";}
}
function normalizeDoc(provider:string,row:any):Doc{
 const url=canonicalUrl(row.url??row.messageUrl??row.link??row.href??"");
 const title=decodeText(row.title??row.name??"").slice(0,500);
 const body=decodeText(row.body??row.text??row.message??row.content??row.description??row.snippet??"").slice(0,12000);
 const host=hostFor(url);
 const sourceKey=provider==="telegram"?telegramSourceKey(row,url):"web:"+host;
 const imageRaw=row.imageUrl??row.image_url??row.socialimage??null;
 let imageUrl=null;
 try{const u=new URL(imageRaw);if(u.protocol==="https:")imageUrl=u.toString();}catch{}
 return {url,title,body,publishedAt:validDate(row.publishedAt??row.date??row.published_date??row.published_at??row.seendate),imageUrl,provider,sourceKey,score:Math.max(0,Math.min(1,Number(row.score??row.relevance??0.55)||0.55))};
}

async function fetchJson(url:string,init:any={},timeoutMs=4500,parentSignal?:AbortSignal){
 const timeoutSignal=AbortSignal.timeout(timeoutMs);
 const signal=parentSignal?AbortSignal.any([parentSignal,timeoutSignal]):timeoutSignal;
 try{
  const response=await fetch(url,{...init,signal,redirect:"error"});
  if(!response.ok)throw new Error("http_"+response.status);
  return await response.json();
 }catch(error){throw normalizeProviderFetchError(error,parentSignal,new URL(url).hostname,timeoutMs);}
}
async function collectTavily(intent:Intent,signal?:AbortSignal){
 const key=Bun.env.TAVILY_API_KEY;if(!key)return [];
 const query=(intent.searchQuery||intent.terms.join(" ")||intent.raw).slice(0,400);
 const data=await fetchJson("https://api.tavily.com/search",{
  method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+key},
  body:JSON.stringify({query,max_results:10,search_depth:"basic",topic:intent.category==="news"?"news":"general",...(intent.dateFilter==="7d"?{days:7}:intent.dateFilter==="30d"?{days:30}:{}),include_answer:false,include_raw_content:false})
 },4500,signal);
 return (Array.isArray(data.results)?data.results:[]).map((row:any)=>normalizeDoc("tavily",row)).filter((row:Doc)=>/^https?:\/\//i.test(row.url)&&row.title);
}
async function collectGdelt(intent:Intent,signal?:AbortSignal){
 const query=(intent.searchQuery||intent.terms.join(" ")||intent.raw).slice(0,350);
 const lang=intent.language==="ru"?" sourcelang:russian":intent.language==="en"?" sourcelang:english":"";
 const url=new URL("https://api.gdeltproject.org/api/v2/doc/doc");
 url.searchParams.set("query",(query+lang).slice(0,450));url.searchParams.set("mode","ArtList");url.searchParams.set("format","json");url.searchParams.set("maxrecords","15");url.searchParams.set("timespan",intent.dateFilter==="30d"?"30d":"7d");url.searchParams.set("sort","HybridRel");
 const data=await fetchJson(url.toString(),{headers:{accept:"application/json"}},4500,signal);
 return (Array.isArray(data.articles)?data.articles:[]).map((row:any)=>normalizeDoc("gdelt",{title:row.title,url:row.url,description:row.domain??"",publishedAt:row.seendate,imageUrl:row.socialimage,score:0.58})).filter((row:Doc)=>/^https?:\/\//i.test(row.url)&&row.title);
}
async function collectGoogleNews(intent:Intent,signal?:AbortSignal){
 const query=(intent.searchQuery||intent.terms.join(" ")||intent.raw).slice(0,350);
 const lang=intent.language==="ru"?{hl:"ru",gl:"RU",ceid:"RU:ru"}:{hl:"en-US",gl:"US",ceid:"US:en"};
 const url=new URL("https://news.google.com/rss/search");
 url.searchParams.set("q",query+(intent.dateFilter==="7d"?" when:7d":intent.dateFilter==="30d"?" when:30d":""));
 for(const [k,v] of Object.entries(lang))url.searchParams.set(k,v);
 const timeoutSignal=AbortSignal.timeout(4500),requestSignal=signal?AbortSignal.any([signal,timeoutSignal]):timeoutSignal;
 let xml:string;
 try{
  const response=await fetch(url.toString(),{headers:{accept:"application/rss+xml, application/xml, text/xml"},signal:requestSignal,redirect:"error"});
  if(!response.ok)throw new Error("google_news_http_"+response.status);
  xml=(await response.text()).slice(0,900000);
 }catch(error){throw normalizeProviderFetchError(error,signal,"google_news",4500);}
 const rows=[...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].slice(0,15).map(match=>{
  const item=match[1],get=(tag:string)=>decodeText(item.match(new RegExp("<"+tag+"(?:\\s[^>]*)?>([\\s\\S]*?)<\\/"+tag+"\\s*>","i"))?.[1]??"");
  return normalizeDoc("google_news",{title:get("title"),url:get("link"),description:get("description"),publishedAt:get("pubDate"),score:0.56});
 }).filter((row:Doc)=>/^https?:\/\//i.test(row.url)&&row.title);
 return rows;
}
async function collectTelegram(intent:Intent,signal?:AbortSignal){
 const base=Bun.env.NEXUS_MTPROTO_URL,key=Bun.env.NEXUS_CONNECT_KEY;
 if(!base||!key)return [];
 const endpoint=new URL("/api/search",base);endpoint.searchParams.set("q",(intent.searchQuery||intent.terms.join(" ")||intent.raw).slice(0,500));endpoint.searchParams.set("limit","20");
 const data=await fetchJson(endpoint.toString(),{headers:{"x-nexus-connect-key":key,accept:"application/json"}},4500,signal);
 if(data?.ok!==true||!Array.isArray(data.items))throw new Error("telegram_invalid_response");
 return data.items.map((row:any)=>normalizeDoc("telegram",{...row,url:row.url??row.messageUrl??row.link,body:row.body??row.text??row.message,publishedAt:row.publishedAt??row.date,channelUsername:row.channelUsername??row.username,imageUrl:row.imageUrl,score:0.72})).filter((row:Doc)=>/^https?:\/\//i.test(row.url)&&row.title);
}
function providersFor(intent:Intent){
 const providers:any[]=[];
 if(intent.sourceScope!=="telegram"){
  if(Bun.env.TAVILY_API_KEY)providers.push({id:"tavily",collect:collectTavily});
  providers.push({id:"google_news",collect:collectGoogleNews});
  if(intent.category!=="classifieds")providers.push({id:"gdelt",collect:collectGdelt});
 }
 if(intent.sourceScope!=="web"&&Bun.env.NEXUS_MTPROTO_URL&&Bun.env.NEXUS_CONNECT_KEY)providers.push({id:"telegram",collect:collectTelegram});
 return providers;
}
// Do not fetch arbitrary provider pages for metadata: provider-supplied image URLs are retained,
// while page scraping is disabled until DNS/IP pinning and bounded streaming are implemented.
async function pageImage(_raw:string){return null;}
async function topicImage(_title:string,_body:string){return null;}

async function reservePaidAiCall(operation:string){
 await reconcileStalePaidAiReservations();
 const now=new Date(),day=now.toISOString().slice(0,10),month=day.slice(0,7)+"-01",id=crypto.randomUUID();
 const daily=await Bun.sql.unsafe(`
  INSERT INTO nexus_provider_budget_usage(user_id,period_type,period_start,reserved_units,spent_units)
  VALUES('search-api','day',$1::date,10000,0)
  ON CONFLICT(user_id,period_type,period_start) DO UPDATE
   SET reserved_units=nexus_provider_budget_usage.reserved_units+10000,updated_at=now()
   WHERE nexus_provider_budget_usage.spent_units+nexus_provider_budget_usage.reserved_units+10000<=1250000
  RETURNING user_id
 `,[day]);
 if(!daily.length)return null;
 const monthly=await Bun.sql.unsafe(`
  INSERT INTO nexus_provider_budget_usage(user_id,period_type,period_start,reserved_units,spent_units)
  VALUES('search-api','month',$1::date,10000,0)
  ON CONFLICT(user_id,period_type,period_start) DO UPDATE
   SET reserved_units=nexus_provider_budget_usage.reserved_units+10000,updated_at=now()
   WHERE nexus_provider_budget_usage.spent_units+nexus_provider_budget_usage.reserved_units+10000<=6000000
  RETURNING user_id
 `,[month]);
 if(!monthly.length){
  await Bun.sql.unsafe("UPDATE nexus_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-10000),updated_at=now() WHERE user_id='search-api' AND period_type='day' AND period_start=$1::date",[day]);
  return null;
 }
 const rows=await Bun.sql.unsafe(`
  INSERT INTO nexus_provider_budget_reservations(id,user_id,operation,estimated_units,state,day_start,month_start)
  VALUES($1,'search-api',$2,10000,'reserved',$3::date,$4::date) RETURNING id
 `,[id,String(operation).slice(0,120),day,month]);
 if(!rows.length){
  await Bun.sql.unsafe("UPDATE nexus_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-10000),updated_at=now() WHERE user_id='search-api' AND period_type='day' AND period_start=$1::date",[day]);
  await Bun.sql.unsafe("UPDATE nexus_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-10000),updated_at=now() WHERE user_id='search-api' AND period_type='month' AND period_start=$1::date",[month]);
  return null;
 }
 console.log("NEXUS AI budget reserved provider=grok operation="+operation);
 return rows[0]?.id??null;
}
async function settlePaidAiCall(id:string,usage:any){
 const input=Number(usage?.prompt_tokens??usage?.input_tokens??0),output=Number(usage?.completion_tokens??usage?.output_tokens??0);
 const actual=input+output>0?Math.max(1,Math.ceil((input*2000+output*6000)/1000)):10000;
 await Bun.sql.unsafe(`
 WITH reservation AS (
  SELECT user_id,estimated_units,day_start,month_start FROM nexus_provider_budget_reservations
  WHERE id=$1 AND state='reserved' FOR UPDATE
 ),
 day_usage AS (
  UPDATE nexus_provider_budget_usage u
  SET reserved_units=GREATEST(0,u.reserved_units-r.estimated_units),spent_units=u.spent_units+$2,updated_at=now()
  FROM reservation r WHERE u.user_id=r.user_id AND u.period_type='day' AND u.period_start=r.day_start
  RETURNING u.user_id
 ),
 month_usage AS (
  UPDATE nexus_provider_budget_usage u
  SET reserved_units=GREATEST(0,u.reserved_units-r.estimated_units),spent_units=u.spent_units+$2,updated_at=now()
  FROM reservation r WHERE u.user_id=r.user_id AND u.period_type='month' AND u.period_start=r.month_start
  RETURNING u.user_id
 )
 UPDATE nexus_provider_budget_reservations SET state='settled',actual_units=$2,over_budget=($2>estimated_units),settled_at=now()
 WHERE id=$1 AND EXISTS(SELECT 1 FROM reservation)
 `,[id,actual]);
}
async function releasePaidAiCall(id:string){
 await Bun.sql.unsafe(`
 WITH reservation AS (
  SELECT user_id,estimated_units,day_start,month_start FROM nexus_provider_budget_reservations
  WHERE id=$1 AND state='reserved' FOR UPDATE
 ),
 day_usage AS (
  UPDATE nexus_provider_budget_usage u SET reserved_units=GREATEST(0,u.reserved_units-r.estimated_units),updated_at=now()
  FROM reservation r WHERE u.user_id=r.user_id AND u.period_type='day' AND u.period_start=r.day_start RETURNING u.user_id
 ),
 month_usage AS (
  UPDATE nexus_provider_budget_usage u SET reserved_units=GREATEST(0,u.reserved_units-r.estimated_units),updated_at=now()
  FROM reservation r WHERE u.user_id=r.user_id AND u.period_type='month' AND u.period_start=r.month_start RETURNING u.user_id
 )
 UPDATE nexus_provider_budget_reservations SET state='released',settled_at=now()
 WHERE id=$1 AND EXISTS(SELECT 1 FROM reservation)
 `,[id]);
}
async function budgetedAIRequest(url:string,init:any,operation:string){
 if(!Bun.env.XAI_API_KEY)return fetch(url,init);
 let reservation:string|null=null,upstreamSucceeded=false;
 try{
  reservation=await reservePaidAiCall(operation);
  if(!reservation)throw new Error("NEXUS_AI_BUDGET_EXHAUSTED");
  const response=await fetch(url,init);
  if(!response.ok){await releasePaidAiCall(reservation);reservation=null;return response;}
  upstreamSucceeded=true;
  let usage=null;try{usage=(await response.clone().json())?.usage??null;}catch{}
  await settlePaidAiCall(reservation,usage);reservation=null;
  return response;
 }catch(error){
  if(reservation&&!upstreamSucceeded){try{await releasePaidAiCall(reservation);}catch{}}
  throw error;
 }
}

async function understandIntent(raw:string,signal?:AbortSignal):Promise<Intent>{
 const fallback=intentOf(raw),key=Bun.env.XAI_API_KEY||Bun.env.GROQ_API_KEY;
 if(!key)return fallback;
 const model=Bun.env.XAI_API_KEY?(Bun.env.XAI_MODEL||"grok-4.7"):(Bun.env.GROQ_MODEL||"openai/gpt-oss-20b");
 try{
  const response=await budgetedAIRequest(Bun.env.XAI_API_KEY?"https://api.x.ai/v1/chat/completions":"https://api.groq.com/openai/v1/chat/completions",{
   method:"POST",
   headers:{"authorization":"Bearer "+key,"content-type":"application/json"},
   body:JSON.stringify({
    model,max_tokens:256,temperature:0.1,response_format:{type:"json_object"},
    messages:[
     {role:"system",content:"Interpret a single search request. Return JSON only with keys search_query, terms, category, location. Preserve the request language. category must be news, general, local_events or classifieds. Use classifieds for listings, products, jobs, buy/sell/rent. Use local_events for tours, places, activities, outdoors and events. Use general for explanations and how-to. Use news otherwise. Only return a city, region or country explicitly named by the user. Never return a preposition, comparison phrase, relationship phrase, or other ordinary words as a location. Make search_query concise, specific and faithful to the request."},
     {role:"user",content:JSON.stringify({query:raw,language:fallback.language,detectedCategory:fallback.category,detectedLocation:fallback.location})}
    ]
   }),
   signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)
  },"search_intent");
  if(!response.ok)throw new Error("AI HTTP "+response.status);
  const payload:any=await response.json(),content=payload.choices?.[0]?.message?.content;
  if(typeof content!=="string")throw new Error("AI returned empty intent");
  const parsed=JSON.parse(content);
  const rawTerms=Array.isArray(parsed.terms)?parsed.terms.filter((x:any)=>typeof x==="string"):[];
  const normalizedTerms=rawTerms.flatMap((x:string)=>norm(x).match(/[a-zа-яё0-9]{2,}/gi)??[]);
  const terms=normalizedTerms.filter((x:string)=>x.length>=2&&!STOP.has(x)&&!(fallback.language==="ru"&&/[a-z]/i.test(x))&&!(fallback.language==="en"&&/[а-яё]/i.test(x))).slice(0,24);
  const allowed=["news","general","local_events","classifieds"];
  const category:Intent["category"]=fallback.category!=="news"?fallback.category:(allowed.includes(parsed.category)?parsed.category:fallback.category);
  const parsedLocation=typeof parsed.location==="string"?norm(parsed.location):"";
  const parsedLocationTokens=parsedLocation.match(/[\p{L}\p{N}-]+/gu)??[];
  const validParsedLocation=parsedLocationTokens.length>0&&!LOCATION_STOP.has(parsedLocationTokens[0])&&!LOCATION_STOP.has(parsedLocationTokens.at(-1))&&parsedLocationTokens.every((token:string)=>!LOCATION_STOP.has(token));
  const location=validParsedLocation&&fallback.normalized.includes(parsedLocation)?parsedLocation:fallback.location;
  const rawSearch=typeof parsed.search_query==="string"&&parsed.search_query.trim()?parsed.search_query:raw;
  const cleaned=rawSearch.replace(/telegram|channels?|publications?|posts?/gi," ").replace(/\s+/g," ").trim().slice(0,500);
  const searchQuery=fallback.language==="ru"?cleaned.replace(/[a-z]{3,}/gi," ").replace(/\s+/g," ").trim()||fallback.terms.join(" ")||raw:fallback.language==="en"?cleaned.replace(/[а-яё]{2,}/gi," ").replace(/\s+/g," ").trim()||fallback.terms.join(" ")||raw:cleaned||raw;
  console.log("NEXUS AI intent success provider="+(Bun.env.XAI_API_KEY?"grok":"groq")+" model="+model);
  return {...fallback,terms:terms.length?terms:fallback.terms,category,location,searchQuery};
 }catch(error){
  console.log("NEXUS AI intent fallback provider="+(Bun.env.XAI_API_KEY?"grok":"groq")+": "+String(error).slice(0,240));
  return fallback;
 }
}
async function summarizeArticle(url:string,title:string,excerpt:string,language:string){
 const cacheKey=url+"|"+language;
 const cached=summaryCache.get(cacheKey);if(cached)return cached;
 const key=Bun.env.XAI_API_KEY||Bun.env.GROQ_API_KEY;
 if(!key)return null;
 const cleanExcerpt=excerpt.replace(/\s+/g," ").trim();
 if(cleanExcerpt.length<70)return null;
 const sourceText=(title+" "+cleanExcerpt).slice(0,1800);
 try{
  const response=await budgetedAIRequest(Bun.env.XAI_API_KEY?"https://api.x.ai/v1/chat/completions":"https://api.groq.com/openai/v1/chat/completions",{
   method:"POST",
   headers:{"authorization":"Bearer "+key,"content-type":"application/json"},
   body:JSON.stringify({
    model:Bun.env.XAI_API_KEY?(Bun.env.XAI_MODEL||"grok-4.7"):(Bun.env.GROQ_MODEL||"openai/gpt-oss-20b"),
    max_tokens:256,
    temperature:0.1,
    response_format:{type:"json_object"},
    messages:[
     {role:"system",content:"Summarize only the supplied title and excerpt. Return JSON with one key, summary. Write in the requested language. Do not add facts, names, dates or claims that are not present in the source. Use 2 concise sentences."},
     {role:"user",content:JSON.stringify({language,title,sourceText})}
    ]
   }),
   signal:AbortSignal.timeout(4500)
  },"article_summary");
  if(!response.ok)throw new Error("AI HTTP "+response.status);
  const payload:any=await response.json(),raw=payload.choices?.[0]?.message?.content;
  if(typeof raw!=="string")throw new Error("AI returned empty summary");
  const parsed=JSON.parse(raw),summary=typeof parsed.summary==="string"?parsed.summary.trim().slice(0,450):"";
  if(summary.length<60)throw new Error("AI returned non-substantive summary");
  const result={summary,summaryBasis:"search_excerpt" as const};
  summaryCache.set(cacheKey,result);
  if(summaryCache.size>500)summaryCache.delete(summaryCache.keys().next().value!);
  return result;
 }catch(e){console.log("NEXUS AI summary fallback error="+String(e).slice(0,160));return null;}
}
async function attachSummaries<T extends {url:string;title:string;body:string}>(items:T[],language:string){
 if(!items.length)return [];
 // Summaries are optional enrichment, never a reason to delay the whole discovery feed.
 // Bound paid/remote work to one batch; preserve source excerpts for every remaining item.
 const summaryLimit=3;
 const summarized=new Map<string,{summary:string|null;summaryBasis:string}>();
 await Promise.all(items.slice(0,summaryLimit).map(async item=>{
  const summary=await summarizeArticle(item.url,item.title,item.body,language);
  summarized.set(item.url,summary??{summary:null,summaryBasis:"unavailable"});
 }));
 return items.map(item=>({...item,...(summarized.get(item.url)??{summary:null,summaryBasis:"not_requested"})}));
}

async function search(raw:string,options:any={}){
 const fallback=intentOf(raw),cacheKey=fallback.normalized,cached=intentCache.get(cacheKey);
 const cachedValid=!!cached&&cached.expiresAt>Date.now();
 const initialIntent=cachedValid?cached!.value:fallback;
 const intentTask=(signal?:AbortSignal)=>options.lightweight?Promise.resolve(fallback):cachedValid?Promise.resolve(cached!.value):(fallback.category==="news"||fallback.category==="general")?understandIntent(raw,signal).then(value=>{
  intentCache.set(cacheKey,{value,expiresAt:Date.now()+6*60*60*1000});
  if(intentCache.size>200)intentCache.delete(intentCache.keys().next().value!);
  return value;
 }):Promise.resolve(fallback);
 const i=await withAbortableDeadline(signal=>intentTask(signal),{timeoutMs:6000,label:"intent"}).catch(error=>{console.log("NEXUS intent fallback reason="+String(error).slice(0,160));return fallback;});
 const activeProviders=providersFor(i);
 if(!activeProviders.length)throw new Error("No search providers are configured for this request");
 console.log("NEXUS search start language="+i.language+" scope="+i.sourceScope+" category="+i.category+" location="+String(i.location)+" terms="+JSON.stringify(i.terms)+" providers="+activeProviders.map(p=>p.id).join(","));
 const providerRuns:any[]=[];
 const settled=await Promise.allSettled(activeProviders.map(async p=>{
  const started=Date.now();
  try{
   const result=await withAbortableDeadline(signal=>p.collect(i,signal),{timeoutMs:5000,label:p.id});
   const run={provider:p.id,status:"success",durationMs:Date.now()-started,resultCount:result.length,error:null};
   providerRuns.push(run);
   console.log("NEXUS collector timing "+p.id+" ms="+run.durationMs+" results="+result.length);
   return result;
  }catch(error){
   const timedOut=(error as any)?.code==="provider_timeout";
   const run={provider:p.id,status:timedOut?"timeout":"error",durationMs:Date.now()-started,resultCount:0,error:{code:timedOut?"provider_timeout":"provider_error",message:String(error).slice(0,160)}};
   providerRuns.push(run);
   console.log("NEXUS collector "+p.id+" "+run.status+" ms="+run.durationMs+" error="+run.error.message);
   throw error;
  }
 })),all:Doc[]=[],errors:string[]=[];
 settled.forEach((x,n)=>{if(x.status==="fulfilled"){all.push(...x.value);}else{errors.push(activeProviders[n].id+": "+String(x.reason).slice(0,120));}});
  if(errors.length===activeProviders.length)throw new Error("All search providers failed: "+errors.join("; ").slice(0,500));
 const unique=new Map<string,Doc>();
 for(const d of all){const old=unique.get(d.url);if(!old||d.score>old.score)unique.set(d.url,d);}
 const now=Date.now();
  const localDiscovery=i.category==="classifieds"||i.category==="local_events"||!!i.location;
  const languageFiltered=[...unique.values()].map(d=>{
   const text=d.title+" "+d.body;
   if(!localDiscovery){if(i.language==="ru")return /[\u0400-\u04FF]/i.test(text)?d:null;if(i.language==="en")return /[a-z]/i.test(text)&&!/[\u0400-\u04FF]/i.test(text)?d:null;return d;}
   const cyrillic=(text.match(/[а-яё]/gi)??[]).length,latin=(text.match(/[a-z]/gi)??[]).length,total=cyrillic+latin;
   const wrongLanguageRatio=total?(i.language==="ru"?latin/total:i.language==="en"?cyrillic/total:0):0;
   return {...d,score:Math.max(0,d.score-(wrongLanguageRatio>0.78?0.12:0))};
  }).filter((d):d is Doc=>d!==null);
 
 let candidates=languageFiltered.filter(d=>{
  const minScore=i.category==="general"?0.16:i.category==="local_events"?0.20:i.category==="classifieds"?0.18:0.24;
  if(d.score<minScore)return false;
  const window=i.dateFilter==="30d"?30:i.dateFilter==="7d"?7:0;
  if(window){if(!d.publishedAt)return false;const age=now-new Date(d.publishedAt).getTime();if(age< -24*60*60*1000||age>window*24*60*60*1000)return false;}
  return true;
 });
 if(!candidates.length&&i.dateFilter==="none"&&languageFiltered.length){candidates=languageFiltered.filter(d=>d.score>=0.10);console.log("NEXUS search relaxed candidate fallback="+candidates.length+" reason=no_strict_candidates_without_explicit_date_filter");}
 console.log("NEXUS search collected="+all.length+" unique="+unique.size+" languageMatched="+languageFiltered.length+" candidates="+candidates.length+" errors="+JSON.stringify(errors));
 const newsPool=candidates;
 const eventClusters:Doc[][]=[];
 const titleTokens=(s:string)=>new Set((s.toLocaleLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]{3,}/gu)??[]).filter(t=>!STOP.has(t)));
 for(const d of [...newsPool].sort((x,y)=>Date.parse(y.publishedAt??"1970-01-01")-Date.parse(x.publishedAt??"1970-01-01"))){
  const tokens=titleTokens(d.title);let match:Doc[]|undefined;
  for(const cluster of eventClusters){
   const base=titleTokens(cluster[0].title);
   const shared=[...tokens].filter(t=>base.has(t));
   const overlap=shared.length/Math.max(1,new Set([...tokens,...base]).size);
   const ageGap=Math.abs(Date.parse(d.publishedAt??"1970-01-01")-Date.parse(cluster[0].publishedAt??"1970-01-01"));
   const sameEvent=(i.category==="news"||i.category==="local_events")&&shared.length>=2&&overlap>=0.32&&ageGap<=72*60*60*1000;
   if(sameEvent){match=cluster;break;}
  }
  if(match)match.push(d);else eventClusters.push([d]);
 }
 const ranked=eventClusters.map(cluster=>{const best=[...cluster].sort((x,y)=>(y.score-(y.languagePenalty??0)+(y.imageUrl?0.08:0))-(x.score-(x.languagePenalty??0)+(x.imageUrl?0.08:0)))[0];return {...best,eventSourceCount:cluster.length,eventSources:[...new Set(cluster.map(x=>new URL(x.url).hostname.replace(/^www\./,"")))].slice(0,6)};}).sort((x,y)=>{const recency=(d:Doc)=>Math.max(0,1-Math.max(0,now-Date.parse(d.publishedAt??"1970-01-01"))/(30*24*60*60*1000));return (y.score-(y.languagePenalty??0)+Math.log2(y.eventSourceCount)*0.10+recency(y)*0.18+(y.imageUrl?0.08:0))-(x.score-(x.languagePenalty??0)+Math.log2(x.eventSourceCount)*0.10+recency(x)*0.18+(x.imageUrl?0.08:0));}).slice(0,30);
 const sources=new Map<string,{platform:string;externalId:string;title:string;url:string}>();
 for(const d of ranked){
  const host=new URL(d.url).hostname.replace(/^www\./,"").toLowerCase(),telegram=d.sourceKey.startsWith("telegram:");
  let id=host,title=host,url="https://"+host;
  if(telegram){
   const key=d.sourceKey;
   if(key.startsWith("telegram:user:")){id=key.slice(14);title="@"+id;url="https://t.me/"+id;}
   else if(key.startsWith("telegram:id:")){id=key.slice(12);title="Telegram channel "+id;url="https://t.me/";}
   else {id=key.startsWith("telegram:path:")?key.slice(14):key.startsWith("telegram:url:")?key.slice(13):key.slice(9);title="Telegram source "+id;url=d.url;}
  }
  sources.set(d.sourceKey,{platform:telegram?"telegram":"web",externalId:id,title,url});
 }
 await Promise.all([...sources].map(([key,s])=>Bun.sql.unsafe("INSERT INTO nexus_sources(source_key,platform,external_id,title,url,last_seen_at) VALUES($1,$2,$3,$4,$5,NOW()) ON CONFLICT(source_key) DO UPDATE SET title=EXCLUDED.title,url=EXCLUDED.url,last_seen_at=NOW()",[key,s.platform,s.externalId,s.title,s.url])));
 await Promise.all(ranked.map(d=>Bun.sql.unsafe("INSERT INTO nexus_documents(canonical_url,source_key,title,body,published_at,image_url) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(canonical_url) DO UPDATE SET title=EXCLUDED.title,body=EXCLUDED.body,published_at=COALESCE(EXCLUDED.published_at,nexus_documents.published_at),image_url=COALESCE(EXCLUDED.image_url,nexus_documents.image_url),collected_at=NOW()",[d.url,d.sourceKey,d.title,(d.title+" "+d.body).slice(0,12000),d.publishedAt?validDate(d.publishedAt):null,d.imageUrl])));
 const run=await Bun.sql.unsafe("INSERT INTO nexus_search_runs(query,normalized_query,category,location,language,provider_count,result_count) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",[raw,i.normalized,i.category,i.location,i.language,providerRuns.filter(x=>x.status==="success").length,ranked.length]);
 await Promise.all(ranked.map((d,n)=>Bun.sql.unsafe("INSERT INTO nexus_search_results(run_id,canonical_url,provider,relevance,rank) VALUES($1,$2,$3,$4,$5) ON CONFLICT(run_id,canonical_url) DO UPDATE SET relevance=EXCLUDED.relevance,rank=EXCLUDED.rank",[run[0].id,d.url,d.provider,d.score,n+1])));
 const pageSize=5;
 const firstBatch=ranked.slice(0,pageSize);
 const enrichedMedia=options.lightweight?firstBatch:await Promise.all(firstBatch.map(async d=>({...d,imageUrl:d.imageUrl??await pageImage(d.url)??await topicImage(d.title,d.body)})));
 const withImages=enrichedMedia.filter(d=>!!d.imageUrl);
 const firstPage=options.includeSummaries?await attachSummaries(enrichedMedia,i.language):enrichedMedia.map(d=>({...d,summary:null,summaryBasis:"not_requested"}));
 if(!options.lightweight)await Promise.all(enrichedMedia.filter(d=>d.imageUrl).map(d=>Bun.sql.unsafe("UPDATE nexus_documents SET image_url=$2 WHERE canonical_url=$1",[d.url,d.imageUrl])));
 return {query:raw,runId:Number(run[0].id),intent:{category:i.category,location:i.location,terms:i.terms},providerCount:providerRuns.filter(x=>x.status==="success").length,providerRuns:providerRuns.sort((a,b)=>activeProviders.findIndex(p=>p.id===a.provider)-activeProviders.findIndex(p=>p.id===b.provider)),resultCount:ranked.length,pageSize,offset:0,hasMore:ranked.length>pageSize,nextOffset:ranked.length>pageSize?pageSize:null,results:firstPage.map((d,n)=>({rank:n+1,title:d.title,snippet:d.body.slice(0,400),summary:d.summary,summaryBasis:d.summaryBasis,url:d.url,publishedAt:d.publishedAt,imageUrl:d.imageUrl,source:d.sourceKey,relevance:Number(d.score.toFixed(3)),provider:d.provider,eventSourceCount:d.eventSourceCount??1,eventSources:d.eventSources??[],views:null,reactions:null,forwards:null})) ,providerErrors:errors};
}
async function reconcileStalePaidAiReservations(){
 const rows=await Bun.sql.unsafe(`
  WITH stale AS (
   SELECT id,user_id,estimated_units,day_start,month_start FROM nexus_provider_budget_reservations
   WHERE state='reserved' AND created_at<now()-interval '15 minutes' AND EXISTS(SELECT 1 FROM nexus_provider_budget_usage d WHERE d.user_id=nexus_provider_budget_reservations.user_id AND d.period_type='day' AND d.period_start=nexus_provider_budget_reservations.day_start) AND EXISTS(SELECT 1 FROM nexus_provider_budget_usage m WHERE m.user_id=nexus_provider_budget_reservations.user_id AND m.period_type='month' AND m.period_start=nexus_provider_budget_reservations.month_start) FOR UPDATE SKIP LOCKED
  ),
  day_usage AS (
   UPDATE nexus_provider_budget_usage u
   SET reserved_units=GREATEST(0,u.reserved_units-s.estimated_units),spent_units=u.spent_units+s.estimated_units,updated_at=now()
   FROM stale s WHERE u.user_id=s.user_id AND u.period_type='day' AND u.period_start=s.day_start RETURNING s.id
  ),
  month_usage AS (
   UPDATE nexus_provider_budget_usage u
   SET reserved_units=GREATEST(0,u.reserved_units-s.estimated_units),spent_units=u.spent_units+s.estimated_units,updated_at=now()
   FROM stale s WHERE u.user_id=s.user_id AND u.period_type='month' AND u.period_start=s.month_start RETURNING s.id
  )
  UPDATE nexus_provider_budget_reservations r
  SET state='settled',actual_units=r.estimated_units,over_budget=false,settled_at=now()
  FROM stale s WHERE r.id=s.id
   AND EXISTS(SELECT 1 FROM day_usage d WHERE d.id=s.id)
   AND EXISTS(SELECT 1 FROM month_usage m WHERE m.id=s.id)
  RETURNING r.id
 `);
 if(rows.length)console.log("NEXUS AI budget reconciled stale reservations="+rows.length+" using conservative estimated charges");
 return rows.length;
}
async function schema(){
 await Bun.sql.unsafe("CREATE TABLE IF NOT EXISTS nexus_provider_budget_usage(user_id TEXT NOT NULL,period_type TEXT NOT NULL CHECK(period_type IN('day','month')),period_start DATE NOT NULL,reserved_units BIGINT NOT NULL DEFAULT 0 CHECK(reserved_units>=0),spent_units BIGINT NOT NULL DEFAULT 0 CHECK(spent_units>=0),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(user_id,period_type,period_start))");
 await Bun.sql.unsafe("CREATE TABLE IF NOT EXISTS nexus_provider_budget_reservations(id UUID PRIMARY KEY,user_id TEXT NOT NULL,operation TEXT NOT NULL,estimated_units BIGINT NOT NULL CHECK(estimated_units>0),actual_units BIGINT CHECK(actual_units>=0),state TEXT NOT NULL CHECK(state IN('reserved','settled','released')),day_start DATE NOT NULL,month_start DATE NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),settled_at TIMESTAMPTZ,over_budget BOOLEAN NOT NULL DEFAULT FALSE)");
 await Bun.sql.unsafe("ALTER TABLE nexus_provider_budget_reservations ADD COLUMN IF NOT EXISTS over_budget BOOLEAN NOT NULL DEFAULT FALSE");
 await reconcileStalePaidAiReservations();
 const rows=await Bun.sql.unsafe("SELECT to_regclass('nexus_sources') AS sources,to_regclass('nexus_documents') AS documents,to_regclass('nexus_search_runs') AS runs,to_regclass('nexus_search_results') AS results");
 const missing=Object.entries({sources:rows[0]?.sources,documents:rows[0]?.documents,runs:rows[0]?.runs,results:rows[0]?.results}).filter(([,value])=>!value).map(([name])=>name);
 if(missing.length)throw new Error("NEXUS search schema missing: "+missing.join(", "));
}
const schemaReady=schema().then(()=>console.log("NEXUS database schema ready"));

const demoHtml = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NEXUS �$/ =4HU; >>5-GB>$4?O F51O</title><style>
*{box-sizing:border-box}body{margin:0;background:#0b1220;color:#edf2fa;font:16px/1.5 system-ui,sans-serif}.wrap{max-width:940px;margin:auto;padding:30px 18px 70px}.brand{font-weight:900;letter-spacing:.2em;color:#b8f17a}.tag{float:right;color:#9aa9be;border:1px solid #33445c;border-radius:20px;padding:4px 10px;font-size:12px}.hero{margin:55px 0 28px}.hero small{color:#b8f17a;letter-spacing:.16em}.hero h1{font-size:clamp(38px,7vw,64px);line-height:1.04;letter-spacing:-.04em;margin:12px 0}.hero p,.muted{color:#9aa9be}.grid{display:grid;grid-template-columns:300px 1fr;gap:16px}.panel{background:#141f31;border:1px solid #293950;border-radius:16px;padding:18px}.panel h2{font-size:17px;margin:0 0 8px}.entry{display:flex;gap:7px}input{min-width:0;width:100%;background:#0b1525;border:1px solid #34445c;border-radius:9px;padding:11px;color:white;font:inherit}.btn{border:0;border-radius:9px;background:#b8f17a;color:#14200b;font-weight:800;padding:11px 14px;cursor:pointer}.btn:disabled{opacity:.5}.full{width:100%;margin-top:14px}.chips{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}.chip{font-size:13px;border:1px solid #394a62;border-radius:30px;padding:5px 9px}.chip button{border:0;background:none;color:#9aa9be;cursor:pointer}.status{font-size:13px;color:#9aa9be;min-height:24px;margin-top:10px}.item{border-top:1px solid #293950;padding:15px 0}.item:first-child{border:0}.item a{color:#f1f5fb;text-decoration:none;font-weight:700}.item a:hover{color:#b8f17a}.meta{font-size:12px;color:#9aa9be;margin:5px 0}.snippet{font-size:14px;color:#c6d0de;overflow-wrap:anywhere}.feedback{display:flex;gap:7px;margin-top:9px}.feedback button{background:#1b2a40;color:#c6d0de;border:1px solid #394a62;border-radius:7px;padding:6px 9px;font-size:12px;cursor:pointer}.empty{color:#9aa9be;padding:20px 0;font-size:14px}.foot{color:#718199;font-size:12px;margin-top:24px}@media(max-width:680px){.grid{grid-template-columns:1fr}.hero{margin-top:38px}}</style>
<div class="wrap"><div class="brand">NEXUS <span class="tag">MVP 0.1 � EARLY ACCESS</span></div><section class="hero"><small>PERSONAL OPPORTUNITY DISCOVERY</small><h1>/$=0LU;$>>5-GF><br>4?O$F55O.</h1><p>NEXUS$8M5B$D54?L=O5$?C5?8>4F<8 ?> F6><< <=B5D5E4<,$A>58D45B$=4E>4>8$2 >4=>< <5AF5 8$CG<BEO =0 F6>59 >F5=>5.</p></section><section class="grid"><div class="panel"><h2>&6>8$8=F5D5AK</h2><p class="muted">>506L F5<K, >>B>DK5$AF>8B$>FE;56864BL.</p><div class="entry"><input id="topic" placeholder="4?@<<5@: >>=F5@FK 2$OG0=75" maxlength="120"></div><button class="btn full" id="add">>542<FL$<=F5@5A</button><div class="chips" id="chips"></div><button class="btn full" id="scan">0=F8$6>7<>6=>EF8</button><div class="status" id="status">><A:$74?CE>05FAO$2DGG=GN.</div></div><div class="panel"><h2>/$=4LQ;$:>5-GF>$4;O$B55O</h2><p class="muted" id="count">45EL ?>O6OBEO D50?L=O5 =4E>4:8$87$?>4:?NGU==OE <EB>G=<>>2.</p><div id="items"><div class="empty">>506L <=B5D5A$8$70?GAF8 ?>8E:.</div></div></div></section><div class="foot">NEXUS MVP 0.1 �$!EO;>8 654GB :$>D<3<=0?L=O< <EB>G=<>0< � <button id="wipe" style="background:none;border:0;color:#9aa9be;text-decoration:underline;cursor:pointer;padding:0">'40?<BL$<>8 44==O5</button></div></div>
<script>
const $=x=>document.getElementById(x);let interests=[];
async function call(path,method="GET",body){let r=await fetch(path,{method,credentials:"same-origin",headers:{"content-type":"application/json"},body:body?JSON.stringify(body):undefined});let d=await r.json();if(!r.ok)throw Error(d.error||"L85>0");return d}
function showChips(){ $("chips").replaceChildren(...interests.map(x=>{let s=document.createElement("span");s.className="chip";s.textContent=x.topic+" ";let b=document.createElement("button");b.textContent="�";b.onclick=async()=>{await call("/demo/interests/"+x.id,"DELETE");await load()};s.append(b);return s}))}
function showItems(items){let root=$("items");root.replaceChildren();if(!items.length){root.innerHTML='<div class="empty">>>0 =<G57>$=5$=0=45=>.$>?D>5G9$4@G7CN$D>D<G?8D>2>C.</div>';return}for(let x of items){let el=document.createElement("article");el.className="item";let a=document.createElement("a");a.href=x.url;a.target="_blank";a.rel="noopener noreferrer";a.textContent=x.title||"F:DOBL$8EF>G=8:";let m=document.createElement("div");m.className="meta";m.textContent=(x.provider||"EF>G=8:")+(x.published_at?" � "+new Date(x.published_at).toLocaleDateString():"");let p=document.createElement("div");p.className="snippet";p.textContent=x.snippet||"";let f=document.createElement("div");f.className="feedback";for(let [label,value] of [[">;57=>","useful"],["5 ?>4E>4<B","irrelevant"],["#65 7=0;","known"]]){let b=document.createElement("button");b.textContent=label;b.onclick=async()=>{await call("/demo/feedback","POST",{id:x.id,feedback:value});b.textContent="%>ED0=5=>";b.disabled=true};f.append(b)}el.append(a,m,p,f);root.append(el)}}
async function load(){let d=await call("/demo/interests");interests=d.interests;showChips();let x=await call("/demo/discoveries");showItems(x.discoveries);$("count").textContent=x.discoveries.length+" E>ED4=U==OE =4E>4>:"}
$("add").onclick=async()=>{try{await call("/demo/interests","POST",{topic:$("topic").value});$("topic").value="";await load()}catch(e){$("status").textContent=e.message}};
$("topic").onkeydown=e=>{if(e.key==="Enter")$("add").click()};
$("scan").onclick=async()=>{let b=$("scan");b.disabled=true;b.textContent="Mc&";try{let list=await call("/demo/interests"),total=Math.min(list.interests.length,5);if(!total)throw Error("%=0G4;0$4>506L E>BO$1K$>4<=$<=F5@5A");for(let i=0;i<total;i++){b.textContent="MC$F5<K "+(i+1)+"/"+total+"&";$("status").textContent="D>25DON: "+list.interests[i].topic;let d=await call("/demo/scan","POST",{index:i});showItems(d.discoveries);$("count").textContent=d.discoveries.length+"$E>ED0=U==OE$=0E>4>:";$("status").textContent=d.message}let pairs=[];for(let a=0;a<list.interests.length;a++)for(let z=a+1;z<list.interests.length;z++)pairs.push([list.interests[a].topic,list.interests[z].topic]);for(let i=0;i<Math.min(pairs.length,6);i++){b.textContent="MC ?5@5E5G5=<O "+(i+1)+"/"+Math.min(pairs.length,6)+"&";$("status").textContent="MC$=0$EBO>5: "+pairs[i].join(" + ");let d=await call("/demo/intersection","POST",{index:i});showItems(d.discoveries);$("count").textContent=d.discoveries.length+"$A>E@4=Q==KE$=4E>4>:";$("status").textContent=d.message}}catch(e){$("status").textContent=e.message}finally{b.disabled=false;b.textContent="49F8 6>7<>6=>AF8"}};
$("wipe").onclick=async()=>{if(!confirm("'40?<BL$?D>D<?L,$8=F5D5AK$8$E>ED0=U==O5$=0E>4>8?$-B>$45=AF685$=5?L7O >F<5=8FL."))return;try{await call("/demo/me","DELETE");location.reload()}catch(e){$("status").textContent=e.message}};
load().catch(e=>$("status").textContent=e.message);
</script>`;
async function demoUser(req:Request){const rawCookie=req.headers.get("cookie")?.split(";").map(x=>x.trim()).find(x=>x.startsWith("nexus_demo="));let id=rawCookie?.slice("nexus_demo=".length);if(id&&!/^[0-9a-f-]{36}$/i.test(id))id=undefined;if(id){const rows=await Bun.sql.unsafe("SELECT id FROM nexus_demo_users WHERE id=$1",[id]);if(rows.length)return {id,cookie:null};}id=crypto.randomUUID();await Bun.sql.unsafe("INSERT INTO nexus_demo_users(id) VALUES($1)",[id]);return {id,cookie:"nexus_demo="+id+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000"};}
function demoJson(data:unknown,status=200,cookie:string|null=null){const h=new Headers({"cache-control":"no-store"});if(cookie)h.set("set-cookie",cookie);return Response.json(data,{status,headers:h});}

const server=Bun.serve({hostname:"0.0.0.0",port:PORT,async fetch(req){
 await schemaReady;
 const u=new URL(req.url);

 if(req.method==="GET"&&u.pathname==="/"){return new Response(demoHtml,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});}
 if(u.pathname.startsWith("/demo/")){
  const who=await demoUser(req),uid=who.id,ck=who.cookie;
  if(req.method==="GET"&&u.pathname==="/demo/interests"){const interests=await Bun.sql.unsafe("SELECT id,topic FROM nexus_demo_interests WHERE user_id=$1 ORDER BY id",[uid]);return demoJson({interests},200,ck);}
  if(req.method==="POST"&&u.pathname==="/demo/interests"){const b=await req.json().catch(()=>({})),topic=String(b.topic??"").trim().slice(0,120);if(topic.length<3)return demoJson({error:"&5<0 4>;6=0$E>45@64BL$<<=8<G< 3 E<<6>;0"},400,ck);const count=await Bun.sql.unsafe("SELECT COUNT(*)::int AS n FROM nexus_demo_interests WHERE user_id=$1",[uid]);if(Number(count[0]?.n??0)>=8)return demoJson({error:"4>A<<C< 8$<=F5@5E>2"},400,ck);await Bun.sql.unsafe("INSERT INTO nexus_demo_interests(user_id,topic) VALUES($1,$2) ON CONFLICT(user_id,topic) DO NOTHING",[uid,topic]);return demoJson({ok:true},200,ck);}
  const del=u.pathname.match(/^\/demo\/interests\/(\d+)$/);if(req.method==="DELETE"&&del){await Bun.sql.unsafe("DELETE FROM nexus_demo_interests WHERE id=$1 AND user_id=$2",[Number(del[1]),uid]);return demoJson({ok:true},200,ck);}
  if(req.method==="GET"&&u.pathname==="/demo/discoveries"){const discoveries=await Bun.sql.unsafe("SELECT id,url,title,snippet,provider,published_at,feedback FROM nexus_demo_discoveries WHERE user_id=$1 ORDER BY discovered_at DESC LIMIT 40",[uid]);return demoJson({discoveries},200,ck);}
  if(req.method==="POST"&&u.pathname==="/demo/feedback"){const b=await req.json().catch(()=>({})),feedback=String(b.feedback??"");if(!["useful","irrelevant","known"].includes(feedback))return demoJson({error:"5:>D@5>B=4O$>F5=:0"},400,ck);await Bun.sql.unsafe("UPDATE nexus_demo_discoveries SET feedback=$3 WHERE id=$1 AND user_id=$2",[Number(b.id),uid,feedback]);return demoJson({ok:true},200,ck);}
  if(req.method==="POST"&&u.pathname==="/demo/scan"){const body=await req.json().catch(()=>({})),index=Math.max(0,Math.min(7,Number(body.index)||0));const topics=await Bun.sql.unsafe("SELECT id,topic FROM nexus_demo_interests WHERE user_id=$1 ORDER BY id LIMIT 1 OFFSET $2",[uid,index]);if(!topics.length)return demoJson({error:"5B$8=F5D5A0$4?O MF>7> L430"},400,ck);const t=topics[0];let error=null;try{const result=await search(String(t.topic));await Bun.sql.unsafe("DELETE FROM nexus_demo_discoveries WHERE user_id=$1 AND interest_id=$2",[uid,t.id]);const freshWindow=["news","local_events"].includes(result.intent.category)?7:0;for(const d of result.results){if(!d.url||!(d.url.startsWith("https://")||d.url.startsWith("http://")))continue;const published=validDate(d.publishedAt);if(freshWindow&&(!published||Date.now()-published.getTime()>freshWindow*86400000||published.getTime()>Date.now()+86400000))continue;if(Number(d.relevance)<0.28)continue;await Bun.sql.unsafe("INSERT INTO nexus_demo_discoveries(user_id,interest_id,url,title,snippet,provider,published_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_id,url) DO UPDATE SET interest_id=EXCLUDED.interest_id,title=EXCLUDED.title,snippet=EXCLUDED.snippet,provider=EXCLUDED.provider,published_at=EXCLUDED.published_at,discovered_at=NOW()",[uid,t.id,d.url,decode(String(d.title??"")).slice(0,500),decode(String(d.snippet??"")).slice(0,3000),d.provider,published]);}}catch(e){error=String(e).slice(0,160);}const discoveries=await Bun.sql.unsafe("SELECT id,url,title,snippet,provider,published_at,feedback FROM nexus_demo_discoveries WHERE user_id=$1 ORDER BY discovered_at DESC LIMIT 40",[uid]);return demoJson({discoveries,scanned:1,index,error,message:error?"5$C44;>EL$?@>65D<BL$B5<C �"+t.topic+"�: "+error:"@>65D5=0$B5<0: "+t.topic},200,ck);}
  if(req.method==="POST"&&u.pathname==="/demo/intersection"){const body=await req.json().catch(()=>({})),index=Math.max(0,Math.min(9,Number(body.index)||0));const topics=await Bun.sql.unsafe("SELECT id,topic FROM nexus_demo_interests WHERE user_id=$1 ORDER BY id LIMIT 8",[uid]);const pairs:Array<[typeof topics[number],typeof topics[number]]>=[];for(let a=0;a<topics.length;a++)for(let b=a+1;b<topics.length;b++)pairs.push([topics[a],topics[b]]);if(!pairs.length)return demoJson({error:">542L$<<=8<G<$420$8=F5D5A0"},400,ck);if(index>=pairs.length)return demoJson({error:"5D5E5G5=85$=5$=4=45=>"},400,ck);const [left,right]=pairs[index],label=String(left.topic)+" + "+String(right.topic);let error=null,saved=0,bridgeQuery=label;try{const key=Bun.env.XAI_API_KEY||Bun.env.GROQ_API_KEY;if(key){const model=Bun.env.XAI_API_KEY?(Bun.env.XAI_MODEL||"grok-4.7"):(Bun.env.GROQ_MODEL||"openai/gpt-oss-20b");const ai=await budgetedAIRequest(Bun.env.XAI_API_KEY?"https://api.x.ai/v1/chat/completions":"https://api.groq.com/openai/v1/chat/completions",{method:"POST",headers:{"authorization":"Bearer "+key,"content-type":"application/json"},body:JSON.stringify({model,max_tokens:512,temperature:0.25,response_format:{type:"json_object"},messages:[{role:"system",content:"You are NEXUS opportunity-bridge generator. Given two user interests, find plausible real-world intersections: activities, events, useful resources, communities, projects, learning, earning or practical opportunities. Do not invent a specific event, person, offer or fact. Return JSON {bridge: short explanation, queries: [2 or 3 search queries]}. Queries must be concise, searchable, in the same language as the interests, and combine both interests through a plausible bridge. Avoid merely repeating the two terms together. Prefer concrete real-world opportunities and local context if present."},{role:"user",content:JSON.stringify({interestA:left.topic,interestB:right.topic})}]}),signal:AbortSignal.timeout(15000)},"bridge_plan");if(ai.ok){const data=await ai.json(),parsed=JSON.parse(data.choices?.[0]?.message?.content??"{}");if(Array.isArray(parsed.queries)&&parsed.queries.length)bridgeQuery=parsed.queries.slice(0,3).join(" OR ");}}const queries=bridgeQuery.split(" OR ").slice(0,3);const found=new Map<string,any>();for(const q of queries){const result=await search(q);for(const d of result.results){const old=found.get(d.url);if(!old||Number(d.relevance)>Number(old.relevance))found.set(d.url,{...d,bridgeQuery:q});}}const now=Date.now();const fresh=[...found.values()].filter(d=>{if(!d.url||!/^https?:\/\//i.test(d.url))return false;const dt=validDate(d.publishedAt);return !!dt&&dt.getTime()<=now+86400000&&now-dt.getTime()<=30*86400000;}).sort((a,b)=>Number(b.relevance)-Number(a.relevance)).slice(0,18);let verified:any[]=[];const groqKey=Bun.env.XAI_API_KEY||Bun.env.GROQ_API_KEY;if(groqKey&&fresh.length){const model=Bun.env.XAI_API_KEY?(Bun.env.XAI_MODEL||"grok-4.7"):(Bun.env.GROQ_MODEL||"openai/gpt-oss-20b");const payload=fresh.map((d,n)=>({id:n,title:String(d.title??"").slice(0,240),snippet:String(d.snippet??d.body??"").slice(0,700),url:d.url}));const check=await budgetedAIRequest(Bun.env.XAI_API_KEY?"https://api.x.ai/v1/chat/completions":"https://api.groq.com/openai/v1/chat/completions",{method:"POST",headers:{"authorization":"Bearer "+groqKey,"content-type":"application/json"},body:JSON.stringify({model,max_tokens:512,temperature:0,response_format:{type:"json_object"},messages:[{role:"system",content:"You are a strict relevance judge for NEXUS. Decide whether each real source is genuinely useful at the intersection of BOTH user interests. A result matching only one interest is irrelevant. A coincidental word match is irrelevant. Spam, generic ads, unrelated job listings, scams, SEO bait and vague content are irrelevant unless the source clearly and substantively connects both interests. Do not reward a merely imaginable connection. Return JSON {results:[{id, relevant:boolean, score:0..1, reason:string}]}. Score 1 only for a direct, clear connection supported by title/snippet. Use score below 0.55 for weak or speculative matches. Keep reason short and grounded in the source."},{role:"user",content:JSON.stringify({interestA:left.topic,interestB:right.topic,candidates:payload})}]}),signal:AbortSignal.timeout(20000)},"bridge_judge");if(!check.ok)throw new Error("Bridge relevance check HTTP "+check.status);const checked=await check.json();const parsed=JSON.parse(checked.choices?.[0]?.message?.content??"{}");const decisions=new Map((Array.isArray(parsed.results)?parsed.results:[]).map((x:any)=>[Number(x.id),x]));verified=fresh.map((d,n)=>({...d,bridgeScore:Number(decisions.get(n)?.score??0),bridgeReason:String(decisions.get(n)?.reason??"")})).filter((d,n)=>decisions.get(n)?.relevant===true&&d.bridgeScore>=0.72&&d.bridgeReason.length>8);}else{const words=(s:string)=>new Set(norm(s).match(/[\p{L}\p{N}]{4,}/gu)??[]);const a=words(String(left.topic)),b=words(String(right.topic));verified=fresh.filter(d=>{const t=words(String(d.title??"")+" "+String(d.snippet??d.body??""));return [...a].some(x=>t.has(x))&&[...b].some(x=>t.has(x));}).map(d=>({...d,bridgeScore:0.72,bridgeReason:"50$<=F5@5E0$O2=> ?D8EGBEF2GNB$2 <EB>G=<>5"}));}const seenTitles=new Set<string>();const ranked=verified.sort((a,b)=>b.bridgeScore-a.bridgeScore||Number(b.relevance)-Number(a.relevance)).filter(d=>{const key=norm(String(d.title??"")).replace(/[^\p{L}\p{N}]+/gu," ").trim();if(!key||seenTitles.has(key))return false;seenTitles.add(key);return true;}).slice(0,4);for(const d of ranked){await Bun.sql.unsafe("INSERT INTO nexus_demo_discoveries(user_id,interest_id,url,title,snippet,provider,published_at) VALUES($1,NULL,$2,$3,$4,$5,$6) ON CONFLICT(user_id,url) DO UPDATE SET interest_id=NULL,title=EXCLUDED.title,snippet=EXCLUDED.snippet,provider=EXCLUDED.provider,published_at=EXCLUDED.published_at,discovered_at=NOW()",[uid,d.url,decode(String(d.title??"")).slice(0,500),decode(String(d.snippet??d.body??"")).slice(0,3000),"5D5A5G5=<5: "+label+" � "+d.bridgeReason,validDate(d.publishedAt)]);saved++;}}catch(e){error=String(e).slice(0,180);}const discoveries=await Bun.sql.unsafe("SELECT id,url,title,snippet,provider,published_at,feedback FROM nexus_demo_discoveries WHERE user_id=$1 ORDER BY discovered_at DESC LIMIT 60",[uid]);return demoJson({discoveries,saved,index,label,error,message:error?"H<5:0$?><A>0 ?5@5E5G5=<O "+label+": "+error:"D>25D5=> E5<4=B<G5E>>5$?5D5E5G5=85: "+label+" � =4945=>: "+saved},200,ck);}
  if(req.method==="DELETE"&&u.pathname==="/demo/me"){await Bun.sql.unsafe("DELETE FROM nexus_demo_users WHERE id=$1",[uid]);return demoJson({ok:true},200,"nexus_demo=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");}
  return demoJson({error:"Not found"},404,ck);
 }

 if(req.method==="GET"&&u.pathname==="/health"){const x=await Bun.sql.unsafe("SELECT COUNT(*)::int AS sources FROM nexus_sources");return Response.json({ok:true,service:"NEXUS Search API",database:"connected",storedSources:x[0]?.sources??0});}
 if(!INTERNAL_TOKEN||req.headers.get("x-nexus-internal-token")!==INTERNAL_TOKEN)return Response.json({error:"Unauthorized"},{status:401});
 if(req.method==="GET"&&u.pathname==="/api/search"){const q=u.searchParams.get("q")?.trim()??"",chatId=u.searchParams.get("chatId");if(q.length<3){console.log("NEXUS search rejected short query length="+q.length);return Response.json({error:"Query must contain at least 3 characters"},{status:400});}if(q.length>500){console.log("NEXUS search rejected long query length="+q.length);return Response.json({error:"Query must not exceed 500 characters"},{status:400});}const queryIntent=intentOf(q);if(!queryIntent.terms.length){console.log("NEXUS search rejected no terms length="+q.length+" language="+queryIntent.language);return Response.json({error:"Add a meaningful search term"},{status:400});}try{const result=await search(q,{includeSummaries:u.searchParams.get("summaries")==="1"});if(chatId&&/^-?\d+$/.test(chatId)){const id=Number(chatId);if(Number.isSafeInteger(id)){await Bun.sql.unsafe("INSERT INTO nexus_chat_sessions(chat_id,run_id,next_offset,total_count,query,updated_at) VALUES($1,$2,$3,$4,$5,NOW()) ON CONFLICT(chat_id) DO UPDATE SET run_id=EXCLUDED.run_id,next_offset=EXCLUDED.next_offset,total_count=EXCLUDED.total_count,query=EXCLUDED.query,updated_at=NOW()",[id,result.runId,result.nextOffset??result.resultCount,result.resultCount,q]);}}return Response.json(result);}catch(e){return Response.json({error:String(e).slice(0,250)},{status:500});}}
 if(req.method==="GET"&&u.pathname==="/api/page"&&u.searchParams.has("chatId")){
  const chatId=Number(u.searchParams.get("chatId"));if(!Number.isSafeInteger(chatId))return Response.json({error:"Invalid chatId"},{status:400});
  try{
   const sessions=await Bun.sql.unsafe("SELECT run_id,next_offset,total_count,query FROM nexus_chat_sessions WHERE chat_id=$1 LIMIT 1",[chatId]);if(!sessions.length)return Response.json({error:"5B ?D54O4GM59$2O40G8.$%=4G0?0 >F?D42L$?><A>>2O9 74?D>A."},{status:404});
   const session=sessions[0],runId=Number(session.run_id),offset=Number(session.next_offset),count=Number(session.total_count);
   if(offset>=count)return Response.json({query:session.query,runId,offset,resultCount:count,pageSize:5,hasMore:false,nextOffset:null,results:[]});
   const rows=await Bun.sql.unsafe("SELECT r.rank,d.canonical_url AS url,d.title,d.body,d.published_at,d.image_url,r.provider,r.relevance,s.title AS source_title FROM nexus_search_results r JOIN nexus_documents d ON d.canonical_url=r.canonical_url JOIN nexus_sources s ON s.source_key=d.source_key WHERE r.run_id=$1 ORDER BY r.rank LIMIT 5 OFFSET $2",[runId,offset]);
   const next=offset+rows.length<count?offset+rows.length:null;
   const enrichedImages=await Promise.all(rows.map(async (r:any)=>({...r,image_url:r.image_url??await pageImage(r.url)??await topicImage(r.title??"C5?8>4F<O",r.body??"")})));
   await Promise.all(enrichedImages.filter((r:any)=>r.image_url).map((r:any)=>Bun.sql.unsafe("UPDATE nexus_documents SET image_url=$2 WHERE canonical_url=$1",[r.url,r.image_url])));
    const enriched=u.searchParams.get("summaries")==="1"?await attachSummaries(enrichedImages.map((r:any)=>({url:r.url,title:r.title??"G5;<>0F<O",body:r.body??""})),intentOf(session.query).language) : enrichedImages.map(()=>({summary:null,summaryBasis:"not_requested"}));
   const advanced=await Bun.sql.unsafe("UPDATE nexus_chat_sessions SET next_offset=$3,updated_at=NOW() WHERE chat_id=$1 AND next_offset=$2 RETURNING chat_id",[chatId,offset,next??count]);
   if(!advanced.length)return Response.json({error:"Page already requested. Retry to load the next page."},{status:409});
   return Response.json({query:session.query,runId,offset,resultCount:count,pageSize:5,hasMore:next!==null,nextOffset:next,results:rows.map((r:any,n:number)=>({rank:Number(r.rank),title:r.title??"C5?8>4F<O",snippet:r.body,url:r.url,publishedAt:r.published_at,imageUrl:enrichedImages[n]?.image_url??null,source:r.source_title,summary:enriched[n]?.summary??null,summaryBasis:enriched[n]?.summaryBasis??"unavailable",provider:r.provider,relevance:r.relevance===null?null:Number(r.relevance),views:null,reactions:null,forwards:null}))});
  }catch(e){return Response.json({error:String(e).slice(0,200)},{status:500});}
 }
 if(req.method==="GET"&&u.pathname==="/api/page"){
  const runId=Number(u.searchParams.get("runId")),offset=Math.max(0,Number(u.searchParams.get("offset")??5));
  if(!Number.isSafeInteger(runId)||runId<1||!Number.isSafeInteger(offset))return Response.json({error:"Invalid runId or offset"},{status:400});
  try{
   const rows=await Bun.sql.unsafe("SELECT r.rank,d.canonical_url AS url,d.title,d.body,d.published_at,d.image_url,s.platform,s.external_id,s.title AS source_title FROM nexus_search_results r JOIN nexus_documents d ON d.canonical_url=r.canonical_url JOIN nexus_sources s ON s.source_key=d.source_key WHERE r.run_id=$1 ORDER BY r.rank LIMIT 5 OFFSET $2",[runId,offset]);
   const total=await Bun.sql.unsafe("SELECT COUNT(*)::int AS count FROM nexus_search_results WHERE run_id=$1",[runId]);
   const count=Number(total[0]?.count??0);
   const runMeta=await Bun.sql.unsafe("SELECT language FROM nexus_search_runs WHERE id=$1 LIMIT 1",[runId]);
   const language=String(runMeta[0]?.language??"und");
   const enrichedImages=await Promise.all(rows.map(async (r:any)=>({...r,image_url:r.image_url??await pageImage(r.url)??await topicImage(r.title??"C5?8>4F<O",r.body??"")})));
   await Promise.all(enrichedImages.filter((r:any)=>r.image_url).map((r:any)=>Bun.sql.unsafe("UPDATE nexus_documents SET image_url=$2 WHERE canonical_url=$1",[r.url,r.image_url])));
    const enriched=u.searchParams.get("summaries")==="1"?await attachSummaries(enrichedImages.map((r:any)=>({url:r.url,title:r.title??(r.platform==="telegram"?r.source_title+" � Telegram":"G5;<>0F<O"),body:r.body??""})),language) : enrichedImages.map(()=>({summary:null,summaryBasis:"not_requested"}));
   return Response.json({runId,offset,resultCount:count,pageSize:5,hasMore:offset+rows.length<count,nextOffset:offset+rows.length<count?offset+rows.length:null,results:rows.map((r:any,n:number)=>({rank:Number(r.rank),title:r.title??(r.platform==="telegram"?r.source_title+" � Telegram":"G5;<>0F<O"),snippet:r.body,url:r.url,publishedAt:r.published_at,imageUrl:enrichedImages[n]?.image_url??null,source:r.source_title,summary:enriched[n]?.summary??null,summaryBasis:enriched[n]?.summaryBasis??"unavailable",provider:r.platform==="telegram"?"telegram_public_post":"web",relevance:null,views:null,reactions:null,forwards:null}))});
  }catch(e){return Response.json({error:String(e).slice(0,200)},{status:500});}
 }
 if(req.method==="GET"&&u.pathname==="/api/runs"){const rows=await Bun.sql.unsafe("SELECT id,query,category,location,provider_count,result_count,created_at FROM nexus_search_runs ORDER BY id DESC LIMIT 20");return Response.json({runs:rows});}
 return new Response("Not found",{status:404});
}});
console.log("NEXUS HTTP listening",server.url.toString());
schemaReady.catch(e=>console.error("NEXUS database initialization failed",e));

