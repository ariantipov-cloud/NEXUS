import test from 'node:test';
import assert from 'node:assert/strict';
import {createHs256Authenticator,createOwnerSessionIssuer,signHs256ForTest} from './auth-hs256.mjs';
import {createApiV1Handler} from './api-v1-handler.mjs';
import {hashPrimarySourceText} from './bridge-discovery.mjs';
import {createDiscoveryService} from './discovery-service.mjs';
import {normalizeObservation} from './information-model.mjs';
import {buildProfileInterestRows} from './railway-worker.mjs';

test('fixture-backed intention to discovery to feedback flow is tenant isolated',async()=>{
 const now=1700000000,clock=()=>now,signingSecret='s'.repeat(48),loginSecret='l'.repeat(48),issuer='https://nexus.test',audience='nexus-pwa';
 const ownerIssuer=createOwnerSessionIssuer({loginSecret,signingSecret,issuer,audience,subject:'tenant-a',clock,expiresInSeconds:3600});
 const authenticate=createHs256Authenticator({secret:signingSecret,issuer,audience,clock});
 const users=new Map(),intentions=new Map(),matchRows=new Map(),feedbackRows=[];
 let nextIntention=0,nextSequence=0;
 const profiles={
  get:async userId=>users.get(userId)??null,
  upsert:async(userId,value)=>(users.set(userId,value),value)
 };
 const intentionRepo={
  list:async(userId,{status}={})=>(intentions.get(userId)??[]).filter(row=>status==null||row.status===status),
  get:async(userId,id)=>(intentions.get(userId)??[]).find(row=>row.id===id)??null,
  insert:async(userId,row)=>{const saved={...row,id:'intention_'+(++nextIntention)};intentions.set(userId,[...(intentions.get(userId)??[]),saved]);return saved;},
  update:async(userId,id,patch)=>{const rows=intentions.get(userId)??[],index=rows.findIndex(row=>row.id===id);if(index<0)return null;rows[index]={...rows[index],...patch};return rows[index];}
 };
 const fixtureSource={async search(query){
  assert.match(query,/battery storage/i);
  return[
   {provider:'fixture-rss',url:'https://fixture.test/battery-storage?utm_source=one',title:'Grid battery storage research programme',body:'Researchers test grid battery storage for renewable energy systems.',publishedAt:new Date(now*1000).toISOString(),qualityScore:.92,language:'en'},
   {provider:'fixture-rss-mirror',url:'https://www.fixture.test/battery-storage?utm_campaign=mirror',title:'Grid battery storage research programme',body:'A mirror copy of the same storage research report.',publishedAt:new Date(now*1000).toISOString(),qualityScore:.75,language:'en'},
   {provider:'fixture-rss',url:'javascript:alert(1)',title:'Malformed synthetic result',body:'Not a valid web evidence URL.'}
  ];
 }};
 const normalizedByUrl=new Map();let invalidCandidates=0;
 const workerTopics=buildProfileInterestRows({},[{title:'battery storage research',keywords:['grid batteries'],status:'active'}]);
 for(const row of await fixtureSource.search(workerTopics[0].topic)){
  try{
   const normalized=normalizeObservation(row,{observedAt:new Date(now*1000).toISOString()}),canonical=normalized.provenance.canonicalUrl;
   if(!canonical)throw new Error('fixture observation has no canonical URL');
   if(!normalizedByUrl.has(canonical))normalizedByUrl.set(canonical,{id:normalized.id,url:canonical,canonicalUrl:canonical,provider:normalized.provider,source:normalized.provider,title:normalized.content.title,summary:normalized.content.body,body:normalized.content.body,publishedAt:normalized.temporal.publishedAt,qualityScore:normalized.quality.score,language:normalized.content.language});
  }catch{invalidCandidates++;}
 }
 assert.equal(workerTopics.length,1);assert.equal(normalizedByUrl.size,1,'canonical URL deduplication must remove the mirror');
 assert.equal(invalidCandidates,1,'malformed synthetic URL must be rejected');
 const candidates=[...normalizedByUrl.values()];
 const openAiEvaluation={code:'openai_bridge_evaluation',text:'OpenAI independently assessed this source: The source directly connects grid storage with renewable energy. Source quote: "Researchers test grid battery storage for renewable energy systems."',quote:'Researchers test grid battery storage for renewable energy systems.',sourceUrl:'https://fixture.test/battery-storage',evaluator:'openai',score:.91};
 matchRows.set('tenant-a|'+candidates[0].id,{id:'match-tenant-a-'+candidates[0].id,userId:'tenant-a',observationId:candidates[0].id,score:.91,explanation:[openAiEvaluation]});
 const textHash=hashPrimarySourceText(candidates[0].body);
 const binding={topics:['renewable energy','battery storage research grid batteries'],location:null,sourceTextHash:textHash};
 users.set('tenant-a',{interests:['renewable energy']});
 const observations={listRecent:async()=>candidates};
 const matches={
  listPairEvaluations:async(uid,ids)=>[...matchRows.values()].filter(r=>r.userId===uid&&ids.includes(r.observationId)).map(r=>({...r,observation_id:r.observationId,source_hash:textHash})),
  upsert:async(userId,observationId,score,explanation)=>{const key=userId+'|'+observationId,prior=matchRows.get(key),annotations=(prior?.explanation??[]).filter(item=>item.code==='openai_bridge_evaluation'),row={id:prior?.id??'match_'+userId+'_'+observationId,userId,observationId,score,explanation:[...annotations,...explanation]};matchRows.set(key,row);return row;},
  getForUser:async(userId,id)=>[...matchRows.values()].find(row=>row.userId===userId&&(row.id===id||row.observationId===id))??null
 };
 const feedback={
  insert:async(userId,event)=>{const row={id:'feedback_'+(++nextSequence),userId,...event,sequence:nextSequence};feedbackRows.push(row);return row;},
  listForUser:async(userId,{limit=500}={})=>feedbackRows.filter(row=>row.userId===userId).slice(-limit).reverse().map(row=>{const match=[...matchRows.values()].find(item=>item.userId===userId&&item.id===row.candidateId);return match?{type:row.type,confidence:row.confidence,candidateId:match.observationId,source:'fixture-rss',explanation:match.explanation}:null;}).filter(Boolean),
  listSuppressed:async(userId)=>{const latest=new Map(),decisions=new Set(['useful','save','not_relevant','already_seen','outdated','dismiss']);for(const row of feedbackRows.filter(item=>item.userId===userId).slice().reverse()){const match=[...matchRows.values()].find(item=>item.userId===userId&&item.id===row.candidateId);if(match&&!latest.has(match.observationId)&&decisions.has(row.type))latest.set(match.observationId,row.type);}return[...latest].filter(([,type])=>['not_relevant','already_seen','outdated','dismiss'].includes(type)).map(([id])=>id);}
 };
 const service=createDiscoveryService({
  profiles,intentions:intentionRepo,observations,matches,feedback,
  opportunities:{listForUser:async()=>[],listFeedback:async()=>[],expireStale:async()=>0},
  opportunityEngine:{discover:async()=>({items:[],diagnostics:{fixture:true}})}
 });
 const handler=createApiV1Handler({authenticate,discovery:service,sources:{listPublicStatus:async()=>[]},loginRateLimit:async()=>true,issueSession:ownerIssuer});
 const request=(path,method='GET',body,token='')=>new Request('https://nexus.test'+path,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const login=await handler(request('/api/v1/auth/session','POST',{secret:loginSecret}));
 assert.equal(login.status,200);
 const tokenA=(await login.json()).accessToken;
 const tokenB=signHs256ForTest({sub:'tenant-b',iss:issuer,aud:audience,iat:now,exp:now+3600},signingSecret);
 for(const token of [tokenA,tokenB]){
  const created=await handler(request('/api/v1/me/intentions','POST',{title:'battery storage research',description:'Track grid battery storage research',keywords:['grid batteries'],priority:5},token));
  assert.equal(created.status,201);
 }
 const empty=await handler(request('/api/v1/me/intentions','POST',{title:'   '},tokenA));
 assert.equal(empty.status,400);
 const listA=await handler(request('/api/v1/me/intentions','GET',undefined,tokenA));
 const listB=await handler(request('/api/v1/me/intentions','GET',undefined,tokenB));
 const intentA=(await listA.json()).items[0],intentB=(await listB.json()).items[0];
 assert.notEqual(intentA.id,intentB.id);
 const edited=await handler(request('/api/v1/me/intentions/'+intentA.id,'PATCH',{description:'Updated tracking scope',priority:4},tokenA));
 assert.equal(edited.status,200);assert.equal((await edited.json()).description,'Updated tracking scope');
 const paused=await handler(request('/api/v1/me/intentions/'+intentA.id,'PATCH',{status:'paused'},tokenA));
 assert.equal((await paused.json()).status,'paused');
 assert.equal(buildProfileInterestRows({},[await intentionRepo.get('tenant-a',intentA.id)]).length,0,'paused intentions must not feed worker queries');
 await handler(request('/api/v1/me/intentions/'+intentA.id,'PATCH',{status:'active'},tokenA));
 const context=await handler(request('/api/v1/me/context','GET',undefined,tokenA));
 assert.equal((await context.json()).activeIntentions[0].title,'battery storage research');
 const legacy=await (await handler(request('/api/v1/discover','GET',undefined,tokenA))).json();
 assert.equal(legacy.items.length,1);
 assert.ok(!legacy.items[0].match.explanations.some(e=>e.code==='openai_bridge_evaluation'));
 assert.ok(matchRows.get('tenant-a|'+candidates[0].id).explanation.includes(openAiEvaluation),'reading an old unbound evaluation must preserve it');
 openAiEvaluation.pairBinding=binding;
 const feedAResponse=await handler(request('/api/v1/discover','GET',undefined,tokenA));
 const feedA=await feedAResponse.json();
 assert.equal(feedAResponse.status,200);assert.equal(feedA.items.length,1);
 assert.equal(feedA.items[0].url,'https://fixture.test/battery-storage');
 assert.ok(feedA.items[0].score>0);assert.ok(feedA.items[0].dimensions.confidence>0);
 assert.ok(feedA.items[0].match.explanations.some(item=>item.code==='active_intention'));
 assert.ok(feedA.items[0].match.explanations.some(item=>item.code==='openai_bridge_evaluation'&&item.quote===openAiEvaluation.quote));
 assert.ok(feedA.items[0].match.explanations.some(item=>item.code==='openai_bridge_evaluation'&&item.text.startsWith('OpenAI independently assessed this source:')));
 assert.equal(feedA.items[0].match.explanations.filter(item=>item.code==='openai_bridge_evaluation').length,1,'repeated discovery must not duplicate the OpenAI annotation');
 assert.equal(feedA.items[0].evidence[0].url,'https://fixture.test/battery-storage');
 const feedB=await (await handler(request('/api/v1/discover','GET',undefined,tokenB))).json();
 assert.equal(feedB.items.length,1,'the second user independently receives the same fixture observation');
 assert.equal(feedB.items[0].match.explanations.some(item=>item.code==='openai_bridge_evaluation'),false,'tenant A evaluator output must not cross into tenant B Feed');
 const candidateId=feedA.items[0].id;
 const feedbackResponse=await handler(request('/api/v1/discover/'+candidateId+'/feedback','POST',{type:'already_seen'},tokenA));
 assert.equal(feedbackResponse.status,201);
 const hiddenA=await (await handler(request('/api/v1/discover','GET',undefined,tokenA))).json();
 assert.equal(hiddenA.items.length,0);assert.equal(hiddenA.diagnostics.suppressedCount,1);
 const stillVisibleB=await (await handler(request('/api/v1/discover','GET',undefined,tokenB))).json();
 assert.equal(stillVisibleB.items.length,1,'user A feedback must not suppress user B feed');
 await handler(request('/api/v1/discover/'+candidateId+'/feedback','POST',{type:'useful'},tokenA));
 const restoredA=await (await handler(request('/api/v1/discover','GET',undefined,tokenA))).json();
 assert.equal(restoredA.items.length,1,'a later positive outcome restores the finding');
 assert.equal(restoredA.items[0].match.explanations.filter(item=>item.code==='openai_bridge_evaluation').length,1,'feedback and rediscovery must retain exactly one source-grounded evaluation');
});
