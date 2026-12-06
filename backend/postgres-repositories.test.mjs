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
  if(sql.includes('INSERT INTO nexus_opportunity_evidence'))return{rows:params[2].map(id=>({observation_id:id})),rowCount:params[2].length};
  return{rows:[],rowCount:0};
 }};
 const repo=createPostgresRepositories(db);
 const result=await repo.opportunities.upsert('tenant-a',{
  fingerprint:'fp-1',title:'Opportunity',status:'emerging',score:.7,confidence:.8,risk:.2,
  kind:'market_gap',subtype:'demand_gap',dimensions:{},hypothesis:{},
  evidence:[
   {id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',evidenceRole:'supporting',evidenceConfidence:.95},
   {id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',evidenceRole:'contradicting',evidenceConfidence:.8},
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
 assert.deepEqual(link.params[3],['supporting','contradicting']);
 assert.deepEqual(link.params[4],[.95,.8]);
 assert.match(link.sql,/SET evidence_role=EXCLUDED.evidence_role,confidence=EXCLUDED.confidence/);
 assert.equal(result.evidenceLinkCount,2);
 assert.match(link.sql,/JOIN nexus_observations obs ON obs.id=src.observation_id/);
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


test('opportunity upsert initializes and bounds lifecycle transition history in the durable snapshot',async()=>{
 let sql='';
 const db={async query(statement,params=[]){sql=statement;return{rows:[{...opportunityRow,dimensions:JSON.parse(params[9])}],rowCount:1};}};
 const repo=createPostgresRepositories(db);
 await repo.opportunities.upsert('tenant-history',{
  fingerprint:'fp-history',title:'Lifecycle test',status:'emerging',score:.5,confidence:.5,risk:.4,
  kind:'market_gap',subtype:'demand_gap',dimensions:{lifecycle:{state:'emerging',transition:null}},
  hypothesis:{},evidence:[],domains:['software'],nextActions:[]
 });
 assert.match(sql,/lifecycleHistory/);
 assert.match(sql,/jsonb_array_elements/);
 assert.match(sql,/LIMIT 50/);
 assert.match(sql,/IS DISTINCT FROM EXCLUDED\.dimensions #>> '\{lifecycle,state\}'/);
 assert.match(sql,/jsonb_build_object\('from',NULL,'to'/);
});
