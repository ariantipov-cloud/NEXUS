import test from 'node:test';import assert from 'node:assert/strict';import {createApiV1Handler} from './api-v1-handler.mjs';
const req=(path,method='GET',body)=>new Request('https://nexus.test'+path,{method,headers:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
test('authenticated search uses server runtime and profile context',async()=>{let seen;const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{getContext:async()=>({interests:['cycling']})},sources:{listPublicStatus:async()=>[]},searchRuntime:{discover:async x=>(seen=x,{results:[]})}});const r=await h(req('/api/v1/search','POST',{query:'cycling clubs',limit:5}));assert.equal(r.status,200);assert.equal(seen.profile.interests[0],'cycling');assert.equal(seen.limit,5);});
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


test('owner session endpoint issues a token before bearer authentication and rate-limits attempts',async()=>{
 let authenticated=0,limited=null;
 const h=createApiV1Handler({
  authenticate:async()=>{authenticated++;return{id:'unexpected'};},
  discovery:{},sources:{listPublicStatus:async()=>[]},
  rateLimit:async(userId,method,path)=>(limited={userId,method,path},true),
  issueSession:async(secret)=>secret==='correct-owner-secret-that-is-long-enough'?{accessToken:'signed.jwt.token',tokenType:'Bearer',expiresAt:1234}:null
 });
 const ok=await h(req('/api/v1/auth/session','POST',{secret:'correct-owner-secret-that-is-long-enough'}));
 assert.equal(ok.status,200);
 assert.deepEqual(await ok.json(),{accessToken:'signed.jwt.token',tokenType:'Bearer',expiresAt:1234});
 assert.deepEqual(limited,{userId:'nexus-owner-login',method:'POST',path:'/api/v1/auth/session'});
 assert.equal(authenticated,0);
 const denied=await h(req('/api/v1/auth/session','POST',{secret:'incorrect-owner-secret-that-is-long-enough'}));
 assert.equal(denied.status,401);
 assert.equal(authenticated,0);
});

test('owner session endpoint fails closed when disabled, rate limited or given malformed input',async()=>{
 const base={authenticate:async()=>({id:'u1'}),discovery:{},sources:{listPublicStatus:async()=>[]}};
 let h=createApiV1Handler(base);
 assert.equal((await h(req('/api/v1/auth/session','POST',{secret:'a-long-enough-owner-login-secret-value'}))).status,503);
 h=createApiV1Handler({...base,issueSession:async()=>({accessToken:'token'}),rateLimit:async()=>false});
 assert.equal((await h(req('/api/v1/auth/session','POST',{secret:'a-long-enough-owner-login-secret-value'}))).status,429);
 h=createApiV1Handler({...base,issueSession:async()=>({accessToken:'token'})});
 assert.equal((await h(req('/api/v1/auth/session','POST',{secret:'short'}))).status,400);
 assert.equal((await h(req('/api/v1/auth/session','POST',{secret:'a-long-enough-owner-login-secret-value',userId:'spoof'}))).status,400);
});


test('intention creation is authenticated, tenant-scoped and rejects identity spoofing',async()=>{
 const calls=[];
 const discovery={
  addIntention:async(userId,input)=>(calls.push(['add',userId,input]),{id:'intent-123',...input}),
  getContext:async userId=>(calls.push(['context',userId]),{activeIntentions:[{id:'intent-123',title:'Find local customers'}]})
 };
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-owner'}),discovery,sources:{listPublicStatus:async()=>[]}});
 const created=await h(req('/api/v1/me/intentions','POST',{title:'Find local customers',keywords:['Nha Trang','excursions'],priority:5}));
 assert.equal(created.status,201);
 assert.equal(calls[0][1],'tenant-owner');
 assert.equal(calls[0][2].title,'Find local customers');
 const context=await h(req('/api/v1/me/context'));
 assert.equal(context.status,200);
 assert.equal((await context.json()).activeIntentions[0].id,'intent-123');
 assert.equal(calls[1][1],'tenant-owner');
 const spoofed=await h(req('/api/v1/me/intentions','POST',{title:'Spoof',userId:'another-tenant'}));
 assert.equal(spoofed.status,400);
});

test('intention status updates are tenant-scoped and validate IDs and status',async()=>{
 let call=null;
 const discovery={updateIntentionStatus:async(userId,id,status)=>(call={userId,id,status},{id,status})};
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-owner'}),discovery,sources:{listPublicStatus:async()=>[]}});
 const updated=await h(req('/api/v1/me/intentions/intent-123','PATCH',{status:'paused'}));
 assert.equal(updated.status,200);
 assert.deepEqual(call,{userId:'tenant-owner',id:'intent-123',status:'paused'});
 assert.equal((await h(req('/api/v1/me/intentions/invalid%21id','PATCH',{status:'paused'}))).status,400);
 assert.equal((await h(req('/api/v1/me/intentions/intent-123','PATCH',{status:'deleted'}))).status,400);
});

test('profile writes are authenticated, tenant-scoped and reject identity spoofing',async()=>{
 let saved=null,contextUser=null;
 const discovery={
  saveProfile:async(userId,input)=>(saved={userId,input},{userId,...input}),
  getContext:async userId=>(contextUser=userId,{interests:['cycling'],privacy:{allowProfileLearning:false}})
 };
 const h=createApiV1Handler({authenticate:async()=>({id:'owner-tenant'}),discovery,sources:{listPublicStatus:async()=>[]}});
 const response=await h(req('/api/v1/me/profile','PUT',{interests:['cycling'],privacy:{allowProfileLearning:false,useLocation:false}}));
 assert.equal(response.status,200);
 assert.equal(saved.userId,'owner-tenant');
 assert.equal(saved.input.privacy.allowProfileLearning,false);
 const context=await h(req('/api/v1/me/context'));
 assert.equal(context.status,200);
 assert.equal(contextUser,'owner-tenant');
 assert.equal((await context.json()).privacy.allowProfileLearning,false);
 const spoofed=await h(req('/api/v1/me/profile','PUT',{userId:'other-tenant',interests:['private']}));
 assert.equal(spoofed.status,400);
});
