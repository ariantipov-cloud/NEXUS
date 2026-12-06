import test from 'node:test';
import assert from 'node:assert/strict';
import {buildQueryPlan,scoreCandidate,evaluateCandidateConstraints,rankCandidates} from './query-planner.mjs';

test('Russian adjective and case forms retain location and topic anchors',()=>{
 const plan=buildQueryPlan('велосипеды горы нячанг');
 const result=scoreCandidate(plan,{title:'Велосипедный маршрут в горах Нячанга',body:'Утренний велотур по Нячангу'});
 assert.equal(result.accepted,true);
 assert.equal(result.anchorCoverage,1);
 assert.equal(result.locationCoverage,1);
});

test('strict date windows reject undated and future evidence instead of silently accepting it',()=>{
 const plan=buildQueryPlan('cycling club events this week');
 const unknown=evaluateCandidateConstraints(plan,{title:'Cycling club events',body:'Weekly group rides'});
 const future=evaluateCandidateConstraints(plan,{title:'Cycling club events',body:'Weekly group rides',publishedAt:'2027-01-01T00:00:00Z'},Date.parse('2026-12-06T00:00:00Z'));
 const fresh=evaluateCandidateConstraints(plan,{title:'Cycling club events',body:'Weekly group rides',publishedAt:'2026-12-05T00:00:00Z'},Date.parse('2026-12-06T00:00:00Z'));
 assert.equal(unknown.accepted,false);assert.ok(unknown.reasons.includes('date_window_unknown'));
 assert.equal(future.accepted,false);assert.ok(future.reasons.includes('date_window_mismatch'));
 assert.equal(fresh.accepted,true);
});

test('ranking deduplicates equivalent URLs across host aliases and tracking parameters',()=>{
 const plan=buildQueryPlan('cycling club');
 const rows=rankCandidates(plan,[
  {title:'Cycling club',body:'Group rides and weekly routes',url:'https://www.example.test/club/?utm_source=one&gclid=abc'},
  {title:'Cycling club',body:'Group rides and weekly routes',url:'https://example.test/club?ref=two'}
 ]);
 assert.equal(rows.length,1);
});
