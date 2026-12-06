import test from 'node:test';
import assert from 'node:assert/strict';
import {linkObservationEvidence} from './evidence-links.mjs';
import {detectOpportunityGaps} from './opportunity-gap-detector.mjs';
import {generateOpportunityCandidates} from './opportunity-candidate-generator.mjs';

test('shared location and generic demand/supply wording do not link unrelated observations',()=>{
 const demand={id:'d',title:'Need affordable housing in Nha Trang',body:'Residents report a serious housing shortage',entities:[{type:'place',name:'Nha Trang'}]};
 const supply={id:'s',title:'New software platform launches in Nha Trang',body:'A technology company released a developer tool',entities:[{type:'place',name:'Nha Trang'}]};
 assert.equal(linkObservationEvidence(demand,supply).linked,false);
 assert.equal(detectOpportunityGaps([demand,supply]).length,0);
});

test('specific shared evidence can connect demand and capability across arbitrary domains',()=>{
 const demand={id:'d',title:'Small farms need crop monitoring',body:'Farmers report lack of affordable crop monitoring'};
 const supply={id:'s',title:'Satellite platform provides crop monitoring',body:'The platform supports monitoring for farms'};
 const link=linkObservationEvidence(demand,supply);
 assert.equal(link.linked,true);
 assert.equal(link.kind,'shared_specific_terms');
 const gaps=detectOpportunityGaps([demand,supply]);
 assert.equal(gaps.length,1);
 assert.deepEqual(gaps[0].demandSignalIds,['d']);
 assert.deepEqual(gaps[0].supplySignalIds,['s']);
});

test('an evidence-backed graph relation can link observations with no lexical overlap',()=>{
 const demand={id:'d',title:'Residents report an unmet need for reliable cooling',body:'Heat safety services are unavailable'};
 const supply={id:'s',title:'A new thermal storage technology was released',body:'Researchers announced a material breakthrough'};
 const graph={
  entities:[
   {id:'need',name:'Cooling access',knowledgeEvidenceObservationIds:['d']},
   {id:'tech',name:'Thermal storage',knowledgeEvidenceObservationIds:['s']}
  ],
  relationships:[{id:'r1',fromEntityId:'need',toEntityId:'tech',type:'may_address',confidence:.88,evidenceObservationIds:['d']}]
 };
 const link=linkObservationEvidence(demand,supply,graph);
 assert.equal(link.linked,true);
 assert.equal(link.kind,'knowledge_graph_relation');
 assert.equal(link.graphConnections[0].type,'may_address');
 const gaps=detectOpportunityGaps([demand,supply],graph);
 assert.equal(gaps.length,1);
});

test('candidate generator refuses unlinked demand and supply even if categories differ',()=>{
 const signals=[
  {id:'d',title:'Need affordable housing',body:'Residents report a shortage of affordable homes',domains:['housing']},
  {id:'s',title:'Software platform launch',body:'A new developer tool is available',domains:['software']}
 ];
 const candidates=generateOpportunityCandidates({signals});
 assert.equal(candidates.some(x=>x.kind==='supply_demand_match'),false);
});

test('graph edges without source evidence cannot link observations',()=>{
 const left={id:'left',title:'Unrelated orbital debris',body:'A new observation'};
 const right={id:'right',title:'Unrelated collision protocol',body:'A new technology'};
 const graph={entities:[
  {id:'a',name:'Orbital debris',knowledgeEvidenceObservationIds:['left']},
  {id:'b',name:'Collision protocol',knowledgeEvidenceObservationIds:['right']}
 ],relationships:[{id:'unsupported',fromEntityId:'a',toEntityId:'b',type:'may_enable',confidence:.99,evidenceObservationIds:[]}]};
 assert.equal(linkObservationEvidence(left,right,graph).linked,false);
});

test('a single untyped shared entity is not sufficient because it may only be geography',()=>{
 const left={id:'l',title:'Quantum particle flux',entities:['Nha Trang']};
 const right={id:'r',title:'Coral reef restoration',entities:['Nha Trang']};
 assert.equal(linkObservationEvidence(left,right).linked,false);
});

test('cross-language aliases and stable external identifiers connect the same typed entity',()=>{
 const left={id:'ja',title:'蓄電池の新技術',entities:[{type:'technology',name:'蓄電池',aliases:['battery storage'],externalIds:{wikidata:'Q12345'}}]};
 const right={id:'en',title:'Battery storage breakthrough',entities:[{type:'technology',name:'Battery storage',aliases:['蓄電池'],externalIds:{wikidata:'Q12345'}}]};
 const link=linkObservationEvidence(left,right);
 assert.equal(link.linked,true);
 assert.equal(link.kind,'shared_entity');
 assert.ok(link.sharedEntities.length>=1);
});
test('entity aliases remain type-scoped and cannot link unrelated entity classes',()=>{
 const left={id:'a',title:'Mercury research',entities:[{type:'planet',name:'Mercury',aliases:['Mercury']}]};
 const right={id:'b',title:'Mercury software update',entities:[{type:'product',name:'Mercury',aliases:['Mercury']}]};
 assert.equal(linkObservationEvidence(left,right).linked,false);
});
test('canonical entity identity works even when localized names and aliases differ',()=>{
 const left={id:'a',title:'Japanese company announcement',entities:[{type:'organization',name:'株式会社サンプル',canonicalId:'org:sample-global'}]};
 const right={id:'b',title:'Sample Global expands',entities:[{type:'organization',name:'Sample Global',canonicalId:'org:sample-global'}]};
 assert.equal(linkObservationEvidence(left,right).kind,'shared_entity');
});
