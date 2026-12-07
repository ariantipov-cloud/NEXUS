import test from 'node:test';
import assert from 'node:assert/strict';
import {createProfile,createIntention,profileContext} from './profile-model.mjs';
test('profile normalizes interests and privacy defaults',()=>{const p=createProfile({interests:['music','music',' boxing '],location:{city:'Nha Trang'}});assert.deepEqual(p.interests,['music','boxing']);assert.equal(p.privacy.useLocation,false);});
test('profile normalizes all supported structured interest labels',()=>{const p=createProfile({interests:[{name:'boxing'},{topic:'music'},{title:'photography'},{label:'hiking'},{value:'climbing'},'boxing']});assert.deepEqual(p.interests,['boxing','music','photography','hiking','climbing']);});
test('location is hidden from context without explicit consent',()=>{const c=profileContext({location:{city:'Nha Trang'},privacy:{useLocation:false}},[]);assert.equal(c.location,null);});
test('active intentions are included and paused intentions excluded',()=>{const c=profileContext({},[{title:'Find cycling club',status:'active'},{title:'Old plan',status:'paused'}]);assert.equal(c.activeIntentions.length,1);});
test('intention title is required and priority is clamped',()=>{assert.throws(()=>createIntention({}),/required/);assert.equal(createIntention({title:'Find a club',priority:99}).priority,5);});

test('profile context exposes the current learning consent without exposing an unconsented location',()=>{
 const context=profileContext({language:'ru',timezone:'Asia/Ho_Chi_Minh',preferredSources:['telegram'],location:{city:'Nha Trang'},privacy:{useLocation:false,allowProfileLearning:false,allowNotifications:true}},[]);
 assert.equal(context.privacy.allowProfileLearning,false);
 assert.equal(context.privacy.allowNotifications,true);
 assert.equal(context.location,null);
 assert.equal(context.timezone,'Asia/Ho_Chi_Minh');
 assert.deepEqual(context.preferredSources,['telegram']);
});

test('profile owner can manage a saved city without granting search-location consent',()=>{
 const context=profileContext({location:{city:'Nha Trang',radiusKm:15},privacy:{useLocation:false}},[]);
 assert.equal(context.location,null);
 assert.equal(context.savedLocation.city,'Nha Trang');
 assert.equal(context.savedLocation.radiusKm,15);
});
