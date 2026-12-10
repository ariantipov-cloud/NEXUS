import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiscoveryService} from './discovery-service.mjs';
import {hashPrimarySourceText} from './bridge-discovery.mjs';

test('current verified pairs reach the personal feed without changing the opportunity scan or learning from opted-out feedback',async()=>{
 const body='A recording of oscillations can locate a hidden fracture.',hash=hashPrimarySourceText(body);
 const pair={id:'p',url:'https://fixture.test/report',title:'Lab report',body,summary:body,sourceType:'github'};
 const ordinary={id:'o',url:'https://fixture.test/news',title:'acoustics newsletter',body:'An acoustics field note.',verifiedPair:true};
 const annotation={code:'openai_bridge_evaluation',evaluator:'openai',score:.94,quote:body,text:'A checked connection.',sourceUrl:pair.url,pairBinding:{topics:['acoustics','inspection'],location:null,sourceTextHash:hash}};
 let learning=false,events=[],hidden=[],expired=false,sourceHash=hash,exclusions=[],scans=[],lookups=0;
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:['acoustics'],exclusions,privacy:{allowProfileLearning:learning}})},
  intentions:{list:async()=>[{title:'inspection',status:'active',expiresAt:expired?'2000-01-01':null}]},
  observations:{listRecent:async()=>[ordinary,pair]},
  matches:{listPairEvaluations:async(uid,ids)=>{lookups++;return uid==='A'&&ids.includes('p')?[{id:'owner-match',observation_id:'p',explanation:[annotation],source_hash:sourceHash}]:[];},upsert:async(_,id,score,explanation)=>({id:'match-'+id,explanation})},
  feedback:{listForUser:async()=>events,listSuppressed:async()=>hidden},
  opportunityEngine:{discover:async input=>{scans.push(input.signals.map(s=>s.id));return{items:[],diagnostics:{}};}}
 });
 const feed=async(uid='A',limit=1)=>(await service.discover(uid,{limit})).items;
 const first=await feed();assert.equal(first[0].id,'p');assert.equal(first[0].matchRecordId,'owner-match');assert.equal(first[0].match.explanations[0].quote,body);
 assert.deepEqual(await feed(),first);assert.equal(lookups,2);assert.deepEqual(scans,[['o'],['o']]);
 for(const type of ['useful','save']){
  events=[{candidateId:'o',type,confidence:'strong'}];
  assert.deepEqual(await feed(),first);assert.equal((await feed('A',2))[1].feedback.type,type);
 }
 learning=true;assert.equal((await feed())[0].id,'o');learning=false;
 hidden=['p'];assert.equal((await feed())[0].id,'o');hidden=[];
 for(const invalidate of [()=>{expired=true;},()=>{sourceHash=hashPrimarySourceText('Shorter updated report.');},()=>{exclusions=['fracture'];}]){
  invalidate();assert.ok((await feed('A',2)).every(c=>!c.verifiedPair));expired=false;sourceHash=hash;exclusions=[];
 }
 assert.ok((await feed('B',2)).every(c=>!c.verifiedPair));
});

test('discovery service uses unified engine and persists the selected evidence match',async()=>{
 const writes=[];
 const service=createDiscoveryService({
  profiles:{get:async()=>({userId:'u1',interests:['cycling'],exclusions:[]}),upsert:async(_,p)=>p},
  intentions:{list:async()=>[],get:async()=>null,insert:async(_,x)=>x,update:async()=>({})},
  observations:{listRecent:async()=>[{id:'obs-1',provider:'web',content:{title:'Cycling club for beginners',body:'Weekly group rides'},provenance:{url:'https://example.test/cycling'},temporal:{publishedAt:new Date().toISOString()}}]},
  matches:{upsert:async(userId,candidateId,score,explanations)=>{writes.push({userId,candidateId,score,explanations});return{id:'match-1'};},getForUser:async()=>null},
  feedback:{insert:async(_,x)=>x}
 });
 const out=await service.discover('u1',{limit:5});
 assert.equal(out.scanned,1);
 assert.equal(out.matched,1);
 assert.equal(out.items[0].candidate.id,'obs-1');
 assert.equal(out.items[0].matchRecordId,'match-1');
 assert.equal(writes[0].candidateId,'obs-1');
 assert.ok(out.diagnostics.engineVersion);
});

test('discovery service excludes stale and undated Hacker News rows from feed and opportunity scan',async()=>{
 const now=Date.now(),seen={feed:[],opportunities:[]};
 const observations=[
  {id:'hn-fresh',provider:'hackernews',sourceType:'hackernews',title:'Coding agent released this week',body:'A coding agent tool',publishedAt:new Date(now-2*86400000).toISOString()},
  {id:'hn-stale',provider:'hackernews',sourceType:'hackernews',title:'Old coding agent project',body:'A coding agent tool',publishedAt:new Date(now-31*86400000).toISOString()},
  {id:'hn-undated',provider:'hackernews',sourceType:'hackernews',title:'Undated coding agent project',body:'A coding agent tool',publishedAt:null},
  {id:'other-source',provider:'github',sourceType:'github',title:'Coding agent project',body:'A coding agent tool',publishedAt:new Date(now-31*86400000).toISOString()}
 ];
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:['coding agent']}),upsert:async()=>({})},
  intentions:{list:async()=>[],get:async()=>null,insert:async()=>({}),update:async()=>({})},
  observations:{listRecent:async()=>observations},
  matches:{upsert:async()=>({id:'match'}),getForUser:async()=>null},
  feedback:{insert:async()=>({}),listSuppressed:async()=>[]},
  engine:{discover:async input=>(seen.feed=input.candidates.map(x=>x.id),{items:[],diagnostics:{}})},
  opportunityEngine:{discover:async input=>(seen.opportunities=input.signals.map(x=>x.id),{items:[],diagnostics:{}})}
 });
 const out=await service.discover('fresh-user');
 assert.deepEqual(seen.feed,['hn-fresh','other-source']);
 assert.deepEqual(seen.opportunities,['hn-fresh','other-source']);
 assert.equal(out.scanned,2);
 assert.equal(out.diagnostics.staleHackerNewsCount,2);
 assert.equal(out.diagnostics.suppressedCount,0);
});

test('discovery service still requires an authenticated user',async()=>{
 const service=createDiscoveryService({profiles:{},intentions:{},observations:{},matches:{},feedback:{}});
 await assert.rejects(()=>service.discover('',{}),/Authenticated userId/);
});

test('intention listing presents elapsed active intentions as expired',async()=>{
 const expiresAt=new Date(Date.now()-60_000).toISOString();
 let requestedUser=null;
 const service=createDiscoveryService({profiles:{},intentions:{list:async userId=>(requestedUser=userId,[{id:'expired-1',userId,title:'Old search',status:'active',expiresAt},{id:'current-1',userId,title:'Current search',status:'active',expiresAt:null}])},observations:{},matches:{},feedback:{}});
 const result=await service.listIntentions('tenant-a');
 assert.equal(requestedUser,'tenant-a');
 assert.equal(result.find(item=>item.id==='expired-1').status,'expired');
 assert.equal(result.find(item=>item.id==='current-1').status,'active');
});

test('discovery service loads a tenant-scoped knowledge graph for bridge matching',async()=>{
 let requestedUser=null,receivedGraph=null;
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:[]}),upsert:async()=>({})},
  intentions:{list:async()=>[],get:async()=>null,insert:async()=>({}),update:async()=>({})},
  observations:{listRecent:async()=>[]},
  matches:{upsert:async()=>({id:'match'}),getForUser:async()=>null},
  feedback:{insert:async()=>({})},
  knowledge:{listGraph:async(userId)=>{requestedUser=userId;return{entities:[{id:'e1'}],relationships:[]};}},
  engine:{discover:async(input)=>{receivedGraph=input.knowledgeGraph;return{items:[],diagnostics:{}};}}
 });
 await service.discover('tenant-graph');
 assert.equal(requestedUser,'tenant-graph');
 assert.deepEqual(receivedGraph.entities,[{id:'e1'}]);
});

test('discovery service learns ranking from feedback only when profile learning is enabled',async()=>{
 let modelSeen=null,feedbackUser=null;
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:['research'],privacy:{allowProfileLearning:true}}),upsert:async()=>({})},
  intentions:{list:async()=>[],get:async()=>null,insert:async()=>({}),update:async()=>({})},
  observations:{listRecent:async()=>[{id:'obs-feedback',provider:'trusted',title:'Research development',body:'Research development'}]},
  matches:{upsert:async()=>({id:'match-feedback'}),getForUser:async()=>null},
  feedback:{insert:async()=>({}),listForUser:async(userId)=>{feedbackUser=userId;return[{candidateId:'obs-feedback',type:'useful',confidence:'strong',source:'trusted',explanation:[{code:'active_intention'}]}];}},
  engine:{discover:async(input)=>{modelSeen=input.rankingModel;return{items:[],diagnostics:{}};}}
 });
 const out=await service.discover('learning-user');
 assert.equal(feedbackUser,'learning-user');
 assert.ok(modelSeen.featureWeights.active_intention>.5);
 assert.equal(out.diagnostics.feedbackEventsUsed,1);
 assert.equal(out.diagnostics.personalizedRanking,true);
});

test('profile learning opt-out keeps saved feedback visible without using it for ranking',async()=>{
 let feedbackReads=0,modelSeen='not-called',feedbackWeightsSeen=null;
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:[],privacy:{allowProfileLearning:false}}),upsert:async()=>({})},
  intentions:{list:async()=>[],get:async()=>null,insert:async()=>({}),update:async()=>({})},
  observations:{listRecent:async()=>[{id:'obs-private',title:'Saved discovery'}]},
  matches:{upsert:async()=>({id:'m'}),getForUser:async()=>null},
  feedback:{insert:async()=>({}),listForUser:async()=>{feedbackReads++;return[{candidateId:'obs-private',type:'useful',confidence:'strong',createdAt:'2026-12-08T08:00:00.000Z'}];}},
  engine:{discover:async(input)=>{modelSeen=input.rankingModel??null;feedbackWeightsSeen=input.feedbackByCandidate;return{items:[{id:'obs-private',title:'Saved discovery',score:.8,match:{score:.8,explanations:[]},evidence:[{id:'obs-private'}]}],diagnostics:{}};}}
 });
 const out=await service.discover('privacy-user');
 assert.equal(feedbackReads,1,'the owner-scoped event is read to restore the visible feedback state');
 assert.equal(modelSeen,null);
 assert.deepEqual(feedbackWeightsSeen,{},'opt-out feedback is not passed to ranking');
 assert.equal(out.items[0].feedback.type,'useful');
 assert.equal(out.diagnostics.feedbackEventsUsed,0);
 assert.equal(out.diagnostics.personalizedRanking,false);
});

test('opportunity engine results are persisted and opportunity feedback is tenant-scoped',async()=>{
 let saved=null,feedbackReadUser=null,recorded=null;
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:['tourism'],privacy:{allowProfileLearning:true}}),upsert:async()=>({})},
  intentions:{list:async()=>[],get:async()=>null,insert:async()=>({}),update:async()=>({})},
  observations:{listRecent:async()=>[]},
  matches:{upsert:async()=>({id:'m'}),getForUser:async()=>null},
  feedback:{insert:async()=>({})},
  opportunities:{
   listFeedback:async(userId)=>{feedbackReadUser=userId;return[{type:'useful',features:['market_gap']}];},
   upsert:async(userId,item)=>(saved={userId,item,id:'db-opportunity-1'}),
   getForUser:async(userId,id)=>userId==='tenant-a'&&id==='db-opportunity-1'?{id,kind:'market_gap',subtype:'demand_gap',domains:['tourism']}:null,
   recordFeedback:async(userId,id,event)=>(recorded={userId,id,event})
  },
  engine:{discover:async()=>({items:[],diagnostics:{engineVersion:'test'}})},
  opportunityEngine:{discover:async(input)=>({items:[{id:'opp_abc',fingerprint:'fingerprint',kind:'market_gap',subtype:'demand_gap',domains:['tourism'],score:.7}],diagnostics:{opportunities:1,feedbackEventsUsed:input.feedbackEvents.length}})},
  workerRuns:{latestCompleted:async()=>({id:'19',status:'success',startedAt:'2026-12-09T15:04:00.000Z',finishedAt:'2026-12-09T15:06:46.000Z',acceptedByAI:0})}
 });
 const out=await service.discover('tenant-a');
 assert.deepEqual(out.latestWorkerRun,{status:'success',startedAt:'2026-12-09T15:04:00.000Z',finishedAt:'2026-12-09T15:06:46.000Z',acceptedByAI:0});
 assert.equal(feedbackReadUser,'tenant-a');
 assert.equal(saved.userId,'tenant-a');
 assert.equal(out.opportunities[0].recordId,'db-opportunity-1');
 assert.equal(out.opportunities[0].id,'db-opportunity-1');
 const event=await service.recordOpportunityFeedback('tenant-a',{opportunityId:'db-opportunity-1',type:'validated',reasons:['evidence','buyer']});
 assert.equal(event.userId,'tenant-a');
 assert.deepEqual(recorded.event.features,['market_gap','demand_gap','tourism','reason:evidence','reason:buyer']);
 await assert.rejects(()=>service.recordOpportunityFeedback('tenant-a',{opportunityId:'db-opportunity-1',type:'useful',reasons:['invalid']}),/Unsupported opportunity feedback reason/);
 await assert.rejects(()=>service.recordOpportunityFeedback('tenant-b',{opportunityId:'db-opportunity-1',type:'useful'}),/Opportunity not found/);
});
test('opportunity feedback is shown by exact current owner record and withheld for a shared UUID',async()=>{
 const recentFeedback=[{opportunity_id:'clear',type:'useful'},{opportunity_id:'old',type:'save'}];
 const writes=[],calls=[];
 const service=createDiscoveryService({
  profiles:{get:async()=>({privacy:{allowProfileLearning:false}})},
  intentions:{list:async()=>[]},observations:{listRecent:async()=>[]},matches:{},feedback:{},
  opportunities:{
   listForUser:async()=>[{id:'old',fingerprint:'old'}],
   listFeedback:async()=>assert.fail('opt-out must skip learning history'),
   upsert:async(userId,item)=>{writes.push(item.fingerprint);return {id:item.fingerprint};},
   listLatestFeedback:async(userId,ids)=>{calls.push([userId,ids]);return userId==='A'?recentFeedback.filter(row=>ids.includes(row.opportunity_id)):[];}
  },
  opportunityEngine:{async discover({feedbackEvents,limit}){
   assert.deepEqual(feedbackEvents,[]);
   const items=[{fingerprint:'clear',score:.8},{fingerprint:'shared',score:.6},{fingerprint:'shared',score:.5}];
   return {items:items.slice(0,limit),sharedFingerprints:new Set(['shared']),diagnostics:{}};
  }}
 });
 const first=await service.discover('A'),second=await service.discover('A'),other=await service.discover('B');
 assert.deepEqual(first.opportunities.map(x=>[x.id,x.score,x.feedback?.type]),[['clear',.8,'useful'],['shared',.6,undefined],['shared',.5,undefined]]);
 assert.deepEqual(first.opportunities,second.opportunities);
 assert.ok(other.opportunities.every(x=>!x.feedback));
 const clipped=await service.discover('A',{opportunityLimit:2});
 assert.equal(clipped.opportunities[1].feedback,undefined,'another variant can fall below the displayed limit');
 assert.deepEqual(calls,[['A',['clear']],['A',['clear']],['B',['clear']],['A',['clear']]]);
 assert.equal(first.diagnostics.opportunityFeedbackEventsUsed,0);
 assert.ok(!writes.includes('old'));
});

test('opportunity learning opt-out prevents opportunity feedback reads',async()=>{
 let reads=0;
 const service=createDiscoveryService({
  profiles:{get:async()=>({privacy:{allowProfileLearning:false}})},
  intentions:{list:async()=>[]},observations:{listRecent:async()=>[]},matches:{upsert:async()=>({})},feedback:{insert:async()=>({})},
  opportunities:{listFeedback:async()=>{reads++;return[];}},
  engine:{discover:async()=>({items:[],diagnostics:{}})},
  opportunityEngine:{discover:async(input)=>({items:[],diagnostics:{feedbackEventsUsed:input.feedbackEvents.length}})}
 });
 const out=await service.discover('privacy-off');
 assert.equal(reads,0);
 assert.equal(out.diagnostics.opportunityFeedbackEventsUsed,0);
});

test('opportunity engine receives underlying evidence observations, not only cluster representatives',async()=>{
 let received=[];
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:['research']}),upsert:async()=>({})},
  intentions:{list:async()=>[],get:async()=>null,insert:async()=>({}),update:async()=>({})},
  observations:{listRecent:async()=>[{id:'obs-a',provider:'wire-a',title:'Research one'},{id:'obs-b',provider:'wire-b',title:'Research two'}]},
  matches:{upsert:async()=>({id:'m'}),getForUser:async()=>null},
  feedback:{insert:async()=>({})},
  engine:{discover:async()=>({items:[{id:'obs-a',title:'Research cluster',summary:'Combined evidence',source:'wire-a',evidence:[{id:'obs-a',title:'Research one',source:'wire-a'},{id:'obs-b',title:'Research two',source:'wire-b'}],match:{explanations:[]}}],diagnostics:{}})},
  opportunityEngine:{discover:async(input)=>(received=input.signals,{items:[],diagnostics:{}})}
 });
 await service.discover('evidence-user');
 assert.deepEqual(received.map(x=>x.id),['obs-a','obs-b']);
 assert.equal(received[1].provider,'wire-b');
});

test('partial profile updates preserve hidden location, timezone, sources and privacy settings',async()=>{
 let saved;
 const existing={userId:'profile-user',language:'en',timezone:'Asia/Ho_Chi_Minh',interests:['cycling'],exclusions:['gambling'],preferredSources:['telegram'],location:{city:'Nha Trang',country:'Vietnam',radiusKm:15},privacy:{useLocation:false,allowProfileLearning:false,allowNotifications:true}};
 const service=createDiscoveryService({
  profiles:{get:async()=>existing,upsert:async(_user,profile)=>(saved=profile)},
  intentions:{list:async()=>[],get:async()=>null,insert:async()=>({}),update:async()=>({})},
  observations:{listRecent:async()=>[]},matches:{upsert:async()=>({})},feedback:{insert:async()=>({})}
 });
 await service.saveProfile('profile-user',{interests:['photography'],privacy:{useLocation:false}});
 assert.equal(saved.timezone,'Asia/Ho_Chi_Minh');
 assert.deepEqual(saved.preferredSources,['telegram']);
 assert.equal(saved.location.city,existing.location.city);
 assert.equal(saved.location.country,existing.location.country);
 assert.equal(saved.location.radiusKm,existing.location.radiusKm);
 assert.equal(saved.privacy.allowProfileLearning,false);
 assert.equal(saved.privacy.allowNotifications,true);
 assert.deepEqual(saved.interests,['photography']);
});

test('discovery service carries prior lifecycle snapshots and prior opportunities into the opportunity engine',async()=>{
 let previous=null,prior=null;
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:['tourism']}),upsert:async()=>({})},
  intentions:{list:async()=>[]},
  observations:{listRecent:async()=>[]},
  matches:{upsert:async()=>({id:'match'})},
  feedback:{insert:async()=>({})},
  opportunities:{listForUser:async()=>[{fingerprint:'stable-opportunity',dimensions:{lifecycle:{state:'dormant'}}}],listFeedback:async()=>[],upsert:async()=>null},
  engine:{discover:async()=>({items:[],diagnostics:{}})},
  opportunityEngine:{discover:async input=>(previous=input.previousLifecycleStates,prior=input.priorOpportunities,{items:[],diagnostics:{}})}
 });
 await service.discover('lifecycle-user');
 assert.equal(previous['stable-opportunity'],'dormant');
 assert.equal(prior[0].fingerprint,'stable-opportunity');
});

test('discovery service retrieves one opportunity within the authenticated tenant',async()=>{
 let scope=null;
 const item={id:'opp_123456',rankScore:.81,thesis:{oneLine:'Test thesis'}};
 const service=createDiscoveryService({profiles:{},intentions:{},observations:{},matches:{},feedback:{},opportunities:{getForUser:async(userId,id)=>{scope={userId,id};return item;}}});
 const result=await service.getOpportunity('tenant-a','opp_123456');
 assert.equal(scope.userId,'tenant-a');
 assert.equal(scope.id,'opp_123456');
 assert.equal(result.rankScore,.81);
 await assert.rejects(()=>service.getOpportunity('','opp_123456'),/Authenticated userId/);
 const isolated=createDiscoveryService({profiles:{},intentions:{},observations:{},matches:{},feedback:{},opportunities:{getForUser:async(userId,id)=>userId==='tenant-a'?item:null}});
 await assert.rejects(()=>isolated.getOpportunity('tenant-b','opp_123456'),/Opportunity not found for this user/);
});

test('opportunity discovery scans the full profile-relevant pool and honors location privacy',async()=>{
 let opportunityInput=null,discoveryProfile=null;
 const rows=[
  {id:'research-a',title:'Research teams need faster material testing',body:'Research demand grows',location:'Nha Trang',provider:'source-a'},
  {id:'research-b',title:'Research institute launches a new material database',body:'Research tools become available',location:'Nha Trang',provider:'source-b'},
  {id:'research-c',title:'Research funding expands for advanced materials',body:'Research investment rises',location:'Nha Trang',provider:'source-c'}
 ];
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:['research'],location:{city:'Nha Trang'},privacy:{useLocation:false,allowProfileLearning:false}}),upsert:async()=>({})},
  intentions:{list:async()=>[]},
  observations:{listRecent:async()=>rows},
  matches:{upsert:async()=>({id:'match'})},
  feedback:{insert:async()=>({})},
  engine:{discover:async input=>(discoveryProfile=input.profile,{items:[],diagnostics:{}})},
  opportunityEngine:{discover:async input=>(opportunityInput=input,{items:[],diagnostics:{}})}
 });
 const result=await service.discover('pool-user',{limit:1,opportunityLimit:10});
 assert.equal(result.matched,0,'The feed may return no top-ranked clusters');
 assert.equal(opportunityInput.signals.length,3,'Opportunity engine must inspect all profile-relevant recent observations');
 assert.ok(opportunityInput.signals.every(x=>x.profileRelevance>0));
 assert.equal(discoveryProfile.location,null,'Location must not be used when the profile privacy switch is off');
 assert.equal(opportunityInput.profile.location,null);
 assert.equal(result.diagnostics.opportunityCandidatePool,3);
});
