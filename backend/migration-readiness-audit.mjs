import pg from 'pg';
import {fileURLToPath} from 'node:url';
const {Pool}=pg;
import {REQUIRED_SCHEMA} from './schema-audit.mjs';

export const MIGRATION_REQUIREMENTS={
 '001_nexus_discovery_core.sql':{
  tables:['nexus_user_profiles','nexus_intentions','nexus_observations','nexus_candidate_matches','nexus_feedback'],
  indexes:['nexus_intentions_user_status_idx','nexus_observations_published_idx','nexus_candidate_matches_user_score_idx','nexus_feedback_user_created_idx'],
  extensions:['pgcrypto']
 },
 '002_discovery_worker.sql':{tables:['nexus_discovery_attempts','nexus_discovery_worker_lock'],indexes:['nexus_discovery_attempts_interest_time_idx']},
 '003_rate_limits.sql':{tables:['nexus_rate_limits'],indexes:['nexus_rate_limits_window_idx']},
 '004_provider_control_plane.sql':{tables:['nexus_provider_config','nexus_provider_metrics'],indexes:['nexus_provider_metrics_provider_created_idx']},
 '005_provider_budget_ledger.sql':{tables:['nexus_provider_budget_usage','nexus_provider_budget_reservations'],excludeColumns:{nexus_provider_budget_reservations:['over_budget']},indexes:['nexus_provider_budget_reservations_user_created_idx']},
 '006_provider_budget_overrun_flag.sql':{tables:['nexus_provider_budget_reservations'],columns:{nexus_provider_budget_reservations:['over_budget']}},
 '007_knowledge_graph.sql':{tables:['nexus_knowledge_observations','nexus_knowledge_observation_sources','nexus_knowledge_entities','nexus_knowledge_relationships','nexus_knowledge_relationship_evidence'],excludeColumns:{nexus_knowledge_relationships:['direction','valid_from','valid_to','source_domains','claim_status']},indexes:['nexus_knowledge_observations_canonical_idx','nexus_knowledge_observation_sources_provider_idx','nexus_knowledge_observations_recent_idx','nexus_knowledge_entities_name_idx','nexus_knowledge_relationships_from_idx','nexus_knowledge_relationships_to_idx','nexus_knowledge_evidence_observation_idx']},
 '008_knowledge_entity_evidence.sql':{tables:['nexus_knowledge_entity_evidence'],indexes:['nexus_knowledge_entity_evidence_observation_idx']},
 '009_opportunities.sql':{tables:['nexus_opportunities','nexus_opportunity_feedback'],indexes:['nexus_opportunities_user_status_score_idx','nexus_opportunity_feedback_user_created_idx']},
 '010_opportunity_evidence.sql':{tables:['nexus_observations','nexus_opportunities','nexus_opportunity_evidence'],indexes:['nexus_observations_published_idx','nexus_opportunities_user_id_id_idx','nexus_opportunity_evidence_observation_idx','nexus_opportunity_evidence_opportunity_idx']},
 '011_knowledge_relationship_metadata.sql':{tables:['nexus_knowledge_relationships'],columns:{nexus_knowledge_relationships:['direction','valid_from','valid_to','source_domains','claim_status']},indexes:['nexus_knowledge_relationships_temporal_idx'],constraints:['nexus_knowledge_relationships_valid_range_check']}
};

export async function auditMigrationReadiness(client){
 if(!client||typeof client.query!=='function')throw new TypeError('A PostgreSQL query client is required');
 const allTables=[...new Set(Object.values(MIGRATION_REQUIREMENTS).flatMap(x=>[...(x.tables??[]),...Object.keys(x.columns??{})]))];
 const columnResult=await client.query(
  'SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=ANY($1::text[])',
  [allTables]
 );
 const columnsByTable=new Map();
 for(const row of columnResult.rows??[]){const set=columnsByTable.get(row.table_name)??new Set();set.add(row.column_name);columnsByTable.set(row.table_name,set);}
 const indexNames=[...new Set(Object.values(MIGRATION_REQUIREMENTS).flatMap(x=>x.indexes??[]))];
 const indexResult=await client.query(
  'SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND indexname=ANY($1::text[])',
  [indexNames]
 );
 const indexes=new Set((indexResult.rows??[]).map(x=>x.indexname));
 const constraintNames=[...new Set(Object.values(MIGRATION_REQUIREMENTS).flatMap(x=>x.constraints??[]))];
 const constraintResult=await client.query(
  'SELECT conname FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND conname=ANY($1::text[])',
  [constraintNames]
 );
 const constraints=new Set((constraintResult.rows??[]).map(x=>x.conname));
 const extensionNames=[...new Set(Object.values(MIGRATION_REQUIREMENTS).flatMap(x=>x.extensions??[]))];
 const extensionResult=await client.query(
  'SELECT extname FROM pg_extension WHERE extname=ANY($1::text[])',
  [extensionNames]
 );
 const extensions=new Set((extensionResult.rows??[]).map(x=>x.extname));
 const migrations=Object.entries(MIGRATION_REQUIREMENTS).map(([name,requirements])=>{
  const missingTables=(requirements.tables??[]).filter(table=>!(columnsByTable.get(table)?.size));
  const requiredColumns=new Map();
  for(const table of requirements.tables??[]){
   const excluded=new Set(requirements.excludeColumns?.[table]??[]);
   requiredColumns.set(table,(REQUIRED_SCHEMA[table]??[]).filter(column=>!excluded.has(column)));
  }
  for(const [table,columns] of Object.entries(requirements.columns??{}))requiredColumns.set(table,[...(requiredColumns.get(table)??[]),...columns]);
  const missingColumns=[...requiredColumns].flatMap(([table,required])=>required.filter(column=>!columnsByTable.get(table)?.has(column)).map(column=>({table,column})));
  const missingIndexes=(requirements.indexes??[]).filter(name=>!indexes.has(name));
  const missingConstraints=(requirements.constraints??[]).filter(name=>!constraints.has(name));
  const missingExtensions=(requirements.extensions??[]).filter(name=>!extensions.has(name));
  const missingCount=missingTables.length+missingColumns.length+missingIndexes.length+missingConstraints.length+missingExtensions.length;
  const expectedCount=(requirements.tables??[]).length+[...requiredColumns.values()].reduce((n,x)=>n+x.length,0)+(requirements.indexes??[]).length+(requirements.constraints??[]).length+(requirements.extensions??[]).length;
  const presentCount=expectedCount-missingCount;
  const status=presentCount===0?'absent':missingCount===0?'complete':'partial';
  return{name,status,checks:{tables:requirements.tables??[],columns:requirements.columns??{},indexes:requirements.indexes??[],constraints:requirements.constraints??[],extensions:requirements.extensions??[]},missing:{tables:missingTables,columns:missingColumns,indexes:missingIndexes,constraints:missingConstraints,extensions:missingExtensions}};
 });
 return{readOnly:true,mode:'structural-readiness-not-checksum-proof',status:migrations.every(x=>x.status==='complete')?'ready':'incomplete',migrations,complete:migrations.filter(x=>x.status==='complete').map(x=>x.name),partial:migrations.filter(x=>x.status==='partial').map(x=>x.name),absent:migrations.filter(x=>x.status==='absent').map(x=>x.name)};
}

async function main(){
 const databaseUrl=process.env.DATABASE_URL;
 if(!databaseUrl)throw new Error('DATABASE_URL is required.');
 const pool=new Pool({connectionString:databaseUrl,ssl:process.env.PGSSLMODE==='disable'?false:{rejectUnauthorized:false},max:1,connectionTimeoutMillis:10000});
 try{
  const client=await pool.connect();
  try{
   const report=await auditMigrationReadiness(client);
   console.log(JSON.stringify(report,null,2));
   if(report.status!=='ready')process.exitCode=2;
  }finally{client.release();}
 }finally{await pool.end();}
}
if(process.argv[1]&&import.meta.url===new URL(process.argv[1],'file://').href)main().catch(error=>{console.error('NEXUS migration readiness audit:',error.message);process.exitCode=1;});
