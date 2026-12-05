import test from 'node:test';
import assert from 'node:assert/strict';
import {overlap,canonicalUrl,isMeaningfulInterest,selectPairCandidates,buildSynergyQuery,buildBridgeExpansionQuery,hasCrossInterestEvidence,summarizeBridgeCandidate,saveCoreObservation,ensureSchema} from './railway-worker.mjs';

test('overlap requires evidence from the actual interest terms',()=>{
 assert.equal(overlap('photography','Photography workshop for beginners').coverage,1);
 assert.equal(overlap('photography cycling','Photography workshop for cyclists').coverage,0.5);
 assert.equal(overlap('photography cycling','Photography exhibition').coverage,0.5);
 assert.equal(overlap('photography cycling','A cooking class').coverage,0);
});
test('canonical URLs remove tracking parameters and fragments',()=>{
 assert.equal(canonicalUrl('https://EXAMPLE.com/event?utm_source=x&id=7#top'),'https://example.com/event?id=7');
});
test('invalid and unsafe URLs are rejected',()=>{assert.equal(canonicalUrl('not a url'),null);assert.equal(canonicalUrl('javascript:alert(1)'),null);assert.equal(canonicalUrl('ftp://example.test/file'),null);assert.equal(canonicalUrl('https://WWW.Example.test:443/a/?utm_source=x#top'),'https://example.test/a');});
test('synergy query explicitly combines two distinct interests without adding language bias',()=>{assert.equal(buildSynergyQuery('походы','фотография'),'походы фотография');assert.equal(buildSynergyQuery('cycling','cycling'),'');assert.equal(buildSynergyQuery('','photography'),'');});

test('generic news labels are not treated as search interests',()=>{
 assert.equal(isMeaningfulInterest('Новости'),false);
 assert.equal(isMeaningfulInterest('news updates'),false);
 assert.equal(isMeaningfulInterest('велосипеды'),true);
 assert.equal(isMeaningfulInterest('походы и горы'),true);
});

test('cross-interest candidate selection reuses both interest result pools',()=>{
 const left=[
  {title:'Mountain sunrise trek',url:'https://example.test/trek?utm_source=a',relevance:0.9},
  {title:'Sunrise photography',url:'https://example.test/photo',relevance:0.8},
  {title:'Duplicate listing',url:'https://example.test/shared',relevance:0.7}
 ];
 const right=[
  {title:'Cycling through mountain trails',url:'https://example.test/cycle',relevance:0.95},
  {title:'Shared event listing',url:'https://example.test/shared',relevance:0.85},
  {title:'Second cycling event',url:'https://example.test/cycle-2',relevance:0.75}
 ];
 const selected=selectPairCandidates(left,right,2,[{title:'Combined interest event',url:'https://example.test/combined',relevance:0.99}]);
 assert.equal(selected.length,4);
 assert.ok(selected.some(x=>x.url==='https://example.test/combined'&&x.queryOrigin==='cross_interest'));
 assert.ok(selected.every(x=>x.url.startsWith('https://example.test/')));
});
test('cross-interest candidate selection rejects invalid URLs and keeps per-side limits',()=>{
 const selected=selectPairCandidates(
  [{title:'A',url:'invalid'},{title:'B',url:'https://a.test/1'},{title:'C',url:'https://a.test/2'}],
  [{title:'D',url:'https://b.test/1'},{title:'E',url:'https://b.test/2'}],
  1
 );
 assert.deepEqual(selected.map(x=>x.url),['https://a.test/1','https://b.test/1']);
});

test('pair candidate selection marks dedicated retrieval separately from single-interest reuse',()=>{
 const selected=selectPairCandidates(
  [{title:'Mountain trek',url:'https://a.test/1',relevance:.8}],
  [{title:'Cycling route',url:'https://b.test/1',relevance:.8}],
  2,
  [{title:'Mountain cycling event',url:'https://c.test/1',relevance:.7}]
 );
 assert.equal(selected.find(x=>x.url==='https://c.test/1').queryOrigin,'cross_interest');
 assert.equal(selected.find(x=>x.url==='https://a.test/1').queryOrigin,'single_interest');
});

test('worker overlap matches Russian inflections after deterministic normalization',()=>{
 assert.equal(overlap('велосипеды экскурсии','велосипедными экскурсиями на рассвете').coverage,1);
});
test('core observation ingest stores normalized public evidence and inferred domains',async()=>{
 let captured=null;
 const client={query:async(sql,params)=>{captured={sql,params};return{rows:[{id:'observation-uuid'}]};}};
 const id=await saveCoreObservation(client,{url:'https://www.example.test/hotel?utm_source=x',title:'Small hotels need multilingual guest support automation',snippet:'New API enables lower-cost support',provider:'test-provider',publishedAt:'20261205120000'});
 assert.equal(id,'observation-uuid');
 assert.match(captured.sql,/INSERT INTO nexus_observations/);
 assert.equal(captured.params[0],'https://example.test/hotel');
 const metadata=JSON.parse(captured.params[6]);
 assert.ok(metadata.domains.includes('tourism'));
 assert.ok(metadata.domains.includes('software'));
 assert.equal(metadata.publisherDomain,'example.test');
 assert.equal(captured.params[5],'2026-12-05T12:00:00.000Z');
});

test('deterministic bridge expansion uses one concise semantic query per known pair',()=>{
 assert.equal(buildBridgeExpansionQuery('Велосипеды','Горы Нячанг'),'горный веломаршрут Нячанг');
 assert.equal(buildBridgeExpansionQuery('Велосипеды','Экскурсии'),'велотур');
 assert.equal(buildBridgeExpansionQuery('Рассветы','Экскурсии'),'рассветная экскурсия');
 assert.equal(buildBridgeExpansionQuery('Горы Нячанг','Устюжна'),'Горы Нячанг Устюжна');
});
test('expanded cross-interest retrieval is skipped only when one result directly covers both interests',()=>{
 assert.equal(hasCrossInterestEvidence('Велосипеды','Горы Нячанг',[
  {title:'Велосипедный маршрут в горах Нячанга',url:'https://example.test/both'}
 ]),true);
 assert.equal(hasCrossInterestEvidence('Велосипеды','Горы Нячанг',[
  {title:'Велосипедный клуб для начинающих'}
 ]),false);
 assert.equal(hasCrossInterestEvidence('Велосипеды','Горы Нячанг',[
  {title:'Походы в горах Нячанга',url:'https://example.test/mountain'}
 ]),false);
 assert.equal(hasCrossInterestEvidence('Велосипеды','Горы Нячанг',[
  {title:'Велосипеды Горы Нячанг'}
 ]),false);
});

test('semantic bridge queries stay concise and do not force every synonym into one query',()=>{
 assert.equal(buildBridgeExpansionQuery('Велосипеды','Горы Нячанг'),'горный веломаршрут Нячанг');
 assert.equal(buildBridgeExpansionQuery('Велосипеды','Экскурсии'),'велотур');
 assert.equal(buildBridgeExpansionQuery('Рассветы','Экскурсии'),'рассветная экскурсия');
 assert.equal(buildBridgeExpansionQuery('Горы Нячанг','Устюжна'),'Горы Нячанг Устюжна');
});

test('accepted bridge diagnostics retain pair, title, source and decision evidence',()=>{
 const sample=summarizeBridgeCandidate({pairId:'0',title:'Горный веломаршрут Нячанг',url:'https://www.example.test/route',bridgeScore:.83,bridgeMode:'lexical_fallback',bridgeReason:'Both interests have semantic evidence'},[
  {id:'0',interestA:'Велосипеды',interestB:'Горы Нячанг'}
 ]);
 assert.deepEqual(sample,{pair:'Велосипеды × Горы Нячанг',title:'Горный веломаршрут Нячанг',source:'example.test',score:.83,mode:'lexical_fallback',reason:'Both interests have semantic evidence'});
});

test('pair candidate selection promotes a cross-interest result over higher-ranked single-side noise',()=>{
 const selected=selectPairCandidates(
  [{title:'Велосипедный клуб',url:'https://example.test/bike',relevance:1}],
  [{title:'Горы Нячанг hiking',url:'https://example.test/mountain',relevance:1}],
  2,
  [
   {title:'Generic travel news',url:'https://example.test/noise-1',relevance:1},
   {title:'More generic travel news',url:'https://example.test/noise-2',relevance:.99},
   {title:'Горный веломаршрут Нячанг',url:'https://example.test/cross',relevance:.2}
  ],
  'Велосипеды','Горы Нячанг'
 );
 assert.ok(selected.some(row=>row.url==='https://example.test/cross'));
 assert.equal(selected[0].url,'https://example.test/cross');
});

test('a location-only overlap cannot suppress semantic expansion for a multi-token interest',()=>{
 assert.equal(hasCrossInterestEvidence('Горы Нячанг','Рассветы',[
  {title:'Рассветы над Нячангом',url:'https://example.test/sunrise'}
 ]),false);
});


test('worker bootstraps the shared observation store idempotently before ingestion',async()=>{
 const statements=[];
 const db={query:async(sql)=>{statements.push(sql);return{rows:[]};}};
 await ensureSchema(db);
 assert.equal(statements.length,3);
 assert.match(statements[0],/CREATE TABLE IF NOT EXISTS nexus_observations/);
 assert.match(statements[0],/canonical_url TEXT NOT NULL UNIQUE/);
 assert.match(statements[0],/metadata JSONB NOT NULL/);
 assert.match(statements[1],/nexus_observations_published_idx/);
 assert.match(statements[2],/CREATE TABLE IF NOT EXISTS nexus_worker_runs/);
});
