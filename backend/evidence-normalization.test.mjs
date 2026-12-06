import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalizeEvidenceUrl,normalizeObservation,normalizeEvidenceBatch} from './evidence-normalization.mjs';
import {analyzeTemporalSignals} from './temporal-intelligence.mjs';
import {createDiscoveryEngine} from './discovery-engine.mjs';

test('canonical evidence URL removes tracking noise but preserves meaningful query parameters',()=>{
 assert.equal(canonicalizeEvidenceUrl('HTTPS://WWW.Example.com:443/story/?utm_source=x&lang=ru&fbclid=abc#section'),'https://example.com/story?lang=ru');
 assert.equal(canonicalizeEvidenceUrl('javascript:alert(1)'),null);
 assert.equal(canonicalizeEvidenceUrl('https://www.example.com/a///'),'https://example.com/a');
});

test('normalization preserves provenance while deriving publisher identity from the actual URL host',()=>{
 const row=normalizeObservation({id:'obs-1',provider:'aggregator',title:'  Новость  ',url:'https://www.publisher.example/post?utm_campaign=x',publishedAt:'2026-12-05T10:00:00Z'});
 assert.equal(row.publisherDomain,'publisher.example');
 assert.equal(row.canonicalUrl,'https://publisher.example/post');
 assert.equal(row.provenance.id,'obs-1');
 assert.equal(row.provenance.publisherDomain,'publisher.example');
 assert.equal(row.publishedAt,'2026-12-05T10:00:00.000Z');
});

test('batch normalizer rejects empty rows but does not silently fabricate evidence',()=>{
 const result=normalizeEvidenceBatch([{title:'Useful evidence',url:'https://a.example/x'},{title:'Useful evidence',url:'https://a.example/x?utm_source=mail'},{body:'   '},null]);
 assert.equal(result.items.length,2,'duplicate evidence is retained for later provenance merging');
 assert.equal(result.duplicateCount,1);
 assert.equal(result.rejected.length,2);
 assert.deepEqual(result.rejected.map(x=>x.reason),['empty_content','not_an_object']);
});

test('multiple feeds from one publisher do not masquerade as independent corroboration',()=>{
 const now=Date.parse('2026-12-05T12:00:00Z');
 const rows=[1,2,3].map((n)=>({id:'p'+n,provider:'feed-'+n,url:'https://publisher.example/story-'+n,title:'New battery technology attracts major investment',body:'New battery technology attracts major investment and production expands',publishedAt:new Date(now-n*86400000).toISOString()}));
 const signal=analyzeTemporalSignals(rows,{now});
 assert.equal(signal.observedProviderCount,1);
 assert.equal(signal.independentSourceCount,1);
 assert.equal(signal.eligibleForEmergingTrend,false);
 assert.ok(signal.noiseRisk>=0.5);
});

test('discovery exposes normalized publisher domains in evidence and source scoring',async()=>{
 const out=await createDiscoveryEngine().discover({profile:{interests:['coral reefs']},candidates:[
  {id:'a',provider:'aggregator-one',title:'Coral reefs face rising heat',body:'Coral reefs in coastal waters',url:'https://publisher.example/a',publishedAt:'2026-12-05T10:00:00Z'},
  {id:'b',provider:'aggregator-two',title:'Coral reefs face rising heat',body:'Coral reefs in coastal waters',url:'https://publisher.example/b',publishedAt:'2026-12-05T11:00:00Z'}
 ]});
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].sources.length,1);
 assert.equal(out.items[0].temporal.independentSourceCount,1);
 assert.equal(out.items[0].evidence[0].source,'publisher.example');
});


test('unsafe and non-web source URLs never enter the evidence envelope',()=>{
 const row=normalizeObservation({id:'unsafe-1',provider:'aggregator',title:'Untrusted link',url:'javascript:alert(1)'});
 assert.equal(row.url,null);
 assert.equal(row.canonicalUrl,null);
 assert.equal(row.evidence.url,null);
 assert.equal(row.publisherDomain,'aggregator');
 const ftp=normalizeObservation({id:'unsafe-2',provider:'feed',title:'FTP link',url:'ftp://example.com/file'});
 assert.equal(ftp.url,null);
 assert.equal(ftp.evidence.url,null);
});

test('publisher identity rejects non-HTTP schemes in explicit domain fields',()=>{
 const row=normalizeObservation({id:'unsafe-domain',provider:'feed',publisherDomain:'javascript://evil.example',title:'Safe title',url:'https://publisher.example/story'});
 assert.equal(row.publisherDomain,'publisher.example');
});


test('invalid preferred URL falls through to the first valid HTTP evidence URL',()=>{
 const row=normalizeObservation({id:'fallback-url',provider:'aggregator',title:'Valid evidence',canonicalUrl:'javascript:alert(1)',url:'https://www.publisher.example/story?utm_source=x'});
 assert.equal(row.canonicalUrl,'https://publisher.example/story');
 assert.equal(row.url,'https://www.publisher.example/story?utm_source=x');
 assert.equal(row.publisherDomain,'publisher.example');
});

test('unsafe URL host is never accepted as a publisher identity',()=>{
 const row=normalizeObservation({id:'unsafe-publisher',provider:'aggregator',title:'Evidence without a usable URL',url:'javascript:alert(1)'});
 assert.equal(row.publisherDomain,'aggregator');
});

test('alternate publisher provenance contributes to discovery source diversity',()=>{
 const {items}=normalizeEvidenceBatch([{id:'primary',provider:'brave',url:'https://primary.example/story',title:'Shared story',provenance:{sourceEvidence:[{provider:'rss',url:'https://secondary.example/story',publisherDomain:'secondary.example',title:'Shared story'}]}}]);
 assert.equal(items.length,1);
 assert.deepEqual(items[0].alternatePublisherDomains,['secondary.example']);
 assert.deepEqual(items[0].alternateSources,['rss']);
});
