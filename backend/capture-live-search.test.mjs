import test from 'node:test';
import assert from 'node:assert/strict';
import {captureLiveSearch,SEARCH_BENCHMARK_QUERIES} from './capture-live-search.mjs';

test('QA corpus contains ten Russian and ten English repeatable scenarios',()=>{
 assert.equal(SEARCH_BENCHMARK_QUERIES.length,20);
 assert.equal(SEARCH_BENCHMARK_QUERIES.filter(query=>query.language==='ru').length,10);
 assert.equal(SEARCH_BENCHMARK_QUERIES.filter(query=>query.language==='en').length,10);
 assert.deepEqual(SEARCH_BENCHMARK_QUERIES.map(query=>query.id),[
  'RU-01','RU-02','RU-03','RU-04','RU-05','RU-06','RU-07','RU-08','RU-09','RU-10',
  'EN-01','EN-02','EN-03','EN-04','EN-05','EN-06','EN-07','EN-08','EN-09','EN-10'
 ]);
});

test('live capture uses internal auth, lightweight non-persisting search and never records the token',async()=>{
 let requestUrl=null,requestOptions=null;
 const result=await captureLiveSearch({
  baseUrl:'https://nexus.example.test',token:'private-internal-token',
  queries:[{id:'RU-01',query:'кафе Нячанг',language:'ru',category:'food',location:'Nha Trang',freshnessDays:90}],
  fetchImpl:async(url,options)=>{requestUrl=new URL(url);requestOptions=options;return{status:200,ok:true,statusText:'OK',json:async()=>({results:[{title:'Кафе',url:'https://example.test/cafe',provider:'brave',publishedAt:'2026-12-01T00:00:00Z'}],providerRuns:[{provider:'brave',count:1,durationMs:40}],providerErrors:[]})};}
 });
 assert.equal(requestUrl.pathname,'/api/search');
 assert.equal(requestUrl.searchParams.get('q'),'кафе Нячанг');
 assert.equal(requestUrl.searchParams.get('lightweight'),'1');
 assert.equal(requestUrl.searchParams.get('persist'),'false');
 assert.equal(requestOptions.headers['x-nexus-internal-token'],'private-internal-token');
 assert.equal(result.source,'live-legacy-search-api');
 assert.equal(result.queries[0].status,200);
 assert.equal(result.queries[0].results.length,1);
 assert.equal(result.queries[0].zeroResultReason,null);
 assert.equal(JSON.stringify(result).includes('private-internal-token'),false);
});

test('live capture preserves provider diagnostics and records HTTP failures',async()=>{
 const result=await captureLiveSearch({baseUrl:'https://nexus.example.test',token:'secret',queries:[{id:'EN-01',query:'cafes',language:'en'}],fetchImpl:async()=>({status:503,ok:false,statusText:'Unavailable',json:async()=>({error:'upstream unavailable',providerRuns:[{provider:'brave',error:{code:'timeout'}}],providerErrors:['brave: timeout']})})});
 assert.equal(result.queries[0].status,503);
 assert.equal(result.queries[0].error.code,'http_error');
 assert.equal(result.queries[0].providerRuns[0].provider,'brave');
 assert.equal(result.queries[0].providerErrors.length,1);
 assert.equal(result.queries[0].zeroResultReason,'http_error');
});

test('live capture distinguishes its own timeout from an ordinary request error',async()=>{
 const result=await captureLiveSearch({baseUrl:'https://nexus.example.test',token:'secret',timeoutMs:5,queries:[{id:'EN-02',query:'cycling routes',language:'en'}],fetchImpl:async(_url,options)=>new Promise((resolve,reject)=>{
  const abort=()=>reject(new DOMException('benchmark timeout','AbortError'));
  if(options.signal.aborted)abort();else options.signal.addEventListener('abort',abort,{once:true});
 })});
 assert.equal(result.queries[0].status,0);
 assert.equal(result.queries[0].error.code,'benchmark_timeout');
 assert.equal(result.queries[0].zeroResultReason,'benchmark_timeout');
});

test('live benchmark refuses to run without URL and internal token',async()=>{
 await assert.rejects(captureLiveSearch({baseUrl:'https://search.example.test'}),/NEXUS_INTERNAL_TOKEN/);
});
