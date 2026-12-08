import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateSearchRun} from './evaluate-search.mjs';
test('evaluation reports relevance, duplicates, freshness, location, latency and provider contribution',()=>{
 const now=Date.parse('2026-12-05T12:00:00Z');
 const report=evaluateSearchRun({queries:[{id:'q1',query:'cycling in Nha Trang',relevantUrls:['https://a.test/story','https://b.test/story'],location:'Nha Trang',freshnessDays:7,latencyMs:120,results:[
  {url:'https://www.a.test/story?utm_source=x',provider:'brave',rank:1,publishedAt:'2026-12-04T12:00:00Z',location:'Nha Trang'},
  {url:'https://b.test/story',provider:'telegram',rank:2,publishedAt:'2026-12-03T12:00:00Z',location:'Nha Trang'},
  {url:'https://b.test/story?ref=copy',provider:'mirror',rank:3,publishedAt:'2026-11-01T12:00:00Z',location:'Hanoi'},
  {url:'https://c.test/unrelated',provider:'brave',rank:4,publishedAt:'2026-12-04T12:00:00Z',location:'Nha Trang'}
 ]}]},{now});
 assert.equal(report.metrics.precisionAt5,2/3);
 assert.equal(report.metrics.recallAtK,1);
 assert.equal(report.metrics.duplicateRate,.25);
 assert.equal(report.metrics.freshnessCoverage,.75);
 assert.equal(report.metrics.locationCorrectness,.75);
 assert.equal(report.metrics.p50LatencyMs,120);
 assert.deepEqual(report.providerUniqueRelevant,{brave:1,telegram:1,mirror:1});
});
test('empty corpus yields explicit null quality metrics instead of perfect scores',()=>{
 const report=evaluateSearchRun({queries:[]});
 assert.equal(report.queriesEvaluated,0);
 assert.equal(report.metrics.precisionAt5,null);
 assert.equal(report.metrics.recallAtK,null);
 assert.equal(report.metrics.p95LatencyMs,null);
});
test('failed queries are counted and unsafe links do not count as attributed evidence',()=>{
 const report=evaluateSearchRun({queries:[{id:'failed',status:'error',results:[{url:'javascript:alert(1)',provider:'unsafe'}]}]});
 assert.equal(report.metrics.errorRate,1);
 assert.equal(report.metrics.sourceAttributionCoverage,0);
});
test('valid URLs without a named provider do not count as source-attributed evidence',()=>{
 const report=evaluateSearchRun({queries:[{id:'missing-provider',results:[
  {url:'https://example.test/known-source',provider:'brave'},
  {url:'https://example.test/unknown-source',provider:'unknown'},
  {url:'https://example.test/unattributed'}
 ]}]});
 assert.equal(report.metrics.sourceAttributionCoverage,1/3);
 assert.deepEqual(report.providerUniqueRelevant,{});
});

test('provider diagnostics report independent success, timeout, relevance and latency metrics',()=>{
 const report=evaluateSearchRun({queries:[{
  id:'provider-q',relevantUrls:['https://a.test/relevant','https://b.test/relevant'],
  providerRuns:[
   {provider:'brave',count:2,durationMs:100},
   {provider:'brave',count:1,durationMs:300,error:{code:'request_timeout'}},
   {provider:'telegram',count:1,durationMs:200}
  ],
  results:[
   {url:'https://a.test/relevant',provider:'brave',rank:1},
   {url:'https://a.test/relevant?utm_source=copy',provider:'brave',rank:2},
   {url:'https://c.test/unrelated',provider:'brave',rank:3},
   {url:'https://b.test/relevant',provider:'telegram',rank:4}
  ]
 }]});
 assert.deepEqual(report.providerMetrics.brave,{
  runs:2,successRate:.5,errorRate:.5,timeoutCount:1,resultCount:3,uniqueResults:2,duplicateRate:1/3,relevantResults:1,relevancePrecision:.5,p50LatencyMs:100,p95LatencyMs:300
 });
 assert.equal(report.providerMetrics.telegram.successRate,1);
 assert.equal(report.providerMetrics.telegram.relevancePrecision,1);
 assert.equal(report.providerMetrics.telegram.p95LatencyMs,200);
});

test('the same relevant URL is credited independently to every provider that returned it',()=>{
 const report=evaluateSearchRun({queries:[{
  id:'cross-provider',relevantUrls:['https://shared.test/story'],
  providerRuns:[{provider:'brave',durationMs:40},{provider:'telegram',durationMs:60}],
  results:[
   {url:'https://shared.test/story',provider:'brave',rank:1},
   {url:'https://shared.test/story?utm_source=telegram',provider:'telegram',rank:2}
  ]
 }]});
 assert.equal(report.providerMetrics.brave.relevancePrecision,1);
 assert.equal(report.providerMetrics.telegram.relevancePrecision,1);
 assert.equal(report.providerMetrics.brave.duplicateRate,0);
 assert.equal(report.providerMetrics.telegram.duplicateRate,0);
 assert.deepEqual(report.providerUniqueRelevant,{brave:1,telegram:1});
});

test('unlabelled live captures do not report zero precision or provider relevance',()=>{
 const report=evaluateSearchRun({queries:[{id:'unlabelled',language:'ru',providerRuns:[{provider:'brave',durationMs:20}],results:[{url:'https://example.test/story',provider:'brave',title:'Нячанг и пляж',snippet:'Место для прогулок'}]}]});
 assert.equal(report.metrics.precisionAt5,null);
 assert.equal(report.metrics.recallAtK,null);
 assert.equal(report.providerMetrics.brave.relevancePrecision,null);
 assert.equal(report.counts.unlabeledQueries,1);
});
test('language and source-validity diagnostics distinguish match, mismatch, mixed text and credential URLs',()=>{
 const report=evaluateSearchRun({queries:[{id:'language',language:'ru',results:[
  {url:'https://example.test/ru',provider:'brave',rank:1,title:'Пляжи Нячанга',snippet:'Места для отдыха'},
  {url:'https://example.test/en',provider:'brave',rank:2,title:'Best beaches in Nha Trang',snippet:'Travel guide'},
  {url:'https://example.test/mixed',provider:'telegram',rank:3,title:'Trip план',snippet:''},
  {url:'https://user:pass@example.test/private',provider:'unsafe',rank:4,title:'Закрытая ссылка',snippet:'Недоступно'}
 ]}]});
 assert.equal(report.metrics.languageMatchRate,.5);
 assert.equal(report.metrics.languageMismatchRate,.5);
 assert.equal(report.metrics.languageReviewRate,1/3);
 assert.equal(report.metrics.sourceValidityRate,.75);
 assert.equal(report.counts.invalidSourceUrls,1);
});
test('language classification uses symmetric script dominance thresholds',()=>{
 const cases=[
  {id:'russian-with-android',expected:'ru',title:'Приложение Android для чтения новостей',observed:'ru',status:'match'},
  {id:'english-with-cyrillic-fragment',expected:'en',title:'Best travel guide для visitors',observed:'en',status:'match'},
  {id:'balanced-mixed',expected:'ru',title:'Trip план',observed:'mixed',status:'review'},
  {id:'pure-russian',expected:'ru',title:'Путеводитель по городу',observed:'ru',status:'match'},
  {id:'pure-english',expected:'en',title:'City travel guide',observed:'en',status:'match'}
 ];
 for(const item of cases){
  const report=evaluateSearchRun({queries:[{id:item.id,language:item.expected,results:[{url:`https://${item.id}.test/story`,title:item.title}]}]});
  assert.equal(report.queryDetails[0].languageEvidence[0].observed,item.observed,item.id);
  assert.equal(report.queryDetails[0].languageEvidence[0].status,item.status,item.id);
 }
});
test('language classification reports unknown when text has neither Cyrillic nor Latin letters',()=>{
 const report=evaluateSearchRun({queries:[{id:'unknown-language',language:'ru',results:[{url:'https://unknown-language.test/story',title:'123 中文 !!!'}]}]});
 assert.equal(report.queryDetails[0].languageEvidence[0].observed,'unknown');
 assert.equal(report.queryDetails[0].languageEvidence[0].status,'review');
});
test('language classification includes the exact 1.5 dominance boundary for Russian and English',()=>{
 const cases=[
  {id:'russian-at-boundary',expected:'ru',title:'абв xy',observed:'ru',status:'match'},
  {id:'english-at-boundary',expected:'en',title:'аб xyz',observed:'en',status:'match'}
 ];
 for(const item of cases){
  const report=evaluateSearchRun({queries:[{id:item.id,language:item.expected,results:[{url:`https://${item.id}.test/story`,title:item.title}]}]});
  assert.equal(report.queryDetails[0].languageEvidence[0].observed,item.observed,item.id);
  assert.equal(report.queryDetails[0].languageEvidence[0].status,item.status,item.id);
 }
});
test('freshness coverage counts undated results instead of silently excluding them',()=>{
 const now=Date.parse('2026-12-07T12:00:00Z');
 const report=evaluateSearchRun({queries:[{id:'freshness',freshnessDays:7,results:[
  {url:'https://example.test/fresh',provider:'brave',publishedAt:'2026-12-06T12:00:00Z'},
  {url:'https://example.test/undated',provider:'telegram'}
 ]}]},{now});
 assert.equal(report.metrics.freshnessCoverage,.5);
 assert.equal(report.metrics.freshnessAmongDated,1);
 assert.equal(report.metrics.dateCoverage,.5);
});
test('missing latency diagnostics are not recorded as zero milliseconds',()=>{
 const report=evaluateSearchRun({queries:[{
  id:'missing-latency',latencyMs:null,providerRuns:[{provider:'brave',durationMs:null}],
  results:[{url:'https://example.test/story',provider:'brave',rank:1}]
 }]});
 assert.equal(report.metrics.p50LatencyMs,null);
 assert.equal(report.providerMetrics.brave.p50LatencyMs,null);
});
