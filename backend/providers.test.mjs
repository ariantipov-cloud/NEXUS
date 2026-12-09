import test from 'node:test';
import assert from 'node:assert/strict';
import {createBraveProvider,createTavilyProvider,createGitHubProvider,createHackerNewsProvider,createOsmProvider,createTelegramProvider,searchProviders,normalizeCandidate} from './providers.mjs';
import {buildQueryPlan,rankCandidates,scoreCandidate} from './query-planner.mjs';

test('normalizes candidates and strips tracking parameters',()=>{
 const x=normalizeCandidate('brave',{title:' T ',url:'https://EXAMPLE.com/a?utm_source=x#top',description:'<b>Body</b>'});
 assert.equal(x.canonicalUrl,'https://example.com/a'); assert.equal(x.body,'Body');
});
test('candidate normalization preserves explicit source language metadata',()=>{assert.equal(normalizeCandidate('fixture',{title:'A story',url:'https://example.org/story',language:'de'}).language,'de');assert.equal(normalizeCandidate('fixture',{title:'A story',url:'https://example.org/story',lang:'fr'}).language,'fr');});

test('canonical URLs merge www, tracking parameters and query parameter order',()=>{
 const a=normalizeCandidate('brave',{url:'https://www.Example.com/story?b=2&utm_source=feed&a=1#section'});
 const b=normalizeCandidate('telegram',{url:'https://example.com/story?a=1&b=2&fbclid=tracking'});
 assert.equal(a.canonicalUrl,'https://example.com/story?a=1&b=2');
 assert.equal(a.canonicalUrl,b.canonicalUrl);
});
test('Brave adapter sends key in header and maps results',async()=>{
 let seen; const provider=createBraveProvider({apiKey:'test-secret',fetchImpl:async(url,init)=>{seen={url,init};return {ok:true,json:async()=>({web:{results:[{title:'Workshop',url:'https://x.test',description:'Clay class'}]}})};}});
 const rows=await provider.search('pottery class');
 assert.equal(seen.init.headers['X-Subscription-Token'],'test-secret'); assert.equal(rows[0].provider,'brave'); assert.equal(rows[0].title,'Workshop');
});

test('Brave adapter follows the query language supplied by retrieval orchestration',async()=>{
 const languages=[];
 const p=createBraveProvider({apiKey:'test-secret',fetchImpl:async(url,init)=>{languages.push(JSON.parse(init.body).search_lang);return{ok:true,json:async()=>({web:{results:[]}})};}});
 await p.search('велосипедный клуб',{language:'ru'});
 await p.search('cycling club',{language:'en'});
 await p.search('mixed language query',{language:'und'});
 assert.deepEqual(languages,['ru','en','ru']);
});

test('Brave adapter propagates caller cancellation to the underlying HTTP request',async()=>{
 const controller=new AbortController();
 let requestSignal;
 const provider=createBraveProvider({apiKey:'test-secret',fetchImpl:async(url,init)=>{
  requestSignal=init.signal;
  return new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>{
   const error=new Error('aborted');error.name='AbortError';reject(error);
  },{once:true}));
 }});
 const pending=provider.search('pottery class',{signal:controller.signal});
 controller.abort();
 await assert.rejects(pending,/request_timeout/);
 assert.ok(requestSignal?.aborted);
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
test('provider failure is isolated and reported',async()=>{
 const plan=buildQueryPlan('family pottery workshop');
 const out=await searchProviders({plan,providers:[{name:'broken',search:async()=>{throw Error('down');}},{name:'ok',search:async()=>[{title:'x',url:'https://x.test'}]}]});
 assert.equal(out.results.length,1); assert.ok(out.providerRuns.some(x=>x.error?.message==='down'));
});
test('deduplicates same canonical URL across providers',async()=>{
 const plan=buildQueryPlan('family pottery workshop');
 const out=await searchProviders({plan,providers:[{name:'a',search:async()=>[{title:'x',url:'https://x.test?utm_source=one'}]},{name:'b',search:async()=>[{title:'x',url:'https://x.test?utm_source=two'}]}]});
 assert.equal(out.results.length,1);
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
test('Hacker News primary text decodes nested, numeric and common HTML entities before it is used as evidence',async()=>{
 const p=createHackerNewsProvider({fetchImpl:async()=>({ok:true,json:async()=>({hits:[{title:'Entity sample',url:'https://example.test/entity',story_text:'<p>It&amp;#x27;s &quot;quoted&quot; &amp; &#x1F680; and &#39;safe&#39; one&nbsp;word.</p>',created_at:'2026-12-08T00:00:00Z'}]})})});
 const [row]=await p.search('entity sample');
 const quote='It\'s "quoted" & 🚀 and \'safe\' one word.';
 assert.equal(row.body,quote);
 assert.ok(row.body.includes(quote),'a judge quote must remain an exact substring of normalized primary text');
 assert.doesNotMatch(row.body,/&(?:amp;)?#x27;|&quot;|&nbsp;/i);
});
test('Hacker News defaults to a 30-day window and honors explicit freshness windows',async()=>{
 const urls=[];
 const p=createHackerNewsProvider({fetchImpl:async url=>{urls.push(String(url));return{ok:true,json:async()=>({hits:[]})};}});
 const defaultBefore=Math.floor(Date.now()/1000);
 await p.search('open source developer tools');
 const defaultAfter=Math.floor(Date.now()/1000);
 const weekBefore=Math.floor(Date.now()/1000);
 await p.search('open source developer tools',{days:7});
 const weekAfter=Math.floor(Date.now()/1000);
 const threshold=url=>Number(new URL(url).searchParams.get('numericFilters').match(/created_at_i>(\d+)/)?.[1]);
 const defaultThreshold=threshold(urls[0]),weekThreshold=threshold(urls[1]);
 assert.ok(defaultThreshold>=defaultBefore-30*86400&&defaultThreshold<=defaultAfter-30*86400);
 assert.ok(weekThreshold>=weekBefore-7*86400&&weekThreshold<=weekAfter-7*86400);
});

test('OSM adapter geocodes only explicit locations and returns bounded mapped features',async()=>{
 const calls=[];
 const p=createOsmProvider({minIntervalMs:0,fetchImpl:async(url,init={})=>{calls.push({url:String(url),init});if(String(url).includes('nominatim'))return{ok:true,json:async()=>[{lat:'12.2388',lon:'109.1967',display_name:'Nha Trang, Khanh Hoa, Vietnam'}]};return{ok:true,json:async()=>({elements:[{type:'node',id:42,lat:12.24,lon:109.2,tags:{name:'Beach Park',leisure:'park'}}]})};}});
 assert.deepEqual(await p.search('parks nearby',{}),[]);assert.equal(calls.length,0);
 const rows=await p.search('parks nearby',{locations:['nha_trang'],limit:5});
 assert.equal(calls.length,2);assert.equal(rows[0].provider,'osm');assert.equal(rows[0].title,'Beach Park');assert.match(rows[0].url,/openstreetmap\.org\/node\/42/);
 const overpass=new URLSearchParams(calls[1].init.body).get('data')??'';assert.match(overpass,/around:5000,12\.2388,109\.1967/);assert.equal(p.maxQueriesPerRun,1);
});
test('OSM filters POIs by requested category and keeps category caches separate',async()=>{
 const overpassBodies=[];
 const p=createOsmProvider({minIntervalMs:0,fetchImpl:async(url,init={})=>{
  if(String(url).includes('nominatim'))return{ok:true,json:async()=>[{lat:'12.2',lon:'109.1',display_name:'Nha Trang, Vietnam'}]};
  overpassBodies.push(new URLSearchParams(init.body??'').get('data')??'');
  return{ok:true,json:async()=>({elements:[
   {type:'node',id:1,lat:12.2,lon:109.1,tags:{name:'Cafe One',amenity:'cafe'}},
   {type:'node',id:2,lat:12.2,lon:109.1,tags:{name:'Central Park',leisure:'park'}},
   {type:'node',id:3,lat:12.2,lon:109.1,tags:{name:'Bike Rental',amenity:'bicycle_rental'}}
  ]})};
 }});
 const food=await p.search('кафе Нячанг',{locations:['Nha Trang']});
 assert.deepEqual(food.map(row=>row.title),['Cafe One']);
 assert.match(overpassBodies[0],/amenity/);assert.doesNotMatch(overpassBodies[0],/leisure/);
 const parks=await p.search('парки Нячанг',{locations:['Nha Trang']});
 assert.deepEqual(parks.map(row=>row.title),['Central Park']);
 assert.match(overpassBodies[1],/leisure/);assert.equal(overpassBodies.length,2);
});
test('OSM skips queries with no recognizable place category',async()=>{
 let calls=0;const p=createOsmProvider({minIntervalMs:0,fetchImpl:async()=>{calls++;return{ok:true,json:async()=>[]};}});
 assert.deepEqual(await p.search('find new opportunities',{locations:['Nha Trang']}),[]);
 assert.equal(calls,0);
});
test('OSM maps Russian cycling queries to bicycle-specific Overpass filters',async()=>{
 let body='';const p=createOsmProvider({minIntervalMs:0,fetchImpl:async(url,init={})=>{
  if(String(url).includes('nominatim'))return{ok:true,json:async()=>[{lat:'12.2',lon:'109.1'}]};
  body=new URLSearchParams(init.body??'').get('data')??'';
  return{ok:true,json:async()=>({elements:[{type:'node',id:4,lat:12.2,lon:109.1,tags:{name:'Cycle Route',route:'bicycle'}}]})};
 }});
 const rows=await p.search('веломаршруты Нячанг',{locations:['Nha Trang']});
 assert.equal(rows[0].title,'Cycle Route');
 assert.match(body,/route.*bicycle/);assert.match(body,/bicycle_rental/);assert.match(body,/cycleway/);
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


test('provider diagnostics include elapsed time for success and failure',async()=>{
 const plan=buildQueryPlan('cycling club');
 const out=await searchProviders({plan,providers:[
  {name:'fast',search:async()=>[{title:'Cycling club',url:'https://fast.test/club'}]},
  {name:'broken',search:async()=>{throw new Error('provider unavailable');}}
 ]});
 assert.ok(out.providerRuns.every(run=>Number.isFinite(run.durationMs)&&run.durationMs>=0));
 assert.equal(out.providerRuns.find(run=>run.provider==='fast').error,null);
 assert.equal(out.providerRuns.find(run=>run.provider==='broken').error.message,'provider unavailable');
});

test('provider-specific orchestration timeout is isolated and measured',async()=>{
 const plan=buildQueryPlan('cycling club');
 const out=await searchProviders({plan,timeoutMs:1000,providers:[
  {name:'slow',orchestrationTimeoutMs:250,search:async()=>new Promise(resolve=>setTimeout(()=>resolve([{title:'late',url:'https://slow.test/late'}]),350))},
  {name:'fast',search:async()=>[{title:'Cycling club',url:'https://fast.test/club'}]}
 ]});
 const slow=out.providerRuns.find(run=>run.provider==='slow');
 assert.equal(slow.error.message,'orchestrator_timeout');
 assert.ok(slow.durationMs>=200&&slow.durationMs<1000);
 assert.ok(out.results.some(row=>row.url==='https://fast.test/club'));
});


test('orchestration timeout aborts the underlying provider request',async()=>{
 const plan=buildQueryPlan('cycling club');
 let aborted=false;
 const out=await searchProviders({plan,timeoutMs:1000,providers:[
  {name:'abortable',orchestrationTimeoutMs:250,search:async(query,{signal})=>new Promise((resolve,reject)=>{
   signal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'));},{once:true});
  })}
 ]});
 assert.equal(aborted,true);
 assert.equal(out.providerRuns[0].error.message,'orchestrator_timeout');
});

test('orchestration timeout abort reaches the actual provider fetch signal',async()=>{
 const signals=[];
 const brave=createBraveProvider({apiKey:'test-key',fetchImpl:async(_url,options)=>new Promise((resolve,reject)=>{
  signals.push(options.signal);
  const abort=()=>reject(new DOMException('Aborted','AbortError'));
  if(options.signal.aborted)abort();
  else options.signal.addEventListener('abort',abort,{once:true});
 })});
 const out=await searchProviders({plan:{execution:[{query:'cycling club'}],intent:{category:'general',sourceScope:'all',dateFilter:'none'},language:'en'},providers:[{...brave,orchestrationTimeoutMs:250}],timeoutMs:1000});
 assert.equal(signals.length,1);
 assert.equal(signals[0].aborted,true);
 assert.equal(out.providerRuns[0].count,0);
});

test('provider normalization rejects non-web and credential-bearing evidence URLs',()=>{
 for(const url of ['javascript:alert(1)','data:text/html,unsafe','ftp://example.com/file','https://user:pass@example.com/private','/relative/path']){
  const row=normalizeCandidate('untrusted',{title:'Untrusted source',url});
  assert.equal(row.url,'',url);
  assert.equal(row.canonicalUrl,null,url);
 }
 const safe=normalizeCandidate('trusted',{title:'Safe source',url:'https://www.example.com/story?utm_source=x#part'});
 assert.equal(safe.url,'https://www.example.com/story?utm_source=x#part');
 assert.equal(safe.canonicalUrl,'https://example.com/story');
});
