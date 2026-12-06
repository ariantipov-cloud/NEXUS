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

test('location prepositions do not count as required topic evidence',()=>{
 const plan=buildQueryPlan('cycling clubs near Da Nang');
 const result=scoreCandidate(plan,{title:'Cycling clubs near Da Nang',body:'Weekly group rides and community routes'});
 assert.equal(plan.anchors.includes('near'),false);
 assert.equal(result.accepted,true);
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

test('tomorrow event searches retain future events instead of applying a past freshness filter',()=>{
 const now=Date.parse('2026-12-06T12:00:00Z'),plan=buildQueryPlan('cycling events tomorrow');
 assert.equal(plan.intent.dateFilter,'future_48h');
 const future=evaluateCandidateConstraints(plan,{title:'Cycling events',body:'Group ride',eventAt:'2026-12-07T09:00:00Z'},now);
 const past=evaluateCandidateConstraints(plan,{title:'Cycling events',body:'Group ride',eventAt:'2026-12-05T09:00:00Z'},now);
 const missing=evaluateCandidateConstraints(plan,{title:'Cycling events',body:'Group ride'},now);
 assert.equal(future.accepted,true);assert.equal(future.date,'pass');
 assert.equal(past.accepted,false);assert.equal(past.date,'reject');
 assert.equal(missing.accepted,false);assert.equal(missing.date,'unknown');
});

test('explicit locations outside the built-in alias list are extracted in Russian and English',()=>{
 const en=buildQueryPlan('best cycling clubs in Da Nang');
 const ru=buildQueryPlan('где купить велосипед в Бангкоке');
 assert.deepEqual(en.intent.locations,['Da Nang']);
 assert.deepEqual(ru.intent.locations,['Бангкоке']);
 assert.equal(scoreCandidate(en,{title:'Best cycling clubs in Da Nang',body:'Weekly group rides'}).accepted,true);
 assert.equal(scoreCandidate(en,{title:'Best cycling clubs in Hanoi',body:'Weekly group rides'}).reason,'required_location_missing');
});

test('generic location extraction does not mistake generic internet and time phrases for places',()=>{
 assert.deepEqual(buildQueryPlan('best cycling news in the next week').intent.locations,[]);
 assert.deepEqual(buildQueryPlan('что происходит в интернете сегодня').intent.locations,[]);
});

test('provider category aliases do not discard compatible local event results',()=>{
 const plan=buildQueryPlan('cycling events in Da Nang');
 const compatible=evaluateCandidateConstraints(plan,{title:'Cycling events in Da Nang',body:'Group ride',category:'events'});
 const incompatible=evaluateCandidateConstraints(plan,{title:'Cycling events in Da Nang',body:'Group ride',category:'classifieds'});
 assert.equal(compatible.accepted,true);assert.equal(compatible.category,'pass');
 assert.equal(incompatible.accepted,false);assert.equal(incompatible.category,'reject');
});

test('global queries are not silently constrained by profile or device location',()=>{
 const plan=buildQueryPlan('emerging battery recycling technologies worldwide',{requiredLocation:'Nha Trang',intent:{location:'Nha Trang'}});
 assert.equal(plan.intent.scope,'global');
 assert.deepEqual(plan.intent.locations,[]);
 assert.equal(plan.intent.requiresLocation,false);
});

test('near-me requests may use the supplied user location as explicit local context',()=>{
 const plan=buildQueryPlan('cycling clubs near me',{requiredLocation:'Nha Trang'});
 assert.equal(plan.intent.scope,'local');
 assert.deepEqual(plan.intent.locations,['nha_trang']);
 assert.equal(plan.intent.requiresLocation,true);
});

test('explicit user location outranks an inferred profile or model default',()=>{
 const plan=buildQueryPlan('cycling clubs in Da Nang',{requiredLocation:'Nha Trang',intent:{location:'Nha Trang'}});
 assert.deepEqual(plan.intent.locations,['Da Nang']);
 const match=scoreCandidate(plan,{title:'Cycling clubs in Da Nang',body:'Weekly rides'});
 assert.equal(match.accepted,true);assert.equal(match.locationCoverage,1);
});


test('explicit near-me scope cannot be overwritten by an upstream global default',()=>{
 const plan=buildQueryPlan('cycling clubs near me',{requiredLocation:'Da Nang',intent:{scope:'global',location:'Nha Trang'}});
 assert.equal(plan.intent.scope,'local');
 assert.deepEqual(plan.intent.locations,['Da Nang']);
 assert.equal(plan.intent.requiresLocation,true);
});

test('upstream local scope activates supplied location context without rewriting global defaults',()=>{
 const local=buildQueryPlan('emerging battery recycling technologies',{requiredLocation:'Seoul',intent:{scope:'local'}});
 const global=buildQueryPlan('emerging battery recycling technologies',{requiredLocation:'Seoul',intent:{scope:'global',location:'Seoul'}});
 assert.equal(local.intent.scope,'local');
 assert.deepEqual(local.intent.locations,['seoul']);
 assert.equal(local.intent.requiresLocation,true);
 assert.equal(global.intent.scope,'global');
 assert.deepEqual(global.intent.locations,[]);
 assert.equal(global.intent.requiresLocation,false);
});


test('global comparisons retain multiple explicitly named countries',()=>{
 const plan=buildQueryPlan('compare emerging battery recycling markets in Brazil and Indonesia',{requiredLocation:'Nha Trang',intent:{location:'Nha Trang'}});
 assert.equal(plan.intent.scope,'global');
 assert.deepEqual(plan.intent.locations,['Brazil','Indonesia']);
 assert.equal(plan.intent.requiresLocation,true);
});

test('between-country comparisons extract both locations without a city-specific alias list',()=>{
 const plan=buildQueryPlan('compare startup ecosystems between Kenya and Chile');
 assert.deepEqual(plan.intent.locations,['Kenya','Chile']);
});

test('language detection recognizes major writing systems without defaulting unknown scripts to Russian',()=>{
 assert.equal(buildQueryPlan('最新の再生可能エネルギー技術').language,'ja');
 assert.equal(buildQueryPlan('한국의 배터리 재활용 시장').language,'ko');
 assert.equal(buildQueryPlan('تقنيات تخزين الطاقة').language,'ar');
 assert.equal(buildQueryPlan('भारत में सौर ऊर्जा बाजार').language,'hi');
 assert.equal(buildQueryPlan('Українські технологічні стартапи').language,'uk');
 assert.equal(buildQueryPlan('новые технологии переработки батарей').language,'ru');
 assert.equal(buildQueryPlan('emerging battery recycling markets').language,'en');
 assert.equal(buildQueryPlan('12345 !!!').language,'und');
});

test('language detection distinguishes Chinese, Thai and Hebrew scripts',()=>{
 assert.equal(buildQueryPlan('中国电池回收市场').language,'zh');
 assert.equal(buildQueryPlan('เทคโนโลยีพลังงานสะอาด').language,'th');
 assert.equal(buildQueryPlan('טכנולוגיות אגירת אנרגיה').language,'he');
});
