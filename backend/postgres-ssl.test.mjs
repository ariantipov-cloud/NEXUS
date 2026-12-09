import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from 'pg';
import {postgresPoolOptions,postgresSslOptions} from './postgres-ssl.mjs';

test('PostgreSQL verifies TLS certificates by default and for secure modes',()=>{
  assert.deepEqual(postgresSslOptions({}),{rejectUnauthorized:true});
  assert.deepEqual(postgresSslOptions({PGSSLMODE:'require'}),{rejectUnauthorized:true});
  assert.deepEqual(postgresSslOptions({PGSSLMODE:'verify-full'}),{rejectUnauthorized:true});
});

test('PostgreSQL TLS can be disabled only for explicit loopback test databases',()=>{
  assert.equal(postgresSslOptions({PGSSLMODE:'disable'},'postgres://postgres@127.0.0.1:5432/nexus_test_local'),false);
  assert.equal(postgresSslOptions({PGSSLMODE:'disable'},'postgres://postgres@[::1]:5432/nexus_test_local'),false);
  assert.throws(()=>postgresSslOptions({PGSSLMODE:'disable'},'postgres://postgres@db.example.test/nexus'),/loopback/);
  assert.throws(()=>postgresSslOptions({PGSSLMODE:'disable'},'postgres://postgres@postgres.railway.internal/nexus'),/loopback/);
  assert.throws(()=>postgresSslOptions({},'postgres://postgres@db.example.test/nexus?sslmode=disable'),/loopback/);
  assert.throws(()=>postgresSslOptions({PGSSLMODE:'disable'}),/loopback/);
  assert.deepEqual(postgresSslOptions({PGSSLMODE:'prefer'}),{rejectUnauthorized:true});
});

test('Railway private TLS verification bypass requires explicit staging mode and private Railway DNS',()=>{
  const url='postgresql://nexus:unused@postgres.railway.internal:5432/nexus?sslmode=require';
  assert.deepEqual(postgresSslOptions({RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_DATABASE_TLS_MODE:'railway-staging-private'},url),{rejectUnauthorized:false});
  assert.deepEqual(postgresSslOptions({RAILWAY_ENVIRONMENT_NAME:'production',NEXUS_DATABASE_TLS_MODE:'railway-staging-private'},url),{rejectUnauthorized:true});
  assert.deepEqual(postgresSslOptions({RAILWAY_ENVIRONMENT_NAME:'staging'},url),{rejectUnauthorized:true});
  assert.deepEqual(postgresSslOptions({RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_DATABASE_TLS_MODE:'railway-staging-private'},'postgresql://nexus:unused@db.example.test:5432/nexus'),{rejectUnauthorized:true});
  assert.deepEqual(postgresSslOptions({RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_DATABASE_TLS_MODE:'railway-staging-private'},'postgresql://nexus:unused@postgres.proxy.rlwy.net:5432/nexus'),{rejectUnauthorized:true});
});

test('node-postgres options prevent DATABASE_URL SSL query parameters from overriding TLS policy',()=>{
  const staging=postgresPoolOptions({RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_DATABASE_TLS_MODE:'railway-staging-private'},'postgresql://nexus:unused@postgres.railway.internal:5432/nexus?sslmode=require&application_name=nexus');
  assert.deepEqual(staging.ssl,{rejectUnauthorized:false});
  assert.equal(new URL(staging.connectionString).searchParams.has('sslmode'),false);
  assert.equal(new URL(staging.connectionString).searchParams.get('application_name'),'nexus');
  assert.equal(new Client(staging).connectionParameters.ssl.rejectUnauthorized,false);

  for(const query of ['sslmode=require','sslmode=no-verify']){
    const external=postgresPoolOptions({},`postgresql://nexus:unused@db.example.test:5432/nexus?${query}`);
    assert.deepEqual(external.ssl,{rejectUnauthorized:true});
    const sanitized=new URL(external.connectionString);
    assert.equal(sanitized.searchParams.has('sslmode'),false);
    assert.equal(sanitized.searchParams.has('ssl'),false);
    assert.equal(new Client(external).connectionParameters.ssl.rejectUnauthorized,true);
  }
  assert.throws(()=>postgresPoolOptions({},'postgresql://nexus:unused@db.example.test:5432/nexus?ssl=0'),/loopback/);
  assert.equal(postgresPoolOptions({},'postgresql://nexus:unused@127.0.0.1:5432/nexus?sslmode=disable').ssl,false);
  assert.throws(()=>postgresPoolOptions({RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_DATABASE_TLS_MODE:'railway-staging-private'},'postgresql://nexus:unused@postgres.railway.internal/nexus?sslrootcert=/tmp/ca.pem'),/certificate parameters/);
});
