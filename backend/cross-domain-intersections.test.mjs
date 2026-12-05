import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverCrossDomainIntersections} from './cross-domain-intersections.mjs';

const now=Date.parse('2026-12-06T12:00:00Z');
const row=(id,publisher,days,title,domains,extra={})=>({id,publisherDomain:publisher,publishedAt:new Date(now-days*86400000).toISOString(),title,summary:title,domains,url:'https://'+publisher+'/'+id,...extra});

test('finds a three-domain intersection from three independent publishers and complementary demand/supply',()=>{
 const signals=[
  row('need','hotel-forum.example',8,'Small hotels need affordable multilingual guest support automation',['tourism'],{demandSignals:['unmet_need'],entities:['guest support']}),
  row('tech','developer-news.example',5,'A translation API enables multilingual support automation for service teams',['software'],{supplySignals:['technology'],entities:['guest support']}),
  row('market','clinic-wire.example',2,'Clinics report rising demand for automated multilingual patient communication',['healthcare'],{demandSignals:['unmet_need'],entities:['guest support']})
 ];
 const result=discoverCrossDomainIntersections(signals,{}, {now});
 assert.ok(result.length);
 assert.equal(result[0].independentSourceCount,3);
 assert.ok(result[0].domains.length>=3);
 assert.ok(result[0].hasDemand&&result[0].hasSupply);
 assert.ok(result[0].roles.demandSignalIds.length>=2);
 assert.ok(result[0].evidence.length>=3);
});

test('does not turn same-source syndication into independent evidence',()=>{
 const signals=[1,2,3,4].map(i=>row('s'+i,'one-publisher.example',i,'Hotels need multilingual guest support automation',['tourism'],{demandSignals:['unmet_need']}));
 assert.equal(discoverCrossDomainIntersections(signals,{}, {now}).length,0);
});

test('time proximity alone cannot connect unrelated industries',()=>{
 const signals=[
  row('a','museum.example',1,'Museum conservation programme begins',['culture']),
  row('b','airline.example',2,'Airline changes baggage fees',['aviation']),
  row('c','weather.example',3,'Coastal weather station opens',['climate'])
 ];
 assert.equal(discoverCrossDomainIntersections(signals,{}, {now}).length,0);
});

test('rejects stale or excessively spread signals',()=>{
 const stale=[row('a','a.example',120,'Hotels need multilingual support',['tourism']),row('b','b.example',115,'API supports multilingual support',['software']),row('c','c.example',110,'Clinics need multilingual support',['healthcare'])];
 assert.equal(discoverCrossDomainIntersections(stale,{}, {now}).length,0);
 const spread=[row('a','a.example',80,'Hotels need multilingual support',['tourism']),row('b','b.example',40,'API supports multilingual support',['software']),row('c','c.example',1,'Clinics need multilingual support',['healthcare'])];
 assert.equal(discoverCrossDomainIntersections(spread,{}, {now}).length,0);
});

test('uses tenant knowledge graph evidence to connect signals with low lexical overlap',()=>{
 const signals=[
  row('a','tourism.example',3,'Hotels are reporting staffing shortages',['tourism']),
  row('b','software.example',2,'A workflow platform is now available',['software']),
  row('c','health.example',1,'Clinics need more multilingual capacity',['healthcare'])
 ];
 const graph={entities:[
  {id:'e1',evidenceObservationIds:['a']},{id:'e2',evidenceObservationIds:['b']},{id:'e3',evidenceObservationIds:['c']}
 ],relationships:[
  {id:'r1',fromEntityId:'e1',toEntityId:'e2',type:'partners_with',confidence:.9},
  {id:'r2',fromEntityId:'e2',toEntityId:'e3',type:'developed',confidence:.8}
 ]};
 const result=discoverCrossDomainIntersections(signals,graph,{now});
 assert.ok(result.length);
 assert.ok(result[0].pairLinks.some(x=>x.graphRelationshipIds.length>0));
});

test('directed knowledge graph edges are not traversed backwards',()=>{
 const signals=[
  row('a','orchid.example',3,'Orchid greenhouse climate sensors report failures',['agriculture']),
  row('b','satellite.example',2,'Orbital satellite telemetry platform launches',['software']),
  row('c','hospital.example',1,'Hospitals adopt robotic medication dispenser systems',['healthcare'])
 ];
 const graph={entities:[{id:'e1',evidenceObservationIds:['a']},{id:'e2',evidenceObservationIds:['b']},{id:'e3',evidenceObservationIds:['c']}],relationships:[
  {id:'reverse-only',fromEntityId:'e2',toEntityId:'e1',type:'related_to',confidence:.9,direction:'directed'},
  {id:'forward',fromEntityId:'e2',toEntityId:'e3',type:'related_to',confidence:.9,direction:'directed'}
 ]};
 assert.equal(discoverCrossDomainIntersections(signals,graph,{now}).length,0);
});
