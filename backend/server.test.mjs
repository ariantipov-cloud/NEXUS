import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mapLegacySearchResults,createNexusHttpServer,createTelegramProviderFromEnv} from './server.mjs';
import {createHackerNewsProvider} from './providers.mjs';

test('maps core results to the legacy worker response contract',()=>{
 const rows=mapLegacySearchResults({results:[
  {url:'https://example.test/a',title:'A',body:'Evidence',provider:'gdelt',publishedAt:'2026-01-01',discoveryScore:.8},
  {url:'https://news.ycombinator.com/item?id=1',title:'Ask HN: security tools',body:'I need a dependency scanner for developer projects.',provider:'hackernews'},
  {url:'https://github.com/example/project/issues/1',title:'Source issue',body:'The original issue describes the requested feature.',provider:'github'},
  {url:'javascript:alert(1)',title:'Unsafe'}
 ]});
 assert.equal(rows.length,3);
 assert.deepEqual(rows[0],{url:'https://example.test/a',title:'A',snippet:'Evidence',provider:'gdelt',publishedAt:'2026-01-01',relevance:.8});
 assert.equal(rows[1].primarySourceText,'I need a dependency scanner for developer projects.');
 assert.equal(rows[2].primarySourceText,'The original issue describes the requested feature.');
 assert.equal(Object.hasOwn(rows[0],'primarySourceText'),false,'generic search snippets are not promoted to primary evidence');
});
test('normalized Hacker News body reaches worker primarySourceText unchanged',async()=>{
 const adapter=createHackerNewsProvider({fetchImpl:async()=>new Response(JSON.stringify({hits:[{title:'HN text encoding',url:'https://example.test/hn',story_text:'<p>The tool&amp;#x27;s source uses &quot;local models&quot; &amp; keeps data private.</p>',created_at:'2026-12-08T00:00:00Z'}]}),{status:200,headers:{'content-type':'application/json'}})});
 const [candidate]=await adapter.search('HN text encoding');
 const [mapped]=mapLegacySearchResults({results:[candidate]});
 const quote='The tool\'s source uses "local models" & keeps data private.';
 assert.equal(mapped.primarySourceText,quote);
 assert.ok(mapped.primarySourceText.includes(quote));
});
test('passes OpenAI source-grounded evaluation to the worker only for OpenAI-ranked results',()=>{
 const quote='The pilot uses battery storage to balance the local grid.';
 const result={diagnostics:{aiProviders:{evaluator:'openai'},rankingMode:'ai'},results:[{url:'https://example.test/pilot',title:'Battery storage pilot',body:quote,provider:'hackernews',aiRelevance:.91,aiReason:'The source connects battery storage to grid balancing.',evidenceQuotes:[{text:quote,supports:'Grid balancing'}]}]};
 const rows=mapLegacySearchResults(result);
 assert.deepEqual(rows[0].openAiEvaluation,{evaluator:'openai',reason:'The source connects battery storage to grid balancing.',score:.91,quotes:[{text:quote,supports:'Grid balancing'}]});
 const grokOnly=mapLegacySearchResults({...result,diagnostics:{aiProviders:{evaluator:'xai'},rankingMode:'ai'}});
 assert.equal(Object.hasOwn(grokOnly[0],'openAiEvaluation'),false,'Grok must not be represented as the independent OpenAI evaluator');
 const deterministic=mapLegacySearchResults({...result,diagnostics:{aiProviders:{evaluator:'openai'},rankingMode:'deterministic_fallback'}});
 assert.equal(Object.hasOwn(deterministic[0],'openAiEvaluation'),false,'a configured evaluator is not proof that this row was evaluated');
});
test('requires a verified internal token for legacy search route',async()=>{
 const server=createNexusHttpServer({api:{handle:async()=>new Response('api')},providerRuntime:{discover:async()=>({results:[]})},internalToken:'secret',logger:{error(){}}});
 const address=await new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address())));
 try{
  const response=await fetch('http://127.0.0.1:'+address.port+'/api/search?q=cycling');
  assert.equal(response.status,401);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('legacy Search API exposes sanitized rejected evidence only for an explicitly enabled staging capture request',async()=>{
 const {publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const stagedEnv={RAILWAY_ENVIRONMENT_NAME:'staging',NEXUS_RANKER_REJECTION_CAPTURE_ENABLED:'true',NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY:publicKey.export({type:'spki',format:'pem'}).toString(),NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET:'3'};
 const headers={'x-nexus-internal-token':'capture-token','x-nexus-ranker-rejection-capture':'true','x-nexus-query-kind':'pair_expanded','x-nexus-pair-offset':'3','x-nexus-rejection-sample-limit':'10'};
 let receivedOptions=null;
 const fixtureDiagnostics={rankRejectionSamples:[{pairOffset:3,queryKind:'pair_expanded',reasonCode:'score_topic_not_visible_in_title',title:'Exact title',body:'Exact body',provider:'github',canonicalUrl:'https://private.test/source?utm_source=x',matchedQuery:'synthetic pair',score:.2,anchorCoverage:.5,titleCoverage:0,bodyCoverage:1,topicCoverage:1,locationCoverage:null,userId:'private-user',profile:'excluded',apiKey:'excluded',diagnosticBlob:{secret:'excluded'}}]};
 const start=async env=>{
  const server=createNexusHttpServer({api:{handle:async()=>new Response('not used')},providerRuntime:{discover:async options=>{receivedOptions=options;return{results:[],diagnostics:fixtureDiagnostics};}},internalToken:'capture-token',logger:{error(){}},env});
  const address=await new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address())));
  return{server,url:'http://127.0.0.1:'+address.port+'/api/search?q=synthetic+pair'};
 };
 let running=await start({...stagedEnv,RAILWAY_ENVIRONMENT_NAME:'production'});
 try{
  const response=await fetch(running.url,{headers});
  const body=await response.json();
  assert.equal(response.status,200);
  assert.equal(Object.hasOwn(receivedOptions,'rankerRejectionCapture'),false);
  assert.equal(Object.hasOwn(body.diagnostics,'rankRejectionSamples'),false);
 }finally{await new Promise(resolve=>running.server.close(resolve));}
 running=await start(stagedEnv);
 try{
  const response=await fetch(running.url,{headers});
  const body=await response.json();
  assert.equal(response.status,200);
  assert.deepEqual(receivedOptions.rankerRejectionCapture,{queryKind:'pair_expanded',pairOffset:3,limit:10});
  assert.deepEqual(body.diagnostics.rankRejectionSamples,[{pairOffset:3,queryKind:'pair_expanded',reasonCode:'score_topic_not_visible_in_title',query:'synthetic pair',matchedQuery:'synthetic pair',provider:'github',canonicalUrl:'https://private.test/source',score:.2,anchorCoverage:.5,titleCoverage:0,bodyCoverage:1,topicCoverage:1,title:'Exact title',body:'Exact body'}]);
  assert.doesNotMatch(JSON.stringify(body.diagnostics.rankRejectionSamples),/userId|profile|apiKey|diagnosticBlob|secret|utm_source/);
  const wrongOffset=await fetch(running.url,{headers:{...headers,'x-nexus-pair-offset':'4'}}),wrongBody=await wrongOffset.json();
  assert.equal(wrongOffset.status,200);
  assert.equal(Object.hasOwn(receivedOptions,'rankerRejectionCapture'),false,'Search API independently refuses a different configured pair offset');
  assert.equal(Object.hasOwn(wrongBody.diagnostics,'rankRejectionSamples'),false);
 }finally{await new Promise(resolve=>running.server.close(resolve));}

 for(const invalidOffset of [null,'03','1000001']){
  const env={...stagedEnv};
  if(invalidOffset===null)delete env.NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET;
  else env.NEXUS_RANKER_REJECTION_CAPTURE_PAIR_OFFSET=invalidOffset;
  running=await start(env);
  try{
   const response=await fetch(running.url,{headers}),body=await response.json();
   assert.equal(response.status,200);
   assert.equal(Object.hasOwn(receivedOptions,'rankerRejectionCapture'),false,`invalid or missing pair offset ${invalidOffset} disables Search API capture`);
   assert.equal(Object.hasOwn(body.diagnostics,'rankRejectionSamples'),false);
  }finally{await new Promise(resolve=>running.server.close(resolve));}
 }
});

test('MTProto adapter uses the existing internal connector contract',async()=>{
 assert.equal(createTelegramProviderFromEnv({env:{}}),null);
 let seen=null;
 const provider=createTelegramProviderFromEnv({
  env:{NEXUS_MTPROTO_URL:'https://mtproto.example.test',NEXUS_CONNECT_KEY:'connector-secret'},
  fetchImpl:async(url,options)=>{seen={url:String(url),headers:options.headers};return new Response(JSON.stringify({ok:true,items:[{title:'Cycling club',url:'https://t.me/example/1',body:'Community rides'}]}),{status:200,headers:{'content-type':'application/json'}});}
 });
 assert.equal(provider.costClass,'free');
 const rows=await provider.search('cycling club',{limit:7});
 assert.equal(seen.url,'https://mtproto.example.test/api/search?q=cycling+club&limit=7');
 assert.equal(seen.headers['x-nexus-connect-key'],'connector-secret');
 assert.equal(rows[0].provider,'telegram');
 assert.equal(rows[0].url,'https://t.me/example/1');
});


test('MTProto fetch is cancelled when the provider orchestration signal aborts',async()=>{
 const controller=new AbortController();let requestSignal=null;
 const provider=createTelegramProviderFromEnv({
  env:{NEXUS_MTPROTO_URL:'https://mtproto.example.test',NEXUS_CONNECT_KEY:'connector-secret'},
  fetchImpl:async(_url,options)=>{
   requestSignal=options.signal;
   return new Promise((resolve,reject)=>{
    const abort=()=>reject(new DOMException('Aborted','AbortError'));
    if(options.signal.aborted)abort();
    else options.signal.addEventListener('abort',abort,{once:true});
   });
  }
 });
 const pending=provider.search('cycling club',{signal:controller.signal});
 assert.ok(requestSignal);
 controller.abort();
 await assert.rejects(pending,/aborted/i);
 assert.equal(requestSignal.aborted,true);
});

test('serves the investor-ready PWA shell with restrictive same-origin security headers',async()=>{
 const server=createNexusHttpServer({api:{handle:async()=>new Response('api')},providerRuntime:{discover:async()=>({results:[]})},internalToken:'secret',logger:{error(){}}});
 const address=await new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address())));
 try{
  const response=await fetch('http://127.0.0.1:'+address.port+'/');
  const html=await response.text();
  assert.equal(response.status,200);
  assert.match(html,/NEXUS/);
  assert.match(html,/id="feed-status"[^>]*>Подключись, чтобы загрузить персональную ленту\./);
  assert.match(response.headers.get('content-security-policy'),/default-src 'self'/);
  const js=await fetch('http://127.0.0.1:'+address.port+'/app.js');
  assert.equal(js.status,200);
  const script=await js.text();
  assert.match(script,/import \{formatFeedStatus\} from '\.\/feed-status\.mjs'/);
  assert.ok(script.includes("$('#feed-status').textContent = 'Обновляю персональную ленту…';"));
  assert.ok(script.includes("$('#feed-status').textContent = formatFeedStatus(feed);"));
  assert.ok(script.includes("Контекст загружен. Отчёт последнего Worker-запуска показан в ленте."));
  assert.ok(script.includes("$('#feed-status').textContent = 'Не удалось обновить персональную ленту. Проверь подключение и нажми «Обновить».';"));
  assert.match(script,/api\/v1\/discover/);
  assert.match(script,/parsedBase\.origin !== location\.origin/);
  assert.match(script,/savedLocation/);
  assert.match(script,/location:city/);
  const sw=await fetch('http://127.0.0.1:'+address.port+'/sw.js');
  assert.equal(sw.status,200);
  const serviceWorker=await sw.text();
  assert.match(serviceWorker,/nexus-shell-v6/,'PWA shell cache changes so connected clients receive updated app.js');
  assert.match(serviceWorker,/feed-status\.mjs/,'feed status module is included in the offline shell');
  const statusModule=await fetch('http://127.0.0.1:'+address.port+'/feed-status.mjs');
  assert.equal(statusModule.status,200);
  assert.match(statusModule.headers.get('content-type'),/javascript/);
  assert.match(await statusModule.text(),/Новых подтверждённых находок нет/);
  const traversal=await fetch('http://127.0.0.1:'+address.port+'/..%2Fserver.mjs');
  assert.equal(traversal.status,200); assert.equal(await traversal.text(),'api');
 }finally{await new Promise(resolve=>server.close(resolve));}
});
