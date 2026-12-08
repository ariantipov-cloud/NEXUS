import test from 'node:test';
import assert from 'node:assert/strict';
import {understandQueryFree,rankCandidatesFree} from './free-intelligence.mjs';
import {createProfile,profileContext} from './profile-model.mjs';

test('profile normalization accepts structured interest labels without leaking object strings',()=>{
 const profile=createProfile({interests:[{name:'boxing'},{title:'music'},'boxing']});
 assert.deepEqual(profile.interests,['boxing','music']);
});
test('free understanding accepts topic-shaped profile interests',()=>{
 const understood=understandQueryFree('find boxing events',{interests:[{topic:'boxing'}]});
 assert.ok(understood.profileOverlap>=1);
});
test('free understanding consumes canonical activeIntentions and their keywords',()=>{
 const context=profileContext({interests:['boxing'],privacy:{useLocation:true},location:{city:'Nha Trang'}},[
  {title:'Find a swimming club',keywords:['swimming','pool'],status:'active'},
  {title:'Old plan',keywords:['cycling'],status:'paused'}
 ]);
 const understood=understandQueryFree('find boxing events',context);
 assert.ok(understood.profileOverlap>=1);
 assert.ok(understood.discoveryAngles.some(x=>x.topic==='boxing')===false);
 assert.equal(understood.location,'Nha Trang');
});
test('free understanding does not use a private location without consent',()=>{
 const understood=understandQueryFree('найди мероприятия по боксу',{location:{city:'Nha Trang'},privacy:{useLocation:false}});
 assert.equal(understood.location,null);
});
test('free ranking accepts object-shaped interests and returns deterministic score',()=>{
 const rows=rankCandidatesFree('найди клуб бокса',{},[
  {title:'Клуб бокса',body:'Тренировки для начинающих',url:'https://example.com/boxing'}
 ],{interests:[{label:'boxing'}]});
 assert.equal(rows.length,1);
 assert.equal(rows[0].rankingMode,'free');
 assert.ok(rows[0].freeRelevance>0);
});
