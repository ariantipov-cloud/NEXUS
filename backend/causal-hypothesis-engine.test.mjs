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
 assert.ok(edges.every(x=>['source_stated_mechanism','plausible_mechanism_hypothesis','weak_association','contradicted'].includes(x.status)));
 assert.ok(edges.every(x=>Array.isArray(x.falsification)&&x.falsification.length>=3));
});


test('identical syndicated articles on different domains are not independent causal evidence',()=>{
 const body='A detailed report explains how a new regional battery deployment expands production, attracts investment, and increases customer adoption across multiple industrial markets. It includes a lengthy identical account of industrial demand, commercial activity, manufacturing output, regional deployment, buyer behavior, market pricing, and the wider investment environment.';
 const a={...first,publisherDomain:'publisher-a.example',title:'A detailed report about a battery deployment',body};
 const b={...second,publisherDomain:'publisher-b.example',title:'A rewritten headline about battery investment',body};
 const edges=buildCausalHypotheses([a,b]);
 assert.ok(edges.length);
 assert.equal(edges[0].evidence.independentSources,false);
});

test('causal edge exposes mechanism, beneficiaries and falsification tests',()=>{
 const a={id:'cause',publisherDomain:'a.example',publishedAt:'2026-12-01T00:00:00Z',title:'New water restrictions reduce irrigation supply'};
 const b={id:'effect',publisherDomain:'b.example',publishedAt:'2026-12-03T00:00:00Z',title:'Farmers face crop losses because water restrictions reduced irrigation'};
 const [edge]=buildCausalHypotheses([a,b]);
 assert.ok(edge);
 assert.equal(edge.status,'source_stated_mechanism');
 assert.equal(edge.mechanism.completeness,1);
 assert.ok(edge.beneficiaries.some(x=>x.includes('farmers')));
 assert.ok(edge.falsification.length>=3);
 assert.equal(edge.contradicted,false);
});
test('causal contradiction is surfaced and reduces confidence',()=>{
 const a={id:'cause2',publisherDomain:'a.example',publishedAt:'2026-12-01T00:00:00Z',title:'New water restrictions reduce irrigation supply'};
 const b={id:'effect2',publisherDomain:'b.example',publishedAt:'2026-12-03T00:00:00Z',title:'Water restrictions did not lead to crop losses for farmers'};
 const [edge]=buildCausalHypotheses([a,b]);
 assert.ok(edge);
 assert.equal(edge.status,'contradicted');
 assert.equal(edge.contradicted,true);
 assert.ok(edge.confidenceAssessment<0.5);
});

test('causal hypotheses connect cross-language observations through verified entity identity',()=>{
 const japanese={id:'jp',publisherDomain:'jp.example',publishedAt:'2026-12-01T00:00:00Z',title:'蓄電池の新技術',entities:[{type:'technology',name:'蓄電池',aliases:['battery storage'],externalIds:{wikidata:'Q555'}}]};
 const english={id:'en',publisherDomain:'en.example',publishedAt:'2026-12-04T00:00:00Z',title:'Battery storage deployment expands',entities:[{type:'technology',name:'Battery storage',aliases:['蓄電池'],externalIds:{wikidata:'Q555'}}]};
 const edges=buildCausalHypotheses([japanese,english]);
 assert.ok(edges.length>0);
 assert.ok(edges[0].evidence.sharedEntity);
 assert.ok(edges[0].sharedEntities.some(key=>key==='external:technology:wikidata:q555'));
});
test('shared geography cannot create a causal edge between unrelated events',()=>{
 const a={id:'geo-a',publisherDomain:'a.example',publishedAt:'2026-12-01T00:00:00Z',title:'Unrelated coastal infrastructure project',entities:[{type:'place',name:'Nha Trang',externalIds:{wikidata:'Q123'}}]};
 const b={id:'geo-b',publisherDomain:'b.example',publishedAt:'2026-12-02T00:00:00Z',title:'Different marine biology research',entities:[{type:'place',name:'Nha Trang',externalIds:{wikidata:'Q123'}}]};
 assert.equal(buildCausalHypotheses([a,b]).length,0);
});
test('causal entity matching is type-scoped even when external identifiers collide',()=>{
 const a={id:'type-a',publisherDomain:'a.example',publishedAt:'2026-12-01T00:00:00Z',title:'Mercury research update',entities:[{type:'planet',name:'Mercury',externalIds:{id:'same'}}]};
 const b={id:'type-b',publisherDomain:'b.example',publishedAt:'2026-12-02T00:00:00Z',title:'Mercury software release',entities:[{type:'product',name:'Mercury',externalIds:{id:'same'}}]};
 assert.equal(buildCausalHypotheses([a,b]).length,0);
});
