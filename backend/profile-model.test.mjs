import test from 'node:test';
import assert from 'node:assert/strict';
import {createProfile,createIntention,profileContext} from './profile-model.mjs';
test('profile normalizes interests and privacy defaults',()=>{const p=createProfile({interests:['music','music',' boxing '],location:{city:'Nha Trang'}});assert.deepEqual(p.interests,['music','boxing']);assert.equal(p.privacy.useLocation,false);});
test('location is hidden from context without explicit consent',()=>{const c=profileContext({location:{city:'Nha Trang'},privacy:{useLocation:false}},[]);assert.equal(c.location,null);});
test('active intentions are included and paused intentions excluded',()=>{const c=profileContext({},[{title:'Find cycling club',status:'active'},{title:'Old plan',status:'paused'}]);assert.equal(c.activeIntentions.length,1);});
test('intention title is required and priority is clamped',()=>{assert.throws(()=>createIntention({}),/required/);assert.equal(createIntention({title:'Find a club',priority:99}).priority,5);});
