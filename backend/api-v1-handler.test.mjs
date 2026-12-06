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


test('malformed percent-encoding in resource IDs returns a client error',async()=>{
 const h=createApiV1Handler({authenticate:async()=>({id:'tenant-a'}),sources:{listPublicStatus:async()=>[]},discovery:{getOpportunity:async()=>({})}});
 const response=await h(req('/api/v1/opportunities/%E0%A4%A','GET'));
 assert.equal(response.status,400);
 assert.deepEqual(await response.json(),{error:'invalid_opportunity_id'});
});


test('search runtime timeout returns a retryable gateway timeout',async()=>{
 const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{getContext:async()=>({})},sources:{listPublicStatus:async()=>[]},searchTimeoutMs:5,searchRuntime:{discover:()=>new Promise(()=>{})}});
 const response=await h(req('/api/v1/search','POST',{query:'global technology'}));
 assert.equal(response.status,504);
 assert.deepEqual(await response.json(),{error:'search_timeout',retryable:true});
});

test('search response envelope remains stable when runtime returns incomplete diagnostics',async()=>{
 let seen;
 const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{getContext:async()=>({})},sources:{listPublicStatus:async()=>[]},searchRuntime:{discover:async args=>(seen=args,{unexpected:true})}});
 const response=await h(req('/api/v1/search','POST',{query:'global technology',limit:999}));
 assert.equal(response.status,200);
 const body=await response.json();
 assert.deepEqual(body.results,[]);
 assert.deepEqual(body.diagnostics,{});
 assert.equal(seen.limit,20);
});


test('API rejects oversized JSON bodies before route processing',async()=>{
 const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{saveProfile:async()=>({})},sources:{listPublicStatus:async()=>[]}});
 const response=await h(new Request('https://nexus.test/api/v1/me/profile',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({padding:'x'.repeat(70000)})}));
 assert.equal(response.status,413);
 assert.deepEqual(await response.json(),{error:'request_too_large'});
});

test('search deadline aborts the underlying runtime signal',async()=>{let captured;const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{getContext:async()=>({})},sources:{listPublicStatus:async()=>[]},searchTimeoutMs:5,searchRuntime:{discover:({signal})=>{captured=signal;return new Promise(()=>{});}}});const response=await h(req('/api/v1/search','POST',{query:'global technology'}));assert.equal(response.status,504);assert.equal(captured.aborted,true);});

test('intention status updates reject caller-supplied identity fields',async()=>{let updates=0;const h=createApiV1Handler({authenticate:async()=>({id:'tenant-a'}),discovery:{updateIntentionStatus:async()=>{updates++;return{ok:true};}},sources:{listPublicStatus:async()=>[]}});const r=await h(req('/api/v1/me/intentions/intent_123','PATCH',{status:'completed',userId:'tenant-b'}));assert.equal(r.status,400);assert.equal(updates,0);});
test('JSON endpoints reject non-JSON content types',async()=>{const h=createApiV1Handler({authenticate:async()=>({id:'tenant-a'}),discovery:{saveProfile:async()=>({ok:true})},sources:{listPublicStatus:async()=>[]}});const r=await h(new Request('https://nexus.test/api/v1/me/profile',{method:'PUT',headers:{'content-type':'text/plain'},body:'{}'}));assert.equal(r.status,400);assert.deepEqual(await r.json(),{error:'invalid_json'});});

test('streaming JSON limit rejects oversized bodies without content-length',async()=>{const h=createApiV1Handler({authenticate:async()=>({id:'u1'}),discovery:{saveProfile:async()=>({})},sources:{listPublicStatus:async()=>[]}});const body=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"padding":"'+ 'x'.repeat(70000)+'"}'));controller.close();}});const request=new Request('https://nexus.test/api/v1/me/profile',{method:'PUT',headers:{'content-type':'application/json'},body,duplex:'half'});const response=await h(request);assert.equal(response.status,413);assert.deepEqual(await response.json(),{error:'request_too_large'});});
