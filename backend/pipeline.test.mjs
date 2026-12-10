import test from 'node:test';
import assert from 'node:assert/strict';
import {runNexusSearch} from './pipeline.mjs';
import {createFreeIntelligence} from './ai-config.mjs';
import {createOpenAICompatibleIntelligence} from './ai-runtime.mjs';
import {RANK_CANDIDATE_REJECTION_CODES} from './query-planner.mjs';
test('free deterministic intelligence is identified as a fallback, not an AI evaluation',async()=>{
 const intelligence=createFreeIntelligence(),providers=[{name:'fixture',search:async()=>[{title:'Cycling club weekly rides',body:'Community cycling meetup',url:'https://fixture.test/cycling'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers});
 assert.equal(out.diagnostics.aiProviders.query,'free-baseline');
 assert.equal(out.diagnostics.aiProviders.evaluator,'free-baseline');
 assert.equal(out.diagnostics.rankingMode,'deterministic_fallback');
});test('pipeline runs intent, retrieval, deterministic filters, then AI rerank',async()=>{
 const calls=[];
 const intelligence={model:'mock-reasoner',understandQuery:async()=>({data:{goal:'find cycling club',category:'communities',sourceScope:'all',location:'Nha Trang',dateFilter:'none',topicAnchors:['cycling','club'],mustHave:[],mustNotHave:[],discoveryAngles:['beginner rides'],confidence:.9},usage:{input_tokens:1}}),rerankCandidates:async({candidates})=>{calls.push(candidates.length);return {ranked:candidates.map(c=>({id:c.id,relevance:.95,reason:'direct',matchedNeeds:['cycling'],risks:[]})),usage:{output_tokens:1}}}};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club Nha Trang',body:'Group rides',url:'https://x.test/1',location:'Nha Trang'},{title:'Cycling club Hanoi',body:'Group rides',url:'https://x.test/2',location:'Hanoi'}]}];
 const out=await runNexusSearch({query:'cycling club Nha Trang',intelligence,providers});
 assert.equal(out.results.length,1); assert.equal(out.results[0].url,'https://x.test/1'); assert.equal(calls[0],1); assert.equal(out.discoveryAngles[0],'beginner rides');
});

test('pair-query ranking returns a cross-interest GitHub item and filters an unrelated control',async()=>{
 const {createGitHubProvider}=await import('./providers.mjs');
 const {buildSynergyQuery}=await import('./railway-worker.mjs');
 const pairQuery=buildSynergyQuery('AI research assistants','coding tools');
 assert.equal(pairQuery,'AI research assistants coding tools');
 const relevant={title:'Open-source AI research assistant for coding tools',body:'This GitHub project combines AI research assistants with developer coding tools: it summarizes papers, writes code, and runs experiments.',html_url:'https://github.com/example/research-coding/issues/1',created_at:'2026-12-09T10:00:00Z'};
 const unrelated={title:'Teacher training funding question',body:'A public education grant supports classroom training and school procurement.',html_url:'https://github.com/example/education/issues/2',created_at:'2026-12-09T10:00:00Z'};
 const github=createGitHubProvider({fetchImpl:async()=>({ok:true,json:async()=>({items:[relevant,unrelated]})})});
 const intelligence={model:'deterministic-test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,locations:[],mustHave:[],mustNotHave:[],discoveryAngles:[]}}),rerankCandidates:async()=>({ranked:[]})};
 const out=await runNexusSearch({query:pairQuery,intelligence,providers:[github],limit:10});
 assert.equal(out.diagnostics.retrieved,2,'the mocked GitHub adapter should return both source items');
 assert.equal(out.diagnostics.deterministicEligible,1,'only the cross-interest item should pass existing ranking');
 assert.equal(out.results.length,1,'the relevant item must survive to the Search API response');
 assert.equal(out.results[0].url,relevant.html_url);
 assert.equal(out.results[0].body,relevant.body);
});

test('pipeline forwards detected language to providers and preserves partial results on provider failure',async()=>{
 const observed=[];
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9,reason:'grounded'}))})};
 const providers=[
  {name:'brave',search:async(query,options)=>{observed.push({name:'brave',language:options.language});return[{title:'Велосипедный клуб Нячанг',body:'Групповые поездки',url:'https://example.test/ru'}];}},
  {name:'broken',search:async()=>{throw new Error('provider unavailable');}}
 ];
 const out=await runNexusSearch({query:'велосипедный клуб Нячанг',intelligence,providers});
 assert.deepEqual(observed,[{name:'brave',language:'ru'}]);
 assert.equal(out.results.length,1);
 assert.equal(out.results[0].url,'https://example.test/ru');
 assert.ok(out.diagnostics.providerRuns.some(run=>run.provider==='broken'&&run.error?.message==='provider unavailable'));
});

test('pipeline stores source language instead of the query-understanding language',async()=>{const intelligence={model:'test',understandQuery:async()=>({data:{language:'ru',category:'general',sourceScope:'all',dateFilter:'none',discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9,reason:'grounded'}))})};const providers=[{name:'fixture',search:async()=>[{title:'Cycling workshop opens',body:'Group rides for beginners',url:'https://example.test/english'}]}];const out=await runNexusSearch({query:'cycling workshop',intelligence,providers});assert.equal(out.intent.language,'ru');assert.equal(out.observations[0].content.language,'en');});

test('pipeline expands using a profile angle without dropping original anchors',async()=>{
 const seen=[]; const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[{topic:'beginner rides'}]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9}))})};
 const providers=[{name:'web',search:async q=>{seen.push(q);return[];}}]; await runNexusSearch({query:'cycling club',intelligence,providers}); assert.ok(seen.includes('cycling club beginner rides'));
});
test('deterministic candidates survive an empty AI ranking',async()=>{
 const intelligence={model:'empty-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async()=>({ranked:[]})};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club',body:'Group cycling rides',url:'https://x.test/club'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers}); assert.equal(out.results.length,1); assert.equal(out.diagnostics.rankingMode,'deterministic_fallback');
});
test('deterministic candidates survive AI provider failure',async()=>{
 const intelligence={model:'broken-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async()=>{throw new Error('AI unavailable');}};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club',body:'Group cycling rides',url:'https://x.test/club'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers}); assert.equal(out.results.length,1); assert.equal(out.diagnostics.rankingMode,'deterministic_fallback'); assert.equal(out.diagnostics.rerankError,'AI unavailable');
});


test('hard must-have and must-not-have constraints are enforced before AI ranking',async()=>{
 let judged=0;
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[],mustHave:['beginner'],mustNotHave:['paid']}}),rerankCandidates:async({candidates})=>{judged=candidates.length;return {ranked:candidates.map(c=>({id:c.id,relevance:.95,reason:'eligible'}))};}};
 const providers=[{name:'web',search:async()=>[
  {title:'Cycling club for beginners',body:'Free group rides',url:'https://x.test/good'},
  {title:'Cycling club for beginners',body:'Paid membership',url:'https://x.test/paid'},
  {title:'Cycling club',body:'Free group rides',url:'https://x.test/no-beginner'}
 ]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers});
 assert.deepEqual(out.results.map(x=>x.url),['https://x.test/good']);
 assert.equal(judged,1);
 assert.equal(out.diagnostics.rejectedByIntent,2);
});

test('OSM geographic context is matched against saved interests instead of keyword anchors',async()=>{
 const intelligence={model:'free',understandQuery:async()=>({data:{category:'general',sourceScope:'all',location:'Nha Trang',locations:['nha_trang'],dateFilter:'none',discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9,reason:'matched profile context'}))})};
 const providers=[{name:'osm',search:async(q,opts)=>[{provider:'osm',title:'Hon Chong Beach Park',body:'natural: beach; leisure: park; beach coast swimming sea outdoor recreation nature walking picnic',url:'https://www.openstreetmap.org/node/42',location:'Nha Trang'}]},{name:'web',search:async()=>[]}];
 const out=await runNexusSearch({query:'найди интересные места',profile:{interests:['nature','swimming'],location:{city:'Nha Trang'}},intelligence,providers});
 assert.equal(out.results.length,1);assert.equal(out.results[0].geoContext,true);assert.equal(out.diagnostics.geoContextMatched,1);
});
test('OSM context is not promoted without a matching personal interest',async()=>{
 const intelligence={model:'free',understandQuery:async()=>({data:{category:'general',sourceScope:'all',location:'Nha Trang',locations:['nha_trang'],dateFilter:'none',discoveryAngles:[]}}),rerankCandidates:async()=>({ranked:[]})};
 const providers=[{name:'osm',search:async()=>[{provider:'osm',title:'Hon Chong Beach Park',body:'natural: beach; leisure: park; nature walking',url:'https://www.openstreetmap.org/node/42',location:'Nha Trang'}]}];
 const out=await runNexusSearch({query:'интересные места',profile:{interests:['cryptocurrency trading']},intelligence,providers});
 assert.equal(out.results.length,0);assert.equal(out.diagnostics.geoContextMatched,0);
});

test('saved active intentions from authenticated profile context participate in matching',async()=>{
 const intelligence={model:'free',understandQuery:async()=>({data:{category:'general',sourceScope:'all',location:null,dateFilter:'none',discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(c=>({id:c.id,relevance:.9,reason:'matched saved intention'}))})};
 const providers=[{name:'web',search:async()=>[{title:'Local bicycle repair workshop',body:'Mechanics offering weekend maintenance classes',url:'https://example.test/repair-class'}]}];
 const profile={interests:[],activeIntentions:[{title:'Find a bicycle repair course',description:'Learn to maintain my bike',keywords:['bicycle','repair','course'],category:'learning',status:'active',priority:4}]};
 const out=await runNexusSearch({query:'bicycle repair course',profile,intelligence,providers});
 assert.equal(out.results.length,1);
 assert.equal(out.results[0].personalMatch.matchedIntentions.length,1);
 assert.match(out.results[0].personalMatch.explanations.join(' '),/Find a bicycle repair course/);
});

test('partial AI reranking cannot silently discard deterministic candidates',async()=>{
 const intelligence={model:'partial-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:[{id:candidates[0].id,relevance:.9,reason:'top match'}]})};
 const providers=[{name:'web',search:async()=>[
  {title:'Cycling club weekly rides',body:'Community cycling meetup',url:'https://x.test/one'},
  {title:'Cycling club beginner course',body:'Learn group riding',url:'https://x.test/two'}
 ]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers,limit:5});
 assert.deepEqual(out.results.map(x=>x.url),['https://x.test/one','https://x.test/two']);
 assert.equal(out.results[1].rankingFallback,'deterministic_unranked');
});

test('indirect semantic candidates require strong relevance, exact source evidence, and a next action',async()=>{
 const semanticQuery='shared agricultural equipment leasing cooperative demand';let judged=[];
 const intelligence={model:'evidence-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[{topic:'farm equipment revenue',queries:[semanticQuery]}]}}),rerankCandidates:async({candidates})=>{
  judged=candidates;return{ranked:candidates.map(candidate=>({id:candidate.id,relevance:.86,reason:'Shared leasing may reduce capital costs for small farms',matchedNeeds:['increase farm income'],risks:['local demand not quantified'],evidenceQuotes:[{text:'Shared equipment leasing gives small farms access to machinery without purchasing it.',supports:'lower upfront cost'}],nextAction:'Review whether a local cooperative offers this model.'}))};
 }};
 const providers=[{name:'web',search:async query=>query===semanticQuery?[{title:'Rural cooperative pilots shared equipment leasing',body:'Shared equipment leasing gives small farms access to machinery without purchasing it. Members schedule equipment and share maintenance costs.',url:'https://example.test/shared-equipment'}]:[]}];
 const out=await runNexusSearch({query:'increase farm income',profile:{activeIntentions:[{title:'Increase farm income',keywords:['farm','income'],status:'active'}]},intelligence,providers});
 assert.ok(judged.some(candidate=>candidate.semanticRetrieved));assert.equal(out.diagnostics.semanticRetrieved,1);assert.equal(out.diagnostics.semanticAccepted,1);assert.equal(out.results.length,1);assert.equal(out.results[0].url,'https://example.test/shared-equipment');assert.equal(out.results[0].evidenceQuotes[0].text,'Shared equipment leasing gives small farms access to machinery without purchasing it.');assert.equal(out.results[0].nextAction,'Review whether a local cooperative offers this model.');
});

test('semantic candidates with fabricated evidence, weak relevance, or hard-constraint failures never enter the feed',async()=>{
 const semanticQuery='grid flexibility consulting demand';let judged=0;
 const intelligence={model:'untrusted-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'web',dateFilter:'7d',location:'Seoul',locations:['seoul'],mustNotHave:['subscription'],discoveryAngles:[{queries:[semanticQuery]}]}}),rerankCandidates:async({candidates})=>{judged=candidates.length;return{ranked:candidates.map(candidate=>({id:candidate.id,relevance:.99,reason:'strong match',evidenceQuotes:[{text:'Invented evidence about confirmed paid contracts.',supports:'demand'}],nextAction:'Contact the vendor today.'}))};}};
 const providers=[{name:'web',search:async query=>query===semanticQuery?[{title:'Grid flexibility consulting',body:'Subscription service for consulting teams; the report is current for Seoul.',url:'https://example.test/grid',location:'Seoul',publishedAt:new Date().toISOString()}]:[]}];
 const out=await runNexusSearch({query:'grow income as an electrical engineer',intelligence,providers});assert.equal(judged,0);assert.equal(out.results.length,0);assert.equal(out.diagnostics.semanticEligible,0);
});

test('semantic candidates with low AI relevance or no verbatim quote are rejected',async()=>{
 const semanticQuery='battery diagnostics insurance risk';
 const intelligence={model:'untrusted-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[{queries:[semanticQuery]}]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(candidate=>({id:candidate.id,relevance:.77,reason:'possible relation',evidenceQuotes:[{text:'battery diagnostics are improving risk assessment',supports:'risk'}],nextAction:'Review the report.'}))})};
 const providers=[{name:'web',search:async query=>query===semanticQuery?[{title:'Insurers update industrial risk models',body:'Insurers use new models to update premiums for factories.',url:'https://example.test/insurance'}]:[]}];
 const out=await runNexusSearch({query:'track battery health tools',intelligence,providers});assert.equal(out.diagnostics.semanticEligible,1);assert.equal(out.diagnostics.semanticAccepted,0);assert.equal(out.results.length,0);
});

test('matching candidates without a safe HTTP source link are rejected before ranking',async()=>{
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:candidates.map(candidate=>({id:candidate.id,relevance:.99,reason:'match'}))})};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club weekly rides',body:'Community cycling meetup',url:'javascript:alert(1)'},{title:'Cycling club monthly rides',body:'Community cycling meetup',url:'https://user:pass@example.test/club'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers});assert.equal(out.results.length,0);assert.equal(out.diagnostics.rejectedInvalidUrl,2);
});

test('an explicit low AI relevance judgment rejects a direct candidate instead of restoring it as fallback',async()=>{
 const intelligence={model:'relevance-judge',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}}),rerankCandidates:async({candidates})=>({ranked:[{id:candidates[0].id,relevance:.2,reason:'source does not meet this intent'}]})};
 const providers=[{name:'web',search:async()=>[{title:'Cycling club weekly rides',body:'Community cycling meetup',url:'https://example.test/club'}]}];
 const out=await runNexusSearch({query:'cycling club',intelligence,providers});assert.equal(out.results.length,0);assert.equal(out.diagnostics.rankingMode,'ai_rejected');
});

test('a direct candidate with a fabricated OpenAI quote is not restored as a deterministic fallback',async()=>{
 const openai=createOpenAICompatibleIntelligence({provider:'openai',baseUrl:'https://api.openai.test/v1',apiKey:'test',model:'test-model',maxAttempts:1,fetchImpl:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({ranked:[{id:'0',relevance:.99,reason:'The report confirms a relevant battery diagnostic opportunity.',evidenceQuotes:[{text:'The source confirms a profitable market with thousands of buyers.',supports:'commercial demand'}],nextAction:'Review the original report.'}]})}}],usage:{prompt_tokens:100,completion_tokens:40}}),{status:200,headers:{'content-type':'application/json'}})});
 const intelligence={...openai,understandQuery:async()=>({provider:'openai',runtime:{provider:'xai'},data:{category:'technology',sourceScope:'all',dateFilter:'none',location:null,discoveryAngles:[]}})};
 const providers=[{name:'web',search:async()=>[{title:'Battery diagnostic system flags early component wear',body:'The report describes measurements that detect early battery component wear.',url:'https://example.test/battery-diagnostics'}]}];
 const out=await runNexusSearch({query:'battery diagnostics',intelligence,providers});
 assert.equal(out.results.length,0);
 assert.equal(out.diagnostics.rankingMode,'ai_rejected');
});

test('pipeline reports fixed rank rejection counts while preserving candidate selection',async()=>{
 const rows=[
  {title:'Battery storage deployment report',body:'Battery storage deployment is described in the project.',url:'https://example.test/1'},
  {title:'Battery storage deployment report',body:'Battery storage deployment is described in the project.',url:'https://example.test/1?utm_source=worker'},
  ...Array.from({length:40},(_,index)=>({title:`Battery storage deployment update ${index}`,body:'Battery storage deployment is described in the project.',url:`https://example.test/eligible-${index}`})),
  {title:'Teacher training workshop',body:'A deployment for teachers and schools.',url:'https://example.test/weak-topic'},
  {title:'Battery storage report',body:'The battery storage report describes an experiment.',url:'https://example.test/missing-constraint'}
 ];
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,mustHave:['deployment'],discoveryAngles:[]}}),rerankCandidates:async()=>({ranked:[]})};
 const providers=[{name:'fixture',search:async()=>rows}];
 const out=await runNexusSearch({query:'battery storage',intelligence,providers,limit:100});
 assert.equal(out.diagnostics.deterministicEligible,40);
 assert.equal(out.results.length,40);
 assert.equal(out.results[0].url,'https://example.test/1');
 assert.deepEqual(Object.keys(out.diagnostics.rankRejectionCounts).sort(),[...RANK_CANDIDATE_REJECTION_CODES].sort());
 assert.equal(out.diagnostics.rankRejectionCounts.constraint_must_have_missing,1);
 assert.equal(out.diagnostics.rankRejectionCounts.score_insufficient_topic_evidence,1);
 assert.equal(out.diagnostics.rankRejectionCounts.rank_limit_exceeded,1);
 assert.equal(Object.hasOwn(out.diagnostics,'rankRejectionSamples'),false,'ranker samples are absent unless the internal staging capture request is enabled');
 assert.ok(Object.values(out.diagnostics.rankRejectionCounts).every(value=>Number.isSafeInteger(value)&&value>=0));
 assert.doesNotMatch(JSON.stringify(out.diagnostics.rankRejectionCounts),/deployment|example\.test|Battery/i);
});

test('staging pair capture keeps exact ranker title/body for only the two allowlisted score rejections and caps at ten',async()=>{
 const rows=[
  ...Array.from({length:6},(_,index)=>({provider:'github',title:`Unrelated report ${index}`,body:`Full unrelated source body ${index}`,url:`https://capture.test/insufficient-${index}`})),
  ...Array.from({length:6},(_,index)=>({provider:'github',title:`Innovation update ${index}`,body:`Battery storage improves grid capacity in the full source body ${index}.`,url:`https://capture.test/title-${index}`}))
 ];
 const intelligence={model:'test',understandQuery:async()=>({data:{category:'general',sourceScope:'all',dateFilter:'none',location:null,locations:[],mustHave:[],mustNotHave:[],discoveryAngles:[]}}),rerankCandidates:async()=>({ranked:[]})};
 const providers=[{name:'fixture',search:async()=>rows}];
 const capture={queryKind:'pair_expanded',pairOffset:2,limit:10};
 const baseline=await runNexusSearch({query:'battery storage',intelligence,providers,limit:10});
 const captured=await runNexusSearch({query:'battery storage',intelligence,providers,limit:10,rankerRejectionCapture:capture});
 assert.deepEqual(captured.results.map(row=>row.url),baseline.results.map(row=>row.url),'capture cannot change candidate selection');
 assert.deepEqual(captured.diagnostics.rankRejectionCounts,baseline.diagnostics.rankRejectionCounts,'capture cannot change rejection counts');
 assert.equal(captured.diagnostics.rankRejectionSamples.length,10);
 assert.deepEqual(Object.keys(captured.diagnostics.rankRejectionSamples[0]).sort(),['anchorCoverage','body','bodyCoverage','canonicalUrl','matchedQuery','pairOffset','provider','query','queryKind','reasonCode','score','title','titleCoverage','topicCoverage']);
 assert.deepEqual(captured.diagnostics.rankRejectionSamples.slice(0,6).map(sample=>sample.reasonCode),Array(6).fill('score_insufficient_topic_evidence'));
 assert.deepEqual(captured.diagnostics.rankRejectionSamples.slice(6).map(sample=>sample.reasonCode),Array(4).fill('score_topic_not_visible_in_title'));
 assert.equal(captured.diagnostics.rankRejectionSamples[0].title,rows[0].title);
 assert.equal(captured.diagnostics.rankRejectionSamples[0].body,rows[0].body);
 assert.equal(captured.diagnostics.rankRejectionSamples[6].body,rows[6].body,'the full body is preserved without truncation');
 assert.equal(captured.diagnostics.rankRejectionSamples[0].query,'battery storage','the exact request query used for rank planning is captured');
 assert.equal(captured.diagnostics.rankRejectionSamples[0].matchedQuery,'battery storage','the actual provider query is captured separately');
 assert.equal(captured.diagnostics.rankRejectionSamples[0].provider,'github');
 assert.equal(captured.diagnostics.rankRejectionSamples[0].canonicalUrl,'https://capture.test/insufficient-0');
 assert.ok(Number.isFinite(captured.diagnostics.rankRejectionSamples[0].score));
 assert.ok(Number.isFinite(captured.diagnostics.rankRejectionSamples[0].anchorCoverage));
 assert.ok(Number.isFinite(captured.diagnostics.rankRejectionSamples[0].titleCoverage));
 assert.ok(Number.isFinite(captured.diagnostics.rankRejectionSamples[0].bodyCoverage));
 assert.ok(Number.isFinite(captured.diagnostics.rankRejectionSamples[0].topicCoverage));
 for(const sample of captured.diagnostics.rankRejectionSamples){assert.equal(sample.pairOffset,2);assert.equal(sample.queryKind,'pair_expanded');}
});
