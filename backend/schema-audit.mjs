import pg from 'pg';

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
