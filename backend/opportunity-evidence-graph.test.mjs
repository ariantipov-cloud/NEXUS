import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOpportunityEvidenceGraph} from './opportunity-evidence-graph.mjs';

test('evidence graph preserves publisher provenance, polarity, causal hypotheses and motifs',()=>{
 const signals=[
  {id:'a',publisherDomain:'wire-a.example',publisherFamily:'network-one',title:'Buyer demand rises',domains:['energy']},
  {id:'b',publisherDomain:'wire-b.example',publisherFamily:'network-one',title:'Battery deployment expands',domains:['energy']},
  {id:'c',publisherDomain:'independent.example',title:'Deployment faces a cost barrier',domains:['finance']}
 ];
 const opportunity={id:'opp-1',title:'Opportunity across energy and finance',signalIds:['a','b','c'],evidenceAssessment:{
  supporting:[{id:'a',polarity:'supporting',strength:.9,sourceFamily:'family:network-one',reason:'structured_business_evidence'}],
  contradicting:[{id:'c',polarity:'contradicting',strength:.8,sourceFamily:'domain:independent.example',reason:'negative_language'}],
  neutral:[{id:'b',polarity:'neutral',strength:.15,sourceFamily:'family:network-one',reason:'no_clear_polarity'}]
 },causalHypotheses:[{fromId:'a',toId:'b',status:'plausible_mechanism_hypothesis',confidence:.5,contradicted:false}],weakSignal:{motifs:[{term:'battery storage',sourceCount:2,signalIds:['a','b']}] }};
 const graph=buildOpportunityEvidenceGraph(opportunity,{signals});
 assert.equal(graph.version,'opportunity-evidence-graph-v1');
 assert.equal(graph.summary.observationCount,3);
 assert.equal(graph.summary.publisherFamilyCount,2);
 assert.equal(graph.summary.supportingEdges,1);
 assert.equal(graph.summary.contradictingEdges,1);
 assert.equal(graph.summary.causalHypothesisEdges,1);
 assert.equal(graph.summary.motifEdges,2);
 assert.equal(graph.summary.causalityProven,false);
 assert.ok(graph.edges.some(edge=>edge.type==='published_by'&&edge.to==='publisher:family:network-one'));
 assert.ok(graph.limitations.length>=3);
});

test('evidence graph does not invent edges for unknown signal IDs',()=>{
 const graph=buildOpportunityEvidenceGraph({signalIds:['missing'],evidenceAssessment:{supporting:[{id:'missing'}]}},{signals:[]});
 assert.equal(graph.summary.observationCount,0);
 assert.equal(graph.edges.length,0);
});


test('evidence graph normalizes www host aliases and scalar domain metadata',()=>{
 const graph=buildOpportunityEvidenceGraph({signalIds:['a','b']},{signals:[
  {id:'a',url:'https://www.publisher.example/story',domains:'energy'},
  {id:'b',url:'https://publisher.example/another-story',categories:'markets'}
 ]});
 assert.equal(graph.summary.publisherFamilyCount,1);
 assert.ok(graph.nodes.some(node=>node.type==='domain'&&node.id==='domain:energy'));
 assert.ok(graph.nodes.some(node=>node.type==='domain'&&node.id==='domain:markets'));
});
