import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDiscoveryRecord,discoverySourceStrategy,evaluateDiscoveryUtility,buildDiscoveryEnvelope} from './discovery-contract.mjs';
const base={id:'x',title:'Example discovery',url:'https://example.test/item',source:'example.test',evidence:[{id:'e1',url:'https://example.test/item'}],explanations:[{code:'match',text:'Matches an active interest'}]};
test('universal envelope preserves provenance, evidence, explanation and safe actions',()=>{
 const out=buildDiscoveryEnvelope({...base,actions:[{type:'open',label:'Open source',url:'https://example.test/item'},{label:'unsafe',url:'javascript:alert(1)'}]},{relevance:.9,freshness:.8,confidence:.9,actionability:.8,sourceDiversity:.7,novelty:.6},0);
 assert.equal(out.discoveryContractVersion,'1.0');
 assert.equal(out.provenance.source,'example.test');
 assert.equal(out.actions.length,1);
 assert.equal(out.actions[0].url,'https://example.test/item');
 assert.equal(out.utility.eligible,true);
});
test('category-specific utility prioritizes event freshness and time-sensitive actionability',()=>{
 const event=evaluateDiscoveryUtility({...base,type:'event'},{relevance:.7,freshness:1,confidence:.6,actionability:1,sourceDiversity:.3,novelty:.4});
 const community=evaluateDiscoveryUtility({...base,type:'community'},{relevance:.7,freshness:1,confidence:.6,actionability:1,sourceDiversity:.3,novelty:.4});
 assert.ok(event.score>community.score);
});
test('commercial opportunities are delegated and never validated by generic discovery utility',()=>{
 const out=evaluateDiscoveryUtility({...base,type:'opportunity'},{relevance:1,freshness:1,confidence:1,actionability:1,sourceDiversity:1,novelty:1});
 assert.equal(out.eligible,false);
 assert.equal(out.delegated,true);
 assert.ok(out.reasons.includes('commercial_opportunity_delegated_to_opportunity_engine'));
});
test('social discovery is blocked unless consent and public visibility are explicit',()=>{
 const blocked=evaluateDiscoveryUtility({...base,type:'social'},{relevance:1,confidence:1});
 const allowed=evaluateDiscoveryUtility({...base,type:'social',consent:true,visibility:'public'},{relevance:1,confidence:1});
 assert.equal(blocked.eligible,false);
 assert.ok(blocked.reasons.includes('social_requires_consent_and_public_visibility'));
 assert.equal(allowed.eligible,true);
});
test('source strategy varies by discovery type and constrains social collection',()=>{
 assert.ok(discoverySourceStrategy('product').sourceKinds.includes('marketplaces'));
 assert.ok(discoverySourceStrategy('event').sourceKinds.includes('event_listings'));
 assert.equal(discoverySourceStrategy('social').requiresConsent,true);
});
test('normalizer safely defaults unknown categories and never fabricates source urls',()=>{
 const out=normalizeDiscoveryRecord({type:'made-up',url:'javascript:alert(1)'},0);
 assert.equal(out.type,'general');
 assert.equal(out.provenance.url,null);
 assert.equal(out.provenance.retrievedAt,'1970-01-01T00:00:00.000Z');
});

test('type policy rejects records without evidence or explanation even when raw score is high',()=>{
 const noEvidence=evaluateDiscoveryUtility({type:'content',title:'Interesting',explanations:[{text:'Relevant'}]},{relevance:1,confidence:1,freshness:1,actionability:1,sourceDiversity:1,novelty:1});
 const noExplanation=evaluateDiscoveryUtility({type:'content',title:'Interesting',evidence:[{id:'e'}]},{relevance:1,confidence:1,freshness:1,actionability:1,sourceDiversity:1,novelty:1});
 assert.equal(noEvidence.eligible,false);
 assert.ok(noEvidence.reasons.includes('evidence_missing'));
 assert.equal(noExplanation.eligible,false);
 assert.ok(noExplanation.reasons.includes('explanation_missing'));
});
test('source provenance rejects non-http protocols and records unknown source honestly',()=>{
 const out=normalizeDiscoveryRecord({url:'file:///etc/passwd',provider:''},0);
 assert.equal(out.provenance.url,null);
 assert.equal(out.provenance.source,'unknown');
});
