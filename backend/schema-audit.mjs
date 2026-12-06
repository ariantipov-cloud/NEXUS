import pg from 'pg';

const {Pool}=pg;

// Read-only inventory. This intentionally does not create, alter, or stamp any schema.
export const REQUIRED_SCHEMA = {
 nexus_schema_migrations: ['name','checksum','applied_at'],
 nexus_discovery_attempts: ['id','interest_id','user_id','ok','found_count','saved_count','error','attempted_at'],
 nexus_discovery_worker_lock: ['lock_name','owner_token','expires_at','updated_at'],
 nexus_rate_limits: ['bucket_key','user_key','window_started_at','request_count'],
 nexus_provider_config: ['singleton_id','config','updated_at'],
 nexus_provider_metrics: ['id','provider_id','operation','status','latency_ms','error_code','created_at'],
 nexus_provider_budget_usage: ['user_id','period_type','period_start','reserved_units','spent_units','updated_at'],
 nexus_provider_budget_reservations: ['id','user_id','operation','estimated_units','actual_units','state','day_start','month_start','created_at','settled_at','over_budget'],
 nexus_user_profiles: ['id','user_id','language','timezone','location','interests','exclusions','preferred_sources','privacy','created_at','updated_at'],
 nexus_intentions: ['id','user_id','title','description','keywords','category','location','status','priority','expires_at','created_at','updated_at'],
 nexus_observations: ['id','canonical_url','source_id','source_type','title','summary','published_at','observed_at','metadata'],
 nexus_candidate_matches: ['id','user_id','observation_id','score','explanation','status','matched_at'],
 nexus_feedback: ['id','user_id','candidate_match_id','feedback_type','confidence','note','created_at'],
 nexus_knowledge_observations: ['user_id','id','provider','source_id','source_url','canonical_url','title','body','language','content_type','published_at','observed_at','attribution','attribution_url','quality_score','created_at','updated_at'],
 nexus_knowledge_observation_sources: ['user_id','observation_id','provider','source_id','source_url','attribution','attribution_url','first_seen_at','last_seen_at'],
 nexus_knowledge_entities: ['user_id','id','entity_type','name','normalized_name','aliases','external_ids','description','created_at','updated_at'],
 nexus_knowledge_relationships: ['user_id','id','from_entity_id','to_entity_id','relationship_type','confidence','extracted_by','created_at','direction','valid_from','valid_to','source_domains','claim_status'],
 nexus_knowledge_relationship_evidence: ['user_id','relationship_id','observation_id','created_at'],
 nexus_knowledge_entity_evidence: ['user_id','entity_id','observation_id','created_at'],
 nexus_opportunities: ['id','user_id','fingerprint','title','kind','subtype','status','score','confidence','risk','dimensions','hypothesis','evidence','domains','next_actions','first_seen','last_seen','expires_at'],
 nexus_opportunity_feedback: ['id','user_id','opportunity_id','feedback_type','features','note','created_at'],
 nexus_opportunity_evidence: ['user_id','opportunity_id','observation_id','evidence_role','confidence','first_linked_at']
};port pg from 'pg';

const {Pool}=pg;

// Read-only inventory. This intentionally does not create, alter, or stamp any schema.
export const REQUIRED_SCHEMA = {
 nexus_schema_migrations: ['name','checksum','applied_at'],
 nexus_observations: ['id','canonical_url','source_id','source_type','title','summary','published_at','observed_at','metadata'],
 nexus_opportunities: ['id','user_id','fingerprint','title','kind','subtype','status','score','confidence','risk','dimensions','hypothesis','evidence','domains','next_actions','first_seen','last_seen','expires_at'],
 nexus_opportunity_feedback: ['id','user_id','opportunity_id','feedback_type','features','note','created_at'],
 nexus_opportunity_evidence: ['user_id','opportunity_id','observation_id','evidence_role','confidence','first_linked_at']
};

export async function auditSchema(client) {
 if(!client || typeof client.query!=='function') throw new TypeError('A PostgreSQL query client is required');
 const names=Object.keys(REQUIRED_SCHEMA);
 const tables=await client.query(
  'SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=ANY($1::text[]) ORDER BY table_name',
  [names]
 );
 const present=new Set((tables.rows??[]).map(row=>row.table_name));
 const columns=await client.query(
  'SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=ANY($1::text[]) ORDER BY table_name,ordinal_position',
  [names]
 );
 const byTable=new Map();
 for(const row of columns.rows??[]){const list=byTable.get(row.table_name)??new Set();list.add(row.column_name);byTable.set(row.table_name,list);}
 const report=names.map(table=>{
  const actual=byTable.get(table)??new Set();
  const missingColumns=REQUIRED_SCHEMA[table].filter(column=>!actual.has(column));
  return {table,status:!present.has(table)?'missing':missingColumns.length?'incomplete':'ready',missingColumns};
 });
 return {
  readOnly:true,
  status:report.every(item=>item.status==='ready')?'ready':'incomplete',
  tables:report,
  missingTables:report.filter(item=>item.status==='missing').map(item=>item.table),
  incompleteTables:report.filter(item=>item.status==='incomplete').map(item=>({table:item.table,missingColumns:item.missingColumns}))
 };
}

async function main(){
 const databaseUrl=process.env.DATABASE_URL;
 if(!databaseUrl)throw new Error('DATABASE_URL is required.');
 const pool=new Pool({connectionString:databaseUrl,ssl:process.env.PGSSLMODE==='disable'?false:{rejectUnauthorized:false},max:1,connectionTimeoutMillis:10000});
 try{const client=await pool.connect();try{const report=await auditSchema(client);console.log(JSON.stringify(report,null,2));if(report.status!=='ready')process.exitCode=2;}finally{client.release();}}finally{await pool.end();}
}
if(import.meta.url===`file://${process.argv[1]}`)main().catch(error=>{console.error('NEXUS schema audit:',error.message);process.exitCode=1;});
