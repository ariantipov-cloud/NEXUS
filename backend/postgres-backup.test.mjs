import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresBackup} from './postgres-backup.mjs';

test('PostgreSQL backup refuses missing database configuration',async()=>{
 await assert.rejects(()=>createPostgresBackup({databaseUrl:'',storage:{putObject:async()=>({})}}),/backup_missing_DATABASE_URL/);
});

test('PostgreSQL backup refuses missing R2 storage',async()=>{
 await assert.rejects(()=>createPostgresBackup({databaseUrl:'postgres://localhost/db'}),/backup_missing_R2_storage/);
});
