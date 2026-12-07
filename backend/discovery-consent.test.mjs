import test from 'node:test';
import assert from 'node:assert/strict';
import {buildConsentScopedDiscoveryContext} from './discovery-service.mjs';

test('discovery consent allows profile interests and active intentions when explicitly enabled',()=>{
 const result=buildConsentScopedDiscoveryContext({
  interests:['cycling','photography'],
  location:{city:'Nha Trang',country:'Vietnam'},
  privacy:{allowProfileLearning:true,useLocation:true}
 },[{id:'intent-1',title:'Find local customers',status:'active'}]);
 assert.deepEqual(result.profile.interests,['cycling','photography']);
 assert.equal(result.profile.location.city,'Nha Trang');
 assert.equal(result.intentions.length,1);
 assert.equal(result.learningAllowed,true);
});

test('discovery consent blocks profile interests and intentions when opted out',()=>{
 const result=buildConsentScopedDiscoveryContext({
  interests:['cycling'],
  location:{city:'Nha Trang',country:'Vietnam'},
  privacy:{allowProfileLearning:false,useLocation:false}
 },[{id:'intent-1',title:'Find local customers',status:'active'}]);
 assert.deepEqual(result.profile.interests,['cycling']);
 assert.equal(result.profile.location,null);
 assert.equal(result.intentions.length,1);
 assert.equal(result.learningAllowed,false);
});

test('location consent remains independent from profile learning consent',()=>{
 const result=buildConsentScopedDiscoveryContext({
  interests:['cycling'],
  location:{city:'Nha Trang'},
  privacy:{allowProfileLearning:true,useLocation:false}
 },[]);
 assert.deepEqual(result.profile.interests,['cycling']);
 assert.equal(result.profile.location,null);
});
