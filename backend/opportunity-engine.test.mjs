import test from 'node:test';
import assert from 'node:assert/strict';
import {detectOpportunityGaps} from './opportunity-gap-detector.mjs';
import {discoverCrossDomainBridges} from './cross-domain-discovery.mjs';
import {generateOpportunityCandidates} from './opportunity-candidate-generator.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';
import {validateOpportunity,learnOpportunityPreferences} from './opportunity-validation.mjs';
const now=Date.parse('2026-12-05T12:00:00Z');
const signal=(id,provider,days,fields)=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),url:'https://'+provider+'.test/'+id,...fields});
const demand=signal('demand-1','customer-forum',2,{title:'Small travel agencies need multilingual customer support',summary:'Manual repetitive work and expensive customer support create a clear problem.',domains:['tourism'],demandSignals:['unmet_need','cost_pressure']});
const supply=signal('supply-1','developer-news',1,{title:'New AI translation API for customer service automation',summary:'A low-cost API enables multilingual automated customer support.',domains:['software'],supplySignals:['technology','capability']});

test('gap detector finds an explicit demand-supply gap with evidence provenance',()=>{
 const gaps=detectOpportunityGaps([demand,supply]);
 assert.ok(gaps.length);
 assert.equal(gaps[0].gapType,'cost_gap');
 assert.deepEqual(gaps[0].demandSignalIds,['demand-1']);
 assert.ok(gaps[0].supplySignalIds.includes('supply-1'));
 assert.equal(gaps[0].structured,true);
});

test('cross-domain discovery finds a bridge only when domains differ',()=>{
 const bridges=discoverCrossDomainBridges([demand,supply]);
 assert.ok(bridges.some(x=>x.kind==='cross_domain_bridge'&&x.domains.includes('tourism')&&x.domains.includes('software')));
 assert.equal(discoverCrossDomainBridges([demand,{...supply,domains:['tourism']}]).length,0);
});

test('candidate generator combines gap, cross-domain and supply-demand evidence',()=>{
 const candidates=generateOpportunityCandidates({signals:[demand,supply]});
 assert.ok(candidates.some(x=>x.kind==='market_gap'));
 assert.ok(candidates.some(x=>x.kind==='cross_domain'));
 assert.ok(candidates.some(x=>x.kind==='supply_demand_match'));
 assert.ok(candidates.every(x=>x.evidence.length>=2));
});

test('validation distinguishes supported opportunities from coincidences',()=>{
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:['demand-1','supply-1'],domains:['tourism','software'],demandTypes:['unmet_need','cost_pressure'],supplyTypes:['technology','capability'],compatibility:.85,structured:true,evidence:[]};
 const valid=validateOpportunity(candidate,{signals:[demand,supply],now});
 assert.ok(valid.confidence>.6);
 assert.ok(valid.dimensions.independentSourceCount>=2);
 assert.ok(['validated','actionable'].includes(valid.status));
 const weak=validateOpportunity({...candidate,signalIds:['demand-1'],supplyTypes:[],structured:false,kind:'cross_domain'},{signals:[demand],now});
 assert.ok(weak.risk>valid.risk);
 assert.notEqual(weak.status,'actionable');
});

test('opportunity engine produces evidence-backed hypothesis and concrete actions',async()=>{
 const engine=createOpportunityEngine();
 const out=await engine.discover({signals:[demand,supply],profile:{interests:['tourism','software'],privacy:{allowProfileLearning:true}},now});
 assert.ok(out.items.length);
 const item=out.items[0];
 assert.ok(item.hypothesis.statement);
 assert.ok(item.evidence.length>=2);
 assert.ok(item.nextActions.length);
 assert.ok(item.explanations.some(x=>x.code==='evidence_coverage'));
 assert.ok(item.id.startsWith('opp_'));
});

test('opportunity preference learner is bounded and opt-out can be enforced by caller',()=>{
 const model=learnOpportunityPreferences([{type:'useful',features:['market_gap','tourism']},{type:'not_relevant',features:['market_gap']},{type:'not_relevant',features:['market_gap']}]);
 assert.equal(model.eventsUsed,3);
 assert.ok(model.featureWeights.market_gap<.5);
 assert.equal(learnOpportunityPreferences(Array.from({length:600},()=>({type:'useful',features:['x']}))).eventsUsed,500);
});

test('Russian-language demand and capability phrases are recognized',()=>{\n const ruNeed={id:'ru-need',provider:'forum',title:'Малому бизнесу нужен недорогой сервис, не хватает автоматизации',demandSignals:['unmet_need']};\n const ruSupply={id:'ru-supply',provider:'dev',title:'Новая платформа позволяет автоматизировать обработку заявок',supplySignals:['technology','capability']};\n const candidates=generateOpportunityCandidates({signals:[ruNeed,ruSupply]});\n assert.ok(candidates.some(x=>x.kind==='market_gap'));\n});\n\ntest('unsupported or empty evidence does not become an actionable opportunity',async()=>{
 const engine=createOpportunityEngine();
 const out=await engine.discover({signals:[
  signal('a','one',3,{title:'Museum restoration begins',domains:['culture']}),
  signal('b','two',2,{title:'Airline changes baggage policy',domains:['aviation']})
 ],now});
 assert.equal(out.items.length,0);
});
