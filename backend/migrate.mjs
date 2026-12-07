import {createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';

const {Pool}=pg;
const LOCK_NAME='nexus-schema-migrations';
const MANAGED_SCHEMA_TABLES=[
 'nexus_user_profiles','nexus_intentions','nexus_observations','nexus_candidate_matches','nexus_feedback',
 'nexus_discovery_attempts','nexus_discovery_worker_lock','nexus_rate_limits','nexus_provider_config',
 'nexus_provider_metrics','nexus_provider_budget_usage','nexus_provider_budget_reservations',
 'nexus_knowledge_observations','nexus_knowledge_observation_sources','nexus_knowledge_entities',
 'nexus_knowledge_relationships','nexus_knowledge_relationship_evidence','nexus_knowledge_entity_evidence',
 'nexus_opportunities','nexus_opportunity_feedback','nexus_opportunity_evidence'
];
const MIGRATION_PATTERN=/^[0-9]{3}_[a-z0-9_]+[.]sql$/;

export async function loadMigrations(directory=join(dirname(fileURLToPath(import.meta.url)),'migrations')){
 const names=(await readdir(directory)).filter(name=>MIGRATION_PATTERN.test(name)).sort((a,b)=>a.localeCompare(b,'en'));
 return Promise.all(names.map(async name=>{
  const sql=await readFile(join(directory,name),'utf8');
  return{name,sql,checksum:createHash('sha256').update(sql).digest('hex')};
 }));
}

export async function preflightMigrationDependencies(client,migrations){
 const names=new Set(migrations.map(x=>x.name));
 if(names.has('002_discovery_worker.sql')){
  const result=await client.query("SELECT to_regclass('nexus_demo_users') AS users,to_regclass('nexus_demo_interests') AS interests");
  const row=result.rows[0]??{};
  const missing=['users','interests'].filter(key=>!row[key]).map(key=>key==='users'?'nexus_demo_users':'nexus_demo_interests');
  if(missing.length)throw new Error('Legacy worker tables required by migration 002 are missing: '+missing.join(', ')+'. No migrations were applied.');
 }
}

export async function planMigrations(client,migrations){
 await preflightMigrationDependencies(client,migrations);
 const ledger=await client.query("SELECT to_regclass('nexus_schema_migrations') AS table_name");
 const exists=Boolean(ledger.rows[0]?.table_name);
 if(!exists){
  const existing=await client.query(
   'SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=ANY($1::text[]) ORDER BY table_name',
   [MANAGED_SCHEMA_TABLES]
  );
  const untracked=(existing.rows??[]).map(row=>row.table_name).filter(Boolean);
  if(untracked.length)throw new Error('Untracked NEXUS schema detected without nexus_schema_migrations ('+untracked.join(', ')+'). Refusing automatic migration; audit and explicitly baseline the existing schema first.');
 }
 const applied=exists?await client.query('SELECT name,checksum FROM nexus_schema_migrations ORDER BY name'): {rows:[]};
 const known=new Map(applied.rows.map(row=>[row.name,row.checksum]));
 const plan=[];
 for(const migration of migrations){
  const checksum=known.get(migration.name);
  if(checksum&&checksum!==migration.checksum)throw new Error('Migration checksum mismatch for '+migration.name+'; refusing to continue.');
  plan.push({name:migration.name,checksum:migration.checksum,status:checksum?'applied':'pending'});
 }
 const unknown=[...known.keys()].filter(name=>!migrations.some(x=>x.name===name));
 if(unknown.length)throw new Error('Migration ledger contains files absent from this release: '+unknown.join(', '));
 return plan;
}

export function assertMigrationExecutionEnabled({applyFlag,backupFlag}={}){
 if(applyFlag!=='true')throw new Error('Refusing to apply migrations: NEXUS_APPLY_MIGRATIONS must be explicitly true.');
 if(backupFlag!=='true')throw new Error('Refusing to apply migrations: NEXUS_BACKUP_CONFIRMED must be explicitly true.');
 return true;
}

export function assertBackupConfirmed(plan,confirmed=false){
 const pending=plan.filter(entry=>entry.status==='pending').map(entry=>entry.name);
 if(pending.length&&!confirmed)throw new Error('Refusing to apply pending migrations ('+pending.join(', ')+'): verify a restorable database backup first, then set NEXUS_BACKUP_CONFIRMED=true.');
 return true;
}

export async function applyMigrations(client,migrations,{applyFlag=process.env.NEXUS_APPLY_MIGRATIONS,backupFlag=process.env.NEXUS_BACKUP_CONFIRMED}={}){
 // Enforce the safety gate at the exported write boundary, not only in the CLI wrapper.
 assertMigrationExecutionEnabled({applyFlag,backupFlag});
 const lock=await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked',[LOCK_NAME]);
 if(!lock.rows[0]?.locked)throw new Error('Another NEXUS migration process holds the advisory lock.');
 try{
  const plan=await planMigrations(client,migrations);
  assertBackupConfirmed(plan,backupFlag==='true');
  await client.query(`CREATE TABLE IF NOT EXISTS nexus_schema_migrations(
   name TEXT PRIMARY KEY,
   checksum TEXT NOT NULL,
   applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  const applied=[];
  for(const migration of migrations){
   const entry=plan.find(x=>x.name===migration.name);
   if(entry.status==='applied')continue;
   await client.query('BEGIN');
   try{
    await client.query(migration.sql);
    await client.query('INSERT INTO nexus_schema_migrations(name,checksum) VALUES($1,$2)',[migration.name,migration.checksum]);
    await client.query('COMMIT');
    applied.push(migration.name);
   }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    throw new Error('Migration '+migration.name+' failed; its transaction was rolled back: '+String(error?.message??error));
   }
  }
  return{applied,plan};
 }finally{
  await client.query('SELECT pg_advisory_unlock(hashtext($1))',[LOCK_NAME]).catch(()=>{});
 }
}

async function main(){
 const databaseUrl=process.env.DATABASE_URL;
 if(!databaseUrl)throw new Error('DATABASE_URL is required.');
 const apply=process.argv.includes('--apply');
 if(apply&&process.env.NEXUS_APPLY_MIGRATIONS!=='true')throw new Error('Refusing to apply migrations: set NEXUS_APPLY_MIGRATIONS=true explicitly.');
 const pool=new Pool({connectionString:databaseUrl,ssl:process.env.PGSSLMODE==='disable'?false:{rejectUnauthorized:false},max:1,connectionTimeoutMillis:10000});
 const client=await pool.connect();
 try{
  const migrations=await loadMigrations();
  if(apply){
   assertMigrationExecutionEnabled({applyFlag:process.env.NEXUS_APPLY_MIGRATIONS,backupFlag:process.env.NEXUS_BACKUP_CONFIRMED});
   const plan=await planMigrations(client,migrations);
   assertBackupConfirmed(plan,process.env.NEXUS_BACKUP_CONFIRMED==='true');
   const result=await applyMigrations(client,migrations);
   console.log(JSON.stringify({mode:'apply',applied:result.applied,plan:result.plan},null,2));
  }else{
   const plan=await planMigrations(client,migrations);
   console.log(JSON.stringify({mode:'check-only',plan,pending:plan.filter(x=>x.status==='pending').length},null,2));
  }
 }finally{client.release();await pool.end();}
}

if(import.meta.url===`file://${process.argv[1]}`)main().catch(error=>{console.error('NEXUS migration runner:',error.message);process.exitCode=1;});
