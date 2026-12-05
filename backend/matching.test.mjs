import test from 'node:test';
import assert from 'node:assert/strict';
import {matchCandidate,rankForProfile} from './matching.mjs';
test('exclusions are hard blocks',()=>{const r=matchCandidate({title:'Boxing event'}, {exclusions:['boxing']},[]);assert.equal(r.accepted,false);assert.equal(r.reason,'excluded_by_user');});
test('requires a personal signal before creating a match',()=>{const r=matchCandidate({title:'Public event',body:'Open community gathering'}, {},[]);assert.equal(r.accepted,false);assert.equal(r.score,0);});
test('active intention creates an explainable match',()=>{const r=matchCandidate({title:'Beginner cycling club',body:'Weekly group rides'}, {},[{title:'Find a cycling club',keywords:['cycling','club'],status:'active',priority:5}]);assert.equal(r.accepted,true);assert.equal(r.reason,'profile_match');assert.equal(r.matchedIntentions.length,1);});
test('paused intention is ignored',()=>{const r=matchCandidate({title:'Cycling club'}, {},[{title:'Find cycling club',status:'paused'}]);assert.equal(r.accepted,false);});
test('ranking sorts by match score',()=>{const rows=rankForProfile([{id:'a',title:'Cycling club',body:'Group rides'},{id:'b',title:'Cycling',body:'Rides'}],{interests:['cycling','club']},[{title:'Find a cycling club',keywords:['cycling','club'],status:'active',priority:5}]);assert.ok(rows.length>0);assert.ok(rows[0].match.score>=rows.at(-1).match.score);});
