import test from 'node:test';
import assert from 'node:assert/strict';
import {loadMigrations,planMigrations,preflightMigrationDependencies,assertBackupConfirmed,assertMigrationExecutionEnabled,applyMigrations} from './migrate.mjs';

test('migration loader sorts numbered SQL files and computes stable SHA-256 checksums',async()=>{
 const migrations=await loadMigrations();
 assert.equal(migrations.length,11);
 assert.deepEqual(migrations.map(x=>x.name),[...migrations.map(x=>x.name)].sort((a,b)=>a.localeCompare(b,'en')));
 assert.ok(migrations.every(x=>/^[a-f0-9]{64}$/.test(x.checksum)&&x.sql.length>0));
});

test('preflight refuses migration 002 before any write when legacy prerequisites are absent',async()=>{
 const client={async query(sql){if(sql.includes('to_regclass'))return{rows:[{users:null,interests:null}]};throw new Error('Unexpected write');}};
 await assert.rejects(()=>preflightMigrationDependencies(client,[{name:'002_discovery_worker.sql'}]),/No migrations were applied/);
});

test('migration plan is read-only and reports pending migrations',async()=>{
 const migrations=[{name:'001_first.sql',checksum:'a'.repeat(64)},{name:'002_second.sql',checksum:'b'.repeat(64)}];
 const statements=[];
 const client={async query(sql){statements.push(sql);if(sql.includes('to_regclass'))return{rows:[{users:'nexus_demo_users',interests:'nexus_demo_interests',table_name:null}]};return{rows:[]};}};
 const plan=await planMigrations(client,migrations);
 assert.deepEqual(plan.map(x=>x.status),['pending','pending']);
 assert.equal(statements.some(sql=>/^\\s*(CREATE|INSERT|UPDATE|DELETE|ALTER)/i.test(sql)),false);
});

test('migration plan refuses changed checksums for previously applied migrations',async()=>{
 const migrations=[{name:'001_first.sql',checksum:'a'.repeat(64)}];
 const client={async query(sql){if(sql.includes('to_regclass'))return{rows:[{users:'users',interests:'interests',table_name:'nexus_schema_migrations'}]};if(sql.includes('SELECT name,checksum'))return{rows:[{name:'001_first.sql',checksum:'c'.repeat(64)}]};throw new Error('Unexpected write');}};
 await assert.rejects(()=>planMigrations(client,migrations),/checksum mismatch/);
});


test('migration runner refuses schema changes until a restorable backup is confirmed',()=>{
 const plan=[{name:'001_nexus_discovery_core.sql',status:'pending'},{name:'003_rate_limits.sql',status:'pending'}];
 assert.throws(()=>assertBackupConfirmed(plan,false),/pending migrations.*verify a restorable database backup first/);
 assert.equal(assertBackupConfirmed(plan,true),true);
 assert.equal(assertBackupConfirmed([{name:'003_rate_limits.sql',status:'applied'}],false),true);
 assert.throws(()=>assertBackupConfirmed([{name:'011_knowledge_relationship_metadata.sql',status:'pending'}],false),/pending migrations/);
});


test('migration execution requires explicit apply and backup confirmation flags',()=>{
 assert.throws(()=>assertMigrationExecutionEnabled({}),/NEXUS_APPLY_MIGRATIONS/);
 assert.throws(()=>assertMigrationExecutionEnabled({applyFlag:'true'}),/NEXUS_BACKUP_CONFIRMED/);
 assert.throws(()=>assertMigrationExecutionEnabled({backupFlag:'true'}),/NEXUS_APPLY_MIGRATIONS/);
 assert.equal(assertMigrationExecutionEnabled({applyFlag:'true',backupFlag:'true'}),true);
});


test('migration plan refuses to guess a baseline when managed tables exist without a ledger',async()=>{
 const migrations=[{name:'001_first.sql',checksum:'a'.repeat(64)}];
 const client={async query(sql){
  if(sql.includes('to_regclass'))return{rows:[{users:'nexus_demo_users',interests:'nexus_demo_interests',table_name:null}]};
  if(sql.includes('information_schema.tables'))return{rows:[{table_name:'nexus_observations'},{table_name:'nexus_provider_budget_usage'}]};
  throw new Error('Unexpected query');
 }};
 await assert.rejects(()=>planMigrations(client,migrations),/Untracked NEXUS schema detected.*nexus_observations.*nexus_provider_budget_usage/);
});


test('exported migration apply boundary rejects missing safety flags before any database query',async()=>{
 let queries=0;
 const client={query:async()=>{queries++;return{rows:[{locked:true}]};}};
 await assert.rejects(()=>applyMigrations(client,[]),/NEXUS_APPLY_MIGRATIONS/);
 await assert.rejects(()=>applyMigrations(client,[],{applyFlag:'true'}),/NEXUS_BACKUP_CONFIRMED/);
 assert.equal(queries,0);
});
