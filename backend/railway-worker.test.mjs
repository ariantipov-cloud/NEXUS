import test from 'node:test';
import {constants,createDecipheriv,createHash,generateKeyPairSync,privateDecrypt} from 'node:crypto';
import assert from 'node:assert/strict';
import {extractOpportunitySignals} from './opportunity-gap-detector.mjs';
import {overlap,canonicalUrl,isMeaningfulInterest,selectPairCandidates,buildSynergyQuery,buildCompactInterestQuery,selectExpandedBridgeQuery,buildSingleInterestJudgeGroups,buildPerInterestJudgeGroups,matchesWorkerInterest,buildBridgeExpansionQuery,hasCrossInterestEvidence,summarizeBridgeCandidate,buildBridgeEvidenceSnippet,saveCoreObservation,saveOpenAIBridgeEvaluation,saveOpenAISearchEvaluation,ensureSchema,extractAndPersistKnowledge,buildProfileInterestRows,resolveProfileLocation,buildOpportunitySignalBatch,buildSearchApiUrl,createSearchApiClient,createRetrievalFlowDiagnostics,appendRunJudgeDecision,formatSafeJudgeDecisionLog,formatStagingSearchQueryKindLog,formatStagingWorkerCompletionLog,hashStagingProviderQuery,isStagingRetrievalDebugEnabled,isStagingSearchProviderDiagnosticsEnabled,resolveWorkerAiBudgetLimits,parseWorkerUserIds,loadWorkerUsers} from './railway-worker.mjs';
import {createBridgeDiscovery,hashPrimarySourceText} from './bridge-discovery.mjs';
import {loadAcceptedPairHistory,excludesAcceptedPair,buildWorkerJudgeGroups,countWorkerJudgeAcceptances} from './railway-worker.mjs';
import {formatFeedStatus} from './public/feed-status.mjs';
import {createNexusHttpServer} from './server.mjs';

test('worker AI per-user defaults match global caps and stricter overrides remain bounded',()=>{
 assert.deepEqual(resolveWorkerAiBudgetLimits({}),{daily:1_000_000,globalDaily:1_000_000,monthly:30_000_000});
 assert.deepEqual(resolveWorkerAiBudgetLimits({NEXUS_AI_GLOBAL_DAILY_BUDGET_MICRO_USD:'400000',NEXUS_AI_DAILY_BUDGET_MICRO_USD:'600000',NEXUS_AI_MONTHLY_BUDGET_MICRO_USD:'12000000'}),{daily:400_000,globalDaily:400_000,monthly:12_000_000});
 assert.deepEqual(resolveWorkerAiBudgetLimits({NEXUS_AI_GLOBAL_DAILY_BUDGET_MICRO_USD:'2000000',NEXUS_AI_DAILY_BUDGET_MICRO_USD:'2000000',NEXUS_AI_MONTHLY_BUDGET_MICRO_USD:'35000000'}),{daily:1_000_000,globalDaily:1_000_000,monthly:30_000_000});
});

test('worker user ID allowlist is explicit, deduplicated, bounded, and distinguishes unset from invalid',()=>{
 assert.equal(parseWorkerUserIds(undefined),null);
 assert.deepEqual(parseWorkerUserIds(' test-tenant , test-other, test-tenant '),['test-tenant','test-other']);
 for(const value of ['',', ,','test-tenant,,test-other','bad user id','x'.repeat(257)])assert.deepEqual(parseWorkerUserIds(value),[],`invalid allowlist: ${value}`);
 assert.deepEqual(parseWorkerUserIds('test-one,test-two',1),[],'an allowlist larger than the worker cap fails closed');
});

test('worker loads only allowlisted users from demo, profile, and intention sources',async()=>{
 const selected='synthetic-test-tenant',outsider='unrelated-tenant',calls=[];
 const fixtures={
  demo:[{id:selected},{id:outsider}],
  profiles:[{user_id:selected,interests:['AI'],location:null,privacy:{}},{user_id:outsider,interests:['other'],location:null,privacy:{}}]
 };
 const client={query:async(sql,params=[])=>{
  calls.push({sql,params});
  if(sql.includes('FROM nexus_demo_users')){
   assert.match(sql,/id::text = ANY\(\$1::text\[\]\)/);
   return{rows:fixtures.demo.filter(row=>params[0].includes(String(row.id)))};
  }
  if(sql.includes('SELECT user_id,interests,location,privacy,exclusions FROM nexus_user_profiles')){
   assert.match(sql,/user_id = ANY\(\$1::text\[\]\)/);
   return{rows:fixtures.profiles.filter(row=>params[0].includes(String(row.user_id)))};
  }
  if(sql.includes('SELECT title,keywords,status FROM nexus_intentions')){
   assert.equal(params[0],selected);
   return{rows:[{title:'AI automation',keywords:['AI'],status:'active'}]};
  }
  if(sql.includes('SELECT i.user_id FROM nexus_intentions')){
   assert.match(sql,/i\.user_id=ANY\(\$1::text\[\]\)/);
   return{rows:[]};
  }
  throw new Error(`unexpected worker user query: ${sql}`);
 }};
 const users=await loadWorkerUsers(client,{hasDemoUsers:true,hasProfiles:true,hasIntentions:true},10,parseWorkerUserIds(selected));
 assert.deepEqual(users.map(user=>user.id),[selected]);
 assert.deepEqual(users[0].intentions.map(item=>item.title),['AI automation']);
 const sourceQueries=calls.filter(call=>call.sql.includes('nexus_demo_users')||call.sql.includes('nexus_user_profiles')||call.sql.includes('SELECT i.user_id'));
 assert.equal(sourceQueries.length,3);
 assert.ok(sourceQueries.every(call=>call.params[0].length===1&&call.params[0][0]===selected));
 assert.equal(calls.some(call=>call.params[0]===outsider||(Array.isArray(call.params[0])&&call.params[0].includes(outsider))),false);
});

test('worker selects only active, unexpired intentions for user discovery',async()=>{
 const now=Date.now(),rows=[
  {user_id:'current-user',title:'Current interest',keywords:['fresh'],status:'active',expires_at:new Date(now+60_000).toISOString(),updated_at:new Date().toISOString()},
  {user_id:'expired-user',title:'Expired interest',keywords:['stale'],status:'active',expires_at:new Date(now-60_000).toISOString(),updated_at:new Date().toISOString()}
 ],queries=[];
 const client={query:async(sql,params=[])=>{
  queries.push(sql);
  assert.match(sql,/status='active'/);
  assert.match(sql,/expires_at IS NULL OR expires_at>now\(\)/);
  const current=rows.filter(row=>row.status==='active'&&(!row.expires_at||Date.parse(row.expires_at)>Date.now()));
  if(sql.includes('SELECT user_id FROM nexus_intentions'))return{rows:[...new Set(current.map(row=>row.user_id))].filter(userId=>params[0].includes(userId)).map(user_id=>({user_id}))};
  if(sql.includes('SELECT title,keywords,status FROM nexus_intentions'))return{rows:current.filter(row=>row.user_id===params[0]).map(({title,keywords,status})=>({title,keywords,status}))};
  throw new Error(`unexpected worker intention query: ${sql}`);
 }};
 const users=await loadWorkerUsers(client,{hasDemoUsers:false,hasProfiles:false,hasIntentions:true},10,parseWorkerUserIds('current-user,expired-user'));
 assert.deepEqual(users.map(user=>user.id),['current-user']);
 assert.deepEqual(users[0].intentions.map(item=>item.title),['Current interest']);
 assert.equal(queries.length,2);
});

test('empty or invalid worker user allowlist returns no users without querying profile data',async()=>{
 for(const value of ['', ' , ', 'valid-user,,other-user', 'bad user']){
  let queries=0;
  const users=await loadWorkerUsers({query:async()=>{queries++;throw new Error('should not query user records');}},{hasDemoUsers:true,hasProfiles:true,hasIntentions:true},10,parseWorkerUserIds(value));
  assert.deepEqual(users,[]);
  assert.equal(queries,0);
 }
});

test('unset worker user allowlist preserves the legacy bounded selection query',async()=>{
 let call;
 const users=await loadWorkerUsers({query:async(sql,params)=>(call={sql,params},{rows:[{id:'existing-demo-user'}]})},{hasDemoUsers:true,hasProfiles:false,hasIntentions:false},7,null);
 assert.deepEqual(users.map(user=>user.id),['existing-demo-user']);
 assert.equal(call.sql,'SELECT id FROM nexus_demo_users ORDER BY created_at DESC LIMIT $1');
 assert.deepEqual(call.params,[7]);
});

test('overlap requires evidence from the actual interest terms',()=>{
 assert.equal(overlap('photography','Photography workshop for beginners').coverage,1);
 assert.equal(overlap('photography cycling','Photography workshop for cyclists').coverage,0.5);
 assert.equal(overlap('photography cycling','Photography exhibition').coverage,0.5);
 assert.equal(overlap('photography cycling','A cooking class').coverage,0);
});
test('canonical URLs remove tracking parameters and fragments',()=>{
 assert.equal(canonicalUrl('https://EXAMPLE.com/event?utm_source=x&id=7#top'),'https://example.com/event?id=7');
});
test('run-level judge diagnostics hash canonical URLs and source text, retain only safe fields, and cap entries at six',()=>{
 const decisions=[];
 const sourceTextHash='a'.repeat(64);
 assert.equal(appendRunJudgeDecision(decisions,{sourceUrl:'https://WWW.example.test/item?utm_source=worker#top',sourceTextHash,relevant:false,score:.123456,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected'}),true);
 assert.equal(appendRunJudgeDecision(decisions,{sourceUrl:'https://example.test/item',sourceTextHash,relevant:false,score:.123456,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected'}),true);
 assert.equal(decisions[0].candidateHash,decisions[1].candidateHash,'tracking parameters and fragments do not change the candidate hash');
 assert.equal(decisions[0].sourceTextHash,sourceTextHash);
 assert.deepEqual(decisions[0],{candidateHash:decisions[1].candidateHash,sourceTextHash,sourceHost:'example.test',relevant:false,score:.123,quoteMatchesSource:false,accepted:false,outcome:'rejected',reasonCode:'judge_rejected'});
 assert.equal(JSON.stringify(decisions).includes('https://'),false);
 assert.equal(JSON.stringify(decisions).includes('secret'),false);
 for(let i=decisions.length;i<6;i++)assert.equal(appendRunJudgeDecision(decisions,{sourceUrl:'https://example.test/'+i,sourceTextHash:'invalid',relevant:null,score:null,quoteMatchesSource:i===2?null:false,accepted:false,reasonCode:'missing_judge_result'}),true);
 assert.equal(appendRunJudgeDecision(decisions,{sourceUrl:'https://example.test/seventh',relevant:false,score:.1,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected'}),false);
 assert.equal(decisions.length,6);
 assert.deepEqual(decisions[2],{candidateHash:decisions[2].candidateHash,sourceTextHash:null,sourceHost:'example.test',relevant:null,score:null,quoteMatchesSource:null,accepted:false,outcome:'rejected',reasonCode:'missing_judge_result'});
});
test('judge decision logs use the safe run-level sanitizer and omit raw decision fields',()=>{
 const sourceTextHash='b'.repeat(64);
 const line=formatSafeJudgeDecisionLog({sourceUrl:'https://WWW.example.test/private/path?token=secret#quote',sourceTextHash,relevant:false,score:.123456,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected',reason:'RAW JUDGE EXPLANATION',quote:'RAW SOURCE QUOTE',sourceText:'RAW PRIMARY SOURCE TEXT',userId:'private-user',apiKey:'private-key'});
 assert.match(line,/^NEXUS_AI_JUDGE_DECISION /);
 const entry=JSON.parse(line.slice('NEXUS_AI_JUDGE_DECISION '.length));
 assert.deepEqual(Object.keys(entry).sort(),['accepted','candidateHash','quoteMatchesSource','reasonCode','relevant','score','sourceHost','sourceTextHash'].sort());
 assert.deepEqual(entry,{candidateHash:entry.candidateHash,sourceTextHash,sourceHost:'example.test',relevant:false,score:.123,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected'});
 for(const forbidden of ['https://','private/path','token=secret','RAW JUDGE EXPLANATION','RAW SOURCE QUOTE','RAW PRIMARY SOURCE TEXT','private-user','private-key'])assert.equal(line.includes(forbidden),false,forbidden);
 for(const forbiddenKey of ['sourceUrl','reason','quote','sourceText','userId','apiKey'])assert.equal(Object.hasOwn(entry,forbiddenKey),false,forbiddenKey);
});
test('staging judge diagnostics retain only the evaluation fingerprint and cache outcome fields',()=>{
 const evaluationFingerprint='c'.repeat(64),decisions=[];
 assert.equal(appendRunJudgeDecision(decisions,{stagingDiagnostics:true,runId:73,pairOffset:2,pairCount:3,sourceUrl:'https://example.test/private-source',provider:'hackernews',sourceTextHash:'b'.repeat(64),evaluationFingerprint,cacheOutcome:'miss',relevant:false,score:.18,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected',query:'PRIVATE QUERY',sourceText:'PRIVATE SOURCE TEXT',title:'PRIVATE TITLE',userId:'PRIVATE USER',apiKey:'PRIVATE SECRET'}),true);
 assert.deepEqual(decisions[0],{candidateHash:decisions[0].candidateHash,sourceTextHash:'b'.repeat(64),sourceHost:'example.test',relevant:false,score:.18,quoteMatchesSource:false,accepted:false,outcome:'rejected',reasonCode:'judge_rejected',runId:'73',provider:'hackernews',evaluationDigest:evaluationFingerprint,cacheOutcome:'miss',pairOffset:2,pairCount:3});
 const line=formatSafeJudgeDecisionLog({stagingDiagnostics:true,runId:73,pairOffset:2,pairCount:3,sourceUrl:'https://example.test/private-source',provider:'hackernews',sourceTextHash:'b'.repeat(64),evaluationFingerprint,cacheOutcome:'miss',relevant:false,score:.18,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected',query:'PRIVATE QUERY',sourceText:'PRIVATE SOURCE TEXT',title:'PRIVATE TITLE',userId:'PRIVATE USER',apiKey:'PRIVATE SECRET'});
 for(const forbidden of ['https://','private-source','PRIVATE QUERY','PRIVATE SOURCE TEXT','PRIVATE TITLE','PRIVATE USER','PRIVATE SECRET','apiKey','userId','evaluationFingerprint'])assert.equal(line.includes(forbidden),false,forbidden);
 const logged=JSON.parse(line.slice('NEXUS_AI_JUDGE_DECISION '.length));
 assert.equal(Object.hasOwn(logged,'evaluationDigest'),false,'new staging fields flow only through the staging run summary');
 assert.equal(Object.hasOwn(logged,'cacheOutcome'),false);
});
test('retrieval flow diagnostics count each provider at the correct evidence stages',async()=>{
 assert.equal(isStagingRetrievalDebugEnabled({NEXUS_DEBUG_RETRIEVAL_FLOW:'true',RAILWAY_ENVIRONMENT_NAME:'staging'}),true);
 assert.equal(isStagingRetrievalDebugEnabled({NEXUS_DEBUG_RETRIEVAL_FLOW:'true',RAILWAY_ENVIRONMENT_NAME:'production'}),false);
 assert.equal(isStagingRetrievalDebugEnabled({NEXUS_DEBUG_RETRIEVAL_FLOW:'true'}),false);
 const github={provider:'github',url:'https://github.com/example/issues/1',title:'Issue',primarySourceText:'Issue source text is available.'};
 const hackernews={provider:'hackernews',url:'https://news.ycombinator.com/item?id=42',title:'Story',primarySourceText:'Hacker News source text supports the selected interest.'};
 const gdelt={provider:'gdelt',url:'https://example.test/news',title:'Article',snippet:'Only a short search summary.'};
 const diagnostics=createRetrievalFlowDiagnostics();
 diagnostics.recordFetched([github,{...github,url:github.url+'?utm_source=duplicate'},hackernews,gdelt]);
 const groups=[{candidates:[github]},{candidates:[hackernews]}];diagnostics.recordEligible(groups);
 const order=[],budgetStore={reserve:async()=>{order.push('reserve');return{id:'test-reservation'};},settle:async()=>{order.push('settle');},release:async()=>{order.push('release');}};
 const engine=createBridgeDiscovery({apiKey:'unused',budgetStore,judgeProviderConfig:{provider:'openai',apiKey:'test-only',model:'test-model',inputMicroUsdPer1kTokens:10,outputMicroUsdPer1kTokens:10,maxOutputTokens:64},fetchImpl:async(_url,init)=>{
  order.push('fetch');const request=JSON.parse(init.body),submitted=JSON.parse(request.messages.at(-1).content).candidates;
  assert.deepEqual(submitted.map(item=>item.provider),['github','hackernews']);
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[
   {id:'0',relevant:false,score:.12,reason:'The issue does not support the selected interest.',evidenceQuote:''},
   {id:'1',relevant:true,score:.91,reason:'The primary source directly supports the selected interest.',evidenceQuote:'Hacker News source text supports the selected interest.'}
  ]})}}],usage:{prompt_tokens:1,completion_tokens:1}}),{status:200,headers:{'content-type':'application/json'}});
 }});
 const accepted=await engine.judgeBatch(groups,{onCandidatesSubmitted:candidates=>{order.push('submitted');diagnostics.recordSent(candidates);}});
 diagnostics.recordAccepted(accepted.filter(item=>item.bridgeMode==='openai'));
 assert.deepEqual(order,['reserve','submitted','fetch','settle']);
 assert.deepEqual(diagnostics.snapshot(),[
  {provider:'gdelt',fetched:1,hasPrimarySourceText:0,uniqueCandidates:1,eligibleAfterPrefilter:0,sentToJudge:0,accepted:0},
  {provider:'github',fetched:2,hasPrimarySourceText:2,uniqueCandidates:1,eligibleAfterPrefilter:1,sentToJudge:1,accepted:0},
  {provider:'hackernews',fetched:1,hasPrimarySourceText:1,uniqueCandidates:1,eligibleAfterPrefilter:1,sentToJudge:1,accepted:1}
 ]);
});
test('staging search diagnostics log a stable keyed digest of actual Hacker News queries without source data',()=>{
 const queryDigestKey='PRIVATE INTERNAL TOKEN',privateQuery='PRIVATE INTEREST QUERY',changedQuery='CHANGED PRIVATE QUERY',privateUrl='https://example.test/private-path',privateText='PRIVATE SOURCE BODY';
 const diagnostics=createRetrievalFlowDiagnostics({includeQueryDigests:true,queryDigestKey});
 diagnostics.recordProviderRuns([
  {provider:'github',query:privateQuery,count:2,durationMs:12,error:null,url:privateUrl},
  {provider:'hackernews',query:privateQuery,count:0,durationMs:8,error:{message:'PRIVATE ERROR '+privateUrl}},
  {provider:'hackernews',query:privateQuery,count:0,durationMs:8,error:null}
 ],'interest');
 diagnostics.recordFetched([
  {provider:'github',url:privateUrl,title:'PRIVATE TITLE',snippet:'PRIVATE SNIPPET',primarySourceText:privateText,userId:'PRIVATE USER'},
  {provider:'github',url:'https://example.test/no-text',title:'Second',primarySourceText:'  '}
 ],'interest');
 diagnostics.recordProviderRuns([{provider:'github',query:privateQuery,count:5},{provider:'hackernews',query:changedQuery,count:1}],'pair_primary');
 diagnostics.recordFetched([{provider:'github',url:privateUrl,title:'PRIVATE TITLE',primarySourceText:privateText}],'pair_primary');
 diagnostics.recordProviderRuns([{provider:'github',query:privateQuery,count:8},{provider:'github',query:privateQuery,count:2000000}],'pair_expanded');
 const rows=diagnostics.searchApiQueryKindSummary();
 assert.deepEqual(rows,[
  {queryKind:'interest',provider:'github',calls:1,rawResults:2,returnedResults:2,returnedWithPrimarySourceText:1},
  {queryKind:'interest',provider:'hackernews',calls:2,rawResults:0,returnedResults:0,returnedWithPrimarySourceText:0,queryDigests:[hashStagingProviderQuery(privateQuery,queryDigestKey),hashStagingProviderQuery(privateQuery,queryDigestKey)]},
  {queryKind:'pair_expanded',provider:'github',calls:2,rawResults:1000008,returnedResults:0,returnedWithPrimarySourceText:0},
  {queryKind:'pair_primary',provider:'github',calls:1,rawResults:5,returnedResults:1,returnedWithPrimarySourceText:1},
  {queryKind:'pair_primary',provider:'hackernews',calls:1,rawResults:1,returnedResults:0,returnedWithPrimarySourceText:0,queryDigests:[hashStagingProviderQuery(changedQuery,queryDigestKey)]}
 ]);
 assert.equal(hashStagingProviderQuery(privateQuery,queryDigestKey),hashStagingProviderQuery(privateQuery,queryDigestKey));
 assert.notEqual(hashStagingProviderQuery(privateQuery,queryDigestKey),hashStagingProviderQuery(changedQuery,queryDigestKey));
 assert.notEqual(hashStagingProviderQuery(privateQuery,queryDigestKey),hashStagingProviderQuery(privateQuery,'DIFFERENT INTERNAL TOKEN'));
 const line=formatStagingSearchQueryKindLog(rows,{RAILWAY_ENVIRONMENT_NAME:'staging'});
 assert.match(line,/^NEXUS_SEARCH_QUERY_KIND /);
 const logged=JSON.parse(line.slice('NEXUS_SEARCH_QUERY_KIND '.length));
 assert.deepEqual(logged,rows.map(({queryDigests,...row})=>row));
 assert.equal(formatStagingSearchQueryKindLog(rows,{RAILWAY_ENVIRONMENT_NAME:'production'}),null);
 assert.equal(formatStagingSearchQueryKindLog(rows,{}),null);
 for(const forbidden of [privateQuery,changedQuery,queryDigestKey,privateUrl,privateText,'PRIVATE TITLE','PRIVATE SNIPPET','PRIVATE ERROR','PRIVATE USER','userId','primarySourceText','sourceText','snippet','title','url','error','durationMs'])assert.equal(line.includes(forbidden),false,forbidden);
 for(const entry of logged)assert.equal(Object.hasOwn(entry,'queryDigests'),false);
 const withoutStagingKey=createRetrievalFlowDiagnostics({includeQueryDigests:true,queryDigestKey:''});
 withoutStagingKey.recordProviderRuns([{provider:'hackernews',query:privateQuery,count:1}],'interest');
 assert.deepEqual(withoutStagingKey.searchApiQueryKindSummary()[0].queryDigests,[]);
});
test('staging Search API rank rejection summaries contain only bounded allowlisted reason counts',()=>{
 const diagnostics=createRetrievalFlowDiagnostics(),privateReason='PRIVATE SEARCH INTENT';
 diagnostics.recordSearchApiStages({
  rankRejectionCounts:{constraint_must_have_missing:3,score_insufficient_topic_evidence:2,score_weak_overall_match:1,[privateReason]:900,[`constraint_must_have_missing:${privateReason}`]:800},
  query:privateReason,url:'https://example.test/private',primarySourceText:privateReason
 },'pair_expanded');
 const summary=diagnostics.searchApiStageSummary();
 assert.equal(summary[0].rankRejectionCounts.constraint_must_have_missing,3);
 assert.equal(summary[0].rankRejectionCounts.score_insufficient_topic_evidence,2);
 assert.equal(summary[0].rankRejectionCounts.score_weak_overall_match,1);
 assert.equal(Object.hasOwn(summary[0].rankRejectionCounts,privateReason),false);
 const line=formatStagingWorkerCompletionLog('74',{searchApiStages:summary},{RAILWAY_ENVIRONMENT_NAME:'staging'});
 assert.ok(line);
 const logged=JSON.parse(line.slice('NEXUS_WORKER completed '.length));
 assert.deepEqual(logged.searchApiStages[0].rankRejectionCounts,{constraint_must_have_missing:3,score_insufficient_topic_evidence:2,score_weak_overall_match:1});
 for(const forbidden of [privateReason,'https://example.test/private','primarySourceText','PRIVATE SEARCH INTENT'])assert.equal(line.includes(forbidden),false,forbidden);
 assert.equal(formatStagingWorkerCompletionLog('74',{searchApiStages:summary},{RAILWAY_ENVIRONMENT_NAME:'production'}),null);
});
test('staging pair search diagnostics correlate safe provider and rank counts by offset',async()=>{
 const stagingEnabled=isStagingSearchProviderDiagnosticsEnabled({RAILWAY_ENVIRONMENT_NAME:'staging'}),privateQuery='PRIVATE PAIR QUERY',privateUrl='https://example.test/private',privateText='PRIVATE SOURCE BODY';
 assert.equal(stagingEnabled,true);
 const diagnostics=createRetrievalFlowDiagnostics({includePairOffsetDiagnostics:stagingEnabled});
 const searchApi=createSearchApiClient({apiUrl:'https://search.test',token:'test-only',fetchImpl:async rawUrl=>{
  assert.equal(new URL(rawUrl).searchParams.has('pairOffset'),false,'pair offset remains local to the Worker');
  return new Response(JSON.stringify({results:[],diagnostics:{providerRuns:[
   {provider:'github',query:privateQuery,count:12,error:null,url:privateUrl},
   {provider:'gdelt',query:privateQuery,count:0,error:{name:'TimeoutError',message:'PRIVATE ERROR '+privateUrl}}
  ],retrieved:12,rejectedInvalidUrl:0,rejectedByIntent:0,rankRejectionCounts:{score_insufficient_topic_evidence:10,score_topic_not_visible_in_title:2,PRIVATE_REASON:99},deterministicEligible:0,semanticRetrieved:0,semanticEligible:0,finalCount:0,query:privateQuery,url:privateUrl,primarySourceText:privateText,score:.99}}),{status:200,headers:{'content-type':'application/json'}});
 }});
 await searchApi.search(privateQuery,{onProviderRuns:(runs,stages)=>{
  diagnostics.recordProviderRuns(runs,'pair_expanded',2);
  diagnostics.recordSearchApiStages(stages,'pair_expanded',2);
 }});
 diagnostics.recordProviderRuns([{provider:'github',query:privateQuery,count:1,error:null}],'pair_primary',2);
 diagnostics.recordSearchApiStages({retrieved:1,deterministicEligible:1,semanticEligible:0,finalCount:1,query:privateQuery},'pair_primary',2);
 diagnostics.recordProviderRuns([{provider:'github',query:privateQuery,count:3,error:null}],'pair_expanded',4);
 diagnostics.recordSearchApiStages({retrieved:3,rejectedByIntent:1,deterministicEligible:2,finalCount:2},'pair_expanded',4);
 diagnostics.recordProviderRuns([{provider:'github',query:privateQuery,count:5,error:null}],'interest',2);
 diagnostics.recordProviderRuns([{provider:'github',query:privateQuery,count:8,error:null}],'pair_expanded','7');
 const summary=diagnostics.searchApiPairStageSummary();
 assert.deepEqual(summary,[
  {pairOffset:2,queries:[
   {queryKind:'pair_expanded',providers:[
    {provider:'gdelt',calls:1,results:0,errorCount:1,errorCodes:[{code:'timeout',count:1}]},
    {provider:'github',calls:1,results:12,errorCount:0,errorCodes:[]}
   ],retrieved:12,rejectedInvalidUrl:0,rejectedByIntent:0,rankRejectionCounts:{score_insufficient_topic_evidence:10,score_topic_not_visible_in_title:2},deterministicEligible:0,semanticRetrieved:0,semanticEligible:0,finalCount:0},
   {queryKind:'pair_primary',providers:[{provider:'github',calls:1,results:1,errorCount:0,errorCodes:[]}],retrieved:1,rejectedInvalidUrl:0,rejectedByIntent:0,rankRejectionCounts:{},deterministicEligible:1,semanticRetrieved:0,semanticEligible:0,finalCount:1}
  ]},
  {pairOffset:4,queries:[{queryKind:'pair_expanded',providers:[{provider:'github',calls:1,results:3,errorCount:0,errorCodes:[]}],retrieved:3,rejectedInvalidUrl:0,rejectedByIntent:1,rankRejectionCounts:{},deterministicEligible:2,semanticRetrieved:0,semanticEligible:0,finalCount:2}]}
 ]);
 const line=formatStagingWorkerCompletionLog('76',{pairSearchApiStages:summary},{RAILWAY_ENVIRONMENT_NAME:'staging'});
 assert.ok(line);
 const logged=JSON.parse(line.slice('NEXUS_WORKER completed '.length));
 const expectedLogged=summary.map(({pairOffset,queries})=>({pairOffset,queries:queries.map(({rankRejectionCounts,...query})=>({...query,...(Object.keys(rankRejectionCounts).length?{rankRejectionCounts}:{})}))}));
 assert.deepEqual(logged.pairSearchApiStages,expectedLogged);
 for(const forbidden of [privateQuery,privateUrl,privateText,'PRIVATE_REASON','"score":','primarySourceText','"query"','"url"'])assert.equal(line.includes(forbidden),false,forbidden);
 assert.equal(formatStagingWorkerCompletionLog('76',{pairSearchApiStages:summary},{RAILWAY_ENVIRONMENT_NAME:'production'}),null);
 const bounded=createRetrievalFlowDiagnostics({includePairOffsetDiagnostics:stagingEnabled});
 for(let pairOffset=0;pairOffset<8;pairOffset++)bounded.recordSearchApiStages({retrieved:pairOffset+1},'pair_primary',pairOffset);
 assert.deepEqual(bounded.searchApiPairStageSummary().map(row=>row.pairOffset),[0,1,2,3,4,5],'pair detail is capped at six offsets');
 const cappedLine=formatStagingWorkerCompletionLog('76',{pairSearchApiStages:bounded.searchApiPairStageSummary()},{RAILWAY_ENVIRONMENT_NAME:'staging'});
 assert.equal(JSON.parse(cappedLine.slice('NEXUS_WORKER completed '.length)).pairSearchApiStages.length,6);
 const productionEnabled=isStagingSearchProviderDiagnosticsEnabled({RAILWAY_ENVIRONMENT_NAME:'production'}),productionDiagnostics=createRetrievalFlowDiagnostics({includePairOffsetDiagnostics:productionEnabled});
 assert.equal(productionEnabled,false);
 productionDiagnostics.recordProviderRuns([{provider:'github',query:privateQuery,count:12,error:null}],'pair_expanded',2);
 productionDiagnostics.recordSearchApiStages({retrieved:12,finalCount:0},'pair_expanded',2);
 assert.deepEqual(productionDiagnostics.searchApiPairStageSummary(),[],'production does not collect per-pair provider or rank diagnostics');
 assert.equal(formatStagingWorkerCompletionLog('76',{pairSearchApiStages:productionDiagnostics.searchApiPairStageSummary()},{RAILWAY_ENVIRONMENT_NAME:'production'}),null,'production does not serialize staging completion diagnostics');
});
test('staging worker completion log emits only allowlisted counters and digests',()=>{
 const privateQuery='PRIVATE SEARCH QUERY',privateKey='PRIVATE INTERNAL TOKEN',digest=hashStagingProviderQuery(privateQuery,privateKey),evaluationDigest='d'.repeat(64);
 const line=formatStagingWorkerCompletionLog('73',{
  status:'success',users:1,interests:3,individualQueries:3,individualResults:4,synergyQueries:2,synergyResults:1,bridgePlans:1,bridgeCandidatesPrepared:1,bridgeJudged:1,bridgeAccepted:0,errorCount:0,
  pairDiagnostics:[
   {pairOffset:2,pairCount:3,selectedPairCount:1,plannerProvider:'grok',plannerOutcome:'provider_success',candidateSources:{left:2,right:1,synergy:0,expanded:1},uniqueCandidates:1,ordinaryPrepared:0,prepared:1,pair:['PRIVATE INTEREST A','PRIVATE INTEREST B'],query:privateQuery,expandedQuery:privateQuery},
   {pairOffset:1,pairCount:3,plannerProvider:'PRIVATE PLANNER VALUE',plannerOutcome:privateQuery,prepared:0}
  ],
  searchApiProviders:[{provider:'hackernews',calls:1,results:1,durationMs:12,errorCount:0,errorCodes:[],query:privateQuery,url:'https://example.test/private'}],
  searchApiQueryKinds:[{queryKind:'pair_primary',provider:'hackernews',calls:1,rawResults:1,returnedResults:1,returnedWithPrimarySourceText:1,queryDigests:[digest],query:privateQuery}],
  judgeDecisionDiagnostics:[{provider:'hackernews',candidateHash:'a'.repeat(16),sourceTextHash:'b'.repeat(64),evaluationDigest,cacheOutcome:'miss',pairOffset:2,pairCount:3,relevant:false,score:.18,quoteMatchesSource:false,accepted:false,reasonCode:'judge_rejected',url:'https://example.test/private',title:'PRIVATE TITLE',sourceText:'PRIVATE SOURCE TEXT',query:privateQuery,userId:'PRIVATE USER',apiKey:privateKey}],
  bridgeStats:{judgeRejectionCacheHits:0,judgeRejectionCacheMisses:1,judgeRejectionCacheStored:1,judgeRejectionCacheErrors:0},
  errors:[{userId:'PRIVATE USER',query:privateQuery}],opportunityEngine:{samples:[{title:'PRIVATE TITLE'}]}
 },{RAILWAY_ENVIRONMENT_NAME:'staging'});
 assert.match(line,/^NEXUS_WORKER completed /);
 const logged=JSON.parse(line.slice('NEXUS_WORKER completed '.length));
 assert.equal(logged.runId,'73');
 assert.deepEqual(logged.pairDiagnostics[0],{pairOffset:2,pairCount:3,selectedPairCount:1,plannerProvider:'grok',plannerOutcome:'provider_success',candidateSources:{left:2,right:1,synergy:0,expanded:1},uniqueCandidates:1,ordinaryPrepared:0,prepared:1});
 assert.equal(logged.pairDiagnostics[1].plannerProvider,'none');
 assert.equal(logged.pairDiagnostics[1].plannerOutcome,'unknown');
 assert.equal(logged.searchApiQueryKinds[0].queryDigests[0],digest);
 assert.equal(logged.judgeDecisionDiagnostics[0].evaluationDigest,evaluationDigest);
 assert.equal(logged.judgeDecisionDiagnostics[0].cacheOutcome,'miss');
 assert.equal(logged.cache.misses,1);
 for(const forbidden of [privateQuery,privateKey,'PRIVATE INTEREST','PRIVATE TITLE','PRIVATE SOURCE TEXT','PRIVATE USER','https://','"userId":','"sourceText":','apiKey','expandedQuery'])assert.equal(line.includes(forbidden),false,forbidden);
 assert.equal(formatStagingWorkerCompletionLog('73',{}, {RAILWAY_ENVIRONMENT_NAME:'production'}),null);
});
test('staging judge diagnostics correlate cache hits with the exact OpenAI evaluation fingerprint',async()=>{
 const cacheEntries=new Set(),calls=[],decisions=[],reservations=[];
 const cacheKey=({userId,fingerprint})=>String(userId)+'\0'+fingerprint;
 const cache={
  async hasRejected(input){return cacheEntries.has(cacheKey(input));},
  async recordRejected(input){cacheEntries.add(cacheKey(input));return true;}
 };
 const budgetStore={
  async reserve(input){reservations.push(input);return{id:'reservation-'+reservations.length};},
  async settle(){return{settled:true,overBudget:false};},
  async release(){return true;}
 };
 const fetchImpl=async(_url,init)=>{
  calls.push(JSON.parse(init.body));
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results:[{id:'0',relevant:false,score:.18,reason:'The source does not directly support this interest.',evidenceQuote:''}]})}}],usage:{prompt_tokens:100,completion_tokens:20}}),{status:200,headers:{'content-type':'application/json'}});
 };
 const engine=createBridgeDiscovery({apiKey:'',judgeProviderConfig:{provider:'openai',apiKey:'FIXTURE OPENAI KEY',baseUrl:'https://judge.example/v1',model:'fixture-judge-model',maxOutputTokens:64,estimatedCallUnits:1000,inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:200},judgeRejectionCache:cache,judgePolicyVersion:'fixture-policy-v1',maxCallsPerRun:8,fetchImpl,budgetStore});
 const evaluate=async interestA=>engine.judgeBatch([{id:'rotating-pair',interestA,interestB:'founder operations',candidates:[{url:'https://example.test/private-source',provider:'hackernews',publishedAt:'2026-12-09T00:00:00.000Z',primarySourceText:'A stable primary source body for the candidate.'}]}],{userId:'fixture-tenant',stagingDiagnostics:true,onDecision:decision=>appendRunJudgeDecision(decisions,{...decision,stagingDiagnostics:true,runId:73,pairOffset:2,pairCount:3})});
 await evaluate('small business automation');
 await evaluate('small business automation');
 await evaluate('founder workflow software');
 assert.equal(calls.length,2,'the exact repeat is a cache hit; changing evaluation context calls the judge');
 assert.equal(reservations.length,2,'the cache hit performs no second reservation');
 assert.equal(decisions.length,3);
 assert.match(decisions[0].evaluationDigest,/^[a-f0-9]{64}$/);
 assert.equal(decisions[0].evaluationDigest,decisions[1].evaluationDigest);
 assert.notEqual(decisions[0].evaluationDigest,decisions[2].evaluationDigest);
 assert.deepEqual(decisions.map(row=>row.cacheOutcome),['miss','hit','miss']);
 assert.deepEqual(decisions.map(row=>row.reasonCode),['judge_rejected','cached_rejection','judge_rejected']);
 assert.ok(decisions.every(row=>row.runId==='73'&&row.pairOffset===2&&row.pairCount===3&&row.provider==='hackernews'));
 const serialized=JSON.stringify(decisions);
 for(const forbidden of ['https://','private-source','stable primary source body','small business automation','founder workflow software','fixture-tenant','FIXTURE OPENAI KEY','sourceUrl','userId','apiKey'])assert.equal(serialized.includes(forbidden),false,forbidden);
});
test('invalid and unsafe URLs are rejected',()=>{assert.equal(canonicalUrl('not a url'),null);assert.equal(canonicalUrl('javascript:alert(1)'),null);assert.equal(canonicalUrl('ftp://example.test/file'),null);assert.equal(canonicalUrl('https://WWW.Example.test:443/a/?utm_source=x#top'),'https://example.test/a');});
test('synergy query explicitly combines two distinct interests without adding language bias',()=>{assert.equal(buildSynergyQuery('походы','фотография'),'походы фотография');assert.equal(buildSynergyQuery('cycling','cycling'),'');assert.equal(buildSynergyQuery('','photography'),'');});
test('compact secondary query uses one short distinct term from both user interests',()=>{
 assert.equal(buildCompactInterestQuery('developer tools developer tools software development','dependency security monitoring developer security tools dependency vulnerabilities security tools'),'developer dependency');
 assert.equal(buildCompactInterestQuery('Small developer security practical tools application','Developer security application dependencies tools'),'developer security');
 assert.equal(buildCompactInterestQuery('как искать новые инструменты для разработчиков','мониторинг уязвимостей и обновление зависимостей'),'инструменты мониторинг');
 assert.equal(buildCompactInterestQuery('Software supply-chain security software supply chain security dependency vulnerabilities package security secure build pipeline','Developer tools developer tools IDE CLI software development'),'security developer');
 assert.equal(buildCompactInterestQuery('','security tools'),'');
});
test('worker keeps the planner English equivalent instead of replacing it with a compact query',()=>{
 const russian='как ИИ-автоматизация сокращает нагрузку основателя малого бизнеса';
 const english='how AI automation reduces workload for a small business founder';
 assert.equal(selectExpandedBridgeQuery(english,'ИИ бизнес',russian),english);
 assert.equal(selectExpandedBridgeQuery(russian,'ИИ бизнес',russian),'ИИ бизнес');
 assert.equal(selectExpandedBridgeQuery('  HOW AI AUTOMATION  ','how ai automation','how ai automation'),'');
});
test('compact query bridges privacy and AI-assistant wording with source-rankable terms',()=>{
 assert.equal(buildCompactInterestQuery('Personal privacy while using AI assistants AI privacy personal data AI assistants hosted AI','AI assistants for research and coding AI research AI coding AI assistant website monitoring'),'privacy agents');
});

test('generic news labels are not treated as search interests',()=>{
 assert.equal(isMeaningfulInterest('Новости'),false);
 assert.equal(isMeaningfulInterest('news updates'),false);
 assert.equal(isMeaningfulInterest('велосипеды'),true);
 assert.equal(isMeaningfulInterest('походы и горы'),true);
});

test('cross-interest candidate selection reuses both interest result pools',()=>{
 const left=[
  {title:'Mountain sunrise trek',url:'https://example.test/trek?utm_source=a',relevance:0.9},
  {title:'Sunrise photography',url:'https://example.test/photo',relevance:0.8},
  {title:'Duplicate listing',url:'https://example.test/shared',relevance:0.7}
 ];
 const right=[
  {title:'Cycling through mountain trails',url:'https://example.test/cycle',relevance:0.95},
  {title:'Shared event listing',url:'https://example.test/shared',relevance:0.85},
  {title:'Second cycling event',url:'https://example.test/cycle-2',relevance:0.75}
 ];
 const selected=selectPairCandidates(left,right,2,[{title:'Combined interest event',url:'https://example.test/combined',relevance:0.99}]);
 assert.equal(selected.length,4);
 assert.ok(selected.some(x=>x.url==='https://example.test/combined'&&x.queryOrigin==='cross_interest'));
 assert.ok(selected.every(x=>x.url.startsWith('https://example.test/')));
});
test('cross-interest candidate selection rejects invalid URLs and keeps per-side limits',()=>{
 const selected=selectPairCandidates(
  [{title:'A',url:'invalid'},{title:'B',url:'https://a.test/1'},{title:'C',url:'https://a.test/2'}],
  [{title:'D',url:'https://b.test/1'},{title:'E',url:'https://b.test/2'}],
  1
 );
 assert.deepEqual(selected.map(x=>x.url),['https://a.test/1','https://b.test/1']);
});

test('pair candidate selection marks dedicated retrieval separately from single-interest reuse',()=>{
 const selected=selectPairCandidates(
  [{title:'Mountain trek',url:'https://a.test/1',relevance:.8}],
  [{title:'Cycling route',url:'https://b.test/1',relevance:.8}],
  2,
  [{title:'Mountain cycling event',url:'https://c.test/1',relevance:.7}]
 );
 assert.equal(selected.find(x=>x.url==='https://c.test/1').queryOrigin,'cross_interest');
 assert.equal(selected.find(x=>x.url==='https://a.test/1').queryOrigin,'single_interest');
});

test('worker overlap matches Russian inflections without topic aliases',()=>{
 assert.equal(overlap('велосипеды рассветы','велосипедными рассветами').coverage,1);
});
test('core observation ingest stores normalized evidence without guessing fixed domains',async()=>{
 let captured=null;
 const client={query:async(sql,params)=>{captured={sql,params};return{rows:[{id:'observation-uuid'}]};}};
 const id=await saveCoreObservation(client,{url:'https://www.example.test/hotel?utm_source=x',title:'Small hotels need multilingual guest support automation',snippet:'New API enables lower-cost support',provider:'test-provider',publishedAt:'20261205120000'});
 assert.equal(id,'observation-uuid');
 assert.match(captured.sql,/INSERT INTO nexus_observations/);
 assert.equal(captured.params[0],'https://example.test/hotel');
 const metadata=JSON.parse(captured.params[6]);
 assert.deepEqual(metadata.domains,[]);
 assert.equal(metadata.semanticExtraction,'pending');
 assert.equal(metadata.publisherDomain,'example.test');
 assert.equal(metadata.language,'en');
 assert.equal(captured.params[5],'2026-12-05T12:00:00.000Z');
});

test('bridge expansion remains domain-neutral and does not inject a topic template',()=>{
 assert.equal(buildBridgeExpansionQuery('Велосипеды','Горы Нячанг'),'Велосипеды Горы Нячанг');
 assert.equal(buildBridgeExpansionQuery('Квантовые батареи','Музыкальные фестивали'),'Квантовые батареи Музыкальные фестивали');
 assert.equal(buildBridgeExpansionQuery('Горы Нячанг','Устюжна'),'Горы Нячанг Устюжна');
});
test('expanded cross-interest retrieval is skipped only when one result directly covers both interests',()=>{
 assert.equal(hasCrossInterestEvidence('Велосипеды','Горы Нячанг',[
  {title:'Велосипедный маршрут в горах Нячанга',url:'https://example.test/both'}
 ]),true);
 assert.equal(hasCrossInterestEvidence('Велосипеды','Горы Нячанг',[
  {title:'Велосипедный клуб для начинающих'}
 ]),false);
 assert.equal(hasCrossInterestEvidence('Велосипеды','Горы Нячанг',[
  {title:'Походы в горах Нячанга',url:'https://example.test/mountain'}
 ]),false);
 assert.equal(hasCrossInterestEvidence('Велосипеды','Горы Нячанг',[
  {title:'Велосипеды Горы Нячанг'}
 ]),false);
});

test('bridge query expansion preserves arbitrary user vocabulary',()=>{
 assert.equal(buildBridgeExpansionQuery('Генная терапия','Независимая музыка'),'Генная терапия Независимая музыка');
 assert.equal(buildBridgeExpansionQuery('Промышленная робототехника','Городская логистика'),'Промышленная робототехника Городская логистика');
});

test('prior approvals exclude only unchanged two-topic inputs before the pair cap',async()=>{
 const url='https://example.test/revision',text='A tide gauge records the local harbour tide.',topics=['harbours','tides'];
 const row={url,primarySourceText:text,relevance:1},digest=hashPrimarySourceText(text);
 const explanation=[{code:'openai_bridge_evaluation',evaluator:'openai',sourceUrl:url,pairBinding:{topics,location:null,sourceTextHash:digest}}];
 const client={async query(sql,[owner]){
  assert.match(sql,/WHERE m\.user_id=\$1/);assert.match(sql,/f\.user_id=m\.user_id AND f\.candidate_match_id=m\.id/);
  return {rows:owner==='other'?[]:[{canonical_url:url,source_hash:digest,explanation,...(owner==='hidden'?{hidden:true}:{})},
   {canonical_url:url+'/legacy',explanation:[{code:'openai_bridge_evaluation'}]},
   {canonical_url:url+'/single',explanation:[{code:'openai_search_evaluation',scope:'single_interest'}]}]};
 }};
 const owner=await loadAcceptedPairHistory(client,'owner');
 for(const suffix of ['/single','/legacy'])assert.ok(owner.skipPairs.has(url+suffix));
 assert.ok(owner.previouslyAcceptedUrls.has(url));assert.ok(!owner.skipPairs.has(url));
 assert.ok((await loadAcceptedPairHistory(client,'hidden')).skipPairs.has(url));
 assert.equal((await loadAcceptedPairHistory(client,'other')).previouslyAcceptedUrls.size,0);
 const prior=owner.boundPairs.get(url);
 const skip=(r,u)=>excludesAcceptedPair(owner.boundPairs.get(u),r,...topics,null,[]);
 assert.equal(skip({...row,primarySourceText:'  '+text+'  '},url),true);
 assert.equal(excludesAcceptedPair(prior,row,topics[1],topics[0],null,[]),true);
 assert.equal(excludesAcceptedPair(prior,row,...topics,'Port',[]),false);
 assert.equal(excludesAcceptedPair(prior,row,topics[0],'waves',null,[]),false);
 const revised={...row,url:url+'#rev',primarySourceText:'Updated tide gauge.',relevance:.5};
 assert.equal(skip(revised,url),false);assert.equal(excludesAcceptedPair(prior,revised,...topics,null,['tide gauge']),true);
 const tail={...row,primarySourceText:'x'.repeat(1600)+' new appendix'};
 assert.equal(excludesAcceptedPair({bindings:[{...explanation[0].pairBinding,sourceTextHash:hashPrimarySourceText('x'.repeat(1600)+' old appendix')}]},tail,...topics,null,[]),true);
 const fresh={...row,url:url+'/other',relevance:.4},opts={requirePrimarySourceText:true,excludedUrls:owner.skipPairs,excludeCandidate:skip};
 for(const side of ['individual','dedicated']){
  const rows=[row,revised,fresh],selected=selectPairCandidates(side==='individual'?rows:[],[],2,side==='dedicated'?rows:[],...topics,opts);
  assert.deepEqual(selected.map(x=>[x.url,x.primarySourceText]),[[url,revised.primarySourceText],[fresh.url,text]]);
 }
});

test('shorter revalidated observations persist the judged passage and digest under the same URL',async()=>{
 const writes=[],db={async query(sql,p){writes.push(p);assert.match(sql,/WHEN \$8 OR length\(EXCLUDED\.summary\)/);return {rows:[{id:'same'}]};}};
 const row={url:'https://example.test/current',snippet:'Long display summary with no source evidence.',primarySourceText:'Current primary passage.'};
 for(const currentPrimary of [false,true])assert.equal(await saveCoreObservation(db,row,{currentPrimary}),'same');
 assert.deepEqual(writes.map(p=>[p[0],p[4],p[7]]),[[row.url,row.snippet,false],[row.url,row.primarySourceText,true]]);
 assert.equal(JSON.parse(writes[1][6]).latestSourceTextHash,hashPrimarySourceText(writes[1][4]));
 const padded=' '.repeat(3100)+'x'.repeat(1599)+' second sentence.';
 await saveCoreObservation(db,{...row,primarySourceText:padded},{currentPrimary:true});
 assert.equal(hashPrimarySourceText(writes[2][4]),hashPrimarySourceText(padded));
});

test('accepted bridge diagnostics retain pair, title, source and decision evidence',()=>{
 const sample=summarizeBridgeCandidate({pairId:'0',title:'Горный веломаршрут Нячанг',url:'https://www.example.test/route',bridgeScore:.83,bridgeMode:'lexical_fallback',bridgeReason:'Both interests have semantic evidence'},[
  {id:'0',interestA:'Велосипеды',interestB:'Горы Нячанг'}
 ]);
 assert.deepEqual(sample,{pair:'Велосипеды × Горы Нячанг',title:'Горный веломаршрут Нячанг',source:'example.test',score:.83,mode:'lexical_fallback',reason:'Both interests have semantic evidence'});
});
test('worker preserves the independent source quote in the user-facing discovery snippet',()=>{
 const snippet=buildBridgeEvidenceSnippet({bridge:'Energy storage × commercial opportunity',bridgeReason:'The source describes a grid-balancing pilot.',bridgeEvidenceQuote:'battery storage pilot for grid balancing',bridgeScore:.91,snippet:'Original source summary.',title:'Battery storage pilot'});
 assert.match(snippet,/Evidence: The source describes a grid-balancing pilot\./);
 assert.match(snippet,/Source quote: "battery storage pilot for grid balancing"/);
 assert.ok(snippet.endsWith('\nOriginal source summary.'));
});

test('OpenAI bridge evaluation persists only an exact source quote in the owning tenant match',async()=>{
 const calls=[],client={async query(sql,params){calls.push({sql,params});return{rows:[{id:'match-a',user_id:params[0],observation_id:params[1],score:params[2],explanation:JSON.parse(params[3])}]};}};
 const item={bridgeMode:'openai',bridgeScore:.91,bridgeReason:'The source directly connects storage with grid balancing.',bridgeEvidenceQuote:'battery storage pilot for grid balancing',url:'https://www.example.test/pilot?utm_source=worker',title:'Battery storage pilot',snippet:'Search result summary.',primarySourceText:'The report describes a battery storage pilot for grid balancing.'};
 // An external payload cannot mint the binding used to promote a pair in the feed.
 item.pairBinding={topics:['forged','pair'],location:null,sourceTextHash:'spoof'};
 const saved=await saveOpenAIBridgeEvaluation(client,{userId:'tenant-a',observationId:'observation-a',item});
 assert.equal(saved.user_id,'tenant-a');assert.equal(saved.observation_id,'observation-a');
 assert.equal(calls[0].params[2],.91);assert.match(calls[0].sql,/ON CONFLICT\(user_id,observation_id\)/);
 assert.equal(calls[0].params[0],'tenant-a');
 assert.deepEqual(saved.explanation,[{code:'openai_bridge_evaluation',text:'OpenAI independently assessed this source: The source directly connects storage with grid balancing. Source quote: "battery storage pilot for grid balancing"',quote:'battery storage pilot for grid balancing',sourceUrl:'https://example.test/pilot',evaluator:'openai',score:.91}]);
 assert.equal(await saveOpenAIBridgeEvaluation(client,{userId:'tenant-b',observationId:'observation-a',item:{...item,bridgeEvidenceQuote:'A quote that never appeared in the source.'}}),null);
 assert.equal(await saveOpenAIBridgeEvaluation(client,{userId:'tenant-b',observationId:'observation-a',item:{...item,bridgeMode:'lexical_fallback'}}),null);
 assert.equal(calls.length,1,'invalid or non-OpenAI evidence must not reach persistence');
});
test('bridge persistence rejects quotes found only in title or search snippet',async()=>{
 let writes=0;const client={async query(){writes++;return{rows:[{id:'should-not-write'}]};}};
 const titleOnly=await saveOpenAIBridgeEvaluation(client,{userId:'tenant-a',observationId:'observation-a',item:{bridgeMode:'openai',bridgeScore:.95,bridgeReason:'The text supports both interests.',bridgeEvidenceQuote:'Pantsyr developers add air defense software',url:'https://example.test/pantsyr',title:'Pantsyr developers add air defense software',snippet:'Pantsyr developers add air defense software'}});
 assert.equal(titleOnly,null);assert.equal(writes,0);
 const whitespaceChanged=await saveOpenAIBridgeEvaluation(client,{userId:'tenant-a',observationId:'observation-a',item:{bridgeMode:'openai',bridgeScore:.95,bridgeReason:'The source supports both interests.',bridgeEvidenceQuote:'battery  storage pilot for grid balancing',url:'https://example.test/pilot',primarySourceText:'The battery storage pilot for grid balancing starts today.'}});
 assert.equal(whitespaceChanged,null);assert.equal(writes,0,'quotes must be literal source substrings, including exact boundary characters');
});
test('OpenAI search evaluation persists a verified source quote and rejects fabricated or non-OpenAI evaluation',async()=>{
 const calls=[],client={async query(sql,params){calls.push({sql,params});return{rows:[{id:'match-search',user_id:params[0],observation_id:params[1],score:params[2],explanation:JSON.parse(params[3])}]};}};
 const quote='The pilot uses battery storage to balance the local grid.';
 const item={url:'https://news.ycombinator.com/item?id=123',title:'Battery storage pilot',snippet:quote,openAiEvaluation:{evaluator:'openai',reason:'The source directly connects the pilot to grid balancing.',score:.91,quotes:[{text:quote,supports:'grid balancing'}]}};
 const saved=await saveOpenAISearchEvaluation(client,{userId:'tenant-a',observationId:'observation-search',item});
 assert.equal(saved.user_id,'tenant-a');assert.equal(saved.observation_id,'observation-search');
 assert.match(calls[0].sql,/prior\.item->>'code' IS DISTINCT FROM 'openai_search_evaluation'/);
 assert.deepEqual(saved.explanation,[{code:'openai_search_evaluation',text:'OpenAI independently evaluated this source: The source directly connects the pilot to grid balancing. Source quote: "'+quote+'"',quote,sourceUrl:'https://news.ycombinator.com/item?id=123',evaluator:'openai',score:.91}]);
 assert.equal(await saveOpenAISearchEvaluation(client,{userId:'tenant-a',observationId:'observation-search',item:{...item,openAiEvaluation:{...item.openAiEvaluation,quotes:[{text:'A fabricated quote absent from the source.'}]}}}),null);
 assert.equal(await saveOpenAISearchEvaluation(client,{userId:'tenant-a',observationId:'observation-search',item:{...item,openAiEvaluation:{...item.openAiEvaluation,evaluator:'xai'}}}),null);
 assert.equal(calls.length,1,'fabricated evidence and another provider must not be persisted as OpenAI evaluation');
});

test('pair candidate selection promotes a cross-interest result over higher-ranked single-side noise',()=>{
 const selected=selectPairCandidates(
  [{title:'Велосипедный клуб',url:'https://example.test/bike',relevance:1}],
  [{title:'Горы Нячанг hiking',url:'https://example.test/mountain',relevance:1}],
  2,
  [
   {title:'Generic travel news',url:'https://example.test/noise-1',relevance:1},
   {title:'More generic travel news',url:'https://example.test/noise-2',relevance:.99},
   {title:'Велосипеды в горах Нячанг',url:'https://example.test/cross',relevance:.2}
  ],
  'Велосипеды','Горы Нячанг'
 );
 assert.ok(selected.some(row=>row.url==='https://example.test/cross'));
 assert.equal(selected[0].url,'https://example.test/cross');
});

test('pair selection does not spend its judgeable slots on results without primary source text',()=>{
 const intent={title:'AI assistants for research and coding',keywords:['AI research','AI coding','AI assistant','website monitoring'],status:'active'};
 const topic=[intent.title,...intent.keywords].join(' ');
 const textless={title:'AI assistant research',url:'https://example.test/textless',relevance:1};
 const judgeable={title:'AI assistant research',url:'https://example.test/judgeable',relevance:.5,primarySourceText:'An AI assistant can support research.'};
 const selected=selectPairCandidates([textless,judgeable],[],1,[], '', '', {requirePrimarySourceText:true});
 const groups=buildSingleInterestJudgeGroups(selected,[intent]);
 assert.deepEqual(selected.map(row=>row.url),['https://example.test/judgeable']);
 assert.equal(groups.length,1);
 assert.equal(groups[0].interestA,topic);
});

test('a location-only overlap cannot suppress semantic expansion for a multi-token interest',()=>{
 assert.equal(hasCrossInterestEvidence('Горы Нячанг','Рассветы',[
  {title:'Рассветы над Нячангом',url:'https://example.test/sunrise'}
 ]),false);
});


test('worker bootstraps the shared observation store idempotently before ingestion',async()=>{
 const statements=[];
 const db={query:async(sql)=>{statements.push(sql);return{rows:[]};}};
 await ensureSchema(db);
 assert.equal(statements.length,7);
 assert.match(statements[0],/CREATE TABLE IF NOT EXISTS nexus_observations/);
 assert.match(statements[0],/canonical_url TEXT NOT NULL UNIQUE/);
 assert.match(statements[0],/metadata JSONB NOT NULL/);
 assert.match(statements[1],/nexus_observations_published_idx/);
 assert.match(statements[2],/nexus_provider_budget_usage/);
 assert.match(statements[3],/nexus_provider_budget_reservations/);
 assert.match(statements[3],/over_budget BOOLEAN NOT NULL DEFAULT FALSE/);
 assert.match(statements[4],/ADD COLUMN IF NOT EXISTS over_budget/);
 assert.match(statements[5],/nexus_provider_budget_reservations_user_created_idx/);
 assert.match(statements[6],/CREATE TABLE IF NOT EXISTS nexus_worker_runs/);
});

test('worker persists only source-verified extracted entities and relationships',async()=>{
 let persisted=null,settlement=null;
 const result=await extractAndPersistKnowledge({
  userId:'user-1',
  items:[{url:'https://example.test/acme',provider:'web',title:'Acme Research announced a robotics project',body:'Acme Research launched a new robotics platform.'}],
  extractor:{extract:async({observations})=>({entities:[{type:'organization',name:'Acme Research',observationId:observations[0].id,quote:'Acme Research launched a new robotics platform.'}],relationships:[]})},
  repository:{persistGraph:async(userId,graph)=>(persisted={userId,graph},{observations:graph.observations.length,entities:graph.entities.length,relationships:graph.relationships.length})},
  budgetStore:{reserve:async()=>({id:'reservation-1'}),settle:async(_reservation,details)=>{settlement=details;return{settled:true};},release:async()=>true},
  estimatedUnits:100
 });
 assert.equal(result.status,'persisted');
 assert.equal(result.observations,1);
 assert.equal(result.entities,1);
 assert.equal(persisted.userId,'user-1');
 assert.equal(persisted.graph.entities[0].evidenceObservationIds.length,1);
 assert.deepEqual(settlement,{actualUnits:100});
});
test('worker leaves knowledge extraction disabled when no extractor is configured',async()=>{
 const result=await extractAndPersistKnowledge({userId:'user-1',items:[{url:'https://example.test/a',title:'A story'}]});
 assert.equal(result.status,'disabled');
});

test('worker releases reserved extraction budget when the provider fails',async()=>{
 let released=false,called=false;
 await assert.rejects(()=>extractAndPersistKnowledge({
  userId:'user-2',items:[{url:'https://example.test/fail',title:'A valid source observation'}],
   extractor:{extract:async()=>{called=true;throw Object.assign(new Error('provider unavailable'),{requestStarted:false});}},
  repository:{persistGraph:async()=>{throw new Error('must not persist');}},
  budgetStore:{reserve:async()=>({id:'reservation-2'}),settle:async()=>({settled:true}),release:async()=>{released=true;return true;}},
  estimatedUnits:25
 }),/provider unavailable/);
 assert.equal(called,true);
 assert.equal(released,true);
});
test('worker reserves conservative provider cost and settles measured extraction usage',async()=>{
 let reservationArgs=null,settlement=null;
 await extractAndPersistKnowledge({
  userId:'tenant-a',items:[{url:'https://example.test/a',provider:'web',title:'Acme and Beta announce a partnership',body:'Acme and Beta announced a documented partnership.'}],
  extractor:{provider:'xai',estimateCostMicroUsd:({observations})=>observations.length*700,costForUsage:()=>180,extract:async()=>({entities:[],relationships:[]})},
  repository:{persistGraph:async(_userId,graph)=>({observations:graph.observations.length,entities:0,relationships:0})},
  budgetStore:{reserve:async(args)=>(reservationArgs=args,{id:'campaign-reservation'}),settle:async(_reservation,args)=>(settlement=args,{settled:true}),release:async()=>true},
  estimatedUnits:10
 });
 assert.equal(reservationArgs.provider,'xai');assert.equal(reservationArgs.estimatedUnits,700);
 assert.deepEqual(settlement,{actualUnits:180});
});
test('worker skips extraction without consuming a budget when the budget is exhausted',async()=>{
 let called=false;
 const result=await extractAndPersistKnowledge({
  userId:'user-3',items:[{url:'https://example.test/skip',title:'A valid source observation'}],
  extractor:{extract:async()=>{called=true;return{entities:[],relationships:[]};}},
  repository:{persistGraph:async()=>({})},
  budgetStore:{reserve:async()=>null,settle:async()=>({}),release:async()=>true},
  estimatedUnits:25
 });
 assert.equal(result.status,'budget_exhausted');
 assert.equal(called,false);
});

test('worker does not treat two unrelated statements as a cross-interest bridge',()=>{
 assert.equal(hasCrossInterestEvidence('photography','cycling',[{url:'https://example.test/split',title:'Photography exhibition. Cycling event schedule.'}]),false);
});

test('scheduled worker builds a domain-neutral interest pool from authenticated profiles and active intentions',()=>{
 const rows=buildProfileInterestRows({interests:['велосипеды','фотография','Новости']},[
  {title:'Найти новые маршруты',keywords:['горы','походы'],status:'active'},
  {title:'Завершённая цель',keywords:['архив'],status:'completed'}
 ]);
 assert.deepEqual(rows.map(x=>x.topic),['велосипеды','фотография','Найти новые маршруты горы походы']);
 assert.ok(rows.every(x=>typeof x.id==='string'&&x.id.length>0));
});

test('worker sends compact searchable terms while retaining full intention text for matching',()=>{
 const rows=buildProfileInterestRows({},[
  {title:'Personal privacy while using AI assistants',keywords:['AI privacy','personal data','AI assistants','hosted AI'],status:'active'},
  {title:'AI assistants for research and coding',keywords:['AI research','AI coding','AI assistant','website monitoring'],status:'active'}
 ]);
 assert.deepEqual(rows.map(row=>row.searchQuery),['privacy ai data','ai research coding']);
 assert.equal(rows[0].topic,'Personal privacy while using AI assistants AI privacy personal data AI assistants hosted AI');
 assert.equal(rows[1].topic,'AI assistants for research and coding AI research AI coding AI assistant website monitoring');
});

test('ordinary Worker matching uses the existing per-intention matcher and sends a single-intent source group',()=>{
 const intent={title:'AI assistants for research and coding',keywords:['AI research','AI coding','AI assistant','website monitoring'],status:'active'};
 const unrelated={title:'Personal privacy while using AI assistants',keywords:['AI privacy','personal data','AI assistants','hosted AI'],status:'active'};
 const item={title:'AI assistant research',url:'https://heyatom.ai/',primarySourceText:'An AI assistant can support research.'};
 const topic=[intent.title,...intent.keywords].join(' ');
 assert.ok(overlap(topic,[item.title,item.primarySourceText].join(' ')).coverage<0.5,'the previous aggregate overlap gate rejects this otherwise valid intention match');
 assert.equal(matchesWorkerInterest(item,topic,[intent,unrelated]),true);
 const [group]=buildSingleInterestJudgeGroups([item],[intent,unrelated]);
 assert.equal(group.interestA,topic);assert.equal(group.interestB,'');assert.equal(group.candidates[0],item);
 assert.equal(buildSingleInterestJudgeGroups([{...item,primarySourceText:''}],[intent]).length,0,'title-only candidates must not be sent for AI evaluation');
});

test('per-interest judge groups preserve both result pools before pair clipping and deduplicate URLs',()=>{
 const intentions=[
  {title:'Personal privacy while using AI assistants',keywords:['AI privacy','personal data','AI assistants','hosted AI'],status:'active'},
  {title:'AI assistants for research and coding',keywords:['AI research','AI coding','AI assistant','website monitoring'],status:'active'}
 ];
 const interests=buildProfileInterestRows({},intentions),shared={title:'AI assistant for research and coding',url:'https://shared.test/item?utm_source=left',primarySourceText:'An AI assistant helps with coding and research while keeping personal data private.'};
 const privacy={title:'Personal privacy controls',url:'https://privacy.test/controls',primarySourceText:'Users can keep personal data private when using an AI assistant.'};
 const heyAtom={title:'Show HN: HeyAtom coding agent',url:'https://heyatom.ai/',primarySourceText:'This voice AI assistant helps developers with coding and research.'};
 const claude={title:'Ask HN: Is Claude Code nerfing AI coding agents?',url:'https://news.ycombinator.com/item?id=50665232',primarySourceText:'Developers discuss AI coding agents, coding work and research tools.'};
 const pools=new Map([[interests[0].id,[shared,privacy]],[interests[1].id,[{...shared,url:'https://shared.test/item'},heyAtom,claude]]]);
 const groups=buildPerInterestJudgeGroups(interests,pools,intentions,{maxCandidates:6,perInterestLimit:3,excludedUrls:['https://already.test/accepted']});
 const urls=groups.flatMap(group=>group.candidates.map(item=>canonicalUrl(item.url)));
 assert.ok(groups.some(group=>group.interestA===interests[0].topic),'the first intention pool must reach judge selection');
 assert.ok(groups.some(group=>group.interestA===interests[1].topic&&group.candidates[0].url==='https://heyatom.ai'),'the ordinary AI coding result must reach judge selection');
 assert.ok(groups.some(group=>group.interestA===interests[1].topic&&group.candidates[0].url==='https://news.ycombinator.com/item?id=50665232'),'a later result from the same side must survive the pair top-2 pool');
 assert.equal(urls.filter(url=>url==='https://shared.test/item').length,1,'the same canonical URL is submitted only once');
 assert.ok(!urls.includes('https://already.test/accepted'));
});

test('accepted URLs belong to one user and do not occupy fresh pair or ordinary slots',()=>{
 const left='field recording',right='sound design',intentions=[{title:left,status:'active'}];
 const make=(id,suffix='')=>({url:'https://example.test/'+id+suffix,title:'Field recording for sound design',primarySourceText:'Field recording provides samples for sound design.'});
 const old=[make('old-1','?utm_source=feed'),make('old-2','#prior')],history=new Set(old.map(x=>canonicalUrl(x.url)));
 const pool=name=>[...old,make(name+'1'),make(name+'1','#copy'),make(name+'2'),make(name+'3')];
 const choose=(l,r,s,excludedUrls)=>selectPairCandidates(l,r,2,s,left,right,{requirePrimarySourceText:true,excludedUrls}).map(x=>x.url);
 const urls=(...ids)=>ids.map(id=>make(id).url);
 for(const side of [0,1,2]){
  const pools=[[],[],[]];pools[side]=pool('new');
  assert.deepEqual(choose(...pools,history),urls('new1','new2'));
  assert.deepEqual(choose(...pools,new Set()),urls('old-1','old-2'));
  assert.deepEqual(choose(...pools,new Set(pools[side].map(x=>canonicalUrl(x.url)))),[]);
 }
 const combined=choose(pool('left'),pool('right'),pool('pair'),history);
 assert.deepEqual(combined,urls('pair1','pair2','left1','left2'));
 const ordinary=excludedUrls=>buildPerInterestJudgeGroups([{id:'l',topic:left}],new Map([['l',[...old,make('new1'),make('new2')]]]),intentions,{excludedUrls:[...excludedUrls]}).map(g=>g.candidates[0].url);
 assert.deepEqual(ordinary(history),urls('new1','new2'));assert.deepEqual(ordinary(new Set()),urls('old-1','old-2'));
 assert.deepEqual([...history],urls('old-1','old-2'));
});

test('exact rejections free pair slots in the same retrieved pools before one bounded judge batch',async()=>{
 const stored=new Set(),payloads=[],events=[];let approve=false;
 const judge=createBridgeDiscovery({provider:'grok',judgeProviderConfig:{provider:'openai',apiKey:'fixture',model:'fixture',inputMicroUsdPer1kTokens:1,outputMicroUsdPer1kTokens:1},
  judgeRejectionCache:{async hasRejected({userId,fingerprint}){return stored.has(userId+'|'+fingerprint);},async recordRejected({userId,fingerprint}){stored.add(userId+'|'+fingerprint);}},
  budgetStore:{reserve:async()=>{events.push('reserve');return {};},settle:async()=>{events.push('settle');return {};}},
  fetchImpl:async(_url,init)=>{
   assert.equal(events.at(-1),'reserve');events.push('request');
   const rows=JSON.parse(JSON.parse(init.body).messages.at(-1).content).candidates;payloads.push(rows);
   return Response.json({choices:[{message:{content:JSON.stringify({results:rows.map(({id,sourceText})=>({id,relevant:approve,score:approve?.9:.1,reason:'Controlled decision for this exact input.',evidenceQuote:approve?sourceText:''})).reverse()})}}],usage:{prompt_tokens:10,completion_tokens:10}});
  }});
 const pool=Array.from({length:3},(_,p)=>Array.from({length:5},(_,i)=>({url:'https://pool.test/'+p+'/'+i,primarySourceText:'Document '+p+'-'+i+' about tides and coastal mapping.',provider:'github'})));
 const excludedUrls=new Set(pool.map(rows=>rows[1].url));
 for(const rows of pool)rows.splice(1,0,{...rows[0],url:rows[0].url+'#duplicate'});
 async function cycle(userId,location=null){
  const start=payloads.length,groups=rejectedInput=>buildWorkerJudgeGroups([],pool.map((rows,id)=>({id:String(id),interestA:'tides',interestB:'coastal mapping',candidates:selectPairCandidates([],[],2,rows,'tides','coastal mapping',{requirePrimarySourceText:true,excludedUrls,rejectedInput,location})})),{location});
  const seen=[],diagnostics=[];
  const accepted=await judge.judgeBatch(groups(),{userId,refillGroups:groups,stagingDiagnostics:true,onDecision:d=>{
   seen.push(d);appendRunJudgeDecision(diagnostics,{...d,stagingDiagnostics:true,pairOffset:Number(d.pairId),pairCount:3});
  }});
  if(approve){
   const sent=payloads.at(-1);
   assert.deepEqual(seen.map(d=>d.cacheOutcome),[...Array(6).fill('hit'),...Array(6).fill('miss')]);
   assert.deepEqual(sent.map(c=>c.id),['0','1','2','3','4','5']);
   assert.deepEqual(accepted.map(c=>[c.url,c.bridgeEvidenceQuote]).sort(),sent.map(c=>[c.url,c.sourceText]).sort());
   const line=formatStagingWorkerCompletionLog(77,{judgeDecisionDiagnostics:diagnostics},{RAILWAY_ENVIRONMENT_NAME:'staging'});
   const summary=JSON.parse(line.slice('NEXUS_WORKER completed '.length)).judgeDecisionDiagnostics;
   assert.deepEqual(summary.map(d=>d.candidateHash),sent.map(c=>createHash('sha256').update(c.url).digest('hex').slice(0,16)));
   assert.ok(summary.every(d=>d.accepted&&d.cacheOutcome==='miss'&&d.quoteMatchesSource&&d.reasonCode==='accepted'));
   assert.ok(!sent.some(c=>line.includes(c.url)||line.includes(c.sourceText)));
  }else assert.deepEqual(accepted,[]);
  assert.ok(payloads.length-start<=1);return payloads.slice(start).flat();
 }
 const first=await cycle('A'),next=await cycle('A');
 assert.deepEqual(first.map(c=>c.url),[0,2].flatMap(i=>pool.map((_,p)=>'https://pool.test/'+p+'/'+i)));
 assert.deepEqual(next.map(c=>c.url),[3,4].flatMap(i=>pool.map((_,p)=>'https://pool.test/'+p+'/'+i)));
 assert.deepEqual(await cycle('A'),[]);assert.deepEqual(events,['reserve','request','settle','reserve','request','settle']);
 assert.deepEqual((await cycle('B')).map(c=>c.url),first.map(c=>c.url));
 approve=true;const n=events.length;assert.deepEqual((await cycle('B')).map(c=>c.url),next.map(c=>c.url));
 assert.deepEqual(events.slice(n),['reserve','request','settle']);
});

test('a known rejection cannot be accepted by fallback after the next cache lookup fails',async()=>{
 const group={id:'0',interestA:'tides',interestB:'coastal mapping',candidates:['known','pending'].map(id=>({url:'https://example.test/'+id,primarySourceText:'Tides affect coastal mapping measurements.'}))};
 let reads=0,reserves=0,requests=0;
 const judge=createBridgeDiscovery({judgeProviderConfig:{provider:'openai',apiKey:'fixture',model:'fixture',inputMicroUsdPer1kTokens:1,outputMicroUsdPer1kTokens:1},
  judgeRejectionCache:{async hasRejected(){if(++reads===1)return true;throw Error('fixture cache unavailable');}},
  budgetStore:{async reserve(){reserves++;}},fetchImpl:async()=>{requests++;throw Error('unexpected request');}});
 const result=await judge.judgeBatch([group],{userId:'A'});
 assert.equal(reads,2);assert.equal(reserves,0);assert.equal(requests,0);
 assert.ok(!result.some(row=>row.url===group.candidates[0].url));
});

test('refill preserves ordinary and pair competition for the same URL and skips only the rejected context',()=>{
 const left='photography',right='cycling',intents=[{title:left,status:'active'}];
 const row=(id,body)=>({url:'https://example.test/'+id,title:body,primarySourceText:body});
 const one=row('single','Photography archives preserve historic portraits.'),two=row('pair','Cycling photography documents bicycle races.'),next=row('next','New photography records a cycling event.');
 const seenSingle=(g,c)=>c.url===one.url&&g.interestA===left&&g.interestB==='';
 const ordinary=buildPerInterestJudgeGroups([{id:'a',topic:left}],new Map([['a',[one,two,next]]]),intents,{rejectedInput:seenSingle});
 const selected=selectPairCandidates([one,two,next],[],2,[],left,right,{requirePrimarySourceText:true,rejectedInput:seenSingle,intentions:intents});
 const groups=buildWorkerJudgeGroups(ordinary,[{id:'0',interestA:left,interestB:right,candidates:selected}],{intentions:intents});
 assert.deepEqual(groups.flatMap(g=>g.candidates.map(c=>[c.url,g.id])),[[two.url,'0'],[next.url,'0']]);
 const dedicated=selectPairCandidates([],[],2,[one],left,right,{rejectedInput:seenSingle,intentions:intents});
 assert.deepEqual(dedicated.map(c=>c.url),[one.url],'single rejection is not a rejection of another evaluation input');
});

test('Worker sends each source once with the best available pair or ordinary context to the independent judge',async()=>{
 const interestA='photography',intentions=[{title:interestA,status:'active'}],interest={id:'a',topic:interestA};
 const row=(path,text)=>({url:'https://example.test/'+path,title:text,primarySourceText:text,provider:'github'});
 const shared=row('shared','Cycling photography documents bicycle races.'),ordinary=row('ordinary','Photography archives preserve historic portraits.');
 const unsupported=row('unrelated','The index lists two unrelated categories: photography and cycling.');
 const semantic=row('semantic','A camera mounted on a bicycle records how riders negotiate each turn.');
 const invalidQuote=row('bad-quote','Cycling photography documents bicycle races from a chase vehicle.');
 const individual=buildPerInterestJudgeGroups([interest],new Map([['a',[{...shared,url:shared.url+'?utm_source=test'},ordinary]]]),intentions,{idPrefix:'ordinary'});
 function pair(id,interestB,dedicated,individual=[]){
  return {id,interestA,interestB,bridge:'test hypothesis',candidates:selectPairCandidates(individual,[],2,dedicated,interestA,interestB,{requirePrimarySourceText:true})};
 }
 async function capture(groups){
  const events=[],requests=[];
  const judge=createBridgeDiscovery({provider:'grok',judgeProviderConfig:{provider:'openai',apiKey:'fixture',baseUrl:'https://example.invalid/v1',model:'test',inputMicroUsdPer1kTokens:100,outputMicroUsdPer1kTokens:100},
   budgetStore:{reserve:async()=>{events.push('reserve');return{id:'fixture'};},settle:async()=>{events.push('settle');return{settled:true};},release:async()=>{}},
   fetchImpl:async(endpoint,init)=>{
    events.push('request');assert.equal(new URL(endpoint).hostname,'example.invalid');
    const body=JSON.parse(init.body),rows=JSON.parse(body.messages.at(-1).content).candidates;requests.push(rows);
    const results=rows.map(r=>({id:r.id,relevant:r.url!==unsupported.url,score:r.url===unsupported.url ? 0.1 : 0.9,reason:'Fixture decision based on the supplied text.',evidenceQuote:r.url===invalidQuote.url?'This quote is absent from the source.':r.sourceText}));
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({results})}}],usage:{prompt_tokens:100,completion_tokens:50}}));
   }});
  const accepted=await judge.judgeBatch(groups);
  assert.deepEqual(events,['reserve','request','settle']);assert.equal(requests.length,1);
  return {sent:requests[0],accepted};
 }
 const weak=pair('0','astronomy',[shared,ordinary]),strong=pair('1','cycling',[unsupported], [shared]),paraphrase=pair('2','cycling',[semantic,invalidQuote]);
 const {sent,accepted}=await capture(buildWorkerJudgeGroups(individual,[weak,strong,paraphrase],{intentions}));
 const topics=url=>sent.filter(r=>r.url===url).map(r=>[r.interestA,r.interestB]);
 assert.deepEqual(topics(shared.url),[[interestA,'cycling']],'the later pair supported by primary text wins the shared URL');
 assert.deepEqual(topics(ordinary.url),[[interestA,'']],'dedicated retrieval alone cannot displace an ordinary match');
 assert.deepEqual(topics(semantic.url),[[interestA,'cycling']],'new dedicated sources need no literal two-topic match');
 assert.deepEqual(topics(unsupported.url),[[interestA,'cycling']]);
 assert.ok(!accepted.some(x=>x.url===unsupported.url||x.url===invalidQuote.url),'overlap or an invented quote is insufficient');
 assert.equal(accepted.find(x=>x.url===shared.url)?.pairId,'1');
 const single=accepted.find(x=>x.url===ordinary.url);assert.match(single.pairId,/^ordinary-/);
 const db={query:async(_sql,params)=>({rows:[{explanation:JSON.parse(params[3])}]})};
 const actual=sent.find(c=>c.url===shared.url),verified=accepted.find(c=>c.url===shared.url);
 const paired=await saveOpenAIBridgeEvaluation(db,{userId:'fixture',observationId:'fixture',item:verified});
 assert.deepEqual(paired.explanation[0].pairBinding,{topics:[actual.interestA,actual.interestB],location:actual.location,sourceTextHash:hashPrimarySourceText(actual.sourceText)});
 assert.equal(verified.pairBinding,undefined,'private judge context must not enter the shared candidate or opportunity signals');
 const saved=await saveOpenAIBridgeEvaluation(db,{userId:'fixture',observationId:'fixture',item:single});
 assert.equal(saved.explanation[0].pairBinding,undefined);assert.equal(saved.explanation[0].code,'openai_search_evaluation');assert.match(buildBridgeEvidenceSnippet(single),/^Interest: /);
 const tail=row('tail','<span title="cycling photography">Photography archives preserve historic portraits.</span> '+'notes '.repeat(300)+'Cycling photography documents bicycle races.');
 const tailOrdinary=buildPerInterestJudgeGroups([interest],new Map([['a',[tail]]]),intentions,{idPrefix:'ordinary'});
 const tailResult=await capture(buildWorkerJudgeGroups(tailOrdinary,[pair('0','cycling',[tail])],{intentions}));
 assert.deepEqual(tailResult.sent.map(r=>[r.interestA,r.interestB]),[[interestA,'']]);
 assert.equal(tailResult.sent[0].sourceText.length,1600);assert.doesNotMatch(tailResult.sent[0].sourceText,/cycling/i);
 const counts=countWorkerJudgeAcceptances(tailResult.accepted);assert.deepEqual(counts,{pairs:0,ai:1,fallback:0});
 assert.deepEqual(countWorkerJudgeAcceptances([{pairId:'0',bridgeMode:'lexical_fallback'}]),{pairs:0,ai:0,fallback:1});
 assert.match(formatFeedStatus({latestWorkerRun:{finishedAt:'2026-12-01T00:00:00Z',status:'success',acceptedByAI:counts.ai}}),/принял кандидатов: 1/);
 const without=await capture(buildWorkerJudgeGroups([], [pair('0','cycling',[shared,semantic])]));
 assert.deepEqual(without.sent.map(r=>r.url).sort(),[shared.url,semantic.url].sort());
 assert.ok(without.sent.every(r=>r.interestA===interestA&&r.interestB==='cycling'));
 const prior=row('prior','Cycling photography documents bicycle races.');
 const many=Array.from({length:6},(_,n)=>row('single-'+n,'Photography archives preserve historic portraits.'));
 const six=['a','b'].flatMap((id,i)=>buildPerInterestJudgeGroups([{id,topic:interestA}],new Map([[id,many.slice(i*3,i*3+3)]]),intentions,{idPrefix:'ordinary-'+id,perInterestLimit:3}));
 const capped=await capture(buildWorkerJudgeGroups(six,[pair('0','cycling',[prior,shared])],{intentions,excludedUrls:new Set([prior.url])}));
 assert.equal(capped.sent.length,6);assert.equal(new Set(capped.sent.map(r=>r.url)).size,6);
 assert.ok(capped.sent.some(r=>r.url===shared.url&&r.interestB==='cycling'));assert.ok(capped.sent.every(r=>r.url!==prior.url));
 assert.equal(capped.sent.filter(r=>r.interestB==='').length,5);
});

test('regular English plurals resolve duplicate source contexts without promoting partial or split evidence',async()=>{
 const examples=[
  ['whale songs','seismic imaging','The songs of fin whales can be used for seismic imaging of the oceanic crust',true],
  ['turbine blade','vibration monitoring','Vibration monitoring detects faults in the blades of turbines.',true],
  ['city maps','flood planning','Flood planning uses maps of cities.',true],
  ['valves','pressure testing','Pressure testing reveals a defect in this valve.',true],
  ['glass boxes','museum lighting','Museum lighting reflects off glass boxes.',true],
  ['turbine blade','vibration monitoring','Vibration monitoring detects faults in turbines.',false],
  ['city maps','flood planning','The atlas contains maps of cities. Flood planning uses separate records.',false],
  ['valves','pressure testing','Pressure testing detects valvelet damage.',false],
  ['city maps','flood planning','Flood planning uses cityscapes and maps.',false],
  ['whale songs','seismic imaging','Seismic imaging of the oceanic crust.',false]
 ];
 const submitted={cross_interest:[],single_interest:[]};
 for(const origin of Object.keys(submitted))for(const [left,right,text] of examples){
  const candidate={title:right,url:'https://fixture.invalid/item',primarySourceText:text};
  const intentions=[{title:right,status:'active'}],ordinary=buildPerInterestJudgeGroups([{id:'b',topic:right}],new Map([['b',[candidate]]]),intentions,{idPrefix:'ordinary'});
  assert.equal(ordinary.length,1);
  const candidates=selectPairCandidates([], [candidate],2,origin==='cross_interest'?[candidate]:[],left,right,{requirePrimarySourceText:true});
  assert.deepEqual(candidates.map(item=>item.queryOrigin),[origin]);
  const groups=buildWorkerJudgeGroups(ordinary,[{id:'0',interestA:left,interestB:right,candidates}],{intentions});
  const judge=createBridgeDiscovery({judgeProviderConfig:{provider:'openai',model:'fixture',apiKey:'fixture',baseUrl:'https://judge.invalid/v1',inputMicroUsdPer1kTokens:1,outputMicroUsdPer1kTokens:1},
   budgetStore:{reserve:async()=>({id:'fixture'}),settle:async()=>({settled:true}),release:async()=>{}},fetchImpl:async(_,init)=>{
    const rows=JSON.parse(JSON.parse(init.body).messages.at(-1).content).candidates;
    assert.equal(rows.length,1);assert.equal(rows[0].sourceText,text);
    submitted[origin].push([rows[0].interestA,rows[0].interestB]);
    return Response.json({choices:[{message:{content:'{"results":[]}'}}]});
   }});
  assert.deepEqual(await judge.judgeBatch(groups),[]);
 }
 const expected=examples.map(([left,right,,paired])=>paired?[left,right]:[right,'']);
 for(const [origin,rows] of Object.entries(submitted))assert.deepEqual(rows,expected,origin);
});

test('a duplicate URL uses both interests throughout one judge-visible statement, without widening fallback acceptance',async()=>{
 const [a,b]=buildProfileInterestRows({interests:[{topic:'tidal currents'},{label:'sediment transport'}]});
 const left=a.topic,right=b.topic, url='https://fixture.invalid/transect';
 assert.deepEqual([left,right],['tidal currents','sediment transport']);
 assert.equal(buildProfileInterestRows({interests:[{name:'ocean '.repeat(41)+'floor'}]})[0].topic,'ocean '.repeat(40).trimEnd());
 const at=position=>left+' '+'along '.repeat(Math.ceil(position/6)).slice(0,position-left.length-2).trimEnd()+' ';
 const early=at(140)+right,late=at(310)+right;
 const cases=[
  ['early',early,true],['late',late,true],['late inflection',at(320)+'sediment transported',true],
  ['late unrelated mention',at(310)+'and '+right+' are separate agenda items.',true],
  ['topics also occur separately',right+'. '+late,true],
  ['last visible term',left+' '+('x'.repeat(1600-left.length-right.length-2))+' '+right,true],
  ['outside',at(1620)+right,false],['next sentence',at(310)+'. '+right,false],
  ['next line',at(310)+'\n'+right,false],['other field only',left+' affect water flow.',false],
  ['second domain','Кольца деревьев '+('в ходе наблюдений '.repeat(18))+'сопоставили с осадками.',true,['кольца деревьев','осадки']]
 ];
 const contexts=[];
 for(const [label,primarySourceText,,[first,second]=[left,right]] of cases){
  const row={url,title:first,snippet:second,primarySourceText},intentions=[{title:first,status:'active'}];
  const ordinary=buildPerInterestJudgeGroups([{...a,topic:first}],new Map([[a.id,[row]]]),intentions,{idPrefix:'ordinary'});
  assert.equal(ordinary.length,1);
  const candidates=selectPairCandidates([row],[],2,[row],first,second,{requirePrimarySourceText:true});
  const groups=buildWorkerJudgeGroups(ordinary,[{id:'0',interestA:first,interestB:second,candidates}],{intentions});
  const judge=createBridgeDiscovery({judgeProviderConfig:{provider:'openai',apiKey:'fixture',baseUrl:'https://judge.invalid/v1',model:'fixture',inputMicroUsdPer1kTokens:1,outputMicroUsdPer1kTokens:1},
   budgetStore:{reserve:async()=>({id:'fixture'}),settle:async()=>({})},fetchImpl:async(_,init)=>{
    const rows=JSON.parse(JSON.parse(init.body).messages.at(-1).content).candidates;
    assert.equal(rows.length,1);const [r]=rows;assert.equal(r.url,url);assert.equal(r.interestA,first);
    assert.equal(r.sourceText,primarySourceText.replace(/\s+/g,' ').trim().slice(0,1600));contexts.push([label,r.interestB]);
    return Response.json({choices:[{message:{content:JSON.stringify({results:[{id:r.id,relevant:true,score:0.98,reason:'Fixture answer with an unsupported quote.',evidenceQuote:'A sentence absent from the source.'}]})}}]});
   }});
  assert.deepEqual(await judge.judgeBatch(groups),[],label+' invented quote');
  const offline=await createBridgeDiscovery().judgeBatch(groups);
  assert.equal(offline.length,label==='early'?1:0,label+' fallback');
 }
 assert.deepEqual(contexts,cases.map(([label,,paired,pair])=>[label,paired?(pair?.[1]??right):'']));
});

test('profile interest pool deduplicates repeated topics and respects the bounded worker limit',()=>{
 const rows=buildProfileInterestRows({interests:['cycling','cycling','photography','hiking','climbing','running','swimming','skiing','camping']},[]);
 assert.equal(rows.length,8);
 assert.equal(rows.filter(x=>x.topic==='cycling').length,1);
});
test('worker normalizes every supported structured interest label',()=>{
 const rows=buildProfileInterestRows({interests:[{name:'boxing'},{topic:'music'},{title:'photography'},{label:'hiking'},{value:'climbing'},'boxing']},[]);
 assert.deepEqual(rows.map(x=>x.topic),['boxing','music','photography','hiking','climbing']);
});


test('worker uses only explicitly enabled coarse profile location for opportunity searches',()=>{
 assert.equal(resolveProfileLocation({location:{city:'Nha Trang',region:'Khanh Hoa',country:'Vietnam'},privacy:{useLocation:true}}),'Nha Trang, Khanh Hoa, Vietnam');
 assert.equal(resolveProfileLocation({location:{city:'Nha Trang',country:'Vietnam'},privacy:{useLocation:false}}),null);
 assert.equal(resolveProfileLocation({location:'Nha Trang, Vietnam',privacy:{useLocation:true}}),'Nha Trang, Vietnam');
 assert.equal(resolveProfileLocation({location:{street:'Private street',latitude:12.2,longitude:109.1},privacy:{useLocation:true}}),null);
});

test('opportunity signal batch promotes search snippets into analyzable text',()=>{
 const rows=buildOpportunitySignalBatch([
  {url:'https://example.test/need',title:'Small hotels',snippet:'Small hotels need an affordable booking API because existing systems are too expensive.'},
  {url:'https://example.test/tool',title:'New platform',snippet:'A new software platform enables automated booking management for independent hotels.'}
 ]);
 assert.equal(rows.length,2);
 assert.match(rows[0].summary,/need an affordable booking API/);
 assert.match(rows[0].body,/existing systems are too expensive/);
 const demand=extractOpportunitySignals(rows[0]);
 const supply=extractOpportunitySignals(rows[1]);
 assert.ok(demand.demand.some(x=>x.type==='unmet_need'||x.type==='cost_pressure'));
 assert.ok(supply.supply.some(x=>x.type==='technology'||x.type==='capability'));
 assert.ok(demand.domains.includes('tourism')||supply.domains.includes('tourism'));
});

test('opportunity signal batch canonicalizes URLs, merges duplicates and keeps provenance',()=>{
 const rows=buildOpportunitySignalBatch([
  {url:'https://www.example.test/story?utm_source=a',title:'Original title',provider:'tavily',relevance:.4,domains:['tourism'],entities:['guest support']},
  {url:'https://example.test/story',title:'Better title',provider:'google_news',relevance:.9,domains:['software'],entities:['guest support'],demandSignals:['unmet_need']},
  {url:'not-a-url',title:'Invalid source'}
 ]);
 assert.equal(rows.length,1);
 assert.equal(rows[0].id,'https://example.test/story');
 assert.equal(rows[0].title,'Better title');
 assert.deepEqual(new Set(rows[0].domains),new Set(['tourism','software']));
 assert.deepEqual(rows[0].demandSignals,['unmet_need']);
 assert.equal(rows[0].provider,'google_news');
});

test('worker requests lightweight API results and preserves the full search query',()=>{
 const query='велосипедные маршруты в Нячанге';
 const url=new URL(buildSearchApiUrl('https://nexus.example/',''+query));
 assert.equal(url.pathname,'/api/search');
 assert.equal(url.searchParams.get('q'),query);
 assert.equal(url.searchParams.get('lightweight'),'1');
});

test('worker opens a search API circuit after a 5xx and does not repeat the failing request',async()=>{
 let calls=0;
 const client=createSearchApiClient({
  apiUrl:'https://nexus.example',
  token:'secret',
  fetchImpl:async()=>{calls++;return new Response('Application failed to respond',{status:502});}
 });
 await assert.rejects(client.search('first query'),/search_api_http_502/);
 assert.equal(client.circuitOpen,true);
 assert.equal(client.circuitReason,'http_502');
 assert.deepEqual(await client.search('second query'),[]);
 assert.equal(calls,1);
});

test('staging search logs aggregate providerRuns without copying queries or error messages',async()=>{
 assert.equal(isStagingSearchProviderDiagnosticsEnabled({RAILWAY_ENVIRONMENT_NAME:'staging'}),true);
 assert.equal(isStagingSearchProviderDiagnosticsEnabled({RAILWAY_ENVIRONMENT_NAME:'production'}),false);
 assert.equal(isStagingSearchProviderDiagnosticsEnabled({}),false);
 const diagnostics=createRetrievalFlowDiagnostics();
 const payload={
  results:[{provider:'github',url:'https://github.com/example/issues/1',title:'Public result'}],
  diagnostics:{providerRuns:[
   {provider:'github',query:'private search prompt',count:2,durationMs:30,error:null,url:'https://private.example/secret'},
   {provider:'github',query:'another private query',count:1,durationMs:10,error:null},
   {provider:'hackernews',query:'private search prompt',count:0,durationMs:120,error:{name:'ProviderError',message:'HTTP 429 private prompt https://secret.example/token',status:429},snippet:'private source text'},
   {provider:'gdelt',query:'private search prompt',count:0,durationMs:50,error:{name:'AbortError',message:'request timeout with private text',status:null},title:'private title'}
  ]}
 };
 const client=createSearchApiClient({apiUrl:'https://nexus.example',token:'internal-secret',fetchImpl:async()=>new Response(JSON.stringify(payload),{status:200,headers:{'content-type':'application/json'}})});
 const rows=await client.search('private search prompt',{onProviderRuns:runs=>diagnostics.recordProviderRuns(runs)});
 assert.equal(rows.length,1);
 assert.deepEqual(diagnostics.searchApiProviderSummary(),[
  {provider:'gdelt',calls:1,results:0,durationMs:50,errorCount:1,errorCodes:[{code:'timeout',count:1}]},
  {provider:'github',calls:2,results:3,durationMs:40,errorCount:0,errorCodes:[]},
  {provider:'hackernews',calls:1,results:0,durationMs:120,errorCount:1,errorCodes:[{code:'http_429',count:1}]}
 ]);
 const safeLog=JSON.stringify(diagnostics.searchApiProviderSummary());
 assert.doesNotMatch(safeLog,/private|secret|https?:|prompt|snippet|title|source text/i);
});

test('Search API endpoint forwards rank rejection counts into safe Worker completion diagnostics',async()=>{
 const diagnostics=createRetrievalFlowDiagnostics(),privateQuery='PRIVATE SYNTHETIC PAIR QUERY',privateText='PRIVATE SYNTHETIC SOURCE TEXT',privateUrl='https://private.example/source';
 const stageDiagnostics={
  providerRuns:[{provider:'github',query:privateQuery,count:15,durationMs:80,url:privateUrl}],
  retrieved:15,rejectedInvalidUrl:0,rejectedByIntent:0,
  rankRejectionCounts:{score_insufficient_topic_evidence:9,score_weak_overall_match:6},
  deterministicEligible:0,semanticRetrieved:0,semanticEligible:0,finalCount:0,
  query:privateQuery,userId:'PRIVATE USER',sourceText:privateText,apiKey:'PRIVATE KEY'
 };
 const server=createNexusHttpServer({
  api:{handle:async()=>new Response('not used')},
  providerRuntime:{discover:async()=>({results:[],diagnostics:stageDiagnostics})},
  internalToken:'FIXTURE INTERNAL TOKEN',logger:{error(){}}
 });
 const address=await new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address())));
 try{
  const client=createSearchApiClient({apiUrl:'http://127.0.0.1:'+address.port,token:'FIXTURE INTERNAL TOKEN'});
  const rows=await client.search(privateQuery,{onProviderRuns:(runs,stages)=>{
   diagnostics.recordProviderRuns(runs,'pair_expanded');
   if(isStagingSearchProviderDiagnosticsEnabled({RAILWAY_ENVIRONMENT_NAME:'staging'}))diagnostics.recordSearchApiStages(stages,'pair_expanded');
  }});
  assert.equal(rows.length,0);
  const summary=diagnostics.searchApiStageSummary();
  assert.equal(summary[0].rankRejectionCounts.score_insufficient_topic_evidence,9);
  assert.equal(summary[0].rankRejectionCounts.score_weak_overall_match,6);
  const line=formatStagingWorkerCompletionLog('51',{searchApiStages:summary},{RAILWAY_ENVIRONMENT_NAME:'staging'});
  const logged=JSON.parse(line.slice('NEXUS_WORKER completed '.length));
  assert.deepEqual(logged.searchApiStages,[{queryKind:'pair_expanded',retrieved:15,rejectedInvalidUrl:0,rejectedByIntent:0,deterministicEligible:0,semanticRetrieved:0,semanticEligible:0,finalCount:0,rankRejectionCounts:{score_insufficient_topic_evidence:9,score_weak_overall_match:6}}]);
  for(const forbidden of [privateQuery,privateText,privateUrl,'PRIVATE USER','PRIVATE KEY','FIXTURE INTERNAL TOKEN','"sourceText"','"userId"','"apiKey"'])assert.equal(line.includes(forbidden),false,forbidden);
  assert.equal(formatStagingWorkerCompletionLog('51',{searchApiStages:summary},{RAILWAY_ENVIRONMENT_NAME:'production'}),null);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('worker encrypts allowlisted pair rejection samples before logging and enforces the per-run cap',async()=>{
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const publicPem=publicKey.export({type:'spki',format:'pem'}).toString(),logs=[],requestHeaders=[];let requestCount=0;
 const state={remaining:10,nextOrdinal:1};
 const client=createSearchApiClient({apiUrl:'https://search.example.test',token:'internal',env:{RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'true',NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:publicPem,NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET:'1'},logger:{log:line=>logs.push(line)},fetchImpl:async(_url,options)=>{
  requestCount++;
  requestHeaders.push(options.headers);
  const sentQuery=new URL(String(_url)).searchParams.get('q');
  const sample=(index,reasonCode='score_insufficient_topic_evidence')=>({pairOffset:1,queryKind:'pair_expanded',reasonCode,query:sentQuery,matchedQuery:'actual provider query',provider:'github',canonicalUrl:`https://private.test/source-${requestCount}-${index}`,score:.2,anchorCoverage:.5,titleCoverage:0,bodyCoverage:1,topicCoverage:1,title:`Private source title ${requestCount}-${index}`,body:`Private full primary body ${requestCount}-${index}`});
  const sampleCount=requestCount===3?0:requestCount===2?4:12;
  const samples=Array.from({length:sampleCount},(_,index)=>sample(index,index%2?'score_insufficient_topic_evidence':'score_topic_not_visible_in_title'));
  return new Response(JSON.stringify({results:[],diagnostics:{rankRejectionSamples:samples}}),{status:200,headers:{'content-type':'application/json'}});
 }});
 const requests=[0,1,1,1,1];
 for(let request=1;request<=requests.length;request++){
  const results=await client.search(`private query text ${request}`,{rankerRejectionCapture:{queryKind:'pair_expanded',pairOffset:requests[request-1],interestA:'private interest A',interestB:'private interest B',state}});
  assert.deepEqual(results,[]);
  const headers=requestHeaders[request-1];
  if(request===1||request===5){
   assert.equal(Object.hasOwn(headers,'x-nexus-ranker-rejection-capture'),false,'nonmatching and exhausted requests do not request capture');
  }else{
   assert.equal(headers['x-nexus-ranker-rejection-capture'],'true');
   assert.equal(headers['x-nexus-pair-offset'],'1');
   assert.equal(headers['x-nexus-query-kind'],'pair_expanded');
   assert.equal(headers['x-nexus-rejection-sample-limit'],request===2?'10':'6');
  }
  assert.equal(logs.length,[0,4,4,10,10][request-1],'each request is bounded by its requested remainder');
  assert.equal(state.remaining,[10,6,6,0,0][request-1],'a request without eligible samples leaves the run allowance unchanged');
 }
 assert.equal(logs.length,10,'multiple pair searches together cannot exceed ten encrypted samples in one Worker run');
 assert.equal(state.remaining,0);
 for(const [index,line] of logs.entries()){
  assert.ok(line.startsWith('NEXUS_RANKER_REJECTION_CAPTURE '));
  assert.doesNotMatch(line,/private query|actual provider query|private interest|Private source|Private full|private\.test|private-user|title 0|body 0/i);
  const envelope=JSON.parse(line.slice('NEXUS_RANKER_REJECTION_CAPTURE '.length));
  assert.deepEqual(Object.keys(envelope).sort(),['algorithm','ciphertext','encryptedKey','nonce','sampleOrdinal','tag']);
  assert.equal(envelope.sampleOrdinal,index+1);
  assert.equal(envelope.algorithm,'RSA-OAEP-256+A256GCM');
  const aesKey=privateDecrypt({key:privateKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(envelope.encryptedKey,'base64'));
  const decipher=createDecipheriv('aes-256-gcm',aesKey,Buffer.from(envelope.nonce,'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
  const clear=Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext,'base64')),decipher.final()]).toString('utf8');
  const sample=JSON.parse(clear);
  assert.deepEqual(Object.keys(sample).sort(),['anchorCoverage','body','bodyCoverage','canonicalUrl','interestA','interestB','matchedQuery','pairOffset','provider','query','queryKind','reasonCode','score','title','titleCoverage','topicCoverage']);
  assert.equal(sample.pairOffset,1);
  assert.equal(sample.queryKind,'pair_expanded');
  assert.equal(sample.interestA,'private interest A');
  assert.equal(sample.interestB,'private interest B');
  const expectedRequest=index<4?2:4,sampleIndex=index<4?index:index-4;
  assert.equal(sample.query,`private query text ${expectedRequest}`);
  assert.equal(sample.matchedQuery,'actual provider query');
  assert.equal(sample.provider,'github');
  assert.equal(sample.canonicalUrl,`https://private.test/source-${expectedRequest}-${sampleIndex}`);
  assert.deepEqual([sample.score,sample.anchorCoverage,sample.titleCoverage,sample.bodyCoverage,sample.topicCoverage],[.2,.5,0,1,1]);
  for(const forbidden of ['userId','profile','diagnosticBlob'])assert.equal(Object.hasOwn(sample,forbidden),false,forbidden);
 }
 assert.equal(logs.length,10);
});

test('Worker capture stays disabled when the configured diagnostic pair offset is absent or invalid',async()=>{
 const {publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),publicPem=publicKey.export({type:'spki',format:'pem'}).toString();
 for(const configuredOffset of [null,'','-1','01','1000001']){
  const env={RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'true',NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:publicPem};
  if(configuredOffset!==null)env.NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET=configuredOffset;
  const state={remaining:10,nextOrdinal:1},logs=[];let headers=null;
  const client=createSearchApiClient({apiUrl:'https://search.example.test',token:'internal',env,logger:{log:line=>logs.push(line)},fetchImpl:async(_url,options)=>{headers=options.headers;return new Response(JSON.stringify({results:[],diagnostics:{rankRejectionSamples:[]}}),{status:200});}});
  await client.search('synthetic pair query',{rankerRejectionCapture:{queryKind:'pair_primary',pairOffset:1,interestA:'interest A',interestB:'interest B',state}});
  assert.equal(Object.hasOwn(headers??{},'x-nexus-ranker-rejection-capture'),false,`Worker fails closed for configured offset ${configuredOffset}`);
  assert.equal(state.remaining,10);
  assert.deepEqual(logs,[]);
 }
});

test('worker fails closed on an invalid RSA public key without requesting or logging plaintext capture',async()=>{
 const logs=[],state={remaining:10,nextOrdinal:1};let headers=null;
 const client=createSearchApiClient({apiUrl:'https://search.example.test',token:'internal',env:{RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'true',NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:'invalid-public-key',NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET:'0'},logger:{log:line=>logs.push(line)},fetchImpl:async(_url,options)=>{headers=options.headers;return new Response(JSON.stringify({results:[],diagnostics:{rankRejectionSamples:[{pairOffset:0,queryKind:'pair_primary',reasonCode:'score_insufficient_topic_evidence',title:'must not leak title',body:'must not leak full source body'}]}}),{status:200});}});
 await client.search('private query',{rankerRejectionCapture:{queryKind:'pair_primary',pairOffset:0,interestA:'private A',interestB:'private B',state}});
 assert.deepEqual(logs,[]);
 assert.equal(Object.hasOwn(headers??{},'x-nexus-ranker-rejection-capture'),false);
 assert.equal(state.remaining,10);
});

test('worker never requests or logs rejection capture by default or in Production',async()=>{
 for(const env of [{},{RAILWAY_ENVIRONMENT_NAME:'production',NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'true',NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:'present'}]){
  let headers=null;const logs=[],state={remaining:10,nextOrdinal:1};
  const client=createSearchApiClient({apiUrl:'https://search.example.test',token:'internal',env,logger:{log:line=>logs.push(line)},fetchImpl:async(_url,options)=>{headers=options.headers;return new Response(JSON.stringify({results:[],diagnostics:{rankRejectionSamples:[{pairOffset:0,queryKind:'pair_primary',reasonCode:'score_insufficient_topic_evidence',title:'never',body:'plaintext'}]}}),{status:200});}});
  await client.search('synthetic query',{rankerRejectionCapture:{queryKind:'pair_primary',pairOffset:0,interestA:'A',interestB:'B',state}});
  assert.equal(Object.hasOwn(headers,'x-nexus-ranker-rejection-capture'),false);
  assert.equal(logs.length,0);
  assert.equal(state.remaining,10);
 }
});
