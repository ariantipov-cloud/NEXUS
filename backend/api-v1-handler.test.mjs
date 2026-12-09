import test from 'node:test';import assert from 'node:assert/strict';import {createApiV1Handler} from './api-v1-handler.mjs';
const req=(path,method='GET',body)=>new Request('https://nexus.test'+path,{method,headers:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
test('authenticated search uses server runtime and profile context',async()=>{let seen;const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{getContext:async()=>({interests:['cycling']})},sources:{listPublicStatus:async()=>[]},searchRuntime:{discover:async x=>(seen=x,{results:[]})}});const r=await h(req('/api/v1/search','POST',{query:'cycling clubs',limit:5}));assert.equal(r.status,200);assert.equal(seen.profile.interests[0],'cycling');assert.equal(seen.limit,5);});
test('discover API preserves the latest Worker result beside persisted feed cards',async()=>{const latestWorkerRun={status:'success',startedAt:'2026-12-09T15:04:00.000Z',finishedAt:'2026-12-09T15:06:46.000Z',acceptedByAI:0};const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{discover:async()=>({items:[{id:'old-card'}],opportunities:[{id:'old-opportunity'}],latestWorkerRun})},sources:{listPublicStatus:async()=>[]}});const response=await h(req('/api/v1/discover'));assert.equal(response.status,200);const body=await response.json();assert.equal(body.items[0].id,'old-card');assert.equal(body.opportunities[0].id,'old-opportunity');assert.deepEqual(body.latestWorkerRun,latestWorkerRun);});
test('search rejects identity spoofing and missing runtime',async()=>{const base={authenticate:async()=>({id:'u1'}),discovery:{getContext:async()=>({})},sources:{listPublicStatus:async()=>[]}};let h=createApiV1Handler(base);assert.equal((await h(req('/api/v1/search','POST',{query:'cycling'}))).status,503);h=createApiV1Handler({...base,searchRuntime:{discover:async()=>({})}});assert.equal((await h(req('/api/v1/search','POST',{query:'cycling',userId:'evil'}))).status,400);});

test('knowledge endpoints are tenant-scoped and expose stored observations and graph links',async()=>{const calls=[];const knowledgeStore={listObservations:async(userId,opts)=>(calls.push(['observations',userId,opts]),[{id:'o1'}]),getEntity:async(userId,id)=>(calls.push(['entity',userId,id]),{id}),listRelationships:async(userId,id,opts)=>(calls.push(['relationships',userId,id,opts]),[{id:'r1'}]),getNeighborhood:async(userId,id,opts)=>(calls.push(['neighborhood',userId,id,opts]),[{id:'e2'}])};const h=createApiV1Handler({authenticate:async()=>({id:'tenant-1'}),discovery:{},sources:{listPublicStatus:async()=>[]},knowledgeStore});const entity='a'.repeat(64);let r=await h(req('/api/v1/knowledge/observations?limit=10'));assert.equal(r.status,200);assert.deepEqual((await r.json()).items,[{id:'o1'}]);r=await h(req('/api/v1/knowledge/entities/'+entity));assert.equal(r.status,200);r=await h(req('/api/v1/knowledge/entities/'+entity+'/relationships'));assert.equal(r.status,200);r=await h(req('/api/v1/knowledge/entities/'+entity+'/neighborhood?depth=2'));assert.equal(r.status,200);assert.ok(calls.every(x=>x[1]==='tenant-1'));assert.equal(calls[3][3].depth,2);});
test('knowledge endpoints fail closed when the store is not configured',async()=>{const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{},sources:{listPublicStatus:async()=>[]}});assert.equal((await h(req('/api/v1/knowledge/observations'))).status,503);});

test('knowledge API reports schema-not-ready instead of generic server error',async()=>{const knowledgeStore={listObservations:async()=>{const e=Error('relation missing');e.code='42P01';throw e;}};const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{},sources:{listPublicStatus:async()=>[]},knowledgeStore});assert.equal((await h(req('/api/v1/knowledge/observations'))).status,503);});

test('opportunity feedback is authenticated, tenant-scoped and validated',async()=>{
 let received=null;
 const discovery={recordOpportunityFeedback:async(userId,input)=>(received={userId,input},{id:'feedback-1'})};
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-a'}),discovery,sources:{listPublicStatus:async()=>[]}});
 const ok=await h(req('/api/v1/opportunities/opp_abc123/feedback','POST',{type:'validated',note:'confirmed',reasons:['evidence','buyer']}));
 assert.equal(ok.status,201);
 assert.equal(received.userId,'tenant-a');
 assert.equal(received.input.opportunityId,'opp_abc123');
 assert.equal((await h(req('/api/v1/opportunities/opp_abc123/feedback','POST',{type:'invalid'}))).status,400);
 assert.equal((await h(req('/api/v1/opportunities/opp_abc123/feedback','POST',{type:'useful',reasons:['made_up']}))).status,400);
 assert.equal((await h(req('/api/v1/opportunities/opp_abc123/feedback','POST',{type:'useful',userId:'spoof'}))).status,400);
});

test('opportunity history endpoint is authenticated and passes bounded tenant-scoped filters',async()=>{
 let seen=null;
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-history'}),discovery:{listOpportunities:async(userId,opts)=>(seen={userId,opts},[{id:'op-1',rankScore:.82,rankTier:'priority',thesis:{oneLine:'Grounded thesis'},evidenceAssessment:{supportingSourceCount:3},rankBreakdown:{version:'commercial-ranking-v1'},explanations:[{code:'evidence_coverage'}]}])},sources:{listPublicStatus:async()=>[]}});
 const r=await h(req('/api/v1/opportunities?limit=12&status=validated'));
 assert.equal(r.status,200);
 const items=(await r.json()).items;assert.equal(items[0].rankScore,.82);assert.equal(items[0].rankTier,'priority');assert.equal(items[0].thesis.oneLine,'Grounded thesis');assert.equal(items[0].evidenceAssessment.supportingSourceCount,3);assert.equal(items[0].rankBreakdown.version,'commercial-ranking-v1');assert.equal(items[0].explanations[0].code,'evidence_coverage');
 assert.equal(seen.userId,'tenant-history');
 assert.deepEqual(seen.opts,{limit:12,status:'validated'});
});

test('GET opportunity detail exposes evidence and ranking only within authenticated tenant',async()=>{
 let requested=null;
 const detail={id:'opp_123456',rankScore:.84,rankTier:'priority',rankBreakdown:{version:'commercial-ranking-v1'},thesis:{oneLine:'Evidence-backed thesis'},evidenceAssessment:{supportingSourceCount:3},explanations:[{code:'evidence_coverage'}]};
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-a'}),sources:{listPublicStatus:async()=>[]},discovery:{getOpportunity:async(userId,id)=>{requested={userId,id};return detail;}}});
 const response=await h(req('/api/v1/opportunities/opp_123456','GET'));
 assert.equal(response.status,200);
 assert.deepEqual(requested,{userId:'tenant-a',id:'opp_123456'});
 const body=await response.json();
 assert.equal(body.rankScore,.84);
 assert.equal(body.thesis.oneLine,'Evidence-backed thesis');
 assert.equal(body.evidenceAssessment.supportingSourceCount,3);
 assert.equal(body.explanations[0].code,'evidence_coverage');
});
test('GET opportunity detail rejects malformed IDs',async()=>{
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-a'}),sources:{listPublicStatus:async()=>[]},discovery:{getOpportunity:async()=>({})}});
 const response=await h(req('/api/v1/opportunities/bad!id','GET'));
 assert.equal(response.status,400);
});

test('GET opportunity detail returns 404 rather than disclosing cross-tenant records',async()=>{
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-b'}),sources:{listPublicStatus:async()=>[]},discovery:{getOpportunity:async()=>null}});
 const response=await h(req('/api/v1/opportunities/opp_123456','GET'));
 assert.equal(response.status,404);
 assert.deepEqual(await response.json(),{error:'opportunity_not_found'});
});

test('owner session login is rate-limited before authentication and returns a session',async()=>{
 let authenticated=0,limited=[];
 const h=createApiV1Handler({
  authenticate:async()=>{authenticated++;return null;},
  discovery:{},sources:{listPublicStatus:async()=>[]},
  loginRateLimit:async(userId,method,path)=>(limited.push([userId,method,path]),true),
  issueSession:async(secret)=>secret==='s'.repeat(40)?{accessToken:'signed',tokenType:'Bearer',expiresAt:9999}:null
 });
 let response=await h(req('/api/v1/auth/session','POST',{secret:'s'.repeat(40)}));
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{accessToken:'signed',tokenType:'Bearer',expiresAt:9999});
 assert.equal(authenticated,0);assert.deepEqual(limited[0],['anonymous','POST','/api/v1/auth/session']);
 response=await h(req('/api/v1/auth/session','POST',{secret:'x'.repeat(40)}));assert.equal(response.status,401);
 response=await h(req('/api/v1/auth/session','POST',{secret:'short'}));assert.equal(response.status,400);
 const blocked=createApiV1Handler({authenticate:async()=>({id:'ignored'}),discovery:{},sources:{listPublicStatus:async()=>[]},loginRateLimit:async()=>false,issueSession:async()=>({})});
 assert.equal((await blocked(req('/api/v1/auth/session','POST',{secret:'s'.repeat(40)}))).status,429);
 const disabled=createApiV1Handler({authenticate:async()=>({id:'ignored'}),discovery:{},sources:{listPublicStatus:async()=>[]}});
 assert.equal((await disabled(req('/api/v1/auth/session','POST',{secret:'s'.repeat(40)}))).status,503);
});

test('intention API lists and edits only the authenticated user intention',async()=>{
 const calls=[];
 const discovery={
  listIntentions:async(userId)=>(calls.push(['list',userId]),[{id:'intent_1',userId,title:'Battery research',status:'active'}]),
  updateIntention:async(userId,id,patch)=>(calls.push(['update',userId,id,patch]),{id,userId,...patch})
 };
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-a'}),discovery,sources:{listPublicStatus:async()=>[]}});
 const listed=await h(req('/api/v1/me/intentions'));
 assert.equal(listed.status,200);assert.equal((await listed.json()).items[0].userId,'tenant-a');
 let response=await h(req('/api/v1/me/intentions/intent_1','PATCH',{title:'Grid batteries',keywords:['storage'],priority:5}));
 assert.equal(response.status,200);assert.deepEqual(calls[1],['update','tenant-a','intent_1',{title:'Grid batteries',keywords:['storage'],priority:5}]);
 assert.equal((await h(req('/api/v1/me/intentions/intent_1','PATCH',{userId:'tenant-b',status:'active'}))).status,400);
 assert.equal((await h(req('/api/v1/me/intentions/intent_1','PATCH',{}))).status,400);
});

test('discovery feedback accepts the full product outcome set',async()=>{
 const received=[],discovery={recordFeedback:async(userId,input)=>(received.push([userId,input.type]),{id:'f-'+input.type})};
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-feedback'}),discovery,sources:{listPublicStatus:async()=>[]}});
 for(const type of ['useful','not_relevant','already_seen','outdated','dismiss','save','opened']){
  const response=await h(req('/api/v1/discover/observation_1/feedback','POST',{type}));
  assert.equal(response.status,201,type);
 }
 assert.ok(received.every(([userId])=>userId==='tenant-feedback'));
 assert.deepEqual(received.map(([,type])=>type),['useful','not_relevant','already_seen','outdated','dismiss','save','opened']);
});

test('malformed percent-encoded resource IDs return 400 instead of an internal error',async()=>{
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-a'}),discovery:{},sources:{listPublicStatus:async()=>[]}});
 for(const [path,method,body] of [
  ['/api/v1/me/intentions/%E0%A4%A','PATCH',{title:'test'}],
  ['/api/v1/discover/%E0%A4%A/feedback','POST',{type:'useful'}],
  ['/api/v1/opportunities/%E0%A4%A/feedback','POST',{type:'useful'}]
 ])assert.equal((await h(req(path,method,body))).status,400,path);
});

test('owner login rate limiter receives the server-derived client key',async()=>{
 let limiterKey=null;
 const h=createApiV1Handler({authenticate:async()=>null,discovery:{},sources:{listPublicStatus:async()=>[]},loginRateLimit:async key=>(limiterKey=key,true),issueSession:async()=>({accessToken:'signed'})});
 const response=await h(new Request('https://nexus.test/api/v1/auth/session',{method:'POST',headers:{'content-type':'application/json','x-nexus-client-ip':'127.0.0.1'},body:JSON.stringify({secret:'s'.repeat(32)})}));
 assert.equal(response.status,200);
 assert.equal(limiterKey,'127.0.0.1');
});
