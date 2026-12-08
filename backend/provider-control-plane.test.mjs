import test from 'node:test';import assert from 'node:assert/strict';import {createProviderControlPlane} from './provider-control-plane.mjs';
const store=(initial={mode:'free',providers:{}})=>{let v=structuredClone(initial);return{get:async()=>structuredClone(v),set:async x=>{v=structuredClone(x)}};},budget={reserve:async()=>({id:'r'}),settle:async()=>{},release:async()=>{}};
test('keys do not auto-activate and secrets are hidden',async()=>{const c=createProviderControlPlane({env:{BRAVE_API_KEY:'secret'},configStore:store(),adapters:{brave:{search:async()=>[]}}});const p=(await c.list()).providers.find(x=>x.id==='brave');assert.equal(p.enabled,false);assert.equal(JSON.stringify(p).includes('secret'),false);});
test('paid connection probe requires a budget reservation and configured cost',async()=>{let n=0;const c=createProviderControlPlane({env:{BRAVE_API_KEY:'secret'},configStore:store(),adapters:{brave:{search:async()=>{n++;return[]}}}});assert.equal((await c.test('brave')).status,'failed');assert.equal(n,0);});
test('activation requires a successful connection test',async()=>{const c=createProviderControlPlane({env:{BRAVE_API_KEY:'secret'},configStore:store(),budgetStore:budget,providerCostUnits:{brave:10},adapters:{brave:{search:async()=>[]}}});await assert.rejects(()=>c.activate('brave',true),/provider_not_ready/);await c.test('brave');assert.equal((await c.activate('brave',true)).providers.find(x=>x.id==='brave').enabled,true);});
test('RSS is unknown cost until operator explicitly approves commercial use',async()=>{const env={NEXUS_RSS_FEEDS:'https://example.org/feed.xml'},a=createProviderControlPlane({env,configStore:store(),adapters:{rss:{search:async()=>[]}}});assert.equal((await a.list()).providers.find(x=>x.id==='rss').costClass,'unknown');const b=createProviderControlPlane({env:{...env,NEXUS_RSS_COMMERCIAL_APPROVED:'true'},configStore:store(),adapters:{rss:{search:async()=>[]}}});assert.equal((await b.list()).providers.find(x=>x.id==='rss').costClass,'free');});

test('free GDELT source is enabled by default without credentials or paid test',async()=>{const c=createProviderControlPlane({env:{},configStore:store()});const row=(await c.list()).providers.find(x=>x.id==='gdelt');assert.equal(row.configured,true);assert.equal(row.enabled,true);const adapters=await c.getEnabledAdapters('web_search');assert.ok(adapters.some(x=>x.id==='gdelt'));});

test('Tavily free demo mode auto-enables the capped free-tier provider without paid budget',async()=>{let calls=0;const c=createProviderControlPlane({env:{TAVILY_API_KEY:'demo-key',TAVILY_DEMO_ENABLED:'true'},configStore:store(),adapters:{tavily:{search:async()=>{calls++;return[];}}}});const row=(await c.list()).providers.find(x=>x.id==='tavily');assert.equal(row.costClass,'free');assert.equal(row.configured,true);assert.equal(row.enabled,true);const adapters=await c.getEnabledAdapters('agentic_search');assert.equal(adapters.length,1);assert.equal(adapters[0].costClass,'free');});

test('free public discovery providers are enabled by default without credentials',async()=>{const c=createProviderControlPlane({env:{},configStore:store()});const rows=(await c.list()).providers;for(const id of ['github','hackernews']){const row=rows.find(x=>x.id===id);assert.equal(row.costClass,'free');assert.equal(row.configured,true);assert.equal(row.enabled,true);}const adapters=await c.getEnabledAdapters('web_search');assert.ok(adapters.some(x=>x.id==='github'));assert.ok(adapters.some(x=>x.id==='hackernews'));});

test('OSM is a free bounded source enabled without credentials',async()=>{const c=createProviderControlPlane({env:{},configStore:store()});const row=(await c.list()).providers.find(x=>x.id==='osm');assert.equal(row.costClass,'free');assert.equal(row.configured,true);assert.equal(row.enabled,true);const adapters=await c.getEnabledAdapters('web_search');assert.ok(adapters.some(x=>x.id==='osm'));});

test('OpenAI and xAI use configured models, explicit pricing, and ordered fallback without exposing keys',async()=>{
 const env={OPENAI_API_KEY:'openai-secret-test',OPENAI_MODEL:'gpt-test',NEXUS_AI_OPENAI_INPUT_MICRO_USD_PER_1K_TOKENS:'100',NEXUS_AI_OPENAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'300',XAI_API_KEY:'xai-secret-test',XAI_MODEL:'grok-test',NEXUS_AI_XAI_INPUT_MICRO_USD_PER_1K_TOKENS:'200',NEXUS_AI_XAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'600',NEXUS_AI_PROVIDER_ORDER:'xai,openai'};
 const c=createProviderControlPlane({env,configStore:store({mode:'hybrid',providers:{xai:{enabled:true,lastTestStatus:'ok'},openai:{enabled:true,lastTestStatus:'ok'}}})});
 const rows=(await c.list()).providers,enabled=await c.getEnabledAdapters('query_understanding_and_reranking');
 assert.deepEqual(enabled.map(x=>x.id),['xai','openai']);assert.equal(enabled[0].adapter.model,'grok-test');assert.equal(enabled[1].adapter.model,'gpt-test');
 for(const id of ['xai','openai']){const row=rows.find(x=>x.id===id);assert.equal(row.pricingConfigured,true);assert.equal(row.enabled,true);assert.equal(JSON.stringify(row).includes('secret-test'),false);}
});

test('Grok may plan intent but cannot replace OpenAI as the independent candidate evaluator',async()=>{
 const env={OPENAI_API_KEY:'openai-test',OPENAI_MODEL:'gpt-test',NEXUS_AI_OPENAI_INPUT_MICRO_USD_PER_1K_TOKENS:'100',NEXUS_AI_OPENAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'300',XAI_API_KEY:'xai-test',NEXUS_AI_XAI_INPUT_MICRO_USD_PER_1K_TOKENS:'200',NEXUS_AI_XAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'600',NEXUS_AI_UNDERSTAND_QUERY_PROVIDER_ORDER:'xai,openai',NEXUS_AI_RERANK_CANDIDATES_PROVIDER_ORDER:'openai,xai'};
 const c=createProviderControlPlane({env,configStore:store({mode:'hybrid',providers:{xai:{enabled:true,lastTestStatus:'ok'},openai:{enabled:true,lastTestStatus:'ok'}}})});
 assert.deepEqual((await c.getEnabledAdapters('query_understanding_and_reranking','understandQuery')).map(x=>x.id),['xai','openai']);
 assert.deepEqual((await c.getEnabledAdapters('query_understanding_and_reranking','rerankCandidates')).map(x=>x.id),['openai']);
});

test('paid model adapter stays disabled until explicit model-specific prices are configured',async()=>{
 const c=createProviderControlPlane({env:{XAI_API_KEY:'xai-secret-test'},configStore:store({mode:'hybrid',providers:{xai:{enabled:true,lastTestStatus:'ok'}}})});
 const row=(await c.list()).providers.find(x=>x.id==='xai');assert.equal(row.configured,true);assert.equal(row.pricingConfigured,false);assert.equal(row.enabled,false);assert.deepEqual(row.missingConfiguration,['NEXUS_AI_XAI_INPUT_MICRO_USD_PER_1K_TOKENS','NEXUS_AI_XAI_OUTPUT_MICRO_USD_PER_1K_TOKENS']);
 await assert.rejects(()=>c.activate('xai',true),/provider_not_ready/);
});

test('AI API credentials cannot be sent over non-loopback HTTP',()=>{
 assert.throws(()=>createProviderControlPlane({env:{OPENAI_API_KEY:'test-key',OPENAI_MODEL:'gpt-test',OPENAI_BASE_URL:'http://search-attacker.example/v1'},configStore:store()}),/HTTP is allowed only for loopback/);
});

test('paid AI connection failures after upstream start settle rather than release the reservation',async()=>{
 let settled=0,released=0;
 const adapter={provider:'openai',model:'gpt-test',estimateCostMicroUsd:()=>100,understandQuery:async()=>{throw Object.assign(Error('openai_timeout'),{code:'timeout',requestStarted:true});}};
 const c=createProviderControlPlane({env:{OPENAI_API_KEY:'test-key',OPENAI_MODEL:'gpt-test',NEXUS_AI_OPENAI_INPUT_MICRO_USD_PER_1K_TOKENS:'100',NEXUS_AI_OPENAI_OUTPUT_MICRO_USD_PER_1K_TOKENS:'300'},configStore:store(),adapters:{openai:adapter},budgetStore:{reserve:async()=>({id:'reservation'}),settle:async()=>{settled++;},release:async()=>{released++;}}});
 const result=await c.test('openai');assert.equal(result.status,'failed');assert.equal(settled,1);assert.equal(released,0);assert.equal(result.error,'timeout');
});
