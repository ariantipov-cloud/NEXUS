import test from 'node:test';
import assert from 'node:assert/strict';
import {createBraveProvider,createTavilyProvider,createGitHubProvider,createHackerNewsProvider,createOsmProvider,createTelegramProvider,searchProviders,normalizeCandidate} from './providers.mjs';
import {buildQueryPlan,rankCandidates,scoreCandidate} from './query-planner.mjs';

test('normalizes candidates and strips tracking parameters',()=>{
 const x=normalizeCandidate('brave',{title:' T ',url:'https://EXAMPLE.com/a?utm_source=x#top',description:'<b>Body</b>'});
 assert.equal(x.canonicalUrl,'https://example.com/a'); assert.equal(x.body,'Body');
});
test('Brave adapter sends key in header and maps results',async()=>{
 let seen; const provider=createBraveProvider({apiKey:'test-secret',fetchImpl:async(url,init)=>{seen={url,init};return {ok:true,json:async()=>({web:{results:[{title:'Workshop',url:'https://x.test',description:'Clay class'}]}})};}});
 const rows=await provider.search('pottery class');
 assert.equal(seen.init.headers['X-Subscription-Token'],'test-secret'); assert.equal(rows[0].provider,'brave'); assert.equal(rows[0].title,'Workshop');
});
test('Brave adapter follows detected query language instead of forcing Russian search',async()=>{
 const languages=[];const p=createBraveProvider({apiKey:'x',fetchImpl:async(url,init)=>{languages.push(JSON.parse(init.body).search_lang);return{ok:true,json:async()=>({web:{results:[]}})};}});
 await p.search('cycling clubs',{language:'en-US'});await p.search('велоклубы',{language:'ru-RU'});await p.search('unclassified query',{language:'und'});
 assert.deepEqual(languages,['en','ru',undefined]);
});

test('Tavily adapter maps result date and content',async()=>{
 let seen; const p=createTavilyProvider({apiKey:'x',fetchImpl:async(url,init)=>{seen={url,init};return {ok:true,json:async()=>({results:[{title:'A',url:'https://a.test',content:'B',published_date:'2026-12-01'}]})};}});
 const rows=await p.search('q'); assert.equal(seen.init.headers.Authorization,'Bearer x'); assert.equal(JSON.parse(seen.init.body).api_key,undefined); assert.equal(rows[0].publishedAt,'2026-12-01');
});
test('Telegram adapter uses injected MTProto integration',async()=>{
 const p=createTelegramProvider(async q=>[{messageUrl:'https://t.me/c/1/2',text:`post ${q}`}]); const rows=await p.search('hello');
 assert.equal(rows[0].provider,'telegram'); assert.match(rows[0].url,/t\.me/);
});
test('Telegram-only query never calls web providers',async()=>{
 let webCalls=0,tgCalls=0; const plan=buildQueryPlan('посты Telegram о велоклубе в Нячанге');
 const providers=[{name:'brave',search:async()=>{webCalls++;return[];}},{name:'telegram',search:async()=>{tgCalls++;return[];}}];
 await searchProviders({plan,providers}); assert.equal(webCalls,0); assert.equal(tgCalls,plan.execution.length);
});
test('web-only query never calls Telegram providers',async()=>{
 let webCalls=0,tgCalls=0;const plan=buildQueryPlan('сайты о велоклубах в Нячанге',{intent:{sourceScope:'web'}});
 await searchProviders({plan,providers:[{name:'brave',search:async()=>{webCalls++;return[];}},{name:'telegram',search:async()=>{tgCalls++;return[];}}]});
 assert.equal(webCalls,plan.execution.length);assert.equal(tgCalls,0);
});

test('provider failure is isolated and reported',async()=>{
 const plan=buildQueryPlan('family pottery workshop');
 const out=await searchProviders({plan,providers:[{name:'broken',search:async()=>{throw Error('down');}},{name:'ok',search:async()=>[{title:'x',url:'https://x.test'}]}]});
 assert.equal(out.results.length,1); assert.ok(out.providerRuns.some(x=>x.error?.message==='down'));
});
test('isolates malformed provider payloads and rejects unsafe or empty source rows',async()=>{
 const plan=buildQueryPlan('cycling club');
 const out=await searchProviders({plan,providers:[{name:'malformed',search:async()=>({items:[]})},{name:'mixed',search:async()=>[
  {title:'Valid cycling club',url:'https://example.test/club',canonicalUrl:'https://attacker.example/forged',body:'Group rides'},
  {title:'Unsafe link',url:'javascript:alert(1)',body:'bad'},
  {title:'No source link',body:'not attributable'},
  {url:'https://example.test/empty'}
 ]}]});
 assert.equal(out.results.length,1);
 assert.equal(out.results[0].url,'https://example.test/club');
 assert.equal(out.results[0].canonicalUrl,'https://example.test/club');
 assert.ok(out.providerRuns.some(x=>x.provider==='malformed'&&x.error?.message==='invalid_provider_response'));
 assert.ok(out.providerRuns.some(x=>x.provider==='mixed'&&x.rejectedCount===3));
});

test('deduplicates same canonical URL while retaining independent source evidence',async()=>{
 const plan=buildQueryPlan('family pottery workshop');
 const out=await searchProviders({plan,providers:[{name:'a',search:async()=>[{title:'x',body:'First publisher report',url:'https://x.test?utm_source=one'}]},{name:'b',search:async()=>[{title:'x update',body:'Second publisher report',url:'https://x.test?utm_source=two'}]}]});
 assert.equal(out.results.length,1);
 assert.deepEqual(out.results[0].sourceProviders,['a','b']);
 assert.equal(out.results[0].sourceProvenance.length,2);
 assert.deepEqual(out.results[0].sourceProvenance.map(x=>x.provider),['a','b']);
 assert.equal(out.results[0].sourceProvenance[1].snippet,'Second publisher report');
});
test('rank stage still filters normalized provider results',()=>{
 const plan=buildQueryPlan('family pottery workshop Nha Trang');
 const ranked=rankCandidates(plan,[normalizeCandidate('brave',{title:'Family pottery workshop Nha Trang',url:'https://x.test',description:'Clay class'})]);
 assert.equal(ranked.length,1);
});
test('provider orchestration forwards temporal, category, location and language constraints',async()=>{
 let received=[]; const plan=buildQueryPlan('мастер-класс керамика Нячанг на этой неделе');
 const providers=[{name:'brave',search:async(q,options)=>{received.push(options);return[];}},{name:'tavily',search:async(q,options)=>{received.push(options);return[];}}];
 await searchProviders({plan,providers}); assert.equal(received.length,plan.execution.length*2);
 assert.ok(received.every(x=>x.days===7)); assert.ok(received.every(x=>x.freshness==='pw')); assert.ok(received.every(x=>x.category==='local_events')); assert.ok(received.every(x=>x.locations.includes('nha_trang'))); assert.ok(received.every(x=>x.language==='ru'));
});
test('provider orchestration does not invent a freshness window',async()=>{
 let received; const plan=buildQueryPlan('что такое распределённая система');
 await searchProviders({plan,providers:[{name:'tavily',search:async(q,options)=>{received=options;return[];}}]});
 assert.equal(received.days,null); assert.equal(received.freshness,null);
});


test('Russian Unicode tokenization and stemming preserve topical anchors',()=>{
 const plan=buildQueryPlan('Мероприятия для велосипедистов в Нячанге');
 assert.deepEqual(plan.anchors,['мероприятия','велосипедистов','нячанге']);
 const score=scoreCandidate(plan,{title:'Мероприятия для велосипедистов в Нячанге',body:'Групповой велозаезд'});
 assert.equal(score.accepted,true);
});
test('similar prefixes are not treated as matching evidence',()=>{
 const plan=buildQueryPlan('photography workshop');
 const score=scoreCandidate(plan,{title:'Photographic workshopper tools',body:'Unrelated equipment'});
 assert.equal(score.accepted,false);
});
test('required location remains a hard ranking signal',()=>{
 const plan=buildQueryPlan('cycling club Nha Trang');
 const good=scoreCandidate(plan,{title:'Cycling club Nha Trang',body:'Group rides'});
 const bad=scoreCandidate(plan,{title:'Cycling club Hanoi',body:'Group rides'});
 assert.equal(good.accepted,true);
 assert.equal(bad.reason,'required_location_missing');
});

test('Tavily demo adapter is limited to one query per search request',async()=>{let calls=0;const p=createTavilyProvider({apiKey:'x',fetchImpl:async()=>{calls++;return{ok:true,json:async()=>({results:[]})};}});const plan=buildQueryPlan('cycling club events Nha Trang',{semanticVariants:['cycling club events Nha Trang community','cycling club events Nha Trang meetup']});await searchProviders({plan,providers:[p]});assert.equal(p.maxQueriesPerRun,1);assert.equal(calls,1);});

test('GitHub public issue adapter maps issue evidence without credentials',async()=>{let seen;const p=createGitHubProvider({fetchImpl:async(url,init)=>{seen={url:String(url),init};return{ok:true,json:async()=>({items:[{title:'Looking for cycling route data',html_url:'https://github.com/org/repo/issues/1',body:'Need route contributors',created_at:'2026-12-05T00:00:00Z'}]})};}});const rows=await p.search('cycling routes');assert.equal(new URL(seen.url).hostname,'api.github.com');assert.equal(rows[0].provider,'github');assert.equal(rows[0].url,'https://github.com/org/repo/issues/1');assert.equal(p.maxQueriesPerRun,1);});
test('Hacker News adapter maps story links and discussion evidence',async()=>{let seen;const p=createHackerNewsProvider({fetchImpl:async(url)=>{seen=String(url);return{ok:true,json:async()=>({hits:[{title:'New open source mapping project',url:'https://example.org/map',story_text:'Looking for contributors',created_at:'2026-12-05T00:00:00Z'}]})};}});const rows=await p.search('open source maps');assert.equal(new URL(seen).hostname,'hn.algolia.com');assert.equal(rows[0].provider,'hackernews');assert.equal(rows[0].url,'https://example.org/map');});

test('OSM adapter geocodes only explicit locations and returns bounded mapped features',async()=>{
 const calls=[];
 const p=createOsmProvider({minIntervalMs:0,fetchImpl:async(url,init={})=>{calls.push({url:String(url),init});if(String(url).includes('nominatim'))return{ok:true,json:async()=>[{lat:'12.2388',lon:'109.1967',display_name:'Nha Trang, Khanh Hoa, Vietnam'}]};return{ok:true,json:async()=>({elements:[{type:'node',id:42,lat:12.24,lon:109.2,tags:{name:'Beach Park',leisure:'park'}}]})};}});
 assert.deepEqual(await p.search('parks nearby',{}),[]);assert.equal(calls.length,0);
 const rows=await p.search('parks nearby',{locations:['nha_trang'],limit:5});
 assert.equal(calls.length,2);assert.equal(rows[0].provider,'osm');assert.equal(rows[0].title,'Beach Park');assert.match(rows[0].url,/openstreetmap\.org\/node\/42/);
 const overpass=decodeURIComponent(calls[1].init.body);assert.match(overpass,/around:5000,12\.2388,109\.1967/);assert.equal(p.maxQueriesPerRun,1);
});
test('OSM adapter does not query beyond its configured radius cap',async()=>{
 let body='';const p=createOsmProvider({radiusMeters:50000,minIntervalMs:0,fetchImpl:async(url,init={})=>{if(String(url).includes('nominatim'))return{ok:true,json:async()=>[{lat:'1',lon:'2'}]};body=(new URLSearchParams(init.body??'')).get('data')??'';return{ok:true,json:async()=>({elements:[]})};}});
 await p.search('parks',{locations:['test city']});assert.match(body,/around:10000,1,2/);
});


test('OSM semantic enrichment includes Russian vocabulary and valid bounded output clause',async()=>{
 let body='';const p=createOsmProvider({minIntervalMs:0,fetchImpl:async(url,init={})=>{if(String(url).includes('nominatim'))return{ok:true,json:async()=>[{lat:'12.2',lon:'109.1',display_name:'Nha Trang, Vietnam'}]};body=(new URLSearchParams(init.body??'')).get('data')??'';return{ok:true,json:async()=>({elements:[{type:'node',id:9,lat:12.2,lon:109.1,tags:{name:'Central Park',leisure:'park'}}]})};}});
 const rows=await p.search('парки Нячанг',{locations:['nha_trang']});
 assert.match(rows[0].body,/парк/);assert.match(rows[0].body,/прогулки/);assert.match(body,/out center 60;/);assert.doesNotMatch(body,/out center tags/);
});


test('Brave adapter does not force an arbitrary language when query language is unknown',async()=>{
 let body;const p=createBraveProvider({apiKey:'x',fetchImpl:async(url,init)=>{body=JSON.parse(init.body);return{ok:true,json:async()=>({web:{results:[]}})};}});
 await p.search('世界の再生可能エネルギー',{language:'und'});
 assert.equal(Object.hasOwn(body,'search_lang'),false);
});

test('provider orchestration forwards abort signals to in-flight providers',async()=>{const plan=buildQueryPlan('cycling club');const controller=new AbortController();let receivedSignal;const pending=new Promise((resolve,reject)=>{receivedSignal=controller.signal;receivedSignal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});});const work=searchProviders({plan,providers:[{name:'abort-aware',search:async(q,options)=>{receivedSignal=options.signal;return pending;}}],signal:controller.signal});controller.abort();const result=await work;assert.equal(receivedSignal.aborted,true);assert.ok(result.providerRuns.every(row=>row.error));});

test('provider orchestration timeout aborts the provider request itself',async()=>{const plan=buildQueryPlan('cycling club');let signal;const result=await searchProviders({plan,timeoutMs:5,providers:[{name:'slow-provider',maxQueriesPerRun:1,search:async(q,options)=>{signal=options.signal;return new Promise(()=>{});}}]});assert.equal(signal.aborted,true);assert.ok(result.providerRuns.some(row=>row.provider==='slow-provider'&&row.error?.message==='orchestrator_timeout'));});
