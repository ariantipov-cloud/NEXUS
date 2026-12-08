import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {createNexusRuntime} from './server.mjs';
import {createNexusServer} from './server-app.mjs';
import {createPostgresKnowledgeRepository} from './postgres-knowledge-repository.mjs';
import {normalizeObservation,normalizeEntity,normalizeRelationship} from './information-model.mjs';
import {createPostgresRepositories} from './postgres-repositories.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';
import {exportTenantOpportunityDataset} from './opportunity-dataset-exporter.mjs';
import {createHs256Authenticator,signHs256ForTest} from './auth-hs256.mjs';
import {loadMigrations,planMigrations,assertBackupConfirmed,applyMigrations} from './migrate.mjs';
import {buildTypedKnowledgeGraph,findEvidencePaths} from './knowledge-graph-engine.mjs';

const {Pool}=pg;
const databaseUrl=process.env.NEXUS_TEST_DATABASE_URL;
if(!databaseUrl)throw new Error('NEXUS_TEST_DATABASE_URL is required for integration smoke test');
let parsedDatabaseUrl;
try{parsedDatabaseUrl=new URL(databaseUrl);}catch{throw new Error('NEXUS_TEST_DATABASE_URL must be a valid PostgreSQL URL');}
if(!['127.0.0.1','::1'].includes(parsedDatabaseUrl.hostname)||!parsedDatabaseUrl.port||!/^\/nexus_test_[a-z0-9_]+$/i.test(parsedDatabaseUrl.pathname))throw new Error('Refusing integration smoke test: database must be named nexus_test_* on a loopback host and explicit port');
if(process.env.DATABASE_URL&&process.env.DATABASE_URL!==databaseUrl)throw new Error('Refusing integration smoke test: DATABASE_URL must match NEXUS_TEST_DATABASE_URL');
process.env.DATABASE_URL=databaseUrl;
process.env.PGSSLMODE='disable';
process.env.NEXUS_WORKER_ENABLED='true';
process.env.NEXUS_INTERNAL_TOKEN='nexus-local-fixture-token-only';
process.env.NEXUS_KNOWLEDGE_EXTRACTION_ENABLED='false';
for(const name of ['XAI_API_KEY','XAI_MODEL','XAI_BASE_URL','GROQ_API_KEY','GROQ_MODEL','NEXUS_AI_API_KEY','NEXUS_AI_BASE_URL','NEXUS_AI_MODE','NEXUS_AI_MODEL','NEXUS_AI_PROVIDER_ORDER','NEXUS_AI_OPENAI_INPUT_MICRO_USD_PER_1K_TOKENS','NEXUS_AI_OPENAI_OUTPUT_MICRO_USD_PER_1K_TOKENS','NEXUS_AI_XAI_INPUT_MICRO_USD_PER_1K_TOKENS','NEXUS_AI_XAI_OUTPUT_MICRO_USD_PER_1K_TOKENS','NEXUS_AI_DAILY_BUDGET_MICRO_USD','NEXUS_AI_MONTHLY_BUDGET_MICRO_USD','NEXUS_AUTH_MODE','NEXUS_AUTH_SECRET','NEXUS_AUTH_JWKS_URL','NEXUS_AUTH_ISSUER','NEXUS_AUTH_AUDIENCE','NEXUS_LOGIN_SECRET','NEXUS_OWNER_USER_ID','NEXUS_ADMIN_USER_IDS','NEXUS_KNOWLEDGE_API_KEY','NEXUS_KNOWLEDGE_API_BASE_URL','NEXUS_KNOWLEDGE_MODEL','NEXUS_KNOWLEDGE_EXTRACTION_ENABLED','BRAVE_API_KEY','TAVILY_API_KEY','TAVILY_DEMO_ENABLED','OPENAI_API_KEY','OPENAI_BASE_URL','OPENAI_MODEL','NEXUS_MTPROTO_URL','NEXUS_CONNECT_KEY','NEXUS_RSS_FEEDS','NEXUS_RSS_COMMERCIAL_APPROVED','R2_ACCOUNT_ID','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_BUCKET_NAME','R2_ENDPOINT'])delete process.env[name];
const pool=new Pool({connectionString:databaseUrl});
const client=await pool.connect();
let runtime=null,fixtureServer=null;
try{
 const publicTables=await client.query("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
 assert.equal(publicTables.rows[0].count,0,'Integration smoke requires an empty disposable test database');
 // Migration 002 references these legacy tables; create only minimal fixtures in this empty test database.
 await client.query(`CREATE TABLE nexus_demo_users (id UUID PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE nexus_demo_interests (id BIGSERIAL PRIMARY KEY, user_id UUID NOT NULL REFERENCES nexus_demo_users(id) ON DELETE CASCADE, topic TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE nexus_demo_discoveries (id BIGSERIAL PRIMARY KEY, user_id UUID NOT NULL REFERENCES nexus_demo_users(id) ON DELETE CASCADE, interest_id BIGINT REFERENCES nexus_demo_interests(id) ON DELETE SET NULL, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', snippet TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT 'web', published_at TIMESTAMPTZ, feedback TEXT, discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(user_id,url));`);
 const workerNow=Date.now(),fixtureToken=process.env.NEXUS_INTERNAL_TOKEN;
 const workerFixtures=[
  {url:'https://forum.test/hotel-demand',provider:'travel-forum',publishedAt:new Date(workerNow-3*86400000).toISOString(),title:'Small hotels need affordable multilingual guest support automation',snippet:'Demand for automated hotel guest support is rising.'},
  {url:'https://dev.test/hotel-api',provider:'developer-news',publishedAt:new Date(workerNow-2*86400000).toISOString(),title:'New API enables multilingual hotel support automation',snippet:'A low-cost platform supports guest service teams.'},
  {url:'https://wire.test/hospitality-tools',provider:'hospitality-wire',publishedAt:new Date(workerNow-1*86400000).toISOString(),title:'Hotels report growing demand for automated multilingual guest services',snippet:'Teams need affordable tools for guest communication.'},
  {url:'https://archive.test/hotel-support-history',provider:'archive-news',publishedAt:new Date(workerNow-240*86400000).toISOString(),title:'Hotel guest support automation review',snippet:'Hotels evaluate guest support automation systems.'}
 ];
 const duplicateFixture={url:'https://www.forum.test/hotel-demand?utm_source=mirror#story',provider:'mirror-feed',publishedAt:workerFixtures[0].publishedAt,title:workerFixtures[0].title,snippet:workerFixtures[0].snippet+' Duplicate feed copy.'};
 const invalidFixture={url:'javascript:alert(1)',provider:'unsafe-fixture',title:'Invalid source URL',snippet:'Must not enter the observations table.'};
 const irrelevantFixture={url:'https://irrelevant.test/sourdough',provider:'fixture-news',title:'A sourdough bread recipe',snippet:'Mix flour and water and leave the dough overnight.'};
 const fixtureQueries=[];
 fixtureServer=createServer((request,response)=>{
  const address=request.socket.remoteAddress;
  if(!['127.0.0.1','::ffff:127.0.0.1'].includes(address)){response.writeHead(403);response.end();return;}
  if(request.headers['x-nexus-internal-token']!==fixtureToken){response.writeHead(401,{'content-type':'application/json'});response.end('{"error":"unauthorized"}');return;}
  const url=new URL(request.url??'/',`http://${request.headers.host??'127.0.0.1'}`);
  if(request.method!=='GET'||url.pathname!=='/api/search'){response.writeHead(404);response.end();return;}
  const query=url.searchParams.get('q')??'';fixtureQueries.push(query);
  response.setHeader('content-type','application/json; charset=utf-8');
  if(/partial error/i.test(query)){response.writeHead(503);response.end('{"error":"fixture partial outage"}');return;}
  const results=/quantum ceramic/i.test(query)?[]:[...workerFixtures,duplicateFixture,invalidFixture,irrelevantFixture];
  response.writeHead(200);response.end(JSON.stringify({query,results}));
 });
 const fixtureAddress=await new Promise((resolve,reject)=>{fixtureServer.once('error',reject);fixtureServer.listen(0,'127.0.0.1',()=>resolve(fixtureServer.address()));});
 process.env.NEXUS_SEARCH_API_URL=`http://127.0.0.1:${fixtureAddress.port}`;
 const workerModule=await import('./railway-worker.mjs?product-core-fixture-first-run');
 const migrations=await loadMigrations();
 assert.equal(migrations.length,14,'all fourteen migrations must be present');
 const migrationPlan=await planMigrations(client,migrations);
 assertBackupConfirmed(migrationPlan,true);
 const migrationResult=await applyMigrations(client,migrations);
 assert.equal(migrationResult.applied.length,migrations.length,'all migrations must apply to the disposable test database');
 const migratedPlan=await planMigrations(client,migrations);
 assert.ok(migratedPlan.every(item=>item.status==='applied'),'all migration checksums must be recorded');
 await workerModule.ensureSchema(client);
 const workerSchema=await client.query("SELECT to_regclass('nexus_observations') AS table_name");
 assert.ok(workerSchema.rows[0]?.table_name,'Worker must use the migrated shared observation table');

 const authSecret='nexus-local-integration-auth-secret-0123456789';
 const issuer='https://nexus.test',audience='nexus-product-core-test',nowSeconds=Math.floor(Date.now()/1000);
 const authenticate=createHs256Authenticator({secret:authSecret,issuer,audience});
 const nexus=createNexusServer({db:pool,authenticate,rateLimit:async()=>true,sources:{listPublicStatus:async()=>[]}});
 const tokens=new Map(['ci-worker-user','ci-worker-other','ci-empty-user','ci-error-user','ci-intention-only-user'].map(userId=>[userId,signHs256ForTest({sub:userId,iss:issuer,aud:audience,iat:nowSeconds,exp:nowSeconds+3600},authSecret)]));
 const apiRequest=(userId,path,method='GET',body)=>nexus.handle(new Request('https://nexus.test'+path,{method,headers:{...(tokens.has(userId)?{authorization:'Bearer '+tokens.get(userId)}:{}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}));
 const intentionSpecs=[
  ['ci-worker-user','hotel guest support automation',['multilingual service']],
  ['ci-worker-other','hotel guest support automation',['multilingual service']],
  ['ci-empty-user','quantum ceramic research',['deep space']],
  ['ci-error-user','partial error source probe',['partial error']]
 ];
 const intentionIds=new Map();
 for(const [userId,title,keywords] of intentionSpecs){
  const profile=await apiRequest(userId,'/api/v1/me/profile','PUT',{language:'en',timezone:'UTC',interests:[],exclusions:[],preferredSources:[],privacy:{allowProfileLearning:true,useLocation:false}});
  assert.equal(profile.status,200,'each test tenant profile must be persisted');
  const created=await apiRequest(userId,'/api/v1/me/intentions','POST',{title,keywords,priority:5});
  assert.equal(created.status,201,'each test tenant intention must be persisted');
  intentionIds.set(userId,(await created.json()).id);
 }
 const intentionOnly=await apiRequest('ci-intention-only-user','/api/v1/me/intentions','POST',{title:'hotel guest support automation standalone account',priority:5});
 assert.equal(intentionOnly.status,201,'an authenticated user must be able to create an intention before saving a profile');
 const intentionOnlyProfile=await pool.query('SELECT user_id FROM nexus_user_profiles WHERE user_id=$1',['ci-intention-only-user']);
 assert.equal(intentionOnlyProfile.rowCount,0,'the Worker scenario must cover a real intention-only user without a profile row');
 const paused=await apiRequest('ci-worker-user','/api/v1/me/intentions','POST',{title:'paused test query must never run',status:'active'});
 assert.equal(paused.status,201);
 const disabled=await apiRequest('ci-worker-user','/api/v1/me/intentions/'+(await paused.json()).id,'PATCH',{status:'paused'});
 assert.equal(disabled.status,200,'the owner must be able to disable an active intention');
 assert.equal((await disabled.json()).status,'paused');
 const emptyTitle=await apiRequest('ci-worker-user','/api/v1/me/intentions','POST',{title:'   '});
 assert.equal(emptyTitle.status,400,'empty intention title must be rejected');
 const ownIntentions=await apiRequest('ci-worker-user','/api/v1/me/intentions');
 const ownIntentionsBody=await ownIntentions.json();
 assert.equal(ownIntentions.status,200);assert.equal(ownIntentionsBody.items.length,2);
 assert.ok(ownIntentionsBody.items.some(item=>item.id===intentionIds.get('ci-worker-user')));
 assert.ok(ownIntentionsBody.items.every(item=>item.userId==='ci-worker-user'));
 const expiredCreate=await apiRequest('ci-worker-user','/api/v1/me/intentions','POST',{title:'expired test query must never run',expiresAt:new Date(Date.now()-86400000).toISOString()});
 assert.equal(expiredCreate.status,201);
 const expiredIntentId=(await expiredCreate.json()).id;
 const intentionsWithExpired=await apiRequest('ci-worker-user','/api/v1/me/intentions');
 assert.equal((await intentionsWithExpired.json()).items.find(item=>item.id===expiredIntentId).status,'expired','the intention list must surface an elapsed expiry');
 const contextWithExpired=await apiRequest('ci-worker-user','/api/v1/me/context');
 assert.ok(!(await contextWithExpired.json()).activeIntentions.some(item=>item.title==='expired test query must never run'),'expired intentions must not enter active discovery context');
 const editedIntention=await apiRequest('ci-worker-user','/api/v1/me/intentions/'+intentionIds.get('ci-worker-user'),'PATCH',{description:'Updated hotel support scope',keywords:['multilingual service','hotel automation'],priority:4});
 assert.equal(editedIntention.status,200,'the owner must be able to edit an existing persisted intention');
 const editedIntentionRow=await pool.query('SELECT description,keywords,priority FROM nexus_intentions WHERE user_id=$1 AND id=$2',['ci-worker-user',intentionIds.get('ci-worker-user')]);
 assert.equal(editedIntentionRow.rows[0].description,'Updated hotel support scope');
 assert.deepEqual(editedIntentionRow.rows[0].keywords,['multilingual service','hotel automation']);
 assert.equal(editedIntentionRow.rows[0].priority,4);
 const crossTenantUpdate=await apiRequest('ci-worker-user','/api/v1/me/intentions/'+intentionIds.get('ci-worker-other'),'PATCH',{title:'cross tenant edit'});
 assert.equal(crossTenantUpdate.status,404,'an authenticated tenant must not update another tenant intention');
 for(const [offset,userId] of ['ci-worker-user','ci-worker-other','ci-empty-user','ci-error-user'].entries())await pool.query('UPDATE nexus_user_profiles SET updated_at=$1 WHERE user_id=$2',[new Date(Date.now()+((4-offset)*1000)),userId]);

 await workerModule.run();
 const firstRun=await pool.query('SELECT id,status,details FROM nexus_worker_runs ORDER BY id DESC LIMIT 1');
 assert.equal(firstRun.rows[0]?.status,'partial','Worker must record the injected source error as a partial run');
 assert.equal(firstRun.rows[0]?.details?.errors?.length,1,'partial source failure must be persisted in Worker run details');
 assert.ok(fixtureQueries.some(query=>query.includes('hotel guest support automation')),'Worker must search active user intentions');
 assert.ok(fixtureQueries.some(query=>query.includes('quantum ceramic research')),'Worker must attempt the no-result intention');
 assert.ok(fixtureQueries.some(query=>query.includes('partial error source probe')),'Worker must attempt the failing fixture source');
 assert.ok(fixtureQueries.some(query=>query.includes('standalone account')),'Worker must process active intentions for users without a saved profile');
 assert.ok(fixtureQueries.every(query=>!query.includes('paused test query')),'paused intentions must not reach search');
 assert.ok(fixtureQueries.every(query=>!query.includes('expired test query')),'expired active-status intentions must not reach search');
 const afterFirstRun=await pool.query('SELECT count(*)::int AS count FROM nexus_observations');
 assert.equal(afterFirstRun.rows[0].count,4,'Worker must persist four distinct valid matching URLs; duplicate, invalid, unrelated and empty results are excluded');
 const invalidOrIrrelevant=await pool.query("SELECT count(*)::int AS count FROM nexus_observations WHERE canonical_url LIKE 'javascript:%' OR canonical_url LIKE '%irrelevant.test%' OR canonical_url LIKE '%sourdough%'");
 assert.equal(invalidOrIrrelevant.rows[0].count,0,'invalid and irrelevant sources must not be persisted');
 const normalizedUrl=await pool.query("SELECT count(*)::int AS count FROM nexus_observations WHERE canonical_url='https://forum.test/hotel-demand'");
 assert.equal(normalizedUrl.rows[0].count,1,'tracking parameters, fragments, and www aliases must deduplicate');
 const staleRow=await pool.query("SELECT published_at FROM nexus_observations WHERE canonical_url='https://archive.test/hotel-support-history'");
 assert.equal(new Date(staleRow.rows[0].published_at).toISOString(),workerFixtures[3].publishedAt,'Worker must preserve the source timestamp');

 const secondWorkerModule=await import('./railway-worker.mjs?product-core-fixture-repeat-run');
 await secondWorkerModule.run();
 const workerRuns=await pool.query('SELECT id,status,details FROM nexus_worker_runs ORDER BY id');
 assert.equal(workerRuns.rows.length,2,'both Worker runs must be checkpointed');
 assert.ok(workerRuns.rows.every(row=>row.status==='partial'&&row.details?.errors?.length===1),'each run must preserve its partial failure state');
 const afterSecondRun=await pool.query('SELECT count(*)::int AS count FROM nexus_observations');
 assert.equal(afterSecondRun.rows[0].count,afterFirstRun.rows[0].count,'reprocessing identical fixtures must not duplicate observations');
 const opportunityRows=await pool.query('SELECT user_id,count(*)::int AS count,count(DISTINCT fingerprint)::int AS fingerprints FROM nexus_opportunities WHERE user_id=ANY($1::text[]) GROUP BY user_id',[['ci-worker-user','ci-worker-other']]);
 assert.ok(opportunityRows.rows.every(row=>row.count===row.fingerprints),'repeated Worker runs must upsert opportunity fingerprints without duplicates');

 const workerSignals=await createPostgresRepositories(pool).observations.listRecent({limit:50});
 const workerOpportunities=await createOpportunityEngine().discover({signals:workerSignals.filter(x=>workerFixtures.some(f=>f.url===x.url)),profile:{privacy:{allowProfileLearning:true}},now:workerNow});
 assert.ok(workerOpportunities.items.some(x=>x.kind==='temporal_constellation'),'Worker evidence must reach the opportunity engine');
 assert.ok(workerOpportunities.items.some(x=>x.evidence.length>=3),'Opportunity must retain multi-source evidence');
 const repositories=createPostgresRepositories(pool),discovery=nexus.discovery;
 const feed=await discovery.discover('ci-worker-user',{limit:50,opportunityLimit:20});
 assert.ok(feed.items.length>0,'Authenticated discovery must expose Worker observations');
 assert.ok(feed.items.every(item=>item.match?.explanations?.some(reason=>reason.code==='active_intention')),'personalized feed results must explain the matching active intention');
 assert.ok(feed.items.every(item=>item.evidence?.some(evidence=>/^https:\/\//.test(evidence.url??''))),'feed evidence must retain working HTTPS source URLs');
 const emptyTenantFeed=await discovery.discover('ci-empty-user',{limit:50,opportunityLimit:20});
 const errorTenantFeed=await discovery.discover('ci-error-user',{limit:50,opportunityLimit:20});
 assert.equal(emptyTenantFeed.items.length,0,'a tenant with no search results must receive an empty feed');
 assert.equal(errorTenantFeed.items.length,0,'a tenant whose source failed must receive an empty feed');
 const intentionOnlyFeed=await discovery.discover('ci-intention-only-user',{limit:50,opportunityLimit:20});
 assert.ok(intentionOnlyFeed.items.length>0,'a user who only created an intention must receive the Worker finding without a profile row');
 const feedApiA=await apiRequest('ci-worker-user','/api/v1/discover?limit=50&opportunityLimit=20');
 const feedApiB=await apiRequest('ci-worker-other','/api/v1/discover?limit=50&opportunityLimit=20');
 const feedApiAItems=(await feedApiA.json()).items,feedApiBItems=(await feedApiB.json()).items;
 assert.equal(feedApiA.status,200);assert.equal(feedApiB.status,200);
 assert.ok(feedApiAItems.length>0&&feedApiBItems.length>0,'the API must return tenant-specific persisted discovery feeds');
 const feedTarget=feedApiAItems.find(item=>item.evidence?.some(evidence=>evidence.url==='https://forum.test/hotel-demand'));
 assert.ok(feedTarget,'the feed must include the worker-normalized fixture discovery');
 assert.ok(feedTarget.score>0&&feedTarget.dimensions?.confidence>0,'rank and confidence must be persisted in API feed output');
 assert.ok(feedTarget.match.explanations.some(reason=>reason.code==='active_intention'));
 const suppressionResponse=await apiRequest('ci-worker-user','/api/v1/discover/'+feedTarget.id+'/feedback','POST',{type:'already_seen'});
 assert.equal(suppressionResponse.status,201,'feedback must persist against an owned candidate');
 const suppressedFeed=await (await apiRequest('ci-worker-user','/api/v1/discover?limit=50&opportunityLimit=20')).json();
 const unaffectedTenantFeed=await (await apiRequest('ci-worker-other','/api/v1/discover?limit=50&opportunityLimit=20')).json();
 assert.ok(suppressedFeed.diagnostics.suppressedCount>=1,'already-known feedback must suppress the finding for its owner');
 assert.ok(unaffectedTenantFeed.items.some(item=>item.id===feedTarget.id),'tenant A feedback must not hide tenant B findings');
 await apiRequest('ci-worker-user','/api/v1/discover/'+feedTarget.id+'/feedback','POST',{type:'useful'});
 const restoredFeed=await (await apiRequest('ci-worker-user','/api/v1/discover?limit=50&opportunityLimit=20')).json();
 assert.ok(restoredFeed.items.some(item=>item.id===feedTarget.id),'later positive feedback must restore the finding');
 const storedFeedback=await pool.query('SELECT user_id,feedback_type FROM nexus_feedback WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 2',['ci-worker-user']);
 assert.deepEqual(storedFeedback.rows.map(row=>row.feedback_type),['useful','already_seen']);
 assert.ok(storedFeedback.rows.every(row=>row.user_id==='ci-worker-user'),'feedback rows must remain tenant-scoped');
 const savedOpportunity=feed.opportunities.find(x=>x.evidence.length>=3);
 assert.ok(savedOpportunity,'DiscoveryService must promote Worker observations into a multi-source opportunity');
 const persistedDetail=await repositories.opportunities.getForUser('ci-worker-user',savedOpportunity.id);
 assert.ok(persistedDetail,'Opportunity detail must hydrate from PostgreSQL for its owner');
 assert.ok(persistedDetail.rankBreakdown,'Commercial ranking breakdown must survive persistence');
 assert.ok(persistedDetail.thesis?.oneLine,'Commercial thesis must survive persistence');
 assert.ok(Array.isArray(persistedDetail.explanations)&&persistedDetail.explanations.length>0,'Explanation trail must survive persistence');
 assert.equal(await repositories.opportunities.getForUser('different-tenant',savedOpportunity.id),null,'Cross-tenant opportunity lookup must be indistinguishable from not found');
 const detailResponse=await apiRequest('ci-worker-user','/api/v1/opportunities/'+savedOpportunity.id);
 assert.equal(detailResponse.status,200,'Authenticated opportunity detail endpoint must return persisted opportunity');
 const detailBody=await detailResponse.json();
 assert.equal(detailBody.rankBreakdown.version,'commercial-ranking-v1');
 assert.equal(detailBody.thesis.oneLine,persistedDetail.thesis.oneLine);
 const hiddenResponse=await apiRequest('ci-worker-other','/api/v1/opportunities/'+savedOpportunity.id);
 assert.equal(hiddenResponse.status,404,'API must not disclose whether another tenant owns an opportunity');
 const evidenceLinks=await pool.query('SELECT observation_id FROM nexus_opportunity_evidence WHERE user_id=$1 AND opportunity_id=$2',[ 'ci-worker-user',savedOpportunity.id ]);
 assert.ok(evidenceLinks.rows.length>0,'Persisted opportunities must have normalized links to source observations');
 assert.ok(evidenceLinks.rows.every(row=>workerSignals.some(signal=>signal.id===row.observation_id)),'Every normalized evidence link must resolve to a worker observation');
 const opportunityFeedbackResponse=await apiRequest('ci-worker-user','/api/v1/opportunities/'+savedOpportunity.id+'/feedback','POST',{type:'useful'});
 assert.equal(opportunityFeedbackResponse.status,201,'Opportunity feedback must be persisted through the authenticated API');


 const knowledge=createPostgresKnowledgeRepository(pool);
 const observation=normalizeObservation({provider:'ci',url:'https://example.test/graph-evidence',title:'Acme funds Quantum Research Lab',body:'Acme funds Quantum Research Lab to develop advanced materials.'});
 const acme=normalizeEntity({type:'company',name:'Acme'}),lab=normalizeEntity({type:'organization',name:'Quantum Research Lab'});
 const relation=normalizeRelationship({fromEntityId:acme.id,toEntityId:lab.id,type:'funded',evidenceObservationIds:[observation.id],confidence:.91,extractedBy:'integration-smoke',direction:'undirected',validFrom:'2026-12-01T00:00:00Z',validTo:'2026-12-31T00:00:00Z',sourceDomains:['example.test'],claimStatus:'attributed_claim'});
 await knowledge.persistGraph('ci-knowledge-user',{observations:[observation],entities:[{...acme,evidenceObservationIds:[observation.id]},{...lab,evidenceObservationIds:[observation.id]}],relationships:[relation]});
 const legacy=await pool.query('SELECT id FROM nexus_observations WHERE canonical_url=$1',[observation.provenance.canonicalUrl]);
 const graph=await knowledge.listGraph('ci-knowledge-user');
 assert.equal(graph.entities.length,2);
 assert.ok(graph.entities.every(entity=>entity.evidenceObservationIds.includes(legacy.rows[0].id)));
 assert.equal(graph.relationships.length,1);assert.equal(graph.relationships[0].direction,'undirected');assert.equal(graph.relationships[0].claimStatus,'attributed_claim');assert.deepEqual(graph.relationships[0].sourceDomains,['example.test']);
 const composedGraph=buildTypedKnowledgeGraph({observations:[observation],entities:graph.entities.map(entity=>({...entity,evidenceObservationIds:entity.knowledgeEvidenceObservationIds})),relationships:graph.relationships,observationEntityLinks:graph.entities.flatMap(entity=>entity.knowledgeEvidenceObservationIds.map(observationId=>({observationId,entityId:entity.id,sourceDomains:['example.test']})))});
 const graphPaths=findEvidencePaths(composedGraph,{from:{kind:'observation',id:observation.id},to:{kind:'entity',id:lab.id},maxDepth:2});
 assert.ok(graphPaths.length>0,'Persisted PostgreSQL graph must compose into evidence-backed multi-hop paths');
 assert.ok(graphPaths[0].edges.every(edge=>edge.evidenceObservationIds.length>0));
 const exportDir=await mkdtemp(join(tmpdir(),'nexus-eval-'));
 const exportPath=join(exportDir,'tenant-dataset.json');
 try{
  const exported=await exportTenantOpportunityDataset({databaseUrl,userId:'ci-knowledge-user',outputPath:exportPath,limit:100});
  assert.equal(exported.readOnly,true);
  assert.ok(exported.signalCount>=1,'Tenant export must include persisted observations');
  assert.ok(exported.entityCount>=2,'Tenant export must include persisted entities');
  assert.ok(exported.relationshipCount>=1,'Tenant export must include persisted relationships');
  const dataset=JSON.parse(await readFile(exportPath,'utf8'));
  assert.ok(dataset.signals.some(signal=>signal.id===observation.id));
  assert.ok(dataset.knowledgeGraph.relationships.some(edge=>edge.evidenceObservationIds.includes(observation.id)));
 }finally{await rm(exportDir,{recursive:true,force:true});}
 const opportunityRepo=createPostgresRepositories(pool).opportunities;
 const stored=await opportunityRepo.upsert('ci-opportunity-user',{fingerprint:'smoke-opportunity',title:'Smoke opportunity',status:'validated',score:.72,confidence:.8,risk:.2,kind:'market_gap',subtype:'demand_gap',dimensions:{demand:.8},hypothesis:{statement:'Test only'},evidence:[{id:legacy.rows[0].id}],domains:['tourism'],nextActions:['Interview customers']});
 assert.ok(stored.id);
 const feedbackRow=await opportunityRepo.recordFeedback('ci-opportunity-user',stored.id,{type:'useful',features:['market_gap'],note:'integration'});
 assert.ok(feedbackRow.id);
 assert.equal((await opportunityRepo.listFeedback('ci-opportunity-user')).length,1);
 await new Promise(resolve=>fixtureServer.close(resolve));fixtureServer=null;
}finally{if(fixtureServer)await new Promise(resolve=>fixtureServer.close(resolve));client.release();await pool.end();}

const env={
 DATABASE_URL:databaseUrl,
 PGSSLMODE:'disable',
 NEXUS_INTERNAL_TOKEN:'ci-internal-token-'.repeat(4),
 NEXUS_AUTH_MODE:'hs256',
 NEXUS_AUTH_SECRET:'ci-only-secret-that-is-long-enough-for-hmac-sha256-0123456789',
 NEXUS_AUTH_ISSUER:'https://nexus-ci.invalid',
 NEXUS_AUTH_AUDIENCE:'nexus-ci',
 NEXUS_LOGIN_SECRET:'ci-only-owner-login-secret-0123456789',
 NEXUS_ADMIN_USER_IDS:'ci-admin-user'
};
for(const name of ['XAI_API_KEY','GROQ_API_KEY','NEXUS_KNOWLEDGE_API_KEY','BRAVE_API_KEY','TAVILY_API_KEY','OPENAI_API_KEY','NEXUS_AI_API_KEY','R2_ACCOUNT_ID','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_BUCKET_NAME','R2_ENDPOINT','NEXUS_MTPROTO_URL','NEXUS_CONNECT_KEY'])delete env[name];
const fetchImpl=async(url,options={})=>{
 const target=new URL(String(url));
 if(target.hostname!=='api.gdeltproject.org')throw new Error('Unexpected outbound request in smoke test: '+target.hostname);
 return new Response(JSON.stringify({articles:[{
  title:'Cycling club community event',
  url:'https://example.test/cycling-club-event',
  seendate:'20261205100000',
  domain:'example.test'
 }]}),{status:200,headers:{'content-type':'application/json'}});
};
runtime=await createNexusRuntime({env,fetchImpl,logger:{error(){},warn(){}}});
const address=await new Promise((resolve,reject)=>{
 runtime.server.once('error',reject);
 runtime.server.listen(0,'127.0.0.1',()=>resolve(runtime.server.address()));
});
const base='http://127.0.0.1:'+address.port;
try{
 const health=await fetch(base+'/health');
 assert.equal(health.status,200);
 const unauthorized=await fetch(base+'/api/search?q=cycling%20club');
 assert.equal(unauthorized.status,401);
 const login=await fetch(base+'/api/v1/auth/session',{method:'POST',headers:{'content-type':'application/json','x-nexus-client-ip':'203.0.113.10'},body:JSON.stringify({secret:env.NEXUS_LOGIN_SECRET})});
 assert.equal(login.status,200,'configured owner secret must issue a session through the real HTTP API');
 const ownerSession=await login.json();assert.equal(ownerSession.tokenType,'Bearer');assert.ok(ownerSession.expiresAt>Date.now()/1000);
 const ownerContext=await fetch(base+'/api/v1/me/context',{headers:{authorization:'Bearer '+ownerSession.accessToken}});
 assert.equal(ownerContext.status,200,'the issued session must pass the existing HS256 authenticator');
 const sessionLimiter=await runtime.db.query("SELECT user_key FROM nexus_rate_limits WHERE bucket_key=$1 ORDER BY window_started_at DESC LIMIT 1",['session-login:POST:/api/v1/auth/session']);
 assert.equal(sessionLimiter.rows[0]?.user_key,'127.0.0.1','login rate limit must use the socket peer, not a client-supplied header');
 const response=await fetch(base+'/api/search?q=cycling%20club',{headers:{'x-nexus-internal-token':env.NEXUS_INTERNAL_TOKEN}});
 assert.equal(response.status,200);
 const body=await response.json();
 assert.ok(body.results.some(x=>x.url==='https://example.test/cycling-club-event'));
 const apiHealth=await fetch(base+'/api/v1/health');
 assert.equal(apiHealth.status,401,'versioned API must reject anonymous callers');
 console.log('NEXUS PostgreSQL integration smoke passed: migrations, repeated Worker runs, fixture Search API, tenant-scoped intent/feed/feedback, opportunity persistence, knowledge evidence, and HTTP API auth guard');
}finally{
 await new Promise(resolve=>runtime.server.close(resolve));
 await runtime.db.end();
}
