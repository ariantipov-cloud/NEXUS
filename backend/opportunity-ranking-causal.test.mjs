import test from 'node:test';
import assert from 'node:assert/strict';
import {rankOpportunity} from './opportunity-ranking.mjs';

const base={id:'opp',kind:'cross_domain',signalIds:['a','b','c'],domains:['energy','finance'],score:.5,confidence:.6,risk:.2,dimensions:{demand:.6,feasibility:.6,timing:.6,signalNovelty:.5,crossDomain:.5,evidence:.7,contradiction:0,supportingSourceCount:3,evidenceQuality:.7,demandProofCount:2,feasibilityProofCount:2,barrierCount:0},evidenceAssessment:{supportingSourceCount:3,quality:.7,demand:{proofCount:2},feasibility:{proofCount:2},contradictionScore:0,barriers:[]}};
const edge={fromId:'a',toId:'b',status:'source_stated_mechanism',confidence:.8,contradicted:false,evidence:{independentSources:true}};

test('independently corroborated causal mechanisms improve ranking with an explicit component',()=>{
 const without=rankOpportunity(base,{signals:[]});
 const withCausal=rankOpportunity({...base,causalHypotheses:[edge,{...edge,fromId:'b',toId:'c',confidence:.7}]},{signals:[]});
 assert.ok(withCausal.rankScore>without.rankScore);
 assert.ok(withCausal.rankBreakdown.components.causalCoherence>0);
 assert.equal(withCausal.rankBreakdown.components.causalEdgeCount,2);
 assert.equal(withCausal.rankBreakdown.components.independentCausalEvidence,true);
});

test('contradicted or weak associations cannot create a causal ranking bonus',()=>{
 const weak={...edge,status:'weak_association',confidence:.99};
 const contradicted={...edge,contradicted:true};
 const without=rankOpportunity(base,{signals:[]});
 const withWeak=rankOpportunity({...base,causalHypotheses:[weak,contradicted]},{signals:[]});
 assert.equal(withWeak.rankScore,without.rankScore);
 assert.equal(withWeak.rankBreakdown.components.causalCoherence,0);
});
