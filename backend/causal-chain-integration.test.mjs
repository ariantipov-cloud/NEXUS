import test from 'node:test';
import assert from 'node:assert/strict';
import {generateOpportunityCandidates} from './opportunity-candidate-generator.mjs';
import {buildCausalHypotheses} from './causal-hypothesis-engine.mjs';

const base=[
 {id:'a',publisherDomain:'research.example',publishedAt:'2026-12-01T00:00:00Z',title:'蓄電池の新技術',summary:'Battery storage breakthrough enables cheaper grid balancing because grid operators need lower-cost balancing capacity.',domains:['energy'],entities:[{type:'technology',name:'蓄電池',aliases:['battery storage'],externalIds:{wikidata:'Q555'}}]},
 {id:'b',publisherDomain:'industry.example',publishedAt:'2026-12-03T00:00:00Z',title:'Battery storage deployment expands because grid operators need balancing capacity',domains:['energy','logistics'],entities:[{type:'technology',name:'Battery storage',externalIds:{wikidata:'Q555'}}]},
 {id:'c',publisherDomain:'market.example',publishedAt:'2026-12-05T00:00:00Z',title:'Grid balancing costs fall after battery storage rollout because battery storage deployment reduced balancing costs.',domains:['finance','energy'],entities:[{type:'technology',name:'Energy storage',aliases:['battery storage'],externalIds:{wikidata:'Q555'}}]}
];

test('opportunity generator surfaces multi-source evidence-backed causal event chains',()=>{
 const edges=buildCausalHypotheses(base);
 assert.ok(edges.length>=2,JSON.stringify(edges.map(edge=>({from:edge.fromId,to:edge.toId,status:edge.status,score:edge.score}))));
 const candidates=generateOpportunityCandidates({signals:base});
 const chain=candidates.find(item=>(item.causalEdges??[]).length>=2);
 assert.ok(chain);
 assert.equal(chain.causalityProven,false);
 assert.equal(chain.hasCausalChain,true);
 assert.ok(chain.signalIds.length>=3);
 assert.ok(chain.causalEdges.length>=2);
 assert.ok(chain.evidence.length>=3);
});

test('causal event chain requires independent publishers and a supported mechanism',()=>{
 const samePublisher=base.map(row=>({...row,publisherDomain:'same.example'}));
 const candidates=generateOpportunityCandidates({signals:samePublisher});
 assert.equal(candidates.some(item=>item.hasCausalChain),false);
});

test('causal chain rejects distinct domains from the same publisher family',()=>{
 const syndicated=base.map((row,index)=>({...row,publisherDomain:['wire-a.example','wire-b.example','wire-c.example'][index],publisherFamily:'global-wire-network'}));
 const candidates=generateOpportunityCandidates({signals:syndicated});
 assert.equal(candidates.some(item=>item.hasCausalChain),false);
});
