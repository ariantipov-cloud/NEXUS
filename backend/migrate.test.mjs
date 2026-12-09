import test from 'node:test';
import assert from 'node:assert/strict';
import {loadMigrations,planMigrations,preflightMigrationDependencies,assertBackupConfirmed} from './migrate.mjs';

test('migration loader sorts numbered SQL files and computes stable SHA-256 checksums',async()=>{
 const migrations=await loadMigrations();
 assert.equal(migrations.length,17); assert.equal(migrations.at(-1).name,'017_openai_judge_rejection_cache.sql');
 assert.deepEqual(migrations.map(x=>x.name),[...migrations.map(x=>x.name)].sort((a,b)=>a.localeCompare(b,'en')));
 assert.ok(migrations.every(x=>/^[a-f0-9]{64}$/.test(x.checksum)&&x.sql.length>0));
 const aiBudget=migrations.find(x=>x.name==='014_ai_provider_campaign_budget.sql').sql;
 assert.match(aiBudget,/nexus_ai_budget_campaign/);assert.match(aiBudget,/nexus_ai_provider_budget_usage/);
 assert.match(aiBudget,/provider IN \('openai', 'grok'\)/);assert.match(aiBudget,/provider_week_index/);
 const projectMonthly=migrations.find(migration=>migration.name==='016_global_monthly_ai_budget.sql').sql;
 assert.match(projectMonthly,/nexus_ai_global_monthly_budget_usage/);assert.match(projectMonthly,/month_start DATE PRIMARY KEY/);
 assert.match(projectMonthly,/date_trunc\('month', now\(\) AT TIME ZONE 'UTC'\)/);
 assert.match(projectMonthly,/SUM\(usage\.spent_units\)/);assert.match(projectMonthly,/SUM\(usage\.reserved_units\)/);
 const rejectionCache=migrations.at(-1).sql;
 assert.match(rejectionCache,/PRIMARY KEY \(user_id, evaluation_fingerprint\)/);
 assert.match(rejectionCache,/outcome TEXT NOT NULL DEFAULT 'rejected'/);
 assert.match(rejectionCache,/created_at TIMESTAMPTZ NOT NULL DEFAULT now\(\)/);
 assert.doesNotMatch(rejectionCache,/\b(url|source_text|interest|location|quote|reason|prompt|content)\b/i);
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
 assert.throws(()=>assertBackupConfirmed(plan,false),/verify a restorable database backup first/);
 assert.equal(assertBackupConfirmed(plan,true),true);
 assert.equal(assertBackupConfirmed([{name:'003_rate_limits.sql',status:'applied'}],false),true);
});
