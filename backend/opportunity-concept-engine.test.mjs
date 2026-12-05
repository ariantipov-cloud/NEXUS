import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOpportunityConcept} from './opportunity-concept-engine.mjs';

const now=Date.parse('2026-12-06T12:00:00Z');
const signals=[
 {id:'d1',publisherDomain:'hotel-forum.example',publishedAt:new Date(now-5*86400000).toISOString(),title:'Hotels need multilingual guest support automation',domains:['tourism'],demandSignals:['unmet_need','manual_work'],targetAudience:'small and mid-sized hotels'},
 {id:'s1',publisherDomain:'developer.example',publishedAt:new Date(now-3*86400000).toISOString(),title:'Translation API for multilingual customer support',domains:['software'],supplySignals:['technology']}
];
const candidate={kind:'cross_domain',signalIds:['d1','s1'],domains:['tourism','software'],hasDemand:true,hasSupply:true,demandTypes:['unmet_need','manual_work'],supplyTypes:['technology']};

test('builds a concrete product hypothesis with traceable problem and capability evidence',()=>{
 const concept=buildOpportunityConcept(candidate,signals,{now});
 assert.ok(concept.productHypothesis.includes('small and mid-sized hotels'));
 assert.ok(concept.productHypothesis.includes('Translation API'));
 assert.deepEqual(concept.problem.signalIds,['d1']);
 assert.deepEqual(concept.proposedCapability.signalIds,['s1']);
 assert.equal(concept.status,'hypothesis_only');
 assert.ok(concept.claims.every(x=>Array.isArray(x.signalIds)));
});

test('does not invent pricing or commercial proof when none is present',()=>{
 const concept=buildOpportunityConcept(candidate,signals,{now});
 assert.equal(concept.businessModel.status,'unvalidated_hypothesis');
 assert.equal(concept.confidence.commercial,.2);
 assert.ok(concept.limitations.some(x=>x.includes('No market size')));
});

test('uses an explicitly labeled inferred audience when metadata is absent',()=>{
 const rows=signals.map(x=>({...x,targetAudience:undefined,audience:undefined,customerSegments:undefined}));
 const concept=buildOpportunityConcept(candidate,rows,{now});
 assert.equal(concept.targetAudience.basis,'inferred from demand-side domains; requires validation');
 assert.equal(concept.targetAudience.confidence,.42);
});

test('returns no concept when demand or capability evidence is missing',()=>{
 assert.equal(buildOpportunityConcept({...candidate,hasSupply:false,signalIds:['d1']},signals,{now}),null);
});
