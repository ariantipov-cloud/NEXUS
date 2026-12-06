import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeTemporalSignals,learnRankingWeights,applyRankingLearning} from './temporal-intelligence.mjs';

const now=Date.parse('2026-12-05T12:00:00Z');
const item=(id,provider,daysAgo,title)=>({id,provider,publishedAt:new Date(now-daysAgo*86400000).toISOString(),title,body:title});

test('temporal chains detect multi-source emerging topics across distinct days',()=>{
 const rows=[item('a','wire-a',20,'Quantum batteries research breakthrough'),item('b','wire-b',12,'Quantum batteries attract new investment'),item('c','wire-c',5,'Quantum batteries production expands'),item('d','wire-a',2,'Quantum batteries supply chain grows')];
 const result=analyzeTemporalSignals(rows,{now});
 assert.equal(result.observationCount,4);
 assert.ok(result.independentSourceCount>=2);
 assert.ok(result.activeDays>=3);
 assert.ok(result.eligibleForEmergingTrend);
 assert.ok(result.emergingTopics.some(x=>x.term==='quantum'));
 assert.ok(result.eventTimeline[0].at<result.eventTimeline.at(-1).at);
});

test('single-source repetition is marked as noise rather than independent corroboration',()=>{
 const rows=[item('a','one-feed',1,'Rare mineral supply alert'),item('b','one-feed',2,'Rare mineral supply alert update'),item('c','one-feed',3,'Rare mineral supply alert again')];
 const result=analyzeTemporalSignals(rows,{now});
 assert.equal(result.independentSourceCount,1);
 assert.equal(result.eligibleForEmergingTrend,false);
 assert.ok(result.flags.includes('single_source_only'));
 assert.ok(result.noiseRisk>=.5);
});

test('future-dated evidence does not inflate temporal confidence',()=>{
 const result=analyzeTemporalSignals([item('a','a',-5,'Future dated report'),item('b','b',2,'Future dated report')],{now});
 assert.equal(result.observationCount,1);
});

test('feedback learning favors features associated with useful saved discoveries',()=>{
 const model=learnRankingWeights([
  {type:'useful',confidence:'strong',source:'trusted',explanation:[{code:'cross_interest'},{code:'emerging_trend'}]},
  {type:'save',source:'trusted',explanation:[{code:'cross_interest'},{code:'emerging_trend'}]},
  {type:'not_relevant',source:'noisy',explanation:[{code:'weak_signal'}]}
 ]);
 assert.ok(model.featureWeights.cross_interest>.5);
 assert.ok(model.featureWeights.emerging_trend>.5);
 assert.ok(model.featureWeights.weak_signal<.5);
 assert.ok(model.sourceWeights.trusted>model.sourceWeights.noisy);
 assert.ok(applyRankingLearning(.5,[{code:'cross_interest'}],'trusted',model)>.5);
});

test('ranking learner is bounded and ignores unsupported feedback labels',()=>{
 const model=learnRankingWeights([{type:'unknown',explanation:[{code:'cross_interest'}]}]);
 assert.equal(model.eventsUsed,1);
 assert.equal(model.featureWeights.cross_interest,.5);
});

test('near-identical syndicated copies do not count as independent corroboration',()=>{
 const rows=[
  item('a','original-wire',2,'Central bank announces emergency liquidity support for regional lenders'),
  item('b','syndicated-copy',1,'Central bank announces emergency liquidity support for regional lenders'),
  item('c','syndicated-copy-two',3,'Central bank announces emergency liquidity support for regional lenders')
 ];
 const result=analyzeTemporalSignals(rows,{now});
 assert.equal(result.observedProviderCount,3);
 assert.equal(result.independentSourceCount,1);
 assert.equal(result.eligibleForEmergingTrend,false);
});

test('unrelated events with no shared emerging topic are not promoted as a trend',()=>{
 const rows=[
  item('a','source-a',2,'Local museum announces restoration project'),
  item('b','source-b',1,'Regional airline changes baggage policy'),
  item('c','source-c',3,'New coastal weather station begins operation')
 ];
 const result=analyzeTemporalSignals(rows,{now});
 assert.equal(result.independentSourceCount,3);
 assert.equal(result.emergingTopics.length,0);
 assert.equal(result.eligibleForEmergingTrend,false);
});


test('publisher family metadata prevents affiliated outlets from inflating temporal corroboration',()=>{
 const rows=[
  {...item('a','wire-a',20,'Rare battery storage technology demand grows'),publisherDomain:'daily.example',publisherFamily:'same-network'},
  {...item('b','wire-b',12,'Rare battery storage technology demand expands'),publisherDomain:'regional.example',publisherFamily:'same-network'},
  {...item('c','wire-c',5,'Rare battery storage technology demand accelerates'),publisherDomain:'independent.example',publisherFamily:'independent-network'}
 ];
 const result=analyzeTemporalSignals(rows,{now});
 assert.equal(result.observedProviderCount,3);
 assert.equal(result.observedPublisherFamilyCount,2);
 assert.equal(result.independentSourceCount,2);
});
