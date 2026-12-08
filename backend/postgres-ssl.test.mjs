import test from 'node:test';
import assert from 'node:assert/strict';
import {postgresSslOptions} from './postgres-ssl.mjs';

test('PostgreSQL verifies TLS certificates by default and for secure modes',()=>{
  assert.deepEqual(postgresSslOptions({}),{rejectUnauthorized:true});
  assert.deepEqual(postgresSslOptions({PGSSLMODE:'require'}),{rejectUnauthorized:true});
  assert.deepEqual(postgresSslOptions({PGSSLMODE:'verify-full'}),{rejectUnauthorized:true});
});

test('PostgreSQL TLS can be disabled only for explicit loopback test databases',()=>{
  assert.equal(postgresSslOptions({PGSSLMODE:'disable'},'postgres://postgres@127.0.0.1:5432/nexus_test_local'),false);
  assert.equal(postgresSslOptions({PGSSLMODE:'disable'},'postgres://postgres@[::1]:5432/nexus_test_local'),false);
  assert.throws(()=>postgresSslOptions({PGSSLMODE:'disable'},'postgres://postgres@db.example.test/nexus'),/loopback/);
  assert.throws(()=>postgresSslOptions({PGSSLMODE:'disable'}),/loopback/);
  assert.deepEqual(postgresSslOptions({PGSSLMODE:'prefer'}),{rejectUnauthorized:true});
});
