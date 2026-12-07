import test from 'node:test';
import assert from 'node:assert/strict';
import {captureLiveSearch,SEARCH_BENCHMARK_QUERIES} from './capture-live-search.mjs';

test('live benchmark executes fixed RU/EN queries and captures provider failures separately',async()=>{
 const calls=[];
 const result=await captureLiveSearch({baseUrl:'https://search.example.test',token:'secret',queries:SEARCH_BENCHMARK_QUERIES.slice(0,2),fetchImpl:async(url,init)=>{
  calls.push({url:String(url),headers:init.headers,signal:init.signal});
  const q=new URL(String(url)).searchParams.get('q');
  if(q.startsWith('Новости'))return{ok:true,status:200,statusText:'OK',json:async()=>({providerCount:2,providerErrors:['gdelt: timeout'],providerRuns:[{provider:'tavily',durationMs:300}],results:[{rank:1,title:'Новости ИИ',snippet:'Исследование',url:'https://example.test/a',provider:'tavily'}]})};
  return{ok:false,status:429,statusText:'Too Many Requests',json:async()=>({error:'rate_limited'})};
 }});
 assert.equal(result.queries.length,2);
 assert.equal(result.queries[0].status,200);
 assert.equal(result.queries[0].providerErrors.length,1);
 assert.equal(result.queries[0].providerRuns[0].provider,'tavily');
 assert.equal(result.queries[0].results[0].provider,'tavily');
 assert.equal(result.queries[1].status,429);
 assert.equal(result.queries[1].error.code,'http_error');
 assert.ok(calls.every(x=>x.headers['x-nexus-internal-token']==='secret'));
 assert.equal(new URL(calls[0].url).searchParams.get('q'),SEARCH_BENCHMARK_QUERIES[0].query);
});

test('live benchmark refuses to run without URL and internal token',async()=>{
 await assert.rejects(captureLiveSearch({baseUrl:'https://search.example.test'}),/NEXUS_INTERNAL_TOKEN/);
});

test('fixed benchmark covers Russian and English news, local events, classifieds and Telegram',()=>{
 const languages=new Set(SEARCH_BENCHMARK_QUERIES.map(x=>x.language));
 const categories=new Set(SEARCH_BENCHMARK_QUERIES.map(x=>x.category));
 assert.deepEqual([...languages].sort(),['en','ru']);
 for(const category of ['news','local_events','classifieds','telegram','general'])assert.ok(categories.has(category));
});
