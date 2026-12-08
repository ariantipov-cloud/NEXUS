import test from 'node:test';
import assert from 'node:assert/strict';
import {createHs256Authenticator,createOwnerSessionIssuer} from './auth-hs256.mjs';

test('owner session token is verified by the existing HS256 authenticator and expires',async()=>{
 let now=1700000000;
 const secret='s'.repeat(48),loginSecret='l'.repeat(48),issuer='https://nexus.test',audience='nexus-pwa';
 const issue=createOwnerSessionIssuer({loginSecret,signingSecret:secret,issuer,audience,subject:'owner-user',clock:()=>now,expiresInSeconds:900});
 const authenticate=createHs256Authenticator({secret,issuer,audience,clock:()=>now});
 const session=await issue(loginSecret);
 assert.equal(session.tokenType,'Bearer');assert.equal(session.expiresAt,now+900);
 const request=token=>new Request('https://nexus.test/api/v1/me/context',{headers:{authorization:'Bearer '+token}});
 assert.deepEqual(await authenticate(request(session.accessToken)),{id:'owner-user'});
 now=session.expiresAt+31;
 assert.equal(await authenticate(request(session.accessToken)),null);
});

test('owner session issuer rejects short secrets and wrong credentials',async()=>{
 assert.throws(()=>createOwnerSessionIssuer({loginSecret:'short',signingSecret:'s'.repeat(32),issuer:'iss',audience:'aud'}),/at least 32 bytes/);
 const issue=createOwnerSessionIssuer({loginSecret:'l'.repeat(32),signingSecret:'s'.repeat(32),issuer:'iss',audience:'aud'});
 assert.equal(await issue('wrong'),null);
});