import test from 'node:test';
import assert from 'node:assert/strict';
import {generateOpportunityCandidates} from './opportunity-candidate-generator.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';
const now=Date.parse('2026-12-05T12:00:00Z');
const signal=(id,provider,days,title,domains)=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),title,summary:title,domains,url:'https://'+provider+'.test/'+id});
test('weak-signal constellations become evidence-backed emerging opportunity hypotheses',async()=>{
 const signals=[
  signal('a','tourism-wire',20,'Small hotels seek multilingual guest support automation',['tourism']),
  signal('b','software-wire',12,'New low-cost language automation API for hospitality',['software']),
  signal('c','travel-forum',5,'Hotels report rising demand for multilingual digital guest services',['tourism']),
  signal('d','startup-wire',2,'Hospitality platform launches multilingual support tools',['software'])
 ];
 const candidates=generateOpportunityCandidates({signals});
 const constellation=candidates.find(x=>x.kind==='temporal_constellation');
 assert.ok(constellation,'expected a temporal constellation candidate');
 assert.equal(constellation.signalIds.length,4);
 const out=await createOpportunityEngine().discover({signals,profile:{interests:['tourism','software']},now});
 const item=out.items.find(x=>x.kind==='temporal_constellation');
 assert.ok(item,'constellation should flow into the opportunity engine');
 assert.ok(item.hypothesis.statement);
 assert.ok(item.evidence.length>=3);
 assert.ok(item.dimensions.weakSignal>0);
 assert.ok(item.nextActions.length>0);
});
