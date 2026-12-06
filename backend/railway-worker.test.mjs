import test from 'node:test';
import assert from 'node:assert/strict';
import {extractOpportunitySignals} from './opportunity-gap-detector.mjs';
import {overlap,canonicalUrl,isMeaningfulInterest,selectPairCandidates,buildSynergyQuery,buildBridgeExpansionQuery,hasCrossInterestEvidence,summarizeBridgeCandidate,saveCoreObservation,ensureSchema,extractAndPersistKnowledge,buildProfileInterestRows,resolveProfileLocation,buildOpportunitySignalBatch,loadOpportunityContext,persistOpportunityObservations,loadOpportunityKnowledgeGraph,loadOpportunityKnowledgeSignals,mergeOpportunitySignalHistory} from './railway-worker.mjs';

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

test('core observation persists bounded structured evidence needed by later discovery cycles',async()=>{
 let captured=null;
 const client={query:async(sql,params)=>{captured={sql,params};return{rows:[{id:'structured-observation'}]};}};
 await saveCoreObservation(client,{
  url:'https://evidence.test/story',title:'Paid pilot confirms demand',provider:'research',
  domains:['tourism','software'],demandSignals:['unmet_need'],supplySignals:['technology'],
  evidencePolarity:'contradicting',publisherFamily:'media-group',
  paidPilot:true,customerInterview:{participants:9,repeatedProblem:true,problemStatement:'Repeated buyer issue'},
  workingPrototype:{name:'Support API',status:'deployed',verified:true},
  temporal:{weakSignalScore:.8,trendStrength:.7},
  privateUserNote:'must never persist arbitrary fields'
 });
 const metadata=JSON.parse(captured.params[6]);
 assert.deepEqual(metadata.domains,['tourism','software']);
 assert.deepEqual(metadata.demandSignals,['unmet_need']);
 assert.deepEqual(metadata.supplySignals,['technology']);
 assert.equal(metadata.evidencePolarity,'contradicting');
 assert.equal(metadata.publisherFamily,'media-group');
 assert.equal(metadata.customerInterview.participants,9);
 assert.equal(metadata.workingPrototype.status,'deployed');
 assert.equal(metadata.temporal.weakSignalScore,.8);
 assert.equal(metadata.privateUserNote,undefined);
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
 assert.deepEqual(rows.map(x=>x.topic),['велосипеды','фотография','Найти новые маршруты горы походы']);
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

test('worker loads persisted opportunity history, feedback and prior lifecycle state',async()=>{
 const calls=[];
 const repository={
  async listForUser(userId,options){calls.push(['opportunities',userId,options]);return[
   {fingerprint:'fp-a',dimensions:{lifecycle:{state:'developing',momentum:.7}}},
   {fingerprint:'fp-b',dimensions:{}},
   {dimensions:{lifecycle:{state:'stale'}}}
  ];},
  async listFeedback(userId,options){calls.push(['feedback',userId,options]);return[{type:'useful',features:['reason:demand']}];}
 };
 const context=await loadOpportunityContext(repository,'tenant-7');
 assert.deepEqual(calls,[['opportunities','tenant-7',{limit:100}],['feedback','tenant-7',{limit:500}]]);
 assert.equal(context.priorOpportunities.length,3);
 assert.deepEqual(context.feedbackEvents,[{type:'useful',features:['reason:demand']}]);
 assert.deepEqual(context.previousLifecycleStates,{
  'fp-a':{state:'developing',momentum:.7},
  'fp-b':null
 });
});

test('worker opportunity history loader rejects incomplete repository contracts',async()=>{
 await assert.rejects(()=>loadOpportunityContext({},'tenant-7'),/Opportunity repository with history methods is required/);
});


test('opportunity evidence signals carry canonical persisted observation UUIDs',async()=>{
 const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
 const calls=[];
 const client={async query(sql,args){calls.push({sql,args});return{rows:[{id:ids[calls.length-1]}]};}};
 const input=[
  {url:'https://www.example.test/story?utm_source=one',title:'Original',snippet:'First source text'},
  {url:'https://example.test/story',title:'Better',snippet:'Longer source text',relevance:.9},
  {url:'https://example.test/second',title:'Second',snippet:'Second source text'}
 ];
 const persisted=await persistOpportunityObservations(client,input);
 assert.equal(persisted.writes,2,'canonical duplicate URLs are persisted once');
 assert.equal(persisted.errors.length,0);
 assert.equal(persisted.rows[0].observationId,ids[0]);
 assert.equal(persisted.rows[1].observationId,ids[0]);
 assert.equal(persisted.rows[2].observationId,ids[1]);
 const signals=buildOpportunitySignalBatch(persisted.rows);
 assert.equal(signals[0].id,ids[0]);
 assert.equal(signals[0].signalUrl,'https://example.test/story');
 assert.equal(signals[1].id,ids[1]);
});


test('opportunity observation persistence is bounded to selected candidates',async()=>{
 const calls=[];
 const client={async query(sql,args){calls.push(args[0]);return{rows:[{id:'33333333-3333-4333-8333-333333333333'}]};}};
 const input=Array.from({length:4},(_,i)=>({url:'https://example.test/'+i,title:'Candidate '+i,snippet:'Evidence '+i,relevance:4-i}));
 const persisted=await persistOpportunityObservations(client,input,{limit:2});
 assert.equal(persisted.selected,2);
 assert.equal(persisted.writes,2);
 assert.equal(calls.length,2);
 assert.ok(persisted.rows[0].observationId);
 assert.ok(persisted.rows[1].observationId);
 assert.equal(persisted.rows[2].observationId,undefined);
 assert.equal(persisted.rows[3].observationId,undefined);
});


test('opportunity engine loads persisted tenant knowledge graph without requiring paid extraction',async()=>{
 const expected={entities:[{id:'entity-a',evidenceObservationIds:['observation-a']}],relationships:[{id:'edge-a',fromEntityId:'entity-a',toEntityId:'entity-b',evidenceObservationIds:['observation-a'],confidence:.9}],available:true};
 let called=null;
 const repository={listGraph:async(userId,options)=>{called={userId,options};return expected;}};
 const result=await loadOpportunityKnowledgeGraph(repository,'tenant-a');
 assert.deepEqual(result,expected);
 assert.equal(called.userId,'tenant-a');
 assert.deepEqual(called.options,{entityLimit:500,relationshipLimit:1000});
});

test('opportunity graph loader safely degrades when graph repository is unavailable',async()=>{
 assert.deepEqual(await loadOpportunityKnowledgeGraph(null,'tenant-a'),{entities:[],relationships:[],available:false});
 const result=await loadOpportunityKnowledgeGraph({listGraph:async()=>({entities:null,relationships:null,available:false})},'tenant-a');
 assert.deepEqual(result,{entities:[],relationships:[],available:false});
});

test('worker reloads tenant-scoped historical knowledge observations as engine signals',async()=>{
 let called=null;
 const repository={listObservations:async(userId,options)=>{called={userId,options};return[
  {id:'historical-1',kind:'observation',provider:'industry-report',content:{title:'Operators report recurring unmet demand',body:'A repeated operational problem.'},temporal:{publishedAt:'2026-12-01T00:00:00.000Z'},provenance:{url:'https://buyers.example/report'},quality:{score:.8}},
  {id:'historical-2',kind:'observation',provider:'vendor-news',content:{title:'A deployed capability becomes available',body:'A verified solution.'},temporal:{publishedAt:'2026-12-02T00:00:00.000Z'},provenance:{canonicalUrl:'https://builders.example/launch'}},
  {id:'ignored',kind:'entity',name:'Not an observation'}
 ];}};
 const rows=await loadOpportunityKnowledgeSignals(repository,'tenant-42',{limit:80});
 assert.deepEqual(called,{userId:'tenant-42',options:{limit:80}});
 assert.equal(rows.length,2);
 assert.equal(rows[0].id,'historical-1');
 assert.equal(rows[0].title,'Operators report recurring unmet demand');
 assert.equal(rows[0].publisherDomain,'buyers.example');
 assert.equal(rows[1].url,'https://builders.example/launch');
 assert.equal(rows[1].publisherDomain,'builders.example');
 assert.equal(rows[1].knowledgeObservation,true);
});

test('historical knowledge signal loader degrades without a tenant observation repository',async()=>{
 assert.deepEqual(await loadOpportunityKnowledgeSignals(null,'tenant-42'),[]);
 assert.deepEqual(await loadOpportunityKnowledgeSignals({},'tenant-42'),[]);
});


test('opportunity engine signal history merges old observations and deduplicates current IDs',()=>{
 const current=[{id:'same',title:'Current version'},{id:'fresh',title:'Fresh'}];
 const historical=[{id:'same',title:'Historical duplicate'},{id:'older-a',title:'Older A'},{id:'older-b',title:'Older B'}];
 const merged=mergeOpportunitySignalHistory(current,historical);
 assert.deepEqual(merged.map(x=>x.id),['same','fresh','older-a','older-b']);
 assert.equal(merged[0].title,'Current version','current batch wins duplicate IDs');
});

test('opportunity engine signal history deduplicates canonical URLs across UUID and graph IDs',()=>{
 const current=[
  {id:'core-uuid-1',url:'https://example.test/story?utm_source=current',title:'Fresh current publication'},
  {id:'core-uuid-2',url:'https://example.test/new',title:'Another current publication'}
 ];
 const historical=[
  {id:'graph-hash-1',url:'https://www.example.test/story#section',title:'Older graph copy'},
  {id:'graph-hash-2',url:'https://example.test/old',title:'Historical publication'},
  {id:'graph-hash-3',url:'https://example.test/new?utm_campaign=archive',title:'Duplicate of current second'}
 ];
 const merged=mergeOpportunitySignalHistory(current,historical);
 assert.deepEqual(merged.map(x=>x.id),['core-uuid-1','core-uuid-2','graph-hash-2']);
 assert.equal(merged[0].title,'Fresh current publication','current signal wins across different ID systems');
});
