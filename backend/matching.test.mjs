import test from 'node:test';
import assert from 'node:assert/strict';
import {matchCandidate,rankForProfile} from './matching.mjs';
test('exclusions are hard blocks',()=>{const r=matchCandidate({title:'Boxing event'}, {exclusions:['boxing']},[]);assert.equal(r.accepted,false);assert.equal(r.reason,'excluded_by_user');});
test('requires a personal signal before creating a match',()=>{const r=matchCandidate({title:'Public event',body:'Open community gathering'}, {},[]);assert.equal(r.accepted,false);assert.equal(r.score,0);});
test('active intention creates an explainable match',()=>{const r=matchCandidate({title:'Beginner cycling club',body:'Weekly group rides'}, {},[{title:'Find a cycling club',keywords:['cycling','club'],status:'active',priority:5}]);assert.equal(r.accepted,true);assert.equal(r.reason,'profile_match');assert.equal(r.matchedIntentions.length,1);});
test('paused intention is ignored',()=>{const r=matchCandidate({title:'Cycling club'}, {},[{title:'Find cycling club',status:'paused'}]);assert.equal(r.accepted,false);});
test('ranking sorts by match score',()=>{const rows=rankForProfile([{id:'a',title:'Cycling club',body:'Group rides'},{id:'b',title:'Cycling',body:'Rides'}],{interests:['cycling','club']},[{title:'Find a cycling club',keywords:['cycling','club'],status:'active',priority:5}]);assert.ok(rows.length>0);assert.ok(rows[0].match.score>=rows.at(-1).match.score);});
test('detects and explains a real intersection of two distinct interests',()=>{const r=matchCandidate({title:'Photography workshop for cycling events',body:'Learn to shoot local bike races'}, {interests:['photography','cycling']},[]);assert.equal(r.accepted,true);assert.equal(r.synergy.detected,true);assert.equal(r.synergy.interestCount,2);assert.match(r.explanations.join(' '),/Пересечение интересов/);});
test('does not label a one-interest match as a synergy',()=>{const r=matchCandidate({title:'Photography exhibition'}, {interests:['photography','cycling']},[]);assert.equal(r.accepted,true);assert.equal(r.synergy.detected,false);});
test('synergy discoveries rank ahead of single-interest matches',()=>{const rows=rankForProfile([{id:'single',title:'Photography exhibition'},{id:'cross',title:'Photography workshop for cycling events'}],{interests:['photography','cycling']},[]);assert.equal(rows[0].candidate.id,'cross');});
test('one incidental word does not satisfy a multi-word interest',()=>{const r=matchCandidate({title:'Photography exhibition',body:'A general art event'}, {interests:['photography cycling']},[]);assert.equal(r.accepted,false);assert.equal(r.synergy.detected,false);});
test('partial coverage of a multi-word interest cannot create synergy',()=>{const r=matchCandidate({title:'Photography workshop for cycling events'}, {interests:['photography cycling','event planning']},[]);assert.equal(r.accepted,true);assert.equal(r.synergy.detected,false);});
test('Russian morphology preserves direct evidence for two interests',()=>{const r=matchCandidate({title:'Велосипеды и горы Нячанг',body:'Маршрут для велосипедов в горах'}, {interests:['велосипеды','горы Нячанг']},[]);assert.equal(r.accepted,true);assert.equal(r.synergy.detected,true);assert.equal(r.synergy.interestCount,2);});
test('matching accepts structured profile interests and detects their intersection',()=>{const r=matchCandidate({title:'Велосипеды и горы Нячанг',body:'Маршрут для велосипедов в горах'}, {interests:[{name:'велосипеды'},{topic:'горы Нячанг'}]},[]);assert.equal(r.accepted,true);assert.equal(r.synergy.detected,true);assert.equal(r.synergy.interestCount,2);});
test('matching retains OSM context coverage for multiple string interests',()=>{const r=matchCandidate({title:'Hon Chong Beach Park',body:'natural: beach; leisure: park; beach coast swimming sea outdoor recreation nature walking picnic',location:'Nha Trang'}, {interests:['nature','swimming'],location:{city:'Nha Trang'}},[]);assert.equal(r.accepted,true);assert.deepEqual(r.matchedInterests,['nature','swimming']);});
test('short technical interests such as AI remain matchable',()=>{const r=matchCandidate({title:'AI research tools for teams'}, {interests:['AI']},[]);assert.equal(r.accepted,true);assert.deepEqual(r.matchedInterests,['ai']);});
test('a generic location or temporal word cannot fabricate semantic synergy',()=>{const r=matchCandidate({title:'Утренний хоккей в Нячанге'}, {interests:['рассветы','спорт']},[]);assert.equal(r.synergy.detected,false);});

test('two interests in separate sentences do not create lexical synergy',()=>{
 const r=matchCandidate({title:'Photography exhibition. Cycling event schedule.'},{interests:['photography','cycling']},[]);
 assert.equal(r.accepted,true);
 assert.equal(r.synergy.detected,false);
});
