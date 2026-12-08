import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiscoveryEngine,deduplicateCandidates,clusterRelatedCandidates,matchDiscoveryCandidate} from './discovery-engine.mjs';

test('cross-interest matches surface an explicit synergy explanation',async()=>{
 const engine=createDiscoveryEngine();
 const out=await engine.discover({profile:{interests:['photography','cycling']},candidates:[{id:'a',provider:'web',title:'Photography workshop at cycling races',body:'Learn to photograph local bike events',url:'https://a.test/1'}]});
 assert.equal(out.items.length,1);
 assert.ok(out.items[0].match.synergy>0);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='cross_interest'));
});

test('unrelated candidates are excluded when no user interest or active intention matches',async()=>{
 const out=await createDiscoveryEngine().discover({
  profile:{interests:[]},
  intentions:[{title:'quantum ceramic research',keywords:['deep space'],status:'active'}],
  candidates:[{id:'unrelated',provider:'fixture',title:'Hotels report growing demand for automated guest services',body:'Hotel teams need affordable multilingual support.',url:'https://fixture.test/hotel'}]
 });
 assert.equal(out.items.length,0);
 assert.equal(out.diagnostics.discoveries,0);
});

test('intention keywords can support relevant policy changes without being diluted by a longer title',()=>{
 const intention={title:'Learn about policy changes affecting European AI software startups',keywords:['European regulation','AI software','startup compliance'],status:'active',priority:4};
 const relevant={id:'eu-ai-guidance',title:'European regulators publish guidance for high-risk AI systems',body:'Software providers must document model controls and assess new compliance duties.'};
 const irrelevant={id:'ai-editor-update',title:'AI writing editor adds a new export format',body:'The software update changes document formatting options.'};
 const accepted=matchDiscoveryCandidate(relevant,{activeIntentions:[intention]});
 assert.equal(accepted.accepted,true);
 assert.ok(accepted.intentionMatches[0].matchedTerms.includes('compliance'));
 assert.equal(matchDiscoveryCandidate(irrelevant,{activeIntentions:[intention]}).accepted,false);
});

test('duplicate URLs collapse while retaining source evidence and duplicate count',()=>{
 const out=deduplicateCandidates([{id:'a',provider:'web',title:'One',url:'https://x.test/story?utm_source=a'},{id:'b',provider:'news',title:'Same story',url:'https://x.test/story?utm_source=b'}]);
 assert.equal(out.items.length,1);
 assert.equal(out.duplicateCount,1);
 assert.equal(out.items[0].duplicateCount,1);
});

test('related stories form a single evidence cluster using shared entities and topic overlap',()=>{
 const clusters=clusterRelatedCandidates([
  {id:'a',title:'Nha Trang opens new marine research center',body:'Marine science and coral reef research',entities:['Nha Trang','Marine Center']},
  {id:'b',title:'Marine center launches coral reef project',body:'Research project in Nha Trang',entities:['Nha Trang','Marine Center']},
  {id:'c',title:'New football season begins',body:'Local football teams prepare'}
 ]);
 assert.equal(clusters.length,2);
 assert.equal(clusters.find(x=>x.length===2).length,2);
});

test('a shared geographic graph entity cannot cluster otherwise unrelated observations',()=>{
 const clusters=clusterRelatedCandidates([
  {id:'a',title:'Quantum computing research'},
  {id:'b',title:'Coastal coral restoration'}
 ],.16,{
  entities:[{id:'place-1',type:'place',name:'Nha Trang',knowledgeEvidenceObservationIds:['a','b']}],
  relationships:[]
 });
 assert.equal(clusters.length,2);
});
test('shared location and nearby timestamps never create a cluster without semantic evidence',()=>{
 const clusters=clusterRelatedCandidates([
  {id:'a',title:'Quantum computing research',body:'Novel qubit coherence experiment',location:'Nha Trang',publishedAt:'2026-12-05T10:00:00Z'},
  {id:'b',title:'Coastal coral restoration',body:'Marine habitat conservation project',location:'Nha Trang',publishedAt:'2026-12-05T11:00:00Z'}
 ],.16);
 assert.equal(clusters.length,2);
});
test('multi-source cluster is explained and receives source-diversity credit',async()=>{
 const engine=createDiscoveryEngine();
 const out=await engine.discover({profile:{interests:['coral reefs']},candidates:[
  {id:'a',provider:'web',title:'Coral reefs face rising heat',body:'Coral reefs in coastal waters',url:'https://a.test/a'},
  {id:'b',provider:'news',title:'Coral reefs face rising heat',body:'Coral reefs in coastal waters',url:'https://b.test/b'}
 ]});
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].clusterSize,2);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='independent_sources'));
 assert.ok(out.items[0].dimensions.sourceDiversity>0);
});

test('user exclusions are hard blocks, not ranking penalties',async()=>{
 const out=await createDiscoveryEngine().discover({profile:{interests:['boxing'],exclusions:['boxing']},candidates:[{id:'a',title:'Boxing training camp',body:'Boxing for beginners',url:'https://a.test'}]});
 assert.equal(out.items.length,0);
});

test('extension adapters add capabilities and fail independently',async()=>{
 const engine=createDiscoveryEngine({
  enrichers:[async({candidate})=>({entities:['OpenAI']}),async()=>{throw new Error('offline');}],
  scorers:[()=>({score:.99,explanation:'experimental boost'}),()=>{throw new Error('scorer offline');}]
 });
 const out=await engine.discover({profile:{interests:['AI research']},candidates:[{id:'a',provider:'web',title:'AI research update',body:'Research advances',url:'https://a.test'}]});
 assert.equal(out.items[0].score,.99);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='extension_score'));
 assert.equal(out.diagnostics.adapterErrors.length,2);
});

test('feed is prioritized by composite score and bounded by limit',async()=>{
 const labels=['beginner','advanced','portrait','wildlife','street','event','studio','travel'];const candidates=labels.map((label,i)=>({id:String(i),provider:'web',title:'Photography opportunity for '+label,body:'Photography workshop and community',url:'https://x.test/'+i,qualityScore:i/8}));
 const out=await createDiscoveryEngine({clusterThreshold:.9}).discover({profile:{interests:['photography']},candidates,limit:3});
 assert.equal(out.items.length,3);
 assert.ok(out.items[0].score>=out.items[1].score);
});

test('verified knowledge-graph edges connect otherwise unrelated source observations',async()=>{
 const engine=createDiscoveryEngine();
 const graph={entities:[{id:'entity-acme',name:'Acme Corporation',evidenceObservationIds:['a']},{id:'entity-lab',name:'Quantum Research Lab',evidenceObservationIds:['b']}],relationships:[{id:'rel-1',fromEntityId:'entity-acme',toEntityId:'entity-lab',type:'funded',confidence:.9,evidenceObservationIds:['obs-proof']}]};
 const out=await engine.discover({profile:{interests:['Acme Corporation']},knowledgeGraph:graph,candidates:[
  {id:'a',provider:'web',title:'Acme Corporation announces strategic investment',body:'Corporate investment details',url:'https://a.test/investment'},
  {id:'b',provider:'news',title:'Quantum Research Lab opens new materials facility',body:'New materials research program',url:'https://b.test/lab'}
 ]});
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].clusterSize,2);
 assert.equal(out.items[0].graphConnections.length,1);
 assert.equal(out.items[0].graphConnections[0].type,'funded');
 assert.ok(out.items[0].dimensions.graphConnectivity>=.9);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='knowledge_graph_link'));
});

test('a verified graph relationship can reveal an intersection absent from candidate text',async()=>{
 const out=await createDiscoveryEngine().discover({
  profile:{interests:['Acme Research','Beta Systems']},
  candidates:[
   {id:'obs-a',provider:'source-a',title:'Acme Research announces a new project',body:'Researchers report a technical milestone',url:'https://a.example/story'},
   {id:'obs-b',provider:'source-b',title:'Beta Systems publishes a new capability',body:'The organization describes a new platform',url:'https://b.example/story'}
  ],
  knowledgeGraph:{
   entities:[
    {id:'entity-a',name:'Acme Research',aliases:[],knowledgeEvidenceObservationIds:['obs-a']},
    {id:'entity-b',name:'Beta Systems',aliases:[],knowledgeEvidenceObservationIds:['obs-b']}
   ],
   relationships:[{id:'edge-1',fromEntityId:'entity-a',toEntityId:'entity-b',type:'co_develops_with',confidence:.95,evidenceObservationIds:['obs-a','obs-b']}]
  }
 });
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].match.synergy,1);
 assert.ok(out.items[0].match.explanations.some(x=>x.code==='graph_cross_interest'));
 assert.deepEqual(out.items[0].match.synergyEvidence[0].evidenceObservationIds,['obs-a','obs-b']);
});
test('discovery exposes a temporal chain and flags emerging topics with independent evidence',async()=>{
 const now=Date.parse('2026-12-05T12:00:00Z');
 const candidates=[
  {id:'a',provider:'wire-a',title:'Quantum batteries research breakthrough',body:'Quantum batteries and materials research',publishedAt:new Date(now-20*86400000).toISOString(),url:'https://a.test/1'},
  {id:'b',provider:'wire-b',title:'Quantum batteries attract new investment',body:'Quantum batteries and materials investment',publishedAt:new Date(now-12*86400000).toISOString(),url:'https://b.test/2'},
  {id:'c',provider:'wire-c',title:'Quantum batteries production expands',body:'Quantum batteries and materials production',publishedAt:new Date(now-5*86400000).toISOString(),url:'https://c.test/3'},
  {id:'d',provider:'wire-a',title:'Quantum batteries supply chain grows',body:'Quantum batteries and materials supply chain',publishedAt:new Date(now-2*86400000).toISOString(),url:'https://a.test/4'}
 ];
 const out=await createDiscoveryEngine({clusterThreshold:.16}).discover({profile:{interests:['quantum batteries']},candidates,now});
 assert.ok(out.items.length);
 const item=out.items[0];
 assert.ok(item.temporal.eventTimeline.length>=3);
 assert.ok(item.temporal.independentSourceCount>=2);
 assert.ok(item.match.explanations.some(x=>x.code==='emerging_trend'));
 assert.ok(item.temporal.forecast.horizonDays>=7);
});

test('repeated weak reports from one provider are penalized as possible false positives',async()=>{
 const now=Date.parse('2026-12-05T12:00:00Z');
 const candidates=[1,2,3].map((n)=>({id:'same-'+n,provider:'single-feed',title:'Rare mineral alert update '+n,body:'Rare mineral alert update',publishedAt:new Date(now-n*86400000).toISOString(),url:'https://feed.test/'+n}));
 const out=await createDiscoveryEngine({clusterThreshold:.1}).discover({profile:{interests:['rare mineral']},candidates,now});
 assert.ok(out.items.length);
 assert.equal(out.items[0].temporal.independentSourceCount,1);
 assert.equal(out.items[0].temporal.eligibleForEmergingTrend,false);
 assert.ok(out.items[0].temporal.noiseRisk>=.5);
});


test('discovery boundary tolerates malformed profiles and filters empty candidate records',async()=>{
 const out=await createDiscoveryEngine().discover({profile:{interests:['cycling'],exclusions:null,activeIntentions:{}},candidates:[null,{},[],{id:'ok',title:'Cycling community meetup',body:'Weekly cycling rides',url:'https://cycle.example/event'}],limit:1000});
 assert.equal(out.diagnostics.inputCount,4);
 assert.equal(out.diagnostics.invalidCandidateCount,3);
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].title,'Cycling community meetup');
});

test('discovery feed limit is safely bounded for invalid and oversized values',async()=>{
 const candidates=Array.from({length:105},(_,i)=>({id:String(i),title:'Photography workshop '+i,body:'Photography community event',url:'https://photos.example/'+i}));
 const out=await createDiscoveryEngine({clusterThreshold:.99}).discover({profile:{interests:['photography']},candidates,limit:10000});
 assert.equal(out.items.length,100);
});

test('discovery does not call an item novel without prior-seen evidence or fresh when its timestamp is in the future',async()=>{const now=Date.parse('2026-12-08T00:00:00Z');const out=await createDiscoveryEngine().discover({now,profile:{interests:['cycling']},candidates:[{id:'future',provider:'fixture',title:'Cycling workshop opens next month',body:'Community cycling workshop',url:'https://fixture.test/future',publishedAt:'2027-01-01T00:00:00Z'}]});const item=out.items[0];assert.equal(item.dimensions.novelty,.5);assert.equal(item.dimensions.freshness,.35);assert.equal(item.match.explanations.some(x=>x.code==='novel'),false);assert.equal(item.match.explanations.some(x=>x.code==='fresh'),false);});
test('discovery may explain novelty when prior-history lookup confirms zero views',async()=>{const out=await createDiscoveryEngine().discover({now:Date.parse('2026-12-08T00:00:00Z'),profile:{interests:['cycling']},candidates:[{id:'new',provider:'fixture',title:'Cycling workshop opens',body:'Community cycling workshop',url:'https://fixture.test/new',seenCount:0}]});assert.equal(out.items[0].match.explanations.some(x=>x.code==='novel'),true);});
test('blank or nonnumeric seen-count data cannot be interpreted as zero views',async()=>{const out=await createDiscoveryEngine({clusterThreshold:.99}).discover({profile:{interests:['cycling']},candidates:[{id:'blank',provider:'fixture',title:'Cycling equipment workshop',url:'https://fixture.test/blank',seenCount:''},{id:'nonnumeric',provider:'fixture',title:'Cycling club meetup',url:'https://fixture.test/nonnumeric',seenCount:false}]});assert.ok(out.items.every(item=>item.dimensions.novelty===.5));assert.ok(out.items.every(item=>!item.match.explanations.some(x=>x.code==='novel')));});

test('discovery does not call partial lexical overlap a cross-interest discovery',async()=>{
 const engine=createDiscoveryEngine();
 const out=await engine.discover({profile:{interests:['photography cycling','event planning']},candidates:[
  {id:'partial',provider:'web',title:'Photography workshop for cycling events',body:'Learn photography at bike races',url:'https://example.test/partial'}
 ]});
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].match.synergy,0);
 assert.equal(out.items[0].match.explanations.some(x=>x.code==='cross_interest'),false);
});
test('unrelated science candidates are excluded without fabricated domain synonyms',async()=>{
 const engine=createDiscoveryEngine();
 const profile={interests:['рассветы','спорт']};
 const candidate={id:'science',provider:'web',title:'Квантовые материалы и спектроскопия',body:'Исследование полупроводниковых свойств',url:'https://example.test/science'};
 const match=matchDiscoveryCandidate(candidate,profile);
 assert.equal(match.accepted,false);
 assert.equal(match.synergy,0);
 const out=await engine.discover({profile,candidates:[candidate]});
 assert.equal(out.items.length,0);
 assert.equal(out.diagnostics.discoveries,0);
});

test('two interests in separate sentences remain separate relevance signals',async()=>{
 const out=await createDiscoveryEngine().discover({profile:{interests:['photography','cycling']},candidates:[
  {id:'split',provider:'web',title:'Photography exhibition. Cycling event schedule.',url:'https://example.test/split'}
 ]});
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].match.synergy,0);
});

test('generic discovery applies type-specific utility and retains the universal evidence envelope',async()=>{
 const out=await createDiscoveryEngine().discover({profile:{interests:['concert']},candidates:[{id:'event-1',discoveryType:'event',provider:'events',title:'Concert in the city',body:'Live concert this weekend',url:'https://events.example/concert',publishedAt:new Date().toISOString()}]});
 assert.equal(out.items.length,1);
 assert.equal(out.items[0].type,'event');
 assert.equal(out.items[0].discoveryContractVersion,'1.0');
 assert.equal(out.items[0].provenance.url,'https://events.example/concert');
 assert.ok(out.items[0].utility);
 assert.equal(out.items[0].sourceStrategy.type,'event');
});
test('generic discovery delegates commercial opportunities and blocks non-consented social records',async()=>{
 const out=await createDiscoveryEngine().discover({profile:{interests:['research','community']},candidates:[
  {id:'opp',discoveryType:'opportunity',provider:'web',title:'Research community opportunity',body:'Research and community market gap',url:'https://example.test/opp'},
  {id:'person',discoveryType:'social',provider:'social',title:'Research community profile',body:'Research community profile',url:'https://example.test/person',visibility:'public'}
 ]});
 assert.equal(out.items.length,0);
 assert.equal(out.diagnostics.delegatedOpportunityCount,1);
 assert.equal(out.diagnostics.consentBlockedCount,1);
});
