import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiV1Handler} from './api-v1-handler.mjs';
import {createDiscoveryService} from './discovery-service.mjs';
import {createPostgresRepositories} from './postgres-repositories.mjs';
import {createDiscoveryEngine} from './discovery-engine.mjs';
import {normalizeObservation} from './information-model.mjs';
import {applyRankingLearning,learnRankingWeights} from './temporal-intelligence.mjs';

const tenantA='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const tenantB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const tenantOptOut='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const sourceQuote='Grid battery storage can stabilize renewable power supply.';
const source={provider:'fixture-rss',url:'https://energy.example/reports/grid-storage',canonicalUrl:'https://energy.example/reports/grid-storage',title:'Grid batteries support renewable power',body:'Grid battery storage can stabilize renewable power supply. New projects are announced this month.',publishedAt:'2026-12-08T08:00:00.000Z',discoveryScore:.84,personalMatch:{score:.84,explanations:['Matches the active energy research interest']},aiRelevance:.93,aiReason:'The source directly describes grid batteries supporting renewable energy.',evidenceQuotes:[{text:sourceQuote,supports:'Relevant to renewable energy research'}],nextAction:'Review the project details and local applicability.'};

function fixtureSystem({learningOptOutTenants=[]}={}){
 const observationsByUrl=new Map(),matchesByTenant=new Map(),feedbackRows=[];
 const profiles={get:async userId=>({userId,interests:['grid battery renewable energy'],exclusions:[],privacy:{allowProfileLearning:!learningOptOutTenants.includes(userId)}}),upsert:async(_user,value)=>value};
 const intentions={list:async()=>[],get:async()=>null,insert:async(_user,value)=>value,update:async()=>null};
 const observations={
  upsert:async input=>{let row=observationsByUrl.get(input.canonicalUrl);if(!row){row={id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',...input};observationsByUrl.set(input.canonicalUrl,row);}return{id:row.id};},
  listRecent:async()=>[...observationsByUrl.values()].map(row=>({id:row.id,url:row.canonicalUrl,canonicalUrl:row.canonicalUrl,title:row.title,summary:row.body,body:row.body,provider:row.provider,source:row.provider,publishedAt:row.publishedAt,language:row.language}))
 };
 const matches={
  upsert:async(userId,observationId,score,explanation)=>{const key=userId+'|'+observationId,prior=matchesByTenant.get(key),saved={id:prior?.id??'dddddddd-dddd-4ddd-8ddd-dddddddddddd',userId,observationId,score,explanation:[...(prior?.explanation||[]).filter(row=>row.code==='openai_search_evaluation'),...explanation]};matchesByTenant.set(key,saved);return saved;},
  getForUser:async(userId,id)=>[...matchesByTenant.values()].find(row=>row.userId===userId&&(row.id===id||row.observationId===id))??null
 };
 const feedback={
  insert:async(userId,event)=>{const saved={id:'feedback-'+feedbackRows.length,userId,...event,createdAt:new Date(Date.UTC(2026,11,8,8,0,feedbackRows.length)).toISOString()};feedbackRows.push(saved);return saved;},
  listForUser:async userId=>feedbackRows.filter(row=>row.userId===userId).map(row=>{const match=[...matchesByTenant.values()].find(item=>item.userId===userId&&item.id===row.candidateId);return match?{type:row.type,confidence:row.confidence,candidateId:match.observationId,createdAt:row.createdAt,source:'fixture-rss',explanation:match.explanation}:null;}).filter(Boolean),
  listSuppressed:async userId=>{const latest=new Map();for(const row of feedbackRows.filter(item=>item.userId===userId)){const match=[...matchesByTenant.values()].find(item=>item.userId===userId&&item.id===row.candidateId);if(match)latest.set(match.observationId,row.type);}return[...latest].filter(([,type])=>['not_relevant','already_seen','outdated','dismiss'].includes(type)).map(([id])=>id);}
 };
 const service=createDiscoveryService({profiles,intentions,observations,matches,feedback,opportunities:{listForUser:async()=>[],listFeedback:async()=>[],expireStale:async()=>0},engine:createDiscoveryEngine()});
 const handler=createApiV1Handler({authenticate:async request=>({id:request.headers.get('x-test-tenant')||tenantA}),discovery:service,sources:{listPublicStatus:async()=>[]},searchRuntime:{discover:async()=>({query:'grid battery renewable energy',results:[source],observations:[normalizeObservation({provider:source.provider,url:source.url,title:source.title,body:source.body,publishedAt:source.publishedAt})],diagnostics:{rankingMode:'ai',aiProviders:{query:'xai',evaluator:'openai'}}})}});
 const request=(path,method='GET',body,tenant=tenantA)=>new Request('https://nexus.test'+path,{method,headers:{'content-type':'application/json','x-test-tenant':tenant},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return{handler,request,matchesByTenant,tenantA,tenantB,tenantOptOut};
}

test('search results persist into owner-scoped feed feedback and suppress only the sending user',async()=>{
 const f=fixtureSystem(),search=await f.handler(f.request('/api/v1/search','POST',{query:'grid battery renewable energy'}));
 assert.equal(search.status,200);
 const payload=await search.json(),candidate=payload.results[0];
 assert.equal(candidate.id,'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
 assert.equal(candidate.matchRecordId,'dddddddd-dddd-4ddd-8ddd-dddddddddddd');
 assert.equal(payload.diagnostics.persistedSearchCount,1);
 const annotation=f.matchesByTenant.get(f.tenantA+'|'+candidate.id).explanation[0];
 assert.equal(annotation.code,'openai_search_evaluation');
 assert.equal(annotation.evaluator,'openai');
 assert.equal(annotation.quote,sourceQuote);
 assert.equal(annotation.sourceUrl,source.url);
 const feedA=await (await f.handler(f.request('/api/v1/discover','GET',undefined,f.tenantA))).json();
 const feedB=await (await f.handler(f.request('/api/v1/discover','GET',undefined,f.tenantB))).json();
 assert.equal(feedA.items.length,1);
 assert.equal(feedA.items[0].id,candidate.id);
 assert.ok(feedA.items[0].match.explanations.some(item=>item.code==='openai_search_evaluation'&&item.quote===sourceQuote));
 assert.equal(feedB.items.length,1);
 assert.equal(feedB.items[0].match.explanations.some(item=>item.code==='openai_search_evaluation'),false);
 const useful=await f.handler(f.request('/api/v1/discover/'+candidate.id+'/feedback','POST',{type:'useful'},f.tenantA));
 assert.equal(useful.status,201);
 const afterUseful=await (await f.handler(f.request('/api/v1/discover','GET',undefined,f.tenantA))).json();
 const afterUsefulB=await (await f.handler(f.request('/api/v1/discover','GET',undefined,f.tenantB))).json();
 assert.equal(afterUseful.items[0].feedback.type,'useful','the saved explicit feedback is returned with its visible card');
 assert.equal(afterUsefulB.items[0].feedback,undefined,'one tenant never sees another tenant\'s feedback state');
 await f.handler(f.request('/api/v1/discover/'+candidate.id+'/feedback','POST',{type:'opened'},f.tenantA));
 const afterOpen=await (await f.handler(f.request('/api/v1/discover','GET',undefined,f.tenantA))).json();
 assert.equal(afterOpen.items[0].feedback.type,'useful','opening the source does not replace the saved explicit feedback');
 const sent=await f.handler(f.request('/api/v1/discover/'+candidate.id+'/feedback','POST',{type:'not_relevant'},f.tenantA));
 assert.equal(sent.status,201);
 const afterA=await (await f.handler(f.request('/api/v1/discover','GET',undefined,f.tenantA))).json();
 const afterB=await (await f.handler(f.request('/api/v1/discover','GET',undefined,f.tenantB))).json();
 assert.equal(afterA.items.length,0);
 assert.equal(afterA.diagnostics.suppressedCount,1);
 assert.equal(afterB.items.length,1);
});

test('saved feedback changes only that tenant\'s next feed and respects profile-learning opt-out',async()=>{
 const f=fixtureSystem({learningOptOutTenants:[tenantOptOut]});
 const search=await f.handler(f.request('/api/v1/search','POST',{query:'grid battery renewable energy'}));
 const candidate=(await search.json()).results[0];
 const getFeed=async tenant=>(await f.handler(f.request('/api/v1/discover','GET',undefined,tenant))).json();
 const [beforeA,beforeB,beforeOptOut]=await Promise.all([getFeed(tenantA),getFeed(tenantB),getFeed(tenantOptOut)]);
 assert.equal(beforeA.items.length,1);
 assert.equal(beforeB.items.length,1);
 assert.equal(beforeOptOut.items.length,1);

 const useful=await f.handler(f.request('/api/v1/discover/'+candidate.id+'/feedback','POST',{type:'useful'},tenantA));
 assert.equal(useful.status,201);
 const afterA=await getFeed(tenantA);
 const afterB=await getFeed(tenantB);
 assert.ok(afterA.items[0].score>beforeA.items[0].score,'useful feedback raises the next score through the existing per-user ranking learner');
 assert.equal(afterA.diagnostics.feedbackEventsUsed,1);
 assert.equal(afterA.diagnostics.personalizedRanking,true);
 assert.ok(afterA.items[0].match.explanations.length>0,'the ranked card retains its evidence/match explanation');
 const expectedModel=learnRankingWeights([{type:'useful',confidence:'normal',source:'fixture-rss',explanation:afterA.items[0].match.explanations}]);
 assert.equal(afterA.items[0].score,applyRankingLearning(afterA.items[0].dimensions.total,afterA.items[0].match.explanations,'fixture-rss',expectedModel));
 assert.equal(afterB.items[0].score,beforeB.items[0].score,'another tenant receives no ranking influence');
 assert.equal(afterB.items[0].feedback,undefined);

 const optOutSave=await f.handler(f.request('/api/v1/discover/'+candidate.id+'/feedback','POST',{type:'save'},tenantOptOut));
 assert.equal(optOutSave.status,201);
 const afterOptOut=await getFeed(tenantOptOut);
 assert.equal(afterOptOut.items[0].score,beforeOptOut.items[0].score,'opt-out feedback remains visible but does not change ranking');
 assert.equal(afterOptOut.items[0].feedback.type,'save');
 assert.equal(afterOptOut.diagnostics.feedbackEventsUsed,0);
 assert.equal(afterOptOut.diagnostics.personalizedRanking,false);
});

test('search persistence rejects unsafe links and does not save fabricated OpenAI quotes',async()=>{
 let upserts=0,receivedEvaluation;
 const service=createDiscoveryService({
  profiles:{get:async()=>({interests:['energy']})},intentions:{list:async()=>[]},
  observations:{upsert:async input=>(upserts++,{id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'})},
  matches:{upsert:async(_user,_obs,_score,explanations)=>(receivedEvaluation=explanations,{id:'match'})},
  feedback:{insert:async()=>({})}
 });
 const normalized=normalizeObservation({provider:'fixture',url:'https://energy.example/source',title:'Grid storage',body:'A source about clean power.'});
 const unsafe=await service.persistSearchResults('tenant-safe',{results:[{...source,url:'javascript:alert(1)'}],observations:[normalized],diagnostics:{rankingMode:'ai',aiProviders:{evaluator:'openai'}}});
 assert.equal(upserts,0);
 assert.equal(unsafe.results.length,0);
 const fabricated=await service.persistSearchResults('tenant-safe',{results:[{...source,evidenceQuotes:[{text:'Fabricated quote absent from source text.'}]}],observations:[normalized],diagnostics:{rankingMode:'ai',aiProviders:{evaluator:'openai'}}});
 assert.equal(fabricated.results.length,1);
 assert.deepEqual(receivedEvaluation,[]);
});

test('match refresh retains bridge evaluation and replaces a repeated search evaluation',async()=>{
 let captured;
 const repo=createPostgresRepositories({async query(sql,params){captured={sql,params};return{rows:[{id:'ffffffff-ffff-4fff-8fff-ffffffffffff'}],rowCount:1};}});
 await repo.matches.upsert('tenant-a','ffffffff-ffff-4fff-8fff-ffffffffffff',.84,[{code:'openai_search_evaluation',quote:sourceQuote}]);
 assert.match(captured.sql,/prior\.item->>'code'='openai_bridge_evaluation'/);
 assert.match(captured.sql,/NOT EXISTS \(SELECT 1 FROM jsonb_array_elements\(EXCLUDED\.explanation\)/);
 assert.deepEqual(JSON.parse(captured.params[3]),[{code:'openai_search_evaluation',quote:sourceQuote}]);
});

test('search observation repository uses idempotent canonical URL upsert',async()=>{
 let captured;
 const repo=createPostgresRepositories({async query(sql,params){captured={sql,params};return{rows:[{id:'ffffffff-ffff-4fff-8fff-ffffffffffff'}],rowCount:1};}});
 const row=await repo.observations.upsert({canonicalUrl:'https://energy.example/article',provider:'fixture',title:'Grid batteries',body:'Source content',publishedAt:'2026-12-08T08:00:00.000Z',language:'en',metadata:{ingestion:'nexus_search_api'}});
 assert.equal(row.id,'ffffffff-ffff-4fff-8fff-ffffffffffff');
 assert.match(captured.sql,/ON CONFLICT\(canonical_url\) DO UPDATE/);
 assert.match(captured.sql,/nexus_observations\.metadata\|\|EXCLUDED\.metadata/);
 assert.deepEqual(captured.params.slice(0,6),['https://energy.example/article','fixture:energy.example','fixture','Grid batteries','Source content','2026-12-08T08:00:00.000Z']);
 assert.equal(JSON.parse(captured.params[6]).ingestion,'nexus_search_api');
});
