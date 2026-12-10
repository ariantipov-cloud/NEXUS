import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresRepositories} from './postgres-repositories.mjs';

const opportunityRow={
 id:'11111111-1111-4111-8111-111111111111',user_id:'tenant-a',fingerprint:'fp-1',
 title:'Opportunity',status:'emerging',score:'0.7',confidence:'0.8',risk:'0.2',
 kind:'market_gap',subtype:'demand_gap',dimensions:{},hypothesis:{},
 evidence:[],domains:['tourism'],next_actions:[],first_seen:new Date(),last_seen:new Date(),expires_at:null
};

test('opportunity upsert creates tenant-scoped normalized links only for canonical observation UUIDs',async()=>{
 const calls=[];
 const db={async query(sql,params=[]){
  calls.push({sql,params});
  if(sql.includes('INSERT INTO nexus_opportunities'))return{rows:[{...opportunityRow,evidence:JSON.parse(params[11])}],rowCount:1};
  if(sql.includes('INSERT INTO nexus_opportunity_evidence'))return{rows:[{observation_id:params[2][0]},{observation_id:params[2][1]}],rowCount:2};
  return{rows:[],rowCount:0};
 }};
 const repo=createPostgresRepositories(db);
 const result=await repo.opportunities.upsert('tenant-a',{
  fingerprint:'fp-1',title:'Opportunity',status:'emerging',score:.7,confidence:.8,risk:.2,
  kind:'market_gap',subtype:'demand_gap',dimensions:{},hypothesis:{},
  evidence:[
   {id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'},
   {id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'},
   {id:'not-a-database-id'}
  ],domains:['tourism'],nextActions:[]
 });
 const link=calls.find(x=>x.sql.includes('INSERT INTO nexus_opportunity_evidence'));
 assert.ok(link);
 assert.equal(link.params[0],'tenant-a');
 assert.equal(link.params[1],opportunityRow.id);
 assert.deepEqual(link.params[2],[
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
 ]);
 assert.equal(result.evidenceLinkCount,2);
 assert.match(link.sql,/FROM nexus_observations obs WHERE obs.id=ANY\(\$3::uuid\[\]\)/);
});

test('opportunity upsert skips normalized evidence query when no canonical IDs exist',async()=>{
 const calls=[];
 const db={async query(sql,params=[]){
  calls.push({sql,params});
  if(sql.includes('INSERT INTO nexus_opportunities'))return{rows:[opportunityRow],rowCount:1};
  return{rows:[],rowCount:0};
 }};
 const repo=createPostgresRepositories(db);
 const result=await repo.opportunities.upsert('tenant-a',{
  fingerprint:'fp-1',title:'Opportunity',status:'emerging',score:.7,confidence:.8,risk:.2,
  kind:'market_gap',subtype:'demand_gap',dimensions:{},hypothesis:{},
  evidence:[{id:'synthetic-test-id'}],domains:[],nextActions:[]
 });
 assert.equal(calls.filter(x=>x.sql.includes('INSERT INTO nexus_opportunity_evidence')).length,0);
 assert.equal(result.evidenceLinkCount,0);
});

test('the latest display feedback reads only current UUIDs owned by the same tenant',async()=>{
 const calls=[],repo=createPostgresRepositories({async query(sql,params){calls.push({sql,params});return {rows:[{opportunity_id:opportunityRow.id,type:'useful'}]};}});
 assert.deepEqual(await repo.opportunities.listLatestFeedback('owner',[]),[]);
 assert.deepEqual(await repo.opportunities.listLatestFeedback('owner',[opportunityRow.id]),[{opportunity_id:opportunityRow.id,type:'useful'}]);
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].params,['owner',[opportunityRow.id]]);
 assert.match(calls[0].sql,/DISTINCT ON \(f\.opportunity_id\)/);
 assert.match(calls[0].sql,/o\.user_id=f\.user_id AND o\.id=f\.opportunity_id/);
 assert.match(calls[0].sql,/WHERE f\.user_id=\$1 AND f\.opportunity_id=ANY\(\$2::uuid\[\]\)/);
 assert.match(calls[0].sql,/ORDER BY f\.opportunity_id,f\.created_at DESC,f\.id DESC/);
});

test('persisted opportunity listing sorts by commercial rank with legacy score fallback',async()=>{
 let query='';
 const db={async query(sql){query=sql;return{rows:[]};}};
 const repo=createPostgresRepositories(db);
 await repo.opportunities.listForUser('tenant-a',{limit:10});
 assert.match(query,/COALESCE\(\(dimensions->>'rankScore'\)::numeric,score\) DESC/);
});

test('persisted opportunity restores rank breakdown, commercial thesis, evidence assessment and explanations',async()=>{
 const row={...opportunityRow,dimensions:{rankScore:.84,rankTier:'priority',rankConfidence:.78,rankBreakdown:{version:'commercial-ranking-v1',score:.84,popularityMetricsUsed:false}},hypothesis:{commercialThesis:{oneLine:'Test grid flexibility for data-centre operators',evidence:{supporting:[]},evidenceAssessment:{supportingSourceCount:3}},explanations:[{code:'evidence_coverage',text:'Three independent sources'}]}};
 const db={async query(){return{rows:[row],rowCount:1};}};
 const repo=createPostgresRepositories(db);
 const result=await repo.opportunities.getForUser('tenant-a',row.id);
 assert.equal(result.rankScore,.84);
 assert.equal(result.rankTier,'priority');
 assert.equal(result.rankBreakdown.version,'commercial-ranking-v1');
 assert.equal(result.thesis.oneLine,'Test grid flexibility for data-centre operators');
 assert.equal(result.evidenceAssessment.supportingSourceCount,3);
 assert.equal(result.explanations[0].code,'evidence_coverage');
});

test('latest completed Worker run returns a safe result summary and excludes running rows',async()=>{
 let query='';
 const startedAt=new Date('2026-12-09T15:04:00.000Z'),finishedAt=new Date('2026-12-09T15:06:46.000Z');
 const db={async query(sql){query=sql;return{rows:[{status:'success',started_at:startedAt,finished_at:finishedAt,accepted_by_ai:'0'}]};}};
 const run=await createPostgresRepositories(db).workerRuns.latestCompleted();
 assert.deepEqual(run,{status:'success',startedAt,finishedAt,acceptedByAI:0});
 assert.match(query,/FROM nexus_worker_runs WHERE finished_at IS NOT NULL ORDER BY finished_at DESC,id DESC LIMIT 1/);
 assert.match(query,/details->>'bridgeAcceptedAI'/);
 assert.doesNotMatch(JSON.stringify(run),/details|userId|token|secret/i);
});

test('latest completed Worker run is optional before the worker table exists',async()=>{
 const db={async query(){const error=new Error('relation does not exist');error.code='42P01';throw error;}};
 assert.equal(await createPostgresRepositories(db).workerRuns.latestCompleted(),null);
});

test('intention updates write only permitted columns inside the owner predicate',async()=>{
 let captured;
 const row={id:'intent-a',user_id:'tenant-a',title:'Grid storage',description:'updated',keywords:'["renewables"]',category:'research',location:null,status:'active',priority:5,expires_at:null,created_at:new Date(),updated_at:new Date()};
 const repo=createPostgresRepositories({async query(sql,params){captured={sql,params};return{rows:[row],rowCount:1};}});
 const result=await repo.intentions.update('tenant-a','intent-a',{title:'Grid storage',description:'updated',keywords:['renewables'],priority:5,status:'active',userId:'tenant-b'});
 assert.equal(result.userId,'tenant-a');assert.equal(result.title,'Grid storage');assert.deepEqual(result.keywords,['renewables']);
 assert.match(captured.sql,/WHERE user_id=\$1 AND id=\$2 RETURNING \*/);
 assert.deepEqual(captured.params,['tenant-a','intent-a','Grid storage','updated','["renewables"]',5,'active']);
 assert.doesNotMatch(captured.sql,/user_id=\$[3-9]/);
});

test('feedback suppression uses a tenant-scoped latest decision query',async()=>{
 let captured;
 const rows=[{candidate_id:'obs-a'},{candidate_id:'obs-b'}];
 const repo=createPostgresRepositories({async query(sql,params){captured={sql,params};return{rows,rowCount:rows.length};}});
 assert.deepEqual(await repo.feedback.listSuppressed('tenant-a'),['obs-a','obs-b']);
 assert.ok(captured.sql.includes('DISTINCT ON (m.observation_id)'));
 assert.ok(captured.sql.includes('WHERE f.user_id='));
 assert.doesNotMatch(captured.sql,/'opened'/);
 assert.deepEqual(captured.params,['tenant-a',1000]);
});

test('candidate feedback lookup compares UUID identifiers as text inside the tenant scope',async()=>{
 let captured;
 const repo=createPostgresRepositories({async query(sql,params){captured={sql,params};return{rows:[],rowCount:0};}});
 assert.equal(await repo.matches.getForUser('tenant-a','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),null);
 assert.match(captured.sql,/WHERE user_id=\$1 AND \(id::text=\$2 OR observation_id::text=\$2\)/);
 assert.deepEqual(captured.params,['tenant-a','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);
});

test('candidate match refresh retains its tenant-owned OpenAI bridge annotation',async()=>{
 let captured;
 const repo=createPostgresRepositories({async query(sql,params){captured={sql,params};return{rows:[{id:'match-a',explanation:[{code:'openai_bridge_evaluation'}]}],rowCount:1};}});
 await repo.matches.upsert('tenant-a','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',.82,[{code:'active_intention',text:'Matches the active intention'}]);
 assert.match(captured.sql,/jsonb_array_elements\(CASE WHEN jsonb_typeof\(nexus_candidate_matches\.explanation\)='array'/);
 assert.match(captured.sql,/prior\.item->>'code'='openai_bridge_evaluation'/);
 assert.match(captured.sql,/\)\|\|EXCLUDED\.explanation/);
 assert.deepEqual(captured.params,['tenant-a','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',.82,'[{"code":"active_intention","text":"Matches the active intention"}]']);
});

test('feed loads pair annotations for one tenant in one bounded observation query',async()=>{
 const calls=[],db={query:async(sql,params)=>{calls.push({sql,params});return{rows:[]};}};
 const {matches}=createPostgresRepositories(db),ids=['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];
 assert.deepEqual(await matches.listPairEvaluations('tenant-a',[]),[]);
 await matches.listPairEvaluations('tenant-a',ids);assert.equal(calls.length,1);
 assert.deepEqual(calls[0].params,['tenant-a',ids]);
 assert.match(calls[0].sql,/m\.user_id=\$1 AND m\.observation_id=ANY\(\$2::uuid\[\]\)/);
 assert.match(calls[0].sql,/openai_bridge_evaluation/);
});

test('active intention listing excludes expired records while other status listings remain available',async()=>{
 const calls=[];
 const repo=createPostgresRepositories({async query(sql,params){calls.push({sql,params});return{rows:[],rowCount:0};}});
 await repo.intentions.list('tenant-a',{status:'active'});
 await repo.intentions.list('tenant-a');
 assert.match(calls[0].sql,/\$2::text IS DISTINCT FROM 'active' OR expires_at IS NULL OR expires_at>now\(\)/);
 assert.deepEqual(calls[0].params,['tenant-a','active']);
 assert.deepEqual(calls[1].params,['tenant-a',null]);
});

test('OpenAI bridge rejection cache is tenant-scoped and persists only fingerprint, outcome and timestamp',async()=>{
 const calls=[],fingerprint='a'.repeat(64);
 const repo=createPostgresRepositories({async query(sql,params=[]){calls.push({sql,params});return{rows:sql.startsWith('SELECT 1 FROM nexus_openai_judge_rejection_cache')?[{'?column?':1}]:sql.startsWith('INSERT INTO nexus_openai_judge_rejection_cache')?[{evaluation_fingerprint:fingerprint}]:[],rowCount:1};}});
 assert.equal(await repo.openAiJudgeRejections.hasRejected({userId:'tenant-a',fingerprint}),true);
 assert.match(calls[0].sql,/WHERE user_id=\$1 AND evaluation_fingerprint=\$2 AND outcome='rejected'/);
 assert.deepEqual(calls[0].params,['tenant-a',fingerprint]);
 assert.equal(await repo.openAiJudgeRejections.recordRejected({userId:'tenant-a',fingerprint}),true);
 assert.match(calls[1].sql,/ON CONFLICT\(user_id,evaluation_fingerprint\) DO NOTHING/);
 assert.deepEqual(calls[1].params,['tenant-a',fingerprint]);
 for(const call of calls)assert.doesNotMatch(call.sql,/\b(url|source|text|interest|location|quote|reason|prompt|content)\b/i);
 assert.equal(JSON.stringify(calls).includes('primarySourceText'),false);
});

test('OpenAI bridge rejection cache refuses missing tenant identity or malformed fingerprints',async()=>{
 const repo=createPostgresRepositories({async query(){throw Error('should not query');}}),valid='b'.repeat(64);
 await assert.rejects(()=>repo.openAiJudgeRejections.hasRejected({userId:'',fingerprint:valid}),/Authenticated userId/);
 await assert.rejects(()=>repo.openAiJudgeRejections.hasRejected({userId:'tenant-a',fingerprint:'not-a-hash'}),/SHA-256 evaluation fingerprint/);
 await assert.rejects(()=>repo.openAiJudgeRejections.recordRejected({userId:'tenant-a',fingerprint:'f'.repeat(63)}),/SHA-256 evaluation fingerprint/);
});
