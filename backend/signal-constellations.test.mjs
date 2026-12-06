import test from 'node:test';
import assert from 'node:assert/strict';
import {detectSignalConstellations} from './signal-constellations.mjs';
const now=Date.parse('2026-12-05T12:00:00Z');
const row=(id,provider,days,title,domains)=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),title,summary:title,domains,url:'https://'+provider+'.test/'+id});
test('detects a multi-source, multi-day weak-signal constellation across domains',()=>{
 const rows=[
  row('a','tourism-wire',20,'Small hotels seek multilingual guest support automation',['tourism']),
  row('b','software-wire',12,'New low-cost language automation API for hospitality',['software']),
  row('c','travel-forum',5,'Hotels report rising demand for multilingual digital guest services',['tourism']),
  row('d','startup-wire',2,'Hospitality platform launches multilingual support tools',['software'])
 ];
 const out=detectSignalConstellations(rows,{now});
 assert.ok(out.length>0);
 assert.ok(out[0].weakSignal.score>=.34);
 assert.ok(out[0].domains.length>=2);
 assert.ok(out[0].evidence.length>=3);
});
test('rejects syndicated repetition from one source',()=>{
 const rows=[1,2,3,4].map(n=>row('x'+n,'single-wire',n,'Rare mineral supply alert update',['mining']));
 assert.equal(detectSignalConstellations(rows,{now}).length,0);
});
test('rejects unrelated events that merely happen close in time',()=>{
 const rows=[row('a','one',1,'Museum restoration project begins',['culture']),row('b','two',2,'Airline baggage policy changes',['aviation']),row('c','three',3,'Coastal weather station opens',['climate'])];
 assert.equal(detectSignalConstellations(rows,{now}).length,0);
});
test('ignores future and stale observations',()=>{
 const rows=[row('future','a',-5,'Quantum batteries research advances',['energy']),row('old','b',90,'Quantum batteries research expands',['energy'])];
 assert.equal(detectSignalConstellations(rows,{now}).length,0);
});

test('Russian word forms converge into one multi-source weak-signal motif',()=>{
 const rows=[
  row('ru1','forum-a',5,'Малые отели ищут автоматизацию поддержки гостей',['tourism','software']),
  row('ru2','dev-wire',3,'Платформа автоматизирует поддержку отелей',['tourism','software']),
  row('ru3','forum-b',1,'Отели сообщают о спросе на автоматизацию гостевых сервисов',['tourism','software'])
 ];
 const out=detectSignalConstellations(rows,{now});
 assert.ok(out.length>0);
 assert.ok(out[0].weakSignal.motifs.some(x=>x.term==='отел'||x.term==='автоматизац'||x.term==='поддержк'));
});

test('does not form a constellation from one generic shared word plus domain and time proximity',()=>{
 const rows=[
  row('m1','physics-wire',1,'Quantum model predicts battery stability',['research']),
  row('m2','museum-wire',2,'Museum model guides restoration design',['research']),
  row('m3','aviation-wire',3,'Airline model forecasts passenger demand',['research'])
 ];
 assert.equal(detectSignalConstellations(rows,{now}).length,0);
});

test('syndicated provider aliases from one publisher do not count as independent sources',()=>{
 const rows=[
  {...row('s1','google-news',1,'Rare catalyst demand rises in industrial processing',['materials']),publisherDomain:'publisher.example',url:'https://publisher.example/story/1'},
  {...row('s2','gdelt',2,'Rare catalyst demand rises for industrial processing',['materials']),publisherDomain:'publisher.example',url:'https://www.publisher.example/story/2'},
  {...row('s3','bing-news',3,'Industrial processing reports rising demand for rare catalyst',['materials']),publisherDomain:'publisher.example',url:'https://publisher.example/story/3'}
 ];
 assert.equal(detectSignalConstellations(rows,{now}).length,0);
});


test('publisher family metadata prevents affiliated outlets from forming false multi-source constellations',()=>{
 const rows=[
  {id:'a',publisherDomain:'daily.example',publisherFamily:'same-network',publishedAt:new Date(now-20*86400000).toISOString(),title:'Rare quantum battery storage deployment expands'},
  {id:'b',publisherDomain:'regional.example',publisherFamily:'same-network',publishedAt:new Date(now-12*86400000).toISOString(),title:'Rare quantum battery storage deployment grows'},
  {id:'c',publisherDomain:'independent.example',publisherFamily:'independent-network',publishedAt:new Date(now-5*86400000).toISOString(),title:'Rare quantum battery storage deployment accelerates'}
 ];
 const result=detectSignalConstellations(rows,{now,minSignals:3,minSources:2,minActiveDays:2});
 assert.ok(result.every(x=>x.weakSignal.sourceCount===2));
});


test('exact syndicated copies across different domains cannot form a multi-source constellation',()=>{
 const body='A detailed report describes a rare industrial catalyst shortage, expanding buyer demand, regional production constraints, pricing changes, procurement delays, and new supplier investment. The same article includes identical figures, examples, attributed statements, and market analysis in full.';
 const rows=[
  {id:'copy-a',publisherDomain:'wire-a.example',publishedAt:new Date(now-18*86400000).toISOString(),title:'Rare catalyst shortage threatens industrial production',body},
  {id:'copy-b',publisherDomain:'wire-b.example',publishedAt:new Date(now-12*86400000).toISOString(),title:'Industrial market faces catalyst supply pressure',body},
  {id:'copy-c',publisherDomain:'wire-c.example',publishedAt:new Date(now-5*86400000).toISOString(),title:'New report on rare catalyst supply conditions',body}
 ];
 assert.equal(detectSignalConstellations(rows,{now}).length,0);
});

test('cross-language entity identity can form a constellation without shared-language tokens',()=>{
 const rows=[
  {id:'ja1',provider:'jp-wire',publishedAt:new Date(now-20*86400000).toISOString(),title:'蓄電池の新技術',domains:['energy'],entities:[{type:'technology',name:'蓄電池',aliases:['battery storage'],externalIds:{wikidata:'Q999'}}]},
  {id:'en1',provider:'en-wire',publishedAt:new Date(now-12*86400000).toISOString(),title:'Battery storage breakthrough',domains:['energy'],entities:[{type:'technology',name:'Battery storage',aliases:['蓄電池'],externalIds:{wikidata:'Q999'}}]},
  {id:'de1',provider:'de-wire',publishedAt:new Date(now-3*86400000).toISOString(),title:'Neue Energiespeicher-Technologie',domains:['energy'],entities:[{type:'technology',name:'Energy storage',aliases:['battery storage'],externalIds:{wikidata:'Q999'}}]}
 ];
 const result=detectSignalConstellations(rows,{now});
 assert.ok(result.length>0);
 assert.ok(result[0].weakSignal.motifs.some(m=>m.kind==='entity'&&m.entityKey==='external:technology:wikidata:q999'));
});

test('acceleration compares independent publisher families across equal time windows',()=>{
 const rows=[
  {...row('old-a','old-wire-a',25,'Rare battery storage grid balancing demand rises',['energy']),publisherFamily:'old-family-a'},
  {...row('old-b','old-wire-b',22,'Rare battery storage grid balancing demand grows',['energy']),publisherFamily:'old-family-b'},
  {...row('recent-a','new-wire-a',10,'Rare battery storage grid balancing demand expands',['energy']),publisherFamily:'new-family'},
  {...row('recent-b','new-wire-b',7,'Rare battery storage grid balancing demand increases',['energy']),publisherFamily:'new-family'},
  {...row('recent-c','new-wire-c',3,'Rare battery storage grid balancing demand accelerates',['energy']),publisherFamily:'new-family'}
 ];
 const result=detectSignalConstellations(rows,{now,minSignals:3,minSources:2,minActiveDays:2});
 assert.ok(result.length>0);
 const window=result[0].weakSignal.accelerationWindow;
 assert.equal(window.recentIndependentSources,1);
 assert.equal(window.baselineIndependentSources,2);
 assert.equal(window.days,14);
 assert.ok(result[0].weakSignal.acceleration<.5);
});
