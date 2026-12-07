import test from 'node:test';
import assert from 'node:assert/strict';
import {extractOpportunitySignals} from './opportunity-gap-detector.mjs';
import {overlap,canonicalUrl,isMeaningfulInterest,selectPairCandidates,buildSynergyQuery,buildBridgeExpansionQuery,hasCrossInterestEvidence,summarizeBridgeCandidate,saveCoreObservation,attachOpportunityObservationIds,ensureSchema,extractAndPersistKnowledge,buildProfileInterestRows,buildWorkerInterestRows,resolveProfileLocation,buildOpportunitySignalBatch} from './railway-worker.mjs';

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

test('worker overlap matches Russian inflections without topic aliases',()=>{
 assert.equal(overlap('велосипеды рассветы','велосипедными рассветами').coverage,1);
});
test('core observation ingest stores normalized evidence without guessing fixed domains',async()=>{
 let captured=null;
 const client={query:async(sql,params)=>{captured={sql,params};return{rows:[{id:'observation-uuid'}]};}};
 const id=await saveCoreObservation(client,{url:'https://www.example.test/hotel?utm_source=x',title:'Small hotels need multilingual guest support automation',snippet:'New API enables lower-cost support',provider:'test-provider',publishedAt:'20261205120000'});
 assert.equal(id,'observation-uuid');
 assert.match(captured.sql,/INSERT INTO nexus_observations/);
 assert.equal(captured.params[0],'https://example.test/hotel');
 const metadata=JSON.parse(captured.params[6]);
 assert.deepEqual(metadata.domains,[]);
 assert.equal(metadata.semanticExtraction,'pending');
 assert.equal(metadata.publisherDomain,'example.test');
 assert.equal(captured.params[5],'2026-12-05T12:00:00.000Z');
});

test('bridge expansion remains domain-neutral and does not inject a topic template',()=>{
 assert.equal(buildBridgeExpansionQuery('Велосипеды','Горы Нячанг'),'Велосипеды Горы Нячанг');
 assert.equal(buildBridgeExpansionQuery('Квантовые батареи','Музыкальные фестивали'),'Квантовые батареи Музыкальные фестивали');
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

test('bridge query expansion preserves arbitrary user vocabulary',()=>{
 assert.equal(buildBridgeExpansionQuery('Генная терапия','Независимая музыка'),'Генная терапия Независимая музыка');
 assert.equal(buildBridgeExpansionQuery('Промышленная робототехника','Городская логистика'),'Промышленная робототехника Городская логистика');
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
   {title:'Велосипеды в горах Нячанг',url:'https://example.test/cross',relevance:.2}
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
 assert.equal(statements.length,7);
 assert.match(statements[0],/CREATE TABLE IF NOT EXISTS nexus_observations/);
 assert.match(statements[0],/canonical_url TEXT NOT NULL UNIQUE/);
 assert.match(statements[0],/metadata JSONB NOT NULL/);
 assert.match(statements[1],/nexus_observations_published_idx/);
 assert.match(statements[2],/nexus_provider_budget_usage/);
 assert.match(statements[3],/nexus_provider_budget_reservations/);
 assert.match(statements[3],/over_budget BOOLEAN NOT NULL DEFAULT FALSE/);
 assert.match(statements[4],/ADD COLUMN IF NOT EXISTS over_budget/);
 assert.match(statements[5],/nexus_provider_budget_reservations_user_created_idx/);
 assert.match(statements[6],/CREATE TABLE IF NOT EXISTS nexus_worker_runs/);
});

test('worker persists only source-verified extracted entities and relationships',async()=>{
 let persisted=null,settlement=null;
 const result=await extractAndPersistKnowledge({
  userId:'user-1',
  items:[{url:'https://example.test/acme',provider:'web',title:'Acme Research announced a robotics project',body:'Acme Research launched a new robotics platform.'}],
  extractor:{extract:async({observations})=>({entities:[{type:'organization',name:'Acme Research',observationId:observations[0].id,quote:'Acme Research launched a new robotics platform.'}],relationships:[]})},
  repository:{persistGraph:async(userId,graph)=>(persisted={userId,graph},{observations:graph.observations.length,entities:graph.entities.length,relationships:graph.relationships.length})},
  budgetStore:{reserve:async()=>({id:'reservation-1'}),settle:async(_reservation,details)=>{settlement=details;return{settled:true};},release:async()=>true},
  estimatedUnits:100
 });
 assert.equal(result.status,'persisted');
 assert.equal(result.observations,1);
 assert.equal(result.entities,1);
 assert.equal(persisted.userId,'user-1');
 assert.equal(persisted.graph.entities[0].evidenceObservationIds.length,1);
 assert.deepEqual(settlement,{actualUnits:100});
});
test('worker leaves knowledge extraction disabled when no extractor is configured',async()=>{
 const result=await extractAndPersistKnowledge({userId:'user-1',items:[{url:'https://example.test/a',title:'A story'}]});
 assert.equal(result.status,'disabled');
});

test('worker releases reserved extraction budget when the provider fails',async()=>{
 let released=false,called=false;
 await assert.rejects(()=>extractAndPersistKnowledge({
  userId:'user-2',items:[{url:'https://example.test/fail',title:'A valid source observation'}],
  extractor:{extract:async()=>{called=true;throw new Error('provider unavailable');}},
  repository:{persistGraph:async()=>{throw new Error('must not persist');}},
  budgetStore:{reserve:async()=>({id:'reservation-2'}),settle:async()=>({settled:true}),release:async()=>{released=true;return true;}},
  estimatedUnits:25
 }),/provider unavailable/);
 assert.equal(called,true);
 assert.equal(released,true);
});
test('worker skips extraction without consuming a budget when the budget is exhausted',async()=>{
 let called=false;
 const result=await extractAndPersistKnowledge({
  userId:'user-3',items:[{url:'https://example.test/skip',title:'A valid source observation'}],
  extractor:{extract:async()=>{called=true;return{entities:[],relationships:[]};}},
  repository:{persistGraph:async()=>({})},
  budgetStore:{reserve:async()=>null,settle:async()=>({}),release:async()=>true},
  estimatedUnits:25
 });
 assert.equal(result.status,'budget_exhausted');
 assert.equal(called,false);
});

test('worker does not treat two unrelated statements as a cross-interest bridge',()=>{
 assert.equal(hasCrossInterestEvidence('photography','cycling',[{url:'https://example.test/split',title:'Photography exhibition. Cycling event schedule.'}]),false);
});

test('scheduled worker builds a domain-neutral interest pool from authenticated profiles and active intentions',()=>{
 const rows=buildProfileInterestRows({interests:['велосипеды','фотография','Новости']},[
  {title:'Найти новые маршруты',keywords:['горы','походы'],status:'active'},
  {title:'Завершённая цель',keywords:['архив'],status:'completed'}
 ]);
 assert.deepEqual(rows.map(x=>x.topic),['Найти новые маршруты горы походы','велосипеды','фотография']);
 assert.ok(rows.every(x=>typeof x.id==='string'&&x.id.length>0));
});

test('profile interest pool deduplicates repeated topics and respects the bounded worker limit',()=>{
 const rows=buildProfileInterestRows({interests:['cycling','cycling','photography','hiking','climbing','running','swimming','skiing','camping']},[]);
 assert.equal(rows.length,8);
 assert.equal(rows.filter(x=>x.topic==='cycling').length,1);
});


test('worker uses only explicitly enabled coarse profile location for opportunity searches',()=>{
 assert.equal(resolveProfileLocation({location:{city:'Nha Trang',region:'Khanh Hoa',country:'Vietnam'},privacy:{useLocation:true}}),'Nha Trang, Khanh Hoa, Vietnam');
 assert.equal(resolveProfileLocation({location:{city:'Nha Trang',country:'Vietnam'},privacy:{useLocation:false}}),null);
 assert.equal(resolveProfileLocation({location:'Nha Trang, Vietnam',privacy:{useLocation:true}}),'Nha Trang, Vietnam');
 assert.equal(resolveProfileLocation({location:{street:'Private street',latitude:12.2,longitude:109.1},privacy:{useLocation:true}}),null);
});

test('opportunity signals are linked to durable UUID observations before analysis',async()=>{
 const calls=[];
 const client={query:async(sql,params)=>{calls.push({sql,params});return{rows:[{id:'11111111-1111-4111-8111-111111111111'}]};}};
 const linked=await attachOpportunityObservationIds(client,[{id:'https://example.test/a',url:'https://example.test/a',title:'Demand',snippet:'Evidence body',provider:'tavily'}]);
 assert.equal(calls.length,1);
 assert.match(calls[0].sql,/INSERT INTO nexus_observations/);
 assert.equal(linked[0].id,'11111111-1111-4111-8111-111111111111');
 assert.equal(linked[0].observationId,linked[0].id);
});

test('opportunity signal batch promotes search snippets into analyzable text',()=>{
 const rows=buildOpportunitySignalBatch([
  {url:'https://example.test/need',title:'Small hotels',snippet:'Small hotels need an affordable booking API because existing systems are too expensive.'},
  {url:'https://example.test/tool',title:'New platform',snippet:'A new software platform enables automated booking management for independent hotels.'}
 ]);
 assert.equal(rows.length,2);
 assert.match(rows[0].summary,/need an affordable booking API/);
 assert.match(rows[0].body,/existing systems are too expensive/);
 const demand=extractOpportunitySignals(rows[0]);
 const supply=extractOpportunitySignals(rows[1]);
 assert.ok(demand.demand.some(x=>x.type==='unmet_need'||x.type==='cost_pressure'));
 assert.ok(supply.supply.some(x=>x.type==='technology'||x.type==='capability'));
 assert.ok(demand.domains.includes('tourism')||supply.domains.includes('tourism'));
});

test('opportunity signal batch canonicalizes URLs, merges duplicates and keeps provenance',()=>{
 const rows=buildOpportunitySignalBatch([
  {url:'https://www.example.test/story?utm_source=a',title:'Original title',provider:'tavily',relevance:.4,domains:['tourism'],entities:['guest support']},
  {url:'https://example.test/story',title:'Better title',provider:'google_news',relevance:.9,domains:['software'],entities:['guest support'],demandSignals:['unmet_need']},
  {url:'not-a-url',title:'Invalid source'}
 ]);
 assert.equal(rows.length,1);
 assert.equal(rows[0].id,'https://example.test/story');
 assert.equal(rows[0].title,'Better title');
 assert.deepEqual(new Set(rows[0].domains),new Set(['tourism','software']));
 assert.deepEqual(rows[0].demandSignals,['unmet_need']);
 assert.equal(rows[0].provider,'google_news');
});


test('profile-learning opt-out blocks inferred interests but preserves explicit active intentions',()=>{
 const rows=buildProfileInterestRows(
  {interests:['велосипеды','фотография'],privacy:{allowProfileLearning:false}},
  [{title:'Найти маршруты',keywords:['горы'],status:'active'},{title:'Завершённая цель',status:'completed'}]
 );
 assert.deepEqual(rows.map(x=>x.topic),['Найти маршруты горы']);
});

test('background profile discovery remains enabled unless explicitly disabled',()=>{
 const rows=buildProfileInterestRows(
  {interests:['велосипеды'],privacy:{allowProfileLearning:true}},
  [{title:'Найти маршруты',keywords:['горы'],status:'active'}]
 );
 assert.deepEqual(rows.map(x=>x.topic),['Найти маршруты горы','велосипеды']);
});


test('worker privacy opt-out blocks legacy and inferred interests but retains explicit intentions',()=>{
 const legacy=[{id:1,topic:'legacy customer leads',legacy:true}];
 const rows=buildWorkerInterestRows(legacy,{interests:['cycling'],privacy:{allowProfileLearning:false}},[
  {title:'Find local customers',keywords:['tourism'],status:'active'}
 ]);
 assert.deepEqual(rows.map(x=>x.topic),['Find local customers tourism']);
});

test('explicit intentions keep their worker slots ahead of legacy and learned interests',()=>{
 const legacy=Array.from({length:8},(_,i)=>({id:i+1,topic:'legacy topic '+i,legacy:true}));
 const profile={interests:Array.from({length:8},(_,i)=>'profile topic '+i),privacy:{allowProfileLearning:true}};
 const intentions=[{title:'Urgent explicit goal',keywords:['buyers'],status:'active',priority:5}];
 const rows=buildWorkerInterestRows(legacy,profile,intentions);
 assert.equal(rows.length,8);
 assert.equal(rows[0].topic,'Urgent explicit goal buyers');
 assert.ok(rows[0].id.startsWith('intention:'));
});

test('worker retains legacy interests when profile learning has not been disabled',()=>{
 const rows=buildWorkerInterestRows([{id:1,topic:'legacy customer leads',legacy:true}],{privacy:{allowProfileLearning:true}},[]);
 assert.deepEqual(rows.map(row=>row.topic),['legacy customer leads']);
 assert.equal(rows[0].legacy,true);
});
