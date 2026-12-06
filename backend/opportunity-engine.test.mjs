import test from 'node:test';
import assert from 'node:assert/strict';
import {detectOpportunityGaps,extractOpportunitySignals} from './opportunity-gap-detector.mjs';
import {generateOpportunityCandidates} from './opportunity-candidate-generator.mjs';
import {discoverCrossDomainBridges} from './cross-domain-discovery.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';
import {validateOpportunity,learnOpportunityPreferences,scoreOpportunityWithLearning} from './opportunity-validation.mjs';
const now=Date.parse('2026-12-05T12:00:00Z');
const signal=(id,provider,days,fields)=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),url:'https://'+provider+'.test/'+id,...fields});
const demand=signal('demand-1','customer-forum',2,{title:'Small travel agencies need affordable multilingual customer support',summary:'Manual repetitive work and expensive customer support create a clear problem.',domains:['tourism'],demandSignals:['unmet_need','cost_pressure'],customerInterview:{participants:8,repeatedProblem:true}});
const supply=signal('supply-1','developer-news',1,{title:'New AI translation API for customer service automation',summary:'A low-cost API enables multilingual automated customer support.',domains:['software'],supplySignals:['technology','capability'],workingPrototype:{name:'Multilingual support API',status:'deployed'}});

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
 assert.ok(candidates.some(x=>x.candidateVariants?.includes('cross_domain:cross_domain_bridge')));
 assert.ok(candidates.some(x=>x.candidateVariants?.includes('supply_demand_match:demand_to_capability')));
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
 const ruNeed={id:'ru-need',provider:'forum',title:'Малому бизнесу нужен недорогой сервис, не хватает автоматизации',demandSignals:['unmet_need']};
 const ruSupply={id:'ru-supply',provider:'dev',title:'Новая платформа позволяет автоматизировать обработку заявок',supplySignals:['technology','capability']};
 const candidates=generateOpportunityCandidates({signals:[ruNeed,ruSupply]});
 assert.ok(candidates.some(x=>x.kind==='market_gap'));
});
test('unsupported or empty evidence does not become an actionable opportunity',async()=>{
 const out=await createOpportunityEngine().discover({signals:[signal('a','one',3,{title:'Museum restoration begins',domains:['culture']}),signal('b','two',2,{title:'Airline changes baggage policy',domains:['aviation']})],now});
 assert.equal(out.items.length,0);
});

test('integration gaps and competitive pressure are explicitly evaluated',()=>{
 const need={id:'integration-need',provider:'operators',title:'Teams complain that their systems are not integrated and incompatible',demandSignals:['integration_barrier'],domains:['software']};
 const tool={id:'integration-tool',provider:'vendor',title:'Unified workflow platform and API for business automation',supplySignals:['technology','capability'],domains:['software'],existingSolutions:['Legacy suite']};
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
  {id:'ru-b',provider:'developer-news',url:'https://dev.test/b',publishedAt:new Date(base-2*86400000).toISOString(),title:'Новый API позволяет автоматизировать поддержку отелей',summary:'Платформа упрощает работу с гостями на разных языках',domains:['tourism','software']},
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

test('candidate generator promotes a three-source cross-domain intersection',()=>{
 const base=Date.parse('2026-12-06T12:00:00Z');
 const signals=[
  {id:'intersection-need',publisherDomain:'hotel-forum.example',publishedAt:new Date(base-8*86400000).toISOString(),title:'Small hotels need affordable multilingual guest support automation',domains:['tourism'],demandSignals:['unmet_need'],entities:['guest support']},
  {id:'intersection-tech',publisherDomain:'developer-news.example',publishedAt:new Date(base-5*86400000).toISOString(),title:'A translation API enables multilingual support automation for service teams',domains:['software'],supplySignals:['technology'],entities:['guest support']},
  {id:'intersection-market',publisherDomain:'clinic-wire.example',publishedAt:new Date(base-2*86400000).toISOString(),title:'Clinics report rising demand for automated multilingual patient communication',domains:['healthcare'],demandSignals:['unmet_need'],entities:['guest support']}
 ];
 const candidates=generateOpportunityCandidates({signals});
 const item=candidates.find(x=>x.candidateVariants?.includes('cross_domain:multi_source_intersection'));
 assert.ok(item);
 assert.equal(item.signalIds.length,3);
 assert.equal(item.hasDemand,true);
 assert.equal(item.hasSupply,true);
 assert.ok(item.weakSignal.motifs.length>0);
});

test('opportunity engine validates a multi-source cross-domain intersection through the standard pipeline',async()=>{
 const base=Date.parse('2026-12-06T12:00:00Z');
 const signals=[
  {id:'engine-need',customerInterview:{participants:6,repeatedProblem:true},publisherDomain:'hotel-forum.example',publishedAt:new Date(base-8*86400000).toISOString(),title:'Small hotels need affordable multilingual guest support automation',domains:['tourism'],demandSignals:['unmet_need'],entities:['guest support']},
  {id:'engine-tech',workingPrototype:{name:'Translation API',status:'deployed'},publisherDomain:'developer-news.example',publishedAt:new Date(base-5*86400000).toISOString(),title:'A translation API enables multilingual support automation for service teams',domains:['software'],supplySignals:['technology'],entities:['guest support']},
  {id:'engine-market',customerInterview:{participants:5,repeatedProblem:true},publisherDomain:'clinic-wire.example',publishedAt:new Date(base-2*86400000).toISOString(),title:'Clinics report rising demand for automated multilingual patient communication',domains:['healthcare'],demandSignals:['unmet_need'],entities:['guest support']}
 ];
 const result=await createOpportunityEngine().discover({signals,now:base});
 const item=result.items.find(x=>x.candidateVariants?.includes('cross_domain:multi_source_intersection'));
 assert.ok(item);
 assert.equal(item.kind,'market_gap');
 assert.ok(item.candidateVariants.includes('cross_domain:multi_source_intersection'));
 assert.ok(item.validated);
 assert.ok(item.hypothesis.statement);
 assert.equal(result.diagnostics.crossDomainIntersections,1);
});

test('opportunity engine attaches a grounded commercial thesis and exposes missing evidence',async()=>{
 const base=Date.parse('2026-12-06T12:00:00Z');
 const signals=[
  {id:'thesis-need',publisherDomain:'hotel-forum.example',publishedAt:new Date(base-8*86400000).toISOString(),title:'Small hotels need affordable multilingual guest support automation',problem:'Manual guest support is expensive',buyer:'small hotel operators',domains:['tourism'],demandSignals:['unmet_need'],entities:['guest support']},
  {id:'thesis-tech',publisherDomain:'developer-news.example',publishedAt:new Date(base-5*86400000).toISOString(),title:'A translation API enables multilingual support automation for service teams',solution:'Translation API for guest messaging',domains:['software'],supplySignals:['technology'],entities:['guest support']},
  {id:'thesis-market',publisherDomain:'clinic-wire.example',publishedAt:new Date(base-2*86400000).toISOString(),title:'Clinics report rising demand for automated multilingual patient communication',domains:['healthcare'],demandSignals:['unmet_need'],entities:['guest support']}
 ];
 const result=await createOpportunityEngine().discover({signals,now:base});
 const item=result.items.find(x=>x.candidateVariants?.includes('cross_domain:multi_source_intersection'));
 assert.ok(item);
 assert.ok(item.thesis.oneLine.includes('small hotel operators'));
 assert.equal(item.thesis.buyer.basis,'explicit_source_field');
 assert.equal(item.thesis.solution.value,'Translation API for guest messaging');
 assert.equal(item.thesis.evidence.independentPublisherCount,3);
 assert.ok(item.thesis.validationExperiments.length>=3);
 assert.ok(item.hypothesis.commercialThesis);
 assert.ok(item.explanations.some(x=>x.code==='commercial_thesis'));
 assert.ok(item.dimensions.commercialThesisConfidence>0);
});

test('validation requires independent supporting evidence and exposes contradictory sources',()=>{
 const rows=[
  {id:'support-a',publisherDomain:'buyer-a.example',title:'Paid pilot signed by a customer',paidPilot:true,customerInterview:true},
  {id:'support-b',publisherDomain:'vendor-b.example',title:'Working prototype deployed',workingPrototype:true},
  {id:'contra-c',publisherDomain:'review-c.example',title:'Product failed and was discontinued',evidencePolarity:'contradicting'},
  {id:'contra-d',publisherDomain:'analyst-d.example',title:'The product has no demand and was discontinued',evidencePolarity:'contradicting'}
 ];
 const candidate={kind:'cross_domain',subtype:'multi_source_intersection',signalIds:rows.map(x=>x.id),domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],hasDemand:true,hasSupply:true,structured:true,compatibility:.9,evidence:[]};
 const result=validateOpportunity(candidate,{signals:rows,now});
 assert.equal(result.evidenceAssessment.supportingSourceCount,2);
 assert.equal(result.evidenceAssessment.contradictingSourceCount,2);
 assert.equal(result.evidenceAssessment.demand.proofCount,1);
 assert.equal(result.evidenceAssessment.feasibility.proofCount,2);
 assert.equal(result.evidenceAssessment.contradicting[0].id,'contra-c');
 assert.ok(result.dimensions.barrierCount>=0);
 assert.ok(result.risk>0);
 assert.equal(result.validated,false,'contradiction-heavy evidence must invalidate the opportunity');
 assert.equal(result.status,'invalidated');
});
test('one supporting publisher plus neutral mentions cannot be validated as corroborated',()=>{
 const rows=[
  {id:'only-support',publisherDomain:'source-a.example',title:'Paid pilot signed by a customer',paidPilot:true},
  {id:'neutral-1',publisherDomain:'source-b.example',title:'Industry overview published'},
  {id:'neutral-2',publisherDomain:'source-c.example',title:'Annual report released'}
 ];
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:rows.map(x=>x.id),domains:['software'],demandTypes:['unmet_need'],supplyTypes:['technology'],hasDemand:true,hasSupply:true,structured:true,compatibility:.9,evidence:[]};
 const result=validateOpportunity(candidate,{signals:rows,now});
 assert.equal(result.evidenceAssessment.supportingSourceCount,1);
 assert.equal(result.validated,false);
});

test('opportunity engine exposes commercial ranking tiers and score breakdown',async()=>{
 const out=await createOpportunityEngine().discover({signals:[demand,supply],now});
 assert.ok(out.items.length);
 assert.ok(out.items.every(x=>Number.isFinite(x.rankScore)&&x.rankScore>=0&&x.rankScore<=1));
 assert.ok(out.items.every(x=>['priority','investigate','watch'].includes(x.rankTier)));
 assert.ok(out.items.every(x=>x.rankBreakdown.popularityMetricsUsed===false));
 assert.equal(out.diagnostics.rankTiers.priority+out.diagnostics.rankTiers.investigate+out.diagnostics.rankTiers.watch,out.diagnostics.opportunities);
 assert.equal(out.diagnostics.topRankScore,out.items[0].rankScore);
});

test('opportunity feedback learns dimension preferences and applies them to matching candidates',()=>{
 const opportunity={kind:'cross_domain',subtype:'multi_source_intersection',domains:['tourism','software'],score:.6,dimensions:{demand:.8,evidence:.8,feasibility:.4,timing:.4,crossDomain:.8},thesis:{buyer:{value:'hotel operators'}}};
 const positive=learnOpportunityPreferences([{type:'useful',features:['reason:evidence','reason:demand']}]);
 const negative=learnOpportunityPreferences([{type:'not_relevant',features:['reason:evidence','reason:demand']}]);
 const high=scoreOpportunityWithLearning(opportunity,positive),low=scoreOpportunityWithLearning(opportunity,negative);
 assert.ok(high.score>opportunity.score);
 assert.ok(low.score<opportunity.score);
 assert.ok(high.learning.matchedFeatures.includes('reason:evidence'));
 assert.ok(high.learning.adjustment>0);
});

test('two independent explicit contradictions invalidate a superficially promising opportunity',()=>{
 const rows=[
  {id:'support',publisherDomain:'buyer.example',title:'Hotels need multilingual guest support',demandSignals:['unmet_need']},
  {id:'contra-a',publisherDomain:'review-a.example',title:'Product failed',evidencePolarity:'contradicting'},
  {id:'contra-b',publisherDomain:'review-b.example',title:'Service was discontinued',evidencePolarity:'contradicting'}
 ];
 const candidate={kind:'cross_domain',subtype:'multi_source_intersection',signalIds:rows.map(x=>x.id),domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],hasDemand:true,hasSupply:true,structured:true,compatibility:.9,evidence:[]};
 const result=validateOpportunity(candidate,{signals:rows,now});
 assert.equal(result.evidenceAssessment.contradictionScore,.95);
 assert.equal(result.status,'invalidated');
 assert.equal(result.validated,false);
});

test('candidate generation carries semantically related contradictory evidence into validation',()=>{
 const rows=[
  {id:'ctx-need',publisherDomain:'hotel-buyer.example',title:'Hotels need affordable multilingual guest support',domains:['tourism'],demandSignals:['unmet_need'],entities:['guest support']},
  {id:'ctx-supply',publisherDomain:'api-vendor.example',title:'Translation API enables multilingual guest support',domains:['software'],supplySignals:['technology'],entities:['guest support']},
  {id:'ctx-negative-a',publisherDomain:'review-a.example',title:'Product failed and was discontinued for guest support',domains:['tourism'],evidencePolarity:'contradicting',entities:['guest support']},
  {id:'ctx-negative-b',publisherDomain:'review-b.example',title:'Service was unprofitable and closed after poor guest support adoption',domains:['healthcare'],evidencePolarity:'contradicting',entities:['guest support']}
 ];
 const candidate=generateOpportunityCandidates({signals:rows}).find(x=>x.kind==='market_gap');
 assert.ok(candidate);
 assert.ok(candidate.signalIds.includes('ctx-negative-a'));
 assert.ok(candidate.signalIds.includes('ctx-negative-b'));
 const result=validateOpportunity(candidate,{signals:rows,now});
 assert.equal(result.status,'invalidated');
 assert.equal(result.evidenceAssessment.contradictingSourceCount,2);
});

test('explicitly contradictory reports cannot be reclassified as fresh demand or supply',()=>{
 const negative={id:'negative-signal',title:'Product failed and there is no demand for the discontinued API',evidencePolarity:'contradicting',demandSignals:['unmet_need'],supplySignals:['technology']};
 const extracted=extractOpportunitySignals(negative);
 assert.equal(extracted.contradicting,true);
 assert.equal(extracted.demand.length,0);
 assert.equal(extracted.supply.length,0);
});

test('near-duplicate demand-supply and multi-domain candidates consolidate into one evidence group',()=>{
 const rows=[
  {id:'merge-need',publisherDomain:'hotel-operators.example',title:'Hotels need affordable multilingual guest support automation',domains:['tourism'],demandSignals:['unmet_need'],entities:['guest support']},
  {id:'merge-cap',publisherDomain:'api-research.example',title:'Translation API automates multilingual guest support',domains:['software'],supplySignals:['technology'],entities:['guest support']},
  {id:'merge-market',publisherDomain:'clinic-network.example',title:'Clinics need multilingual patient communication',domains:['healthcare'],demandSignals:['unmet_need'],entities:['guest support']}
 ];
 const candidates=generateOpportunityCandidates({signals:rows});
 assert.equal(candidates.length,1);
 assert.ok(candidates[0].candidateVariants.includes('cross_domain:multi_source_intersection'));
 assert.deepEqual(new Set(candidates[0].signalIds),new Set(rows.map(x=>x.id)));
 assert.equal(candidates[0].evidence.length,3);
});

test('keyword-only demand and supply signals never become validated or actionable',()=>{
 const weakDemand={...demand,customerInterview:undefined};
 const weakSupply={...supply,workingPrototype:undefined};
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:[weakDemand.id,weakSupply.id],domains:['tourism','software'],demandTypes:['unmet_need','cost_pressure'],supplyTypes:['technology','capability'],compatibility:.95,structured:true};
 const result=validateOpportunity(candidate,{signals:[weakDemand,weakSupply],now});
 assert.equal(result.dimensions.directDemandSourceCount,0);
 assert.equal(result.dimensions.directFeasibilitySourceCount,0);
 assert.equal(result.validated,false);
 assert.equal(result.actionable,false);
});
test('zero waitlist and purchase counts are not treated as positive demand evidence',()=>{
 const zeroDemand={...demand,customerInterview:undefined,waitlistCount:0,purchaseCount:0,paidPilot:false,signedContract:false};
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:[zeroDemand.id,supply.id],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],compatibility:.8,structured:true};
 const result=validateOpportunity(candidate,{signals:[zeroDemand,supply],now});
 assert.equal(result.dimensions.directDemandSourceCount,0);
 assert.equal(result.validated,false);
});
test('actionability requires a commercial commitment rather than an inferred pricing model',()=>{
 const unpricedSupply={...supply,pricing:undefined,willingnessToPay:undefined,revenue:undefined,paidPilot:undefined,signedContract:undefined,purchaseCount:undefined};
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:[demand.id,unpricedSupply.id],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],compatibility:.9,structured:true};
 const result=validateOpportunity(candidate,{signals:[demand,unpricedSupply],now});
 assert.equal(result.validated,true);
 assert.equal(result.actionable,false);
 assert.equal(result.dimensions.commercialProofSourceCount,0);
});

test('technology labels alone do not count as operational feasibility evidence',()=>{
 const unprovenSupply={...supply,workingPrototype:undefined,capability:'AI translation',technology:'LLM API',solution:'support automation'};
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:[demand.id,unprovenSupply.id],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],compatibility:.9,structured:true};
 const result=validateOpportunity(candidate,{signals:[demand,unprovenSupply],now});
 assert.equal(result.dimensions.directFeasibilitySourceCount,0);
 assert.equal(result.validated,false);
});
test('empty customer interview objects and zero counts do not qualify as direct demand',()=>{
 const emptyDemand={...demand,customerInterview:{participants:0,repeatedProblem:false},waitlistCount:0,purchaseCount:0};
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:[emptyDemand.id,supply.id],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],compatibility:.9,structured:true};
 const result=validateOpportunity(candidate,{signals:[emptyDemand,supply],now});
 assert.equal(result.dimensions.directDemandSourceCount,0);
 assert.equal(result.validated,false);
});

test('non-substantive evidence payloads cannot satisfy direct demand or feasibility gates',()=>{
 const weakDemand={id:'weak-interview',publisherDomain:'buyer-a.example',title:'Customers discuss a new tool',customerInterview:{notes:'Some people discussed an idea'}};
 const weakSupply={id:'planned-prototype',publisherDomain:'vendor-b.example',title:'Prototype is planned',workingPrototype:{name:'Future platform',status:'planned'}};
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:[weakDemand.id,weakSupply.id],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],compatibility:.9,structured:true};
 const result=validateOpportunity(candidate,{signals:[weakDemand,weakSupply],now});
 assert.equal(result.dimensions.directDemandSourceCount,0);
 assert.equal(result.dimensions.directFeasibilitySourceCount,0);
 assert.equal(result.validated,false);
});
test('substantive interview and deployed prototype evidence pass direct evidence gates',()=>{
 const buyer={id:'buyer-proof',publisherDomain:'buyer-a.example',title:'Operators report a repeated support problem',customerInterview:{participants:7,repeatedProblem:true}};
 const vendor={id:'vendor-proof',publisherDomain:'vendor-b.example',title:'A deployed prototype is operating',workingPrototype:{name:'Support platform',status:'deployed'}};
 const candidate={kind:'market_gap',subtype:'cost_gap',signalIds:[buyer.id,vendor.id],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],compatibility:.9,structured:true};
 const result=validateOpportunity(candidate,{signals:[buyer,vendor],now});
 assert.equal(result.dimensions.directDemandSourceCount,1);
 assert.equal(result.dimensions.directFeasibilitySourceCount,1);
 assert.ok(result.validated);
});

test('stale evidence cannot remain validated or actionable',()=>{
 const oldNow=Date.parse('2026-12-05T12:00:00Z');
 const staleAt=new Date(oldNow-210*86400000).toISOString();
 const signals=[
  {id:'stale-buyer',publisherDomain:'buyer-stale.example',publishedAt:staleAt,title:'Small hotels need multilingual guest support',domains:['tourism'],demandSignals:['unmet_need'],customerInterview:{participants:8,repeatedProblem:true,problemStatement:'Repeated costly guest support problem'},entities:['guest support']},
  {id:'stale-solution',publisherDomain:'vendor-stale.example',publishedAt:staleAt,title:'Translation API software enables multilingual guest support',domains:['software'],supplySignals:['technology'],workingPrototype:{status:'deployed',name:'Translation API',verified:true},entities:['guest support']},
  {id:'stale-market',publisherDomain:'market-stale.example',publishedAt:staleAt,title:'Demand for multilingual guest support is growing',domains:['tourism'],entities:['guest support']}
 ];
 const candidate={kind:'market_gap',subtype:'multi_source_intersection',signalIds:signals.map(x=>x.id),domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],hasDemand:true,hasSupply:true,structured:true,compatibility:.9,evidence:signals.map(x=>({id:x.id}))};
 const result=validateOpportunity(candidate,{signals,now:oldNow});
 assert.equal(result.status,'expired');
 assert.equal(result.validated,false);
 assert.equal(result.actionable,false);
});


test('opportunity engine uses persisted knowledge-graph evidence to connect semantically distinct demand and supply signals',async()=>{
 const buyer={id:'buyer-observation',provider:'hotel-operators',publisherDomain:'buyers.example',url:'https://buyers.example/problem',publishedAt:new Date(now-2*86400000).toISOString(),title:'Independent hotels struggle with costly multilingual guest communication',summary:'Operators report repeated manual translation work and unmet customer support needs.',domains:['tourism'],demandSignals:['unmet_need','manual_work'],needs:['multilingual guest support']};
 const capability={id:'capability-observation',provider:'software-lab',publisherDomain:'builders.example',url:'https://builders.example/api',publishedAt:new Date(now-1*86400000).toISOString(),title:'A low-cost neural language API launches for real-time service workflows',summary:'A deployed API provides automated language conversion for business applications.',domains:['software'],supplySignals:['technology','capability'],capabilities:['real-time language conversion']};
 const graph={
  entities:[
   {id:'buyer-entity',type:'organization',name:'Independent hotel operators',evidenceObservationIds:[buyer.id]},
   {id:'capability-entity',type:'technology',name:'Language conversion API',evidenceObservationIds:[capability.id]}
  ],
  relationships:[{id:'graph-edge',fromEntityId:'buyer-entity',toEntityId:'capability-entity',type:'addresses_need',confidence:.91,evidenceObservationIds:[buyer.id,capability.id]}]
 };
 const candidates=generateOpportunityCandidates({signals:[buyer,capability],knowledgeGraph:graph});
 assert.ok(candidates.some(x=>x.kind==='cross_domain'&&x.subtype==='knowledge_graph_bridge'&&x.graphConnections?.some(edge=>edge.id==='graph-edge')));
 const result=await createOpportunityEngine({minScore:0}).discover({signals:[buyer,capability],knowledgeGraph:graph,profile:{interests:['tourism','software']},now});
 assert.ok(result.diagnostics.candidateCount>0,'graph-backed cross-domain candidate reaches validation');
});


test('cross-cycle evidence combines historical buyer observations with a current capability signal',async()=>{
 const historicalBuyer={id:'cycle-1-buyer',provider:'hotel-operators',publisherDomain:'buyers-cycle.example',url:'https://buyers-cycle.example/problem',publishedAt:new Date(now-5*86400000).toISOString(),title:'Independent hotels report costly multilingual guest communication',summary:'Operators repeatedly translate guest requests manually and cannot afford existing support tools.',domains:['tourism'],demandSignals:['unmet_need','cost_pressure'],customerInterview:{participants:9,repeatedProblem:true,problemStatement:'Manual multilingual support is a repeated operating cost'}};
 const currentCapability={id:'cycle-2-capability',provider:'software-lab',publisherDomain:'builders-cycle.example',url:'https://builders-cycle.example/launch',publishedAt:new Date(now-1*86400000).toISOString(),title:'A deployed language API automates multilingual customer communication',summary:'A working production API converts guest messages for service teams.',domains:['software'],supplySignals:['technology','capability'],workingPrototype:{name:'Language API',status:'deployed',verified:true}};
 const graph={entities:[
  {id:'cycle-buyer',type:'organization',name:'Independent hotels',evidenceObservationIds:[historicalBuyer.id]},
  {id:'cycle-capability',type:'technology',name:'Language API',evidenceObservationIds:[currentCapability.id]}
 ],relationships:[{id:'cycle-bridge',fromEntityId:'cycle-buyer',toEntityId:'cycle-capability',type:'addresses_need',confidence:.94,evidenceObservationIds:[historicalBuyer.id,currentCapability.id]}]};
 const combined=[currentCapability,historicalBuyer];
 const candidates=generateOpportunityCandidates({signals:combined,knowledgeGraph:graph});
 const bridge=candidates.find(x=>x.kind==='cross_domain'&&x.subtype==='knowledge_graph_bridge');
 assert.ok(bridge,'a current signal must connect to evidence retained from an earlier cycle');
 assert.ok(bridge.signalIds.includes(historicalBuyer.id));
 assert.ok(bridge.signalIds.includes(currentCapability.id));
 const result=await createOpportunityEngine({minScore:0}).discover({signals:combined,knowledgeGraph:graph,now});
 assert.ok(result.items.some(x=>x.signalIds.includes(historicalBuyer.id)&&x.signalIds.includes(currentCapability.id)));
});

test('repeated identical discovery runs preserve opportunity fingerprints and IDs',async()=>{
 const engine=createOpportunityEngine({minScore:0});
 const input={signals:[demand,supply],profile:{interests:['tourism','software']},now,limit:20};
 const first=await engine.discover(input),second=await engine.discover(input);
 const identity=rows=>rows.items.map(x=>({fingerprint:x.fingerprint,id:x.id})).sort((a,b)=>a.fingerprint.localeCompare(b.fingerprint));
 assert.deepEqual(identity(second),identity(first));
 assert.equal(new Set(first.items.map(x=>x.fingerprint)).size,first.items.length,'one run must not emit duplicate opportunity fingerprints');
});
