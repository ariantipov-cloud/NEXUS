import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createOpportunityEngine} from './opportunity-engine.mjs';

const now=Date.parse('2026-12-05T12:00:00Z');
const make=(id,provider,days,title,domains,extra={})=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),url:'https://'+provider+'.test/'+id,title,summary:title,domains,...extra});
const interview={participants:8,repeatedProblem:true,problemStatement:'Buyers repeatedly report a costly multilingual support workflow'};
const prototype={status:'deployed',name:'Multilingual support API',verified:true};
const positiveSet=(prefix,domains=['tourism','software'],options={})=>[
 make(prefix+'-buyer','buyer-'+prefix,2,'Small hotels need affordable multilingual guest support tourism demand',domains,{demandSignals:['unmet_need','cost_pressure'],customerInterview:interview,entities:['multilingual guest support'],...options.buyer}),
 make(prefix+'-solution','vendor-'+prefix,1,'Working translation API software automates multilingual guest support',domains,{supplySignals:['technology','capability'],workingPrototype:prototype,entities:['multilingual guest support'],...options.solution}),
 make(prefix+'-market','market-'+prefix,3,'Demand for multilingual guest support is growing among small hotels',domains,{entities:['multilingual guest support'],...options.market})
];
const fixtures=[
 {id:'real-gap-cross-domain',expected:true,signals:positiveSet('cross',['tourism','software'])},
 {id:'coincidental-domains',expected:false,signals:[
  make('museum','local',2,'Museum restoration begins',['culture']),
  make('airline','aviation',1,'Airline changes baggage policy',['aviation'])
 ]},
 {id:'single-source-unstructured',expected:false,signals:[
  make('one','feed',1,'AI technology trends in several sectors',['software'])
 ]},
 {id:'same-domain-unmet-need-and-capability',expected:true,signals:positiveSet('same',['healthcare'])},
 {id:'syndicated-publisher-aliases',expected:false,signals:[
  make('syndicated-need','edition-a',2,'Small clinics need lower cost patient scheduling',['healthcare'],{publisherFamily:'one-media-group',demandSignals:['unmet_need'],customerInterview:interview,entities:['patient scheduling']}),
  make('syndicated-supply','edition-b',1,'Working clinic scheduling software is deployed',['healthcare'],{publisherFamily:'one-media-group',supplySignals:['technology'],workingPrototype:prototype,entities:['patient scheduling']}),
  make('syndicated-copy','edition-c',3,'Demand for clinic scheduling grows',['healthcare'],{publisherFamily:'one-media-group',entities:['patient scheduling']})
 ]},
 {id:'stale-observations',expected:false,signals:positiveSet('stale',['tourism','software']).map(x=>({...x,publishedAt:new Date(now-210*86400000).toISOString()}))},
 {id:'contradiction-heavy-evidence',expected:false,signals:[
  ...positiveSet('contradiction',['tourism','software']),
  make('negative-a','buyer-negative',1,'No demand for multilingual guest support; customers rejected the service',['tourism'],{evidencePolarity:'contradicting',entities:['multilingual guest support']}),
  make('negative-b','market-negative',1,'Hotels report that the multilingual support solution is not needed',['tourism'],{evidencePolarity:'contradicting',entities:['multilingual guest support']})
 ]},
 {id:'russian-language-signals',expected:true,signals:[
  make('ru-need','ru-buyer',2,'Небольшим отелям нужна доступная поддержка гостей на разных языках',['tourism'],{demandSignals:['unmet_need'],customerInterview:interview,entities:['поддержка гостей']}),
  make('ru-supply','ru-vendor',1,'Рабочий API автоматизирует поддержку гостей на разных языках',['software'],{supplySignals:['technology','capability'],workingPrototype:prototype,entities:['поддержка гостей']}),
  make('ru-market','ru-market',3,'Спрос на многоязычную поддержку отелей растёт',['tourism'],{entities:['поддержка гостей']})
 ]},
 {id:'paid-pilot-commercial-proof',expected:true,expectedActionable:true,signals:positiveSet('paid',['tourism','software'],{
  buyer:{paidPilot:{confirmed:true,amount:500,status:'paid'},willingnessToPay:'Buyer is willing to pay $500 monthly'}
 })},
 {id:'negated-commercial-commitment',expected:true,expectedActionable:false,signals:[
  make('no-pay-need','buyer-no-pay',2,'Hotels need multilingual guest support',['tourism'],{demandSignals:['unmet_need'],customerInterview:interview,entities:['multilingual guest support']}),
  make('no-pay-supply','vendor-no-pay',1,'Working multilingual support API is deployed',['software'],{supplySignals:['technology'],workingPrototype:prototype,entities:['multilingual guest support']}),
  make('no-pay-proof','buyer-no-pay-proof',1,'Customers are not willing to pay for multilingual support',['tourism'],{willingnessToPay:'No willingness to pay; no budget approved',entities:['multilingual guest support']})
 ]}
];
const started=performance.now();
let tp=0,fp=0,tn=0,fn=0,actionableTp=0,actionableFp=0,actionableTn=0,actionableFn=0;
const diagnostics=[];
for(const fixture of fixtures){
 const result=await createOpportunityEngine().discover({signals:fixture.signals,profile:{privacy:{allowProfileLearning:false}},now,limit:20});
 const best=result.items[0]??null;
 for(const item of result.items){
  assert.ok(Array.isArray(item.evidence)&&item.evidence.length>0,fixture.id+': candidate evidence missing');
  assert.ok(item.thesis?.oneLine,fixture.id+': commercial thesis missing');
  assert.ok(item.evidenceAssessment,fixture.id+': evidence assessment missing');
  assert.ok(item.rankBreakdown,fixture.id+': ranking breakdown missing');
  assert.ok(Array.isArray(item.explanations)&&item.explanations.length>0,fixture.id+': explanation trail missing');
 }
 const predicted=result.items.some(x=>x.validated===true);
 const actionable=result.items.some(x=>x.actionable===true);
 const expectedActionable=fixture.expectedActionable===true;
 if(predicted&&fixture.expected)tp++;else if(predicted&&!fixture.expected)fp++;else if(!predicted&&!fixture.expected)tn++;else fn++;
 if(actionable&&expectedActionable)actionableTp++;else if(actionable&&!expectedActionable)actionableFp++;else if(!actionable&&!expectedActionable)actionableTn++;else actionableFn++;
 diagnostics.push({scenario:fixture.id,expectedValidated:fixture.expected,predictedValidated:predicted,expectedActionable,predictedActionable:actionable,bestStatus:best?.status??'none',score:best?.score??null,confidence:best?.confidence??null,risk:best?.risk??null,signalCount:fixture.signals.length,independentSources:best?.evidenceAssessment?.supportingSourceCount??0,directDemandSources:best?.dimensions?.directDemandSourceCount??0,directFeasibilitySources:best?.dimensions?.directFeasibilitySourceCount??0,commercialProofSources:best?.dimensions?.commercialProofSourceCount??0});
}
const noise=Array.from({length:60},(_,i)=>make('noise-'+i,'noise-'+i,1,'General technology update without a buyer or deployed solution',['technology']));
const runtimeStarted=performance.now();
await createOpportunityEngine().discover({signals:noise,profile:{privacy:{allowProfileLearning:false}},now,limit:10});
const runtimeMs=Number((performance.now()-runtimeStarted).toFixed(2));
const precision=tp+fp?tp/(tp+fp):1,recall=tp+fn?tp/(tp+fn):1;
const actionablePrecision=actionableTp+actionableFp?actionableTp/(actionableTp+actionableFp):1,actionableRecall=actionableTp+actionableFn?actionableTp/(actionableTp+actionableFn):1;
const report={benchmark:'nexus-opportunity-synthetic-regression-v2',type:'synthetic-fixtures-not-live-market-validation',fixtures:fixtures.length,validation:{tp,fp,tn,fn,precision,recall},actionability:{tp:actionableTp,fp:actionableFp,tn:actionableTn,fn:actionableFn,precision:actionablePrecision,recall:actionableRecall},runtime:{signals:noise.length,elapsedMs:runtimeMs,totalElapsedMs:Number((performance.now()-started).toFixed(2))},diagnostics};
console.log(JSON.stringify(report,null,2));
assert.equal(fp,0,'unexpected false-positive validated opportunity');
assert.equal(fn,0,'missed expected validated opportunity');
assert.equal(actionableFp,0,'unexpected false-positive actionable opportunity');
assert.equal(actionableFn,0,'missed expected actionable opportunity');
assert.ok(runtimeMs<5000,'60-signal synthetic evaluation exceeded 5 seconds');
