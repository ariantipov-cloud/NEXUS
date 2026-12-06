import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateOpportunityDataset} from './opportunity-dataset-evaluator.mjs';

const now=Date.parse('2026-12-06T12:00:00Z');
const signals=[
 {id:'a',publisherDomain:'hotel.example',publishedAt:new Date(now-3*86400000).toISOString(),title:'Hotels need affordable multilingual guest support',demandSignals:['unmet_need'],entities:['guest support']},
 {id:'b',publisherDomain:'api.example',publishedAt:new Date(now-2*86400000).toISOString(),title:'Translation API automates multilingual guest support',supplySignals:['technology'],entities:['guest support']},
 {id:'c',publisherDomain:'clinic.example',publishedAt:new Date(now-86400000).toISOString(),title:'Clinics need multilingual patient communication',demandSignals:['unmet_need'],entities:['guest support']}
];
test('evaluates exported observations without persisting or mutating them',async()=>{
 const before=JSON.stringify(signals);
 const result=await evaluateOpportunityDataset({name:'real-export-snapshot',signals,labels:[{id:'expected-opportunity',signalIds:['a','b','c'],expected:true}]},{now});
 assert.equal(result.mode,'labeled');
 assert.equal(result.signalCount,3);
 assert.ok(result.elapsedMs>=0);
 assert.ok(result.opportunities.every(x=>x.evidence.length>0&&x.rankBreakdown));
 assert.ok(result.metrics);
 assert.equal(JSON.stringify(signals),before);
 assert.ok(result.limitations.some(x=>x.includes('read-only')));
});
test('unlabeled data is not assigned fabricated precision or recall',async()=>{
 const result=await evaluateOpportunityDataset({signals},{now});
 assert.equal(result.mode,'unlabeled');
 assert.equal(result.metrics,null);
});
test('rejects malformed or oversized datasets',async()=>{
 await assert.rejects(()=>evaluateOpportunityDataset({signals:[{id:'x'}]}),/needs an id and title/);
 await assert.rejects(()=>evaluateOpportunityDataset({signals:Array.from({length:1001},(_,i)=>({id:String(i),title:'x'}))}),/limited to 1000/);
});

test('evaluates a curated public-source snapshot across grid, AI and policy domains',async()=>{
 const {readFile}=await import('node:fs/promises');
 const snapshot=JSON.parse(await readFile(new URL('./fixtures/real-world-grid-ai-2026-12-06.json',import.meta.url),'utf8'));
 const result=await evaluateOpportunityDataset(snapshot,{now:Date.parse('2026-12-06T12:00:00Z'),limit:20});
 assert.equal(result.mode,'unlabeled');
 assert.equal(result.metrics,null);
 assert.equal(result.signalCount,8);
 assert.ok(result.publisherIdentityCount>=6);
 assert.ok(result.opportunities.length>0,'public-source snapshot should produce at least one candidate');
 const best=result.opportunities[0];
 assert.ok(best.evidenceAssessment.independentSourceCount>=3);
 assert.ok(best.evidenceAssessment.contradictingSourceCount>=1);
 assert.equal(best.rankBreakdown.marketScaleBasis,'unknown');
 assert.ok(best.thesis.missingEvidence.includes('willingness to pay and price evidence'));
 assert.ok(best.evidence.every(x=>x.url));
});
