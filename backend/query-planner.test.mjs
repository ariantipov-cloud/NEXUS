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

test('mixed-language queries select the dominant script for provider localization',()=>{
 assert.equal(buildQueryPlan('AI мероприятия в Нячанге').language,'ru');
 assert.equal(buildQueryPlan('best кафе in Nha Trang').language,'en');
 assert.equal(buildQueryPlan('велосипедный клуб').language,'ru');
 assert.equal(buildQueryPlan('cycling club').language,'en');
 assert.equal(buildQueryPlan('12345').language,'und');
});

test('semantic search queries may explore an indirect angle without repeating every original anchor',()=>{
 const plan=buildQueryPlan('increase income as an electrical engineer',{maxVariants:5,semanticVariants:['power grid storage consulting demand']});
 assert.ok(plan.variants.some(row=>row.source==='semantic'&&row.query==='power grid storage consulting demand'));
});

test('neutral English and Russian pair framing stays in provider retrieval but not scoring',()=>{
 const cases=[
  {base:'gyroid infill',conjunction:'gyroid and infill',question:'What is the relationship between gyroid and infill?',expectedScoringQuery:['gyroid infill','gyroid infill','gyroid infill'],expectedScoreAnchors:[['gyroid','infill'],['gyroid','infill'],['gyroid','infill']],expectedRetrievalAnchors:[['gyroid','infill'],['gyroid','infill'],['what','relationship','between','gyroid','infill']],expectedRetrievalQueries:[['gyroid infill'],['gyroid and infill','gyroid infill'],['What is the relationship between gyroid and infill?','what relationship between gyroid infill']]},
  {base:'севооборот углерод почвы',conjunction:'севооборот и углерод почвы',question:'Как связаны севооборот и углерод почвы?',expectedScoringQuery:['севооборот углерод почвы','севооборот углерод почвы','севооборот углерод почвы'],expectedScoreAnchors:[['севооборот','углерод','почвы'],['севооборот','углерод','почвы'],['севооборот','углерод','почвы']],expectedRetrievalAnchors:[['севооборот','углерод','почвы'],['севооборот','углерод','почвы'],['как','связаны','севооборот','углерод','почвы']],expectedRetrievalQueries:[['севооборот углерод почвы'],['севооборот и углерод почвы','севооборот углерод почвы'],['Как связаны севооборот и углерод почвы?','как связаны севооборот углерод почвы']]}
 ];
 for(const item of cases){
  const plans=[buildQueryPlan(item.base),buildQueryPlan(item.conjunction),buildQueryPlan(item.question)];
  assert.deepEqual(plans.map(plan=>plan.execution.map(row=>row.query)),item.expectedRetrievalQueries);
  assert.deepEqual(plans.map(plan=>plan.original),[item.base,item.conjunction,item.question]);
  assert.deepEqual(plans.map(plan=>plan.anchors),item.expectedRetrievalAnchors);
  assert.deepEqual(plans.map(plan=>plan.retrievalAnchors),item.expectedRetrievalAnchors);
  assert.deepEqual(plans.map(plan=>plan.scoringAnchors),item.expectedScoreAnchors);
  assert.deepEqual(plans.map(plan=>plan.scoringQuery),item.expectedScoringQuery);
  assert.deepEqual(plans[0].intent,plans[1].intent);
  assert.deepEqual(plans[0].intent,plans[2].intent);
 }
});

test('neutral pair forms keep scores, decisions, reasons, and rank order while topic anchors remain required',()=>{
 const cases=[
  ['gyroid infill','gyroid and infill','What is the relationship between gyroid and infill?'],
  ['севооборот углерод почвы','севооборот и углерод почвы','Как связаны севооборот и углерод почвы?']
 ];
 for(const [base,conjunction,question] of cases){
  const plans=[base,conjunction,question].map(query=>buildQueryPlan(query));
  const candidates=[
   {id:'both-adjacent',title:base==='gyroid infill'?'Gyroid infill performance':'Севооборот углерод почвы',body:'The source discusses both requested topics.'},
   {id:'both-separated',title:base==='gyroid infill'?'Study of gyroid and infill mechanics':'Исследование севооборота и углерода почвы',body:'Evidence links the two topics.'},
   {id:'only-first-topic',title:base==='gyroid infill'?'Gyroid structures':'Севооборот полевых культур',body:'Only the first requested topic is covered.'}
  ];
  const ranked=plans.map(plan=>rankCandidates(plan,candidates,{limit:10}).map(row=>({id:row.id,score:row.match.score,reason:row.match.reason,matched:row.match.matchedAnchors,missing:row.match.missingAnchors})));
  assert.deepEqual(ranked[1],ranked[0]);
  assert.deepEqual(ranked[2],ranked[0]);
  assert.deepEqual(ranked[0].map(row=>row.id),['both-adjacent','both-separated']);
  for(const plan of plans){
   const score=scoreCandidate(plan,candidates[2]);
   assert.equal(score.accepted,false);
   assert.equal(score.reason,'insufficient_topic_evidence');
   assert.ok(score.missingAnchors.length>=1);
  }
 }
});

test('question-like topic words outside the neutral pair frame remain scoring anchors',()=>{
 const plan=buildQueryPlan('employee relationship benefits');
 assert.equal(plan.scoringQuery,plan.original);
 assert.deepEqual(plan.anchors,['employee','relationship','benefits']);
 assert.deepEqual(plan.scoringAnchors,plan.anchors);
});

test('hard location, date, and source-scope constraints reject unverified candidates',()=>{
 const now=Date.parse('2026-12-08T00:00:00Z');
 const plan=buildQueryPlan('battery storage opportunities',{intent:{location:'Seoul',locations:['seoul'],dateFilter:'7d',sourceScope:'web'}});
 const missing= evaluateCandidateConstraints(plan,{provider:'telegram',url:'https://t.me/channel/1',title:'Battery storage consulting'} ,now);
 assert.equal(missing.accepted,false);assert.ok(missing.reasons.includes('source_scope_mismatch'));assert.ok(missing.reasons.includes('required_location_missing:seoul'));assert.ok(missing.reasons.includes('date_unverified'));
 const stale=evaluateCandidateConstraints(plan,{provider:'web',url:'https://example.test/story',title:'Battery storage Seoul consulting',location:'Seoul',publishedAt:'2026-11-01T00:00:00Z'},now);
 assert.equal(stale.accepted,false);assert.ok(stale.reasons.includes('date_window_mismatch'));
});

test('official-only intent rejects unknown publisher domains',()=>{
 const plan=buildQueryPlan('battery regulation',{intent:{sourceScope:'official'}});
 assert.equal(evaluateCandidateConstraints(plan,{provider:'hackernews',url:'https://example.test/story',title:'Battery regulation update'}).accepted,false);
 assert.equal(evaluateCandidateConstraints(plan,{provider:'web',url:'https://energy.gov/story',title:'Battery regulation update'}).accepted,true);
});

test('rankCandidates reports dedupe and limit gates without changing selected rows',()=>{
 const plan=buildQueryPlan('battery storage'),rejections=[];
 const candidate={title:'Battery storage report',body:'The battery storage report describes a new project.',url:'https://example.test/report'};
 const selected=rankCandidates(plan,[candidate,{...candidate,url:'https://example.test/report?utm_source=worker'},{...candidate,url:'https://example.test/second'}],{limit:1,onReject:code=>rejections.push(code)});
 assert.deepEqual(selected.map(row=>row.url),['https://example.test/report']);
 assert.deepEqual(rejections,['duplicate_candidate','rank_limit_exceeded']);
});

test('rankCandidates reports a fixed score-threshold reason after anchor gates pass',()=>{
 const rejections=[],plan=buildQueryPlan('battery storage market startup tools');
 const selected=rankCandidates(plan,[{title:'Battery overview',body:'Storage market',url:'https://example.test/weak-score'}],{onReject:code=>rejections.push(code)});
 assert.equal(selected.length,0);
 assert.deepEqual(rejections,['score_weak_overall_match']);
});
