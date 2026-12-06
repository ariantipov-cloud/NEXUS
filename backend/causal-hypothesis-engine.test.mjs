import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCausalHypotheses,summarizeCausalNetwork} from './causal-hypothesis-engine.mjs';

const first={id:'a',provider:'feed-a',publisherDomain:'publisher.example',publishedAt:'2026-12-01T00:00:00Z',title:'Regional water shortage affects agricultural production'};
const second={id:'b',provider:'feed-b',publisherDomain:'publisher.example',publishedAt:'2026-12-03T00:00:00Z',title:'Agricultural production declines because regional water shortage worsened'};

test('causal hypothesis confidence does not treat two feeds on one publisher host as independent',()=>{
 const same=buildCausalHypotheses([first,second]);
 assert.ok(same.length);
 assert.equal(same[0].evidence.independentSources,false);
 const independent=buildCausalHypotheses([first,{...second,publisherDomain:'independent.example'}]);
 assert.ok(independent[0].confidence>same[0].confidence);
 assert.equal(independent[0].evidence.independentSources,true);
});

test('source-stated relations are counted consistently without claiming causality',()=>{
 const edges=buildCausalHypotheses([first,second]);
 const summary=summarizeCausalNetwork(edges);
 assert.equal(summary.explicitAssociationCount,edges.filter(x=>x.claimType==='source_stated_relation').length);
 assert.equal(summary.causalityProven,false);
 assert.ok(edges.every(x=>x.status==='hypothesis_requires_validation'));
});
