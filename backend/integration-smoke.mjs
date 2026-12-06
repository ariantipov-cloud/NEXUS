import assert from 'node:assert/strict';
import {readdir,readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {createNexusRuntime} from './server.mjs';
import {createPostgresKnowledgeRepository} from './postgres-knowledge-repository.mjs';
import {normalizeObservation,normalizeEntity,normalizeRelationship} from './information-model.mjs';
import {createPostgresRepositories} from './postgres-repositories.mjs';
import {saveCoreObservation,ensureSchema} from './railway-worker.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';
import {validateOpportunity} from './opportunity-validation.mjs';
import {exportTenantOpportunityDataset} from './opportunity-dataset-exporter.mjs';
import {createDiscoveryService} from './discovery-service.mjs';
import {createApiV1Handler} from './api-v1-handler.mjs';
import {createProfile} from './profile-model.mjs';
import {buildTypedKnowledgeGraph,findEvidencePaths} from './knowledge-graph-engine.mjs';

const {Pool}=pg;
const databaseUrl=process.env.DATABASE_URL;
if(!databaseUrl)throw new Error('DATABASE_URL is required for integration smoke test');
const pool=new Pool({connectionString:databaseUrl});
const client=await pool.connect();
let runtime=null;
try{
 // The worker migration extends the legacy demo tables already present in production.
 await client.query(`CREATE TABLE nexus_demo_users (id UUID PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE nexus_demo_interests (id BIGSERIAL PRIMARY KEY, user_id UUID NOT NULL REFERENCES nexus_demo_users(id) ON DELETE CASCADE, topic TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE nexus_demo_discoveries (id BIGSERIAL PRIMARY KEY, user_id UUID NOT NULL REFERENCES nexus_demo_users(id) ON DELETE CASCADE, interest_id BIGINT REFERENCES nexus_demo_interests(id) ON DELETE SET NULL, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', snippet TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT 'web', published_at TIMESTAMPTZ, feedback TEXT, discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(user_id,url));`);
 // Prove a fresh legacy worker database can bootstrap the shared evidence store.
 await ensureSchema(client);
 const workerSchema=await client.query("SELECT to_regclass('nexus_observations') AS table_name");
 assert.ok(workerSchema.rows[0]?.table_name,'Worker must create the shared observation table before ingestion');
 const migrations=(await readdir(new URL('./migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort();
 assert.equal(migrations.length,11,'all eleven migrations must be present');
 for(const file of migrations)await client.query(await readFile(new URL('./migrations/'+file,import.meta.url),'utf8'));
 const workerNow=Date.now();
 const workerFixtures=[
  {url:'https://forum.test/hotel-demand',provider:'travel-forum',publishedAt:new Date(workerNow-3*86400000).toISOString(),title:'Small hotels need affordable multilingual guest support automation',snippet:'Demand for automated hotel guest support is rising.'},
  {url:'https://dev.test/hotel-api',provider:'developer-news',publishedAt:new Date(workerNow-2*86400000).toISOString(),title:'New API enables multilingual hotel support automation',snippet:'A low-cost platform supports guest service teams.'},
  {url:'https://wire.test/hospitality-tools',provider:'hospitality-wire',publishedAt:new Date(workerNow-1*86400000).toISOString(),title:'Hotels report growing demand for automated multilingual guest services',snippet:'Teams need affordable tools for guest communication.'}
 ];
 for(const item of workerFixtures)await saveCoreObservation(client,item);
 const workerSignals=await createPostgresRepositories(pool).observations.listRecent({limit:50});
 const workerOpportunities=await createOpportunityEngine().discover({signals:workerSignals.filter(x=>workerFixtures.some(f=>f.url===x.url)),profile:{privacy:{allowProfileLearning:true}},now:workerNow});
 assert.ok(workerOpportunities.items.some(x=>x.kind==='temporal_constellation'),'Worker evidence must reach the opportunity engine');
 assert.ok(workerOpportunities.items.some(x=>x.evidence.length>=3),'Opportunity must retain multi-source evidence');
 const repositories=createPostgresRepositories(pool);
 await repositories.profiles.upsert('ci-worker-user',createProfile({userId:'ci-worker-user',language:'en',interests:['hotel'],privacy:{allowProfileLearning:true}}));
 const discovery=createDiscoveryService(repositories);
 const feed=await discovery.discover('ci-worker-user',{limit:50,opportunityLimit:20});
 assert.ok(feed.items.length>0,'Authenticated discovery must expose Worker observations');
 const savedOpportunity=feed.opportunities.find(x=>x.evidence.length>=3);
 assert.ok(savedOpportunity,'DiscoveryService must promote Worker observations into a multi-source opportunity');
 const persistedDetail=await repositories.opportunities.getForUser('ci-worker-user',savedOpportunity.id);
 assert.ok(persistedDetail,'Opportunity detail must hydrate from PostgreSQL for its owner');
 assert.ok(persistedDetail.rankBreakdown,'Commercial ranking breakdown must survive persistence');
 assert.ok(persistedDetail.thesis?.oneLine,'Commercial thesis must survive persistence');
 assert.ok(Array.isArray(persistedDetail.explanations)&&persistedDetail.explanations.length>0,'Explanation trail must survive persistence');
 assert.equal(await repositories.opportunities.getForUser('different-tenant',savedOpportunity.id),null,'Cross-tenant opportunity lookup must be indistinguishable from not found');
 const opportunityApi=createApiV1Handler({authenticate:async()=>({id:'ci-worker-user'}),discovery,sources:{listPublicStatus:async()=>[]}});
 const detailResponse=await opportunityApi(new Request('https://nexus.test/api/v1/opportunities/'+savedOpportunity.id));
 assert.equal(detailResponse.status,200,'Authenticated opportunity detail endpoint must return persisted opportunity');
 const detailBody=await detailResponse.json();
 assert.equal(detailBody.rankBreakdown.version,'commercial-ranking-v1');
 assert.equal(detailBody.thesis.oneLine,persistedDetail.thesis.oneLine);
 const crossTenantApi=createApiV1Handler({authenticate:async()=>({id:'different-tenant'}),discovery,sources:{listPublicStatus:async()=>[]}});
 const hiddenResponse=await crossTenantApi(new Request('https://nexus.test/api/v1/opportunities/'+savedOpportunity.id));
 assert.equal(hiddenResponse.status,404,'API must not disclose whether another tenant owns an opportunity');
 const evidenceLinks=await pool.query('SELECT observation_id FROM nexus_opportunity_evidence WHERE user_id=$1 AND opportunity_id=$2',[ 'ci-worker-user',savedOpportunity.id ]);
 assert.ok(evidenceLinks.rows.length>0,'Persisted opportunities must have normalized links to source observations');
 assert.ok(evidenceLinks.rows.every(row=>workerSignals.some(signal=>signal.id===row.observation_id)),'Every normalized evidence link must resolve to a worker observation');
 const opportunityFeedback=await discovery.recordOpportunityFeedback('ci-worker-user',{opportunityId:savedOpportunity.id,type:'useful'});
 assert.ok(opportunityFeedback.id,'Opportunity feedback must be persisted for the authenticated user');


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

 // Exercise contradiction handling, normalized evidence polarity, durable lifecycle history,
 // and feedback retrieval against a real PostgreSQL instance.
 const evidenceRows=[
  {url:'https://ci.test/buyer-proof',provider:'buyer-report',title:'Customer signed a paid pilot for multilingual support',snippet:'Repeated buyer interviews confirm the problem.',paidPilot:true,customerInterview:{participants:8,repeatedProblem:true},publisherDomain:'buyer-proof.example'},
  {url:'https://ci.test/vendor-proof',provider:'vendor-report',title:'A deployed multilingual support prototype is operating',snippet:'The working service is deployed for customers.',workingPrototype:{name:'Support prototype',status:'deployed'},publisherDomain:'vendor-proof.example'},
  {url:'https://ci.test/contradiction-a',provider:'independent-review-a',title:'The product failed and was discontinued',snippet:'Independent review reports failure.',evidencePolarity:'contradicting',publisherDomain:'review-a.example'},
  {url:'https://ci.test/contradiction-b',provider:'independent-review-b',title:'No demand and the service was closed',snippet:'Independent report confirms the service closed.',evidencePolarity:'contradicting',publisherDomain:'review-b.example'}
 ];
 const evidenceIds=[];
 for(const row of evidenceRows)evidenceIds.push(await saveCoreObservation(client,row));
 const validationSignals=(await createPostgresRepositories(pool).observations.listRecent({limit:100})).filter(row=>evidenceIds.includes(row.id));
 assert.equal(validationSignals.length,evidenceRows.length,'Structured evidence must be rehydrated from PostgreSQL');
 assert.ok(validationSignals.some(row=>row.evidencePolarity==='contradicting'));
 assert.ok(validationSignals.some(row=>row.workingPrototype?.status==='deployed'));
 assert.ok(validationSignals.some(row=>row.customerInterview?.repeatedProblem===true));
 const contradictionCandidate={kind:'cross_domain',subtype:'multi_source_intersection',signalIds:evidenceIds,domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],hasDemand:true,hasSupply:true,structured:true,compatibility:.9,evidence:[]};
 const contradicted=validateOpportunity(contradictionCandidate,{signals:validationSignals,now:Date.now()});
 assert.equal(contradicted.status,'invalidated','Two independent contradictions must invalidate the hypothesis');
 assert.equal(contradicted.validated,false);
 assert.equal(contradicted.evidence.filter(x=>x.evidenceRole==='contradicting').length,2);
 const historyFingerprint='ci-lifecycle-history';
 const historyBase={fingerprint:historyFingerprint,title:'Lifecycle history regression',kind:'cross_domain',subtype:'multi_source_intersection',score:contradicted.score,confidence:contradicted.confidence,risk:contradicted.risk,hypothesis:contradicted.hypothesis,evidence:contradicted.evidence,domains:contradicted.domains,nextActions:contradicted.nextActions};
 await opportunityRepo.upsert('ci-opportunity-user',{...historyBase,status:'emerging',dimensions:{...contradicted.dimensions,lifecycle:{state:'emerging'}}});
 await opportunityRepo.upsert('ci-opportunity-user',{...historyBase,status:'invalidated',dimensions:{...contradicted.dimensions,lifecycle:{state:'maturing'}}});
 await opportunityRepo.upsert('ci-opportunity-user',{...historyBase,status:'invalidated',dimensions:{...contradicted.dimensions,lifecycle:{state:'dormant'}}});
 const historyItem=(await opportunityRepo.listForUser('ci-opportunity-user',{limit:100})).find(x=>x.fingerprint===historyFingerprint);
 assert.ok(historyItem);
 assert.equal(historyItem.status,'invalidated');
 assert.equal(historyItem.dimensions.lifecycleHistory.length,3,'Lifecycle transitions must survive repeated upserts');
 assert.deepEqual(historyItem.dimensions.lifecycleHistory.map(x=>[x.from,x.to]),[[null,'emerging'],['emerging','maturing'],['maturing','dormant']]);
 const normalizedRoles=await pool.query('SELECT observation_id,evidence_role,confidence FROM nexus_opportunity_evidence WHERE user_id=$1 AND opportunity_id=$2',['ci-opportunity-user',historyItem.id]);
 assert.equal(normalizedRoles.rows.filter(x=>x.evidence_role==='contradicting').length,2,'Contradicting evidence must not be stored as supporting');
 assert.ok(normalizedRoles.rows.every(x=>Number(x.confidence)>=0&&Number(x.confidence)<=1));
 const storedLearning=await opportunityRepo.recordFeedback('ci-opportunity-user',historyItem.id,{type:'useful',features:['cross_domain','multi_source_intersection','tourism','reason:evidence'],note:'integration learning'});
 assert.ok(storedLearning.id);
 const learnedEvents=await opportunityRepo.listFeedback('ci-opportunity-user',{limit:20});
 assert.ok(learnedEvents.some(x=>x.features.includes('reason:evidence')),'Opportunity feedback must be available to the learning loop');
 const learnedEngine=await createOpportunityEngine().discover({signals:validationSignals,feedbackEvents:learnedEvents,previousLifecycleStates:{[historyFingerprint]:'dormant'},priorOpportunities:[historyItem],now:Date.now()});
 assert.equal(learnedEngine.diagnostics.personalized,true,'Persisted feedback must activate bounded preference learning');
 assert.equal(learnedEngine.diagnostics.feedbackEventsUsed,learnedEvents.length);

}finally{client.release();await pool.end();}

const env={
 ...process.env,
 DATABASE_URL:databaseUrl,
 PGSSLMODE:'disable',
 NEXUS_INTERNAL_TOKEN:'ci-internal-token-'.repeat(4),
 NEXUS_AUTH_MODE:'hs256',
 NEXUS_AUTH_SECRET:'ci-only-secret-that-is-long-enough-for-hmac-sha256-0123456789',
 NEXUS_AUTH_ISSUER:'https://nexus-ci.invalid',
 NEXUS_AUTH_AUDIENCE:'nexus-ci',
 NEXUS_ADMIN_USER_IDS:'ci-admin-user'
};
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
 const response=await fetch(base+'/api/search?q=cycling%20club',{headers:{'x-nexus-internal-token':env.NEXUS_INTERNAL_TOKEN}});
 assert.equal(response.status,200);
 const body=await response.json();
 assert.ok(body.results.some(x=>x.url==='https://example.test/cycling-club-event'));
 const apiHealth=await fetch(base+'/api/v1/health');
 assert.equal(apiHealth.status,401,'versioned API must reject anonymous callers');
 console.log('NEXUS integration smoke passed: migrations, PostgreSQL, provider runtime, internal auth, legacy search contract, and API auth guard');
}finally{
 await new Promise(resolve=>runtime.server.close(resolve));
 await runtime.db.end();
}
