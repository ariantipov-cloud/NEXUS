import {writeFile} from 'node:fs/promises';

export const SEARCH_BENCHMARK_QUERIES = [
 {id:'RU-01',query:'кафе с вегетарианской кухней в Нячанге',language:'ru',category:'food',location:'Nha Trang',freshnessDays:90},
 {id:'RU-02',query:'велосипедные маршруты Нячанг',language:'ru',category:'cycling',location:'Nha Trang',freshnessDays:365},
 {id:'RU-03',query:'снорклинг и дайвинг Нячанг',language:'ru',category:'water_sports',location:'Nha Trang',freshnessDays:90},
 {id:'RU-04',query:'водопады и пешие маршруты рядом с Нячангом',language:'ru',category:'hiking',location:'Nha Trang',freshnessDays:365},
 {id:'RU-05',query:'аренда скутера Нячанг',language:'ru',category:'transport_rental',location:'Nha Trang',freshnessDays:30},
 {id:'RU-06',query:'подержанные скутеры на продажу Нячанг',language:'ru',category:'marketplace',location:'Nha Trang',freshnessDays:30},
 {id:'RU-07',query:'концерты и хип-хоп события Нячанг декабрь 2026',language:'ru',category:'events',location:'Nha Trang',freshnessDays:30},
 {id:'RU-08',query:'курсы бокса и единоборств Нячанг',language:'ru',category:'sports',location:'Nha Trang',freshnessDays:90},
 {id:'RU-09',query:'семейные мероприятия Нячанг декабрь 2026',language:'ru',category:'events',location:'Nha Trang',freshnessDays:30},
 {id:'RU-10',query:'коворкинги и места для работы Нячанг',language:'ru',category:'workspace',location:'Nha Trang',freshnessDays:90},
 {id:'EN-01',query:'vegetarian cafes in Nha Trang',language:'en',category:'food',location:'Nha Trang',freshnessDays:90},
 {id:'EN-02',query:'cycling routes in Nha Trang',language:'en',category:'cycling',location:'Nha Trang',freshnessDays:365},
 {id:'EN-03',query:'snorkeling and scuba diving in Nha Trang',language:'en',category:'water_sports',location:'Nha Trang',freshnessDays:90},
 {id:'EN-04',query:'hiking trails and waterfalls near Nha Trang',language:'en',category:'hiking',location:'Nha Trang',freshnessDays:365},
 {id:'EN-05',query:'scooter rental in Nha Trang',language:'en',category:'transport_rental',location:'Nha Trang',freshnessDays:30},
 {id:'EN-06',query:'used scooters for sale in Nha Trang',language:'en',category:'marketplace',location:'Nha Trang',freshnessDays:30},
 {id:'EN-07',query:'hip-hop concerts in Nha Trang December 2026',language:'en',category:'events',location:'Nha Trang',freshnessDays:30},
 {id:'EN-08',query:'boxing gyms and martial arts classes in Nha Trang',language:'en',category:'sports',location:'Nha Trang',freshnessDays:90},
 {id:'EN-09',query:'family-friendly events in Nha Trang December 2026',language:'en',category:'events',location:'Nha Trang',freshnessDays:30},
 {id:'EN-10',query:'coworking spaces in Nha Trang',language:'en',category:'workspace',location:'Nha Trang',freshnessDays:90}
];

const zeroResultReason=({results,error,providerRuns,providerErrors})=>{
 if(results.length)return null;
 if(error)return error.code??'request_error';
 const failures=providerErrors.length+providerRuns.filter(run=>run?.error).length;
 if(failures&&failures>=Math.max(1,providerRuns.length))return 'all_providers_failed';
 if(failures)return 'partial_provider_failure';
 return providerRuns.length?'no_matching_sources':'no_provider_diagnostics';
};

export async function captureLiveSearch({baseUrl,token,queries=SEARCH_BENCHMARK_QUERIES,fetchImpl=fetch,timeoutMs=20000}={}){
 if(!baseUrl||!token)throw new Error('SEARCH_API_URL and NEXUS_INTERNAL_TOKEN are required');
 const root=String(baseUrl).replace(/\/$/,'');
 const captures=[];
 for(const item of queries){
  const started=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(new DOMException('benchmark_timeout','TimeoutError')),timeoutMs);
  try{
   const url=new URL('/api/search',root);url.searchParams.set('q',item.query);url.searchParams.set('lightweight','1');url.searchParams.set('persist','false');
   const response=await fetchImpl(url,{headers:{'x-nexus-internal-token':token,accept:'application/json'},signal:controller.signal});
   const body=await response.json().catch(()=>null);
   const results=Array.isArray(body?.results)?body.results.map((row,index)=>({rank:Number(row.rank??index+1),title:String(row.title??''),snippet:String(row.snippet??row.body??''),url:String(row.url??''),publishedAt:row.publishedAt??row.published_at??null,provider:String(row.provider??row.source??''),relevance:row.relevance??null,location:row.location??null})):[];
   const providerRuns=Array.isArray(body?.providerRuns)?body.providerRuns:[];
   const providerErrors=Array.isArray(body?.providerErrors)?body.providerErrors:[];
   const error=response.ok?null:{code:'http_error',message:String(body?.error??response.statusText).slice(0,240)};
   captures.push({id:item.id,query:item.query,language:item.language,category:item.category,location:item.location??null,freshnessDays:item.freshnessDays??null,status:response.status,latencyMs:Date.now()-started,error,providerCount:Number(body?.providerCount??0),providerRuns,providerErrors,results,relevantUrls:Array.isArray(item.relevantUrls)?item.relevantUrls:[],zeroResultReason:zeroResultReason({results,error,providerRuns,providerErrors})});
  }catch(error){
   const timedOut=controller.signal.aborted||error?.name==='AbortError'||error?.name==='TimeoutError';
   const failure={code:timedOut?'benchmark_timeout':'request_error',message:String(error?.message??error).slice(0,240)};
   const results=[],providerRuns=[],providerErrors=[];
   captures.push({id:item.id,query:item.query,language:item.language,category:item.category,location:item.location??null,freshnessDays:item.freshnessDays??null,status:0,latencyMs:Date.now()-started,error:failure,providerCount:0,providerRuns,providerErrors,results,relevantUrls:Array.isArray(item.relevantUrls)?item.relevantUrls:[],zeroResultReason:zeroResultReason({results,error:failure,providerRuns,providerErrors})});
  }finally{clearTimeout(timer);}
 }
 return {schemaVersion:2,benchmark:'nexus-live-search-capture-v2',capturedAt:new Date().toISOString(),source:'live-legacy-search-api',qualityJudgment:'unlabelled_requires_manual_relevance_labels',authentication:'internal_token_not_recorded',queries:captures};
}

if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
 const output=process.argv[2]??'./live-search-capture.json';
 try{
  const result=await captureLiveSearch({baseUrl:process.env.SEARCH_API_URL??process.env.NEXUS_SEARCH_API_URL,token:process.env.NEXUS_INTERNAL_TOKEN});
  await writeFile(output,JSON.stringify(result,null,2)+'\n','utf8');
  const total=result.queries.reduce((n,q)=>n+q.results.length,0);
  console.log(JSON.stringify({output,queries:result.queries.length,successful:result.queries.filter(q=>q.status===200).length,results:total,latenciesMs:result.queries.map(q=>q.latencyMs),zeroResultReasons:result.queries.filter(q=>!q.results.length).map(q=>({id:q.id,reason:q.zeroResultReason})),note:result.qualityJudgment},null,2));
 }catch(error){console.error('Live search capture failed:',error.message);process.exitCode=1;}
}
