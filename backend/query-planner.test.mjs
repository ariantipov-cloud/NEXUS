import test from 'node:test';
import assert from 'node:assert/strict';
import {buildQueryPlan,scoreCandidate} from './query-planner.mjs';

test('Russian adjective and case forms retain location and topic anchors',()=>{
 const plan=buildQueryPlan('велосипеды горы нячанг');
 const result=scoreCandidate(plan,{title:'Велосипедный маршрут в горах Нячанга',body:'Утренний велотур по Нячангу'});
 assert.equal(result.accepted,true);
 assert.equal(result.anchorCoverage,1);
 assert.equal(result.locationCoverage,1);
});
