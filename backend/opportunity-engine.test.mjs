import test from 'node:test';
import assert from 'node:assert/strict';
import {detectOpportunityGaps} from './opportunity-gap-detector.mjs';
import {generateOpportunityCandidates} from './opportunity-candidate-generator.mjs';
import {discoverCrossDomainBridges} from './cross-domain-discovery.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';
import {validateOpportunity,learnOpportunityPreferences} from './opportunity-validation.mjs';
const now=Date.parse('2026-12-05T12:00:00Z');
const signal=(id,provider,days,fields)=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),url:'https://'+provider+'.test/'+id,...fields});
const demand=signal('demand-1','customer-forum',2,{title:'Small travel agencies need affordable multilingual customer support',summary:'Manual repetitive work and expensive customer support create a clear problem.',domains:['tourism'],demandSignals:['unmet_need','cost_pressure']});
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
test('different domain labels alone are not evidence of a meaningful bridge',()=>{
 const left={id:'left',provider:'one',title:'Museum restoration begins',summary:'Historic paintings are being conserved',domains:['culture']};
 const right={id:'right',provider:'two',title:'Airline changes baggage policy',summary:'Passengers can now check one extra bag',domains:['aviation']};
 assert.equal(discoverCrossDomainBridges([left,right]).length,0);
 assert.equal(generateOpportunityCandidates({signals:[left,right]}).length,0);
});
test('knowledge-graph relationships can connect unrelated vocabularies without domain labels',()=>{
 const left={id:'signal-a',provider:'source-a',title:'Unexpected orbital debris observation',url:'https://a.example/story'};
 const right={id:'signal-b',provider:'source-b',title:'New autonomous collision avoidance protocol',url:'https://b.example/story'};
 const graph={
  entities:[
   {id:'entity-a',type:'phenomenon',name:'Orbital debris',knowledgeEvidenceObservationIds:['signal-a']},
   {id:'entity-b',type:'technology',name:'Collision avoidance',knowledgeEvidenceObservationIds:['signal-b']}
  ],
  relationships:[{id:'edge-1',fromEntityId:'entity-a',toEntityId:'entity-b',type:'mitigated_by',confidence:.91,evidenceObservationIds:['signal-a','signal-b']}]
 };
 const bridges=discoverCrossDomainBridges([left,right],graph);
 assert.ok(bridges.some(x=>x.kind==='knowledge_graph_bridge'&&x.graphConnections[0].type==='mitigated_by'));
 const candidates=generateOpportunityCandidates({signals:[left,right],knowledgeGraph:graph});
 assert.ok(candidates.some(x=>x.kind==='cross_domain'&&x.graphConnections.some(edge=>edge.type==='mitigated_by')));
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
 const out=await createOpportunityEngine().discover({signals:[demand,supply],profile:{interests:['tourism','software'],privacy:{allowProfileLearning:true}},now});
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
test('Russian-language demand and capability phrases are recognized',()=>{
 const ruNeed={id:'ru-need',provider:'forum',title:'Малому бизнесу нужен недорогой сервис для обработки заявок, не хватает автоматизации',demandSignals:['unmet_need']};
 const ruSupply={id:'ru-supply',provider:'dev',title:'Новая платформа позволяет автоматизировать обработку заявок для малого бизнеса',supplySignals:['technology','capability']};
 const candidates=generateOpportunityCandidates({signals:[ruNeed,ruSupply]});
 assert.ok(candidates.some(x=>x.kind==='market_gap'));
});
test('unsupported or empty evidence does not become an actionable opportunity',async()=>{
 const out=await createOpportunityEngine().discover({signals:[signal('a','one',3,{title:'Museum restoration begins',domains:['culture']}),signal('b','two',2,{title:'Airline changes baggage policy',domains:['aviation']})],now});
 assert.equal(out.items.length,0);
});

test('integration gaps and competitive pressure are explicitly evaluated',()=>{
 const need={id:'integration-need',provider:'operators',title:'Teams complain that their workflow systems are not integrated and incompatible',demandSignals:['integration_barrier'],domains:['software'],entities:[{type:'workflow_suite',name:'Workflow Suite'}]};
 const tool={id:'integration-tool',provider:'vendor',title:'Unified workflow platform and API for systems integration and business automation',supplySignals:['technology','capability'],domains:['software'],entities:[{type:'workflow_suite',name:'Workflow Suite'}],existingSolutions:['Legacy suite']};
 const candidates=generateOpportunityCandidates({signals:[need,tool]});
 const gap=candidates.find(x=>x.kind==='market_gap');
 assert.equal(gap.subtype,'integration_gap');
 const base={kind:'market_gap',subtype:'integration_gap',signalIds:['integration-need','integration-tool'],domains:['software'],demandTypes:['integration_barrier'],supplyTypes:['technology'],compatibility:.7,structured:true,evidence:[]};
 const noCompetition=validateOpportunity(base,{signals:[need,tool],now});
 const withCompetition=validateOpportunity({...base,competitiveEvidence:['Legacy suite']},{signals:[need,tool],now});
 assert.ok(withCompetition.dimensions.competitivePressure>noCompetition.dimensions.competitivePressure);
 assert.ok(withCompetition.risk>noCompetition.risk);
 assert.ok(withCompetition.nextActions.some(x=>x.includes('alternatives')));
});
test('opportunity fingerprints survive new observation IDs for the same semantic entities',()=>{
 const first=generateOpportunityCandidates({signals:[{...demand,id:'demand-old',entities:['Acme Travel']},{...supply,id:'supply-old',entities:['Acme Travel']}]});
 const second=generateOpportunityCandidates({signals:[{...demand,id:'demand-new',entities:['Acme Travel']},{...supply,id:'supply-new',entities:['Acme Travel']}]});
 const a=first.find(x=>x.kind==='market_gap'),b=second.find(x=>x.kind==='market_gap');
 assert.equal(a.candidateKey,b.candidateKey);
});

test('opportunity validation counts publisher domains rather than provider aliases as independent sources',()=>{
 const left={...demand,id:'demand-syndicated',provider:'google-news',publisherDomain:'publisher.example'};
 const right={...supply,id:'supply-syndicated',provider:'gdelt',url:'https://www.publisher.example/story/2'};
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:[left.id,right.id],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],compatibility:.8,structured:true,evidence:[]};
 const result=validateOpportunity(candidate,{signals:[left,right],now});
 assert.equal(result.dimensions.independentSourceCount,1);
 assert.equal(result.validated,false);
});

test('Russian inflections produce a traceable temporal opportunity hypothesis',async()=>{
 const base=Date.parse('2026-12-06T12:00:00Z');
 const rows=[
  {id:'ru-a',provider:'forum',url:'https://forum.test/a',publishedAt:new Date(base-3*86400000).toISOString(),title:'Малые отели ищут недорогую автоматизацию поддержки гостей',summary:'Растёт спрос на многоязычный сервис поддержки',domains:['tourism','software']},
  {id:'ru-b',provider:'developer-news',url:'https://dev.test/b',publishedAt:new Date(base-2*86400000).toISOString(),title:'Новый API позволяет автоматизировать поддержку отелей и гостей',summary:'Платформа упрощает работу с гостями на разных языках',domains:['tourism','software']},
  {id:'ru-c',provider:'travel-forum',url:'https://travel.test/c',publishedAt:new Date(base-1*86400000).toISOString(),title:'Отели сообщают о растущем спросе на автоматизацию обслуживания',summary:'Нужны недорогие многоязычные решения для гостей',domains:['tourism','software']}
 ];
 const result=await createOpportunityEngine().discover({signals:rows,profile:{privacy:{allowProfileLearning:true}},now:base});
 const item=result.items.find(x=>x.kind==='temporal_constellation');
 assert.ok(item,'expected a multi-source temporal constellation');
 assert.ok(item.evidence.length>=3);
 assert.ok(item.hypothesis.independentSources>=2);
 assert.ok(item.hypothesis.observedPattern);
 assert.ok(item.explanations.some(x=>x.code==='observed_pattern'));
 assert.ok(item.hypothesis.sourceSignals.every(x=>x.url));
});
