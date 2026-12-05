/**
 * Temporal intelligence regression benchmark. Synthetic, deterministic and deliberately
 * adversarial: this measures rule behavior, not real-world forecast accuracy.
 */
import {analyzeTemporalSignals} from './temporal-intelligence.mjs';
const now=Date.parse('2026-12-05T12:00:00Z');
const event=(id,provider,days,title)=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),title,body:title});
const fixtures=[
 {id:'emerging-multi-source',expected:true,rows:[event('a','wire-a',20,'Quantum batteries research breakthrough'),event('b','wire-b',12,'Quantum batteries attract new investment'),event('c','wire-c',5,'Quantum batteries production expands'),event('d','wire-a',2,'Quantum batteries supply chain grows')]},
 {id:'single-source-burst',expected:false,rows:[event('a','one-wire',3,'Rare mineral supply alert'),event('b','one-wire',2,'Rare mineral supply alert update'),event('c','one-wire',1,'Rare mineral supply alert again')]},
 {id:'syndicated-duplicates',expected:false,rows:[event('a','wire-a',3,'Central bank announces emergency liquidity support for regional lenders'),event('b','wire-b',2,'Central bank announces emergency liquidity support for regional lenders'),event('c','wire-c',1,'Central bank announces emergency liquidity support for regional lenders')]},
 {id:'unrelated-coincidences',expected:false,rows:[event('a','wire-a',3,'Museum restoration project begins'),event('b','wire-b',2,'Airline baggage policy changes'),event('c','wire-c',1,'Coastal weather station opens')]},
 {id:'stale-interest',expected:false,rows:[event('a','wire-a',80,'Quantum batteries research'),event('b','wire-b',72,'Quantum batteries investment')]}
];
let tp=0,fp=0,tn=0,fn=0;
const results=fixtures.map(f=>{const result=analyzeTemporalSignals(f.rows,{now});const predicted=result.eligibleForEmergingTrend;if(predicted&&f.expected)tp++;else if(predicted&&!f.expected)fp++;else if(!predicted&&!f.expected)tn++;else fn++;return{id:f.id,expected:f.expected,predicted,trendStrength:result.trendStrength,noiseRisk:result.noiseRisk,independentSources:result.independentSourceCount,topics:result.emergingTopics.map(x=>x.term)};});
const precision=tp+fp?tp/(tp+fp):1,recall=tp+fn?tp/(tp+fn):1,accuracy=(tp+tn)/fixtures.length;
const report={benchmark:'nexus-temporal-regression-v1',type:'synthetic-rule-regression-not-forecast-validation',fixtures:fixtures.length,tp,fp,tn,fn,precision,recall,accuracy,results};
console.log(JSON.stringify(report,null,2));
if(fp>0||fn>0)process.exitCode=1;
