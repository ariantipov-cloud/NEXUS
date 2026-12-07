import test from 'node:test';
import assert from 'node:assert/strict';
import {createOwnerSessionIssuer,createHs256Authenticator} from './auth-hs256.mjs';

const loginSecret='owner-login-secret-that-is-long-enough-for-tests';
const signingSecret='signing-secret-that-is-long-enough-for-tests';
const issuer='https://nexus.example';
const audience='nexus-api';

test('owner session issuer returns a short-lived JWT accepted by the API authenticator',async()=>{
 const issue=createOwnerSessionIssuer({loginSecret,signingSecret,issuer,audience,subject:'nexus-owner',clock:()=>1000,expiresInSeconds:900});
 const session=await issue(loginSecret);
 assert.equal(session.tokenType,'Bearer');
 assert.equal(session.expiresAt,1900);
 const authenticate=createHs256Authenticator({secret:signingSecret,issuer,audience,clock:()=>1001});
 const request=new Request('https://nexus.example/api/v1/me/context',{headers:{authorization:'Bearer '+session.accessToken}});
 assert.deepEqual(await authenticate(request),{id:'nexus-owner'});
});

test('owner session issuer rejects incorrect login secrets without issuing a token',async()=>{
 const issue=createOwnerSessionIssuer({loginSecret,signingSecret,issuer,audience,clock:()=>1000});
 assert.equal(await issue('wrong-owner-secret-that-is-long-enough'),null);
 assert.equal(await issue(null),null);
});

test('owner session issuer enforces secret strength and bounded lifetime',()=>{
 assert.throws(()=>createOwnerSessionIssuer({loginSecret:'short',signingSecret,issuer,audience}),/NEXUS_LOGIN_SECRET/);
 const issue=createOwnerSessionIssuer({loginSecret,signingSecret,issuer,audience,clock:()=>1000,expiresInSeconds:999999});
 return issue(loginSecret).then(session=>assert.equal(session.expiresAt,87400));
});
