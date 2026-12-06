import test from 'node:test';
import assert from 'node:assert/strict';
import {rankOpportunity,rankOpportunities} from './opportunity-ranking.mjs';

const base={
 id:'opp-a',kind:'cross_domain',subtype:'multi_source_intersection',risk:.2,confidence:.8,
 dimensions:{evidence:.8,evidenceQuality:.8,supportingSourceCount:3,demand:.8,demandProofCount:2,feasibility:.75,feasibilityProofCount:2,crossDomain:.8,signalNovelty:.7,timing:.8,signalAcceleration:.6,contradiction:0,barrierCount:0},
 evidenceAssessment:{quality:.8,supportingSourceCount:3,demand:{proofCount:2},feasibility:{proofCount:2},contradictionScore:0,barriers:[]},
 thesis:{buyer:{basis:'explicit_source_field'}},signalIds:['a','b','c']
};
const signals=[
 {id:'a',publisherDomain:'a.example',publishedAt:'2026-12-01',paidPilot:true,pricing:'$100'},
 {id:'b',publisherDomain:'b.example',publishedAt:'2026-12-02',customerInterview:true},
 {id:'c',publisherDomain:'c.example',publishedAt:'2026-12-03',workingPrototype:true}
];
test('commercial proof and evidence quality drive ranking; popularity fields are ignored',()=>{
 const high=rankOpportunity({...base,views:100,likes:200000},{signals,now:Date.parse('2026-12-06')});
 const noisy=rankOpportunity({...base,views:999999999,likes:999999999},{signals,now:Date.parse('2026-12-06')});
 assert.equal(high.rankScore,noisy.rankScore);
 assert.equal(high.rankBreakdown.popularityMetricsUsed,false);
 assert.equal(high.rankTier,'priority');
 assert.equal(high.rankBreakdown.commercialEvidence.paidProof,1);
});
test('contradictions, barriers and missing source corroboration reduce ranking',()=>{
 const strong=rankOpportunity(base,{signals,now:Date.parse('2026-12-06')});
 const weak=rankOpportunity({...base,risk:.9,evidenceAssessment:{...base.evidenceAssessment,quality:.2,supportingSourceCount:1,contradictionScore:.8,barriers:['regulatory','capital','integration']}},{signals,now:Date.parse('2026-12-06')});
 assert.ok(weak.rankScore<strong.rankScore);
 assert.ok(weak.rankBreakdown.components.risk>strong.rankBreakdown.components.risk);
});
test('unknown market size stays explicitly unknown and is not invented',()=>{
 const result=rankOpportunity(base,{signals:[{id:'a',publisherDomain:'a.example'}]});
 assert.equal(result.rankBreakdown.marketScaleBasis,'unknown');
 assert.deepEqual(result.rankBreakdown.marketScaleEvidence,[]);
});
test('ranking is deterministic and uses stable tie breaking',()=>{
 const a={...base,id:'opp-z'},b={...base,id:'opp-b'};
 const first=rankOpportunities([a,b],{signals,now:Date.parse('2026-12-06')}).map(x=>x.id);
 const second=rankOpportunities([b,a],{signals,now:Date.parse('2026-12-06')}).map(x=>x.id);
 assert.deepEqual(first,second);
});

test('market scale uses explicit monetary values or explicit buyer counts only',()=>{
 const money=rankOpportunity(base,{signals:[{id:'a',publisherDomain:'a.example',tam:'USD 50m'}]});
 assert.equal(money.rankBreakdown.marketScaleBasis,'explicit_monetary_source_fields');
 assert.ok(money.rankBreakdown.marketScaleEvidence[0].value===50000000);
 const buyers=rankOpportunity(base,{signals:[{id:'a',publisherDomain:'a.example',buyerCount:25000}]});
 assert.equal(buyers.rankBreakdown.marketScaleBasis,'explicit_buyer_count_fields');
 assert.equal(buyers.rankBreakdown.marketScaleEvidence[0].value,25000);
});

test('learned user preference adjusts the final commercial rank in both directions',()=>{
 const neutral=rankOpportunity(base,{signals,now:Date.parse('2026-12-06')});
 const positive=rankOpportunity({...base,learning:{adjustment:.25,matchedFeatures:['reason:evidence']}},{signals,now:Date.parse('2026-12-06')});
 const negative=rankOpportunity({...base,learning:{adjustment:-.25,matchedFeatures:['reason:evidence']}},{signals,now:Date.parse('2026-12-06')});
 assert.ok(positive.rankScore>neutral.rankScore);
 assert.ok(negative.rankScore<neutral.rankScore);
 assert.equal(positive.rankBreakdown.learning.matchedFeatures[0],'reason:evidence');
});

test('expired and invalidated opportunities are demoted regardless of stale raw evidence strength',()=>{
 const fresh=rankOpportunity(base,{signals,now:Date.parse('2026-12-06')});
 const expired=rankOpportunity({...base,status:'expired'},{signals,now:Date.parse('2026-12-06')});
 const invalidated=rankOpportunity({...base,status:'invalidated'},{signals,now:Date.parse('2026-12-06')});
 assert.equal(expired.rankTier,'watch');
 assert.equal(invalidated.rankTier,'watch');
 assert.ok(expired.rankScore<fresh.rankScore);
 assert.ok(invalidated.rankScore<expired.rankScore);
});

test('profile relevance provides a small bounded ranking lift without replacing evidence quality',()=>{
 const relevant=rankOpportunity({...base,signalIds:['a'],status:'emerging'},{signals:[{...signals[0],id:'a',profileRelevance:.9}],now:Date.parse('2026-12-06')});
 const neutral=rankOpportunity({...base,signalIds:['a'],status:'emerging'},{signals:[{...signals[0],id:'a',profileRelevance:0}],now:Date.parse('2026-12-06')});
 assert.ok(relevant.rankScore>neutral.rankScore);
 assert.equal(relevant.rankBreakdown.components.profileRelevance,.9);
 assert.equal(relevant.rankBreakdown.popularityMetricsUsed,false);
});
