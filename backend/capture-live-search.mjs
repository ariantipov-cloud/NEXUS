import {writeFile} from 'node:fs/promises';

export const SEARCH_BENCHMARK_QUERIES = [
 {id:'ru-news',query:'Новости искусственного интеллекта за неделю',language:'ru',category:'news'},
 {id:'en-news',query:'AI research news this week',language:'en',category:'news'},
 {id:'ru-local-events',query:'Мероприятия и концерты в Нячанге на выходных',language:'ru',category:'local_events',location:'Нячанг'},
 {id:'en-local-events',query:'Live music events in Nha Trang this weekend',language:'en',category:'local_events',location:'Nha Trang'},
 {id:'ru-classifieds',query:'Продажа Honda scooter Нячанг',language:'ru',category:'classifieds',location:'Нячанг'},
 {id:'en-classifieds',query:'Used Honda scooter for sale Nha Trang',language:'en',category:'classifieds',location:'Nha Trang'},
 {id:'ru-telegram',query:'Telegram каналы экскурсии Нячанг',language:'ru',category:'telegram'},
 {id:'en-evergreen',query:'How does solar energy work',language:'en',category:'general'}
];

export async function captureLiveSearch({baseUrl,token,queries=SEARCH_BENCHMARK_QUERIES,fetchImpl=fetch,timeoutMs=40000}={}){
 if(!baseUrl||!token)throw new Error('SEARCH_API_URL and NEXUS_INTERNAL_TOKEN are required');
 const root=String(baseUrl).replace(/\/$/,'');
 const captures=[];
 for(const item of queries){
  const started=Date.now(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(new Error('benchmark_timeout')),timeoutMs);
  try{
   const url=new URL('/api/search',root);url.searchParams.set('q',item.query);
   const response=await fetchImpl(url,{headers:{'x-nexus-internal-token':token,accept:'application/json'},signal:controller.signal});
   const body=await response.json().catch(()=>null);
   captures.push({id:item.id,query:item.query,language:item.language,category:item.category,location:item.location??null,status:response.status,latencyMs:Date.now()-started,error:response.ok?null:{code:'http_error',message:String(body?.error??response.statusText).slice(0,240)},providerCount:Number(body?.providerCount??0),providerRuns:Array.isArray(body?.providerRuns)?body.providerRuns:[],providerErrors:Array.isArray(body?.providerErrors)?body.providerErrors:[],results:Array.isArray(body?.results)?body.results.map((row,index)=>({rank:Number(row.rank??index+1),title:String(row.title??''),snippet:String(row.snippet??''),url:String(row.url??''),publishedAt:row.publishedAt??null,provider:String(row.provider??row.source??''),relevance:row.relevance??null,location:row.location??null})):[],relevantUrls:[]});
  }catch(error){captures.push({id:item.id,query:item.query,language:item.language,category:item.category,location:item.location??null,status:0,latencyMs:Date.now()-started,error:{code:error?.name==='AbortError'?'benchmark_timeout':'request_error',message:String(error?.message??error).slice(0,240)},providerCount:0,providerRuns:[],providerErrors:[],results:[],relevantUrls:[]});}
  finally{clearTimeout(timer);}
 }
 return {schemaVersion:1,benchmark:'nexus-live-search-capture-v1',capturedAt:new Date().toISOString(),source:'live-production-api',qualityJudgment:'unlabelled_requires_manual_relevance_labels',queries:captures};
}

if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
 const output=process.argv[2]??'./live-search-capture.json';
 try{
  const result=await captureLiveSearch({baseUrl:process.env.SEARCH_API_URL,token:process.env.NEXUS_INTERNAL_TOKEN});
  await writeFile(output,JSON.stringify(result,null,2)+'\\n','utf8');
  const total=result.queries.reduce((n,q)=>n+q.results.length,0);
  console.log(JSON.stringify({output,queries:result.queries.length,successful:result.queries.filter(q=>q.status===200).length,results:total,latenciesMs:result.queries.map(q=>q.latencyMs),providerErrors:result.queries.reduce((n,q)=>n+q.providerErrors.length,0),note:result.qualityJudgment},null,2));
 }catch(error){console.error('Live search capture failed:',error.message);process.exitCode=1;}
}
