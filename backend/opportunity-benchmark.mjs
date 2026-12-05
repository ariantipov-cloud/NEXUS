/**
 * Adversarial opportunity-engine evaluation. Deterministic fixture data is used
 * for CI regression; this is not live-market validation or production accuracy.
 */
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createOpportunityEngine} from './opportunity-engine.mjs';

const now=Date.parse('2026-12-06T12:00:00Z');
const signal=(id,publisher,days,title,domains,extra={})=>({
 id,publisherDomain:publisher,publishedAt:new Date(now-days*86400000).toISOString(),
 url:'https://'+publisher+'/'+id,title,summary:title,domains,...extra
});
const scenarios=[
 {id:'two-source-demand-capability',expected:true,signals:[
  signal('need-a','hotel-forum.example',2,'Small hotels need affordable multilingual guest support automation',['tourism'],{demandSignals:['unmet_need','cost_pressure'],entities:['guest support']}),
  signal('cap-a','developer-news.example',1,'Translation API enables multilingual guest support automation',['software'],{supplySignals:['technology','capability'],entities:['guest support']})
 ]},
 {id:'three-domain-intersection',expected:true,signals:[
  signal('need-b','hotel-operators.example',8,'Independent hotels report expensive manual guest messaging',['tourism'],{demandSignals:['unmet_need'],entities:['guest messaging']}),
  signal('cap-b','api-research.example',5,'Translation workflow API automates multilingual customer support',['software'],{supplySignals:['technology'],entities:['guest messaging']}),
  signal('market-b','clinic-network.example',2,'Clinics need affordable multilingual patient communication',['healthcare'],{demandSignals:['unmet_need'],entities:['guest messaging']})
 ]},
 {id:'same-domain-demand-supply',expected:true,signals:[
  signal('need-c','clinic-forum.example',3,'Small clinics need lower cost patient scheduling',['healthcare'],{demandSignals:['unmet_need','cost_pressure']}),
  signal('tool-c','clinic-vendor.example',1,'Clinic scheduling software automates patient appointments',['healthcare'],{supplySignals:['technology','capability']})
 ]},
 {id:'unrelated-coincidental-domains',expected:false,signals:[
  signal('museum','museum-news.example',2,'Museum restoration project begins',['culture']),
  signal('airline','aviation-wire.example',1,'Airline changes baggage policy',['aviation']),
  signal('coast','weather-wire.example',0,'Coastal weather station opens',['climate'])
 ]},
 {id:'single-source-unstructured-burst',expected:false,signals:[
  signal('one-a','single-feed.example',3,'AI technology trends across several sectors',['software']),
  signal('one-b','single-feed.example',2,'AI technology trends receive another update',['software']),
  signal('one-c','single-feed.example',1,'AI technology trends discussed again',['software'])
 ]},
 {id:'syndicated-publisher-aliases',expected:false,signals:[
  signal('synd-a','original-wire.example',3,'Small hotels need multilingual guest support automation',['tourism'],{demandSignals:['unmet_need']}),
  {...signal('synd-b','aggregator-one.example',2,'Small hotels need multilingual guest support automation',['tourism'],{demandSignals:['unmet_need']}),publisherDomain:'original-wire.example',canonicalUrl:'https://original-wire.example/story'},
  {...signal('synd-c','aggregator-two.example',1,'Small hotels need multilingual guest support automation',['tourism'],{demandSignals:['unmet_need']}),publisherDomain:'original-wire.example',sourceDomain:'original-wire.example'}
 ]},
 {id:'stale-observations',expected:false,signals:[
  signal('stale-a','hotel-stale.example',130,'Hotels need multilingual guest support automation',['tourism'],{demandSignals:['unmet_need']}),
  signal('stale-b','api-stale.example',125,'Translation API automates multilingual guest support',['software'],{supplySignals:['technology']}),
  signal('stale-c','clinic-stale.example',120,'Clinics need multilingual patient support',['healthcare'],{demandSignals:['unmet_need']})
 ]},
 {id:'contradiction-heavy',expected:false,signals:[
  signal('contra-a','buyer-a.example',3,'Hotels need affordable multilingual guest support',['tourism'],{demandSignals:['unmet_need'],entities:['guest support']}),
  signal('contra-b','vendor-b.example',2,'Translation API enables multilingual guest support',['software'],{supplySignals:['technology'],entities:['guest support']}),
  signal('contra-c','review-c.example',1,'Product failed and was discontinued; no demand for guest support',['tourism'],{evidencePolarity:'contradicting',entities:['guest support']}),
  signal('contra-d','analyst-d.example',0,'The service was unprofitable and closed after poor adoption',['healthcare'],{evidencePolarity:'contradicting',entities:['guest support']})
 ]},
 {id:'russian-demand-capability',expected:true,signals:[
  signal('ru-a','ru-hotels.example',3,'Малым отелям нужен недорогой сервис автоматизации поддержки гостей',['tourism'],{demandSignals:['unmet_need'],entities:['поддержка гостей']}),
  signal('ru-b','ru-dev.example',2,'Новый API автоматизирует многоязычное общение с клиентами',['software'],{supplySignals:['technology'],entities:['поддержка гостей']}),
  signal('ru-c','ru-travel.example',1,'Отели сообщают о росте спроса на автоматизацию обслуживания',['tourism'],{demandSignals:['unmet_need'],entities:['поддержка гостей']})
 ]},
 {id:'paid-pilot-commercial-proof',expected:true,signals:[
  signal('paid-a','buyer-pilot.example',3,'Hotel operator signs a paid pilot for multilingual support',['tourism'],{demandSignals:['unmet_need'],paidPilot:true,customerInterview:true,pricing:'USD 500/month',buyer:'hotel operators',entities:['guest support']}),
  signal('paid-b','vendor-pilot.example',2,'Working translation API deployed for hotel guest support',['software'],{supplySignals:['technology'],workingPrototype:true,entities:['guest support']}),
  signal('paid-c','industry-pilot.example',1,'Two hotel groups report repeat usage of multilingual guest support',['hospitality'],{repeatUsage:true,activeUsers:25,entities:['guest support']})
 ]}
];

let tp=0,fp=0,tn=0,fn=0;
const results=[];
for(const scenario of scenarios){
 const output=await createOpportunityEngine().discover({signals:scenario.signals,profile:{privacy:{allowProfileLearning:true}},now,limit:30});
 const eligible=output.items.filter(x=>['validated','actionable','developing'].includes(x.status));
 const predicted=eligible.length>0;
 if(predicted&&scenario.expected)tp++;else if(predicted&&!scenario.expected)fp++;else if(!predicted&&!scenario.expected)tn++;else fn++;
 const best=eligible[0]??output.items[0]??null;
 if(best){
  assert.ok(best.evidence?.length>0,scenario.id+': candidate must preserve source evidence');
  assert.ok(best.thesis?.oneLine,scenario.id+': candidate must expose a commercial thesis');
  assert.ok(best.evidenceAssessment,scenario.id+': candidate must expose evidence assessment');
  assert.ok(best.rankBreakdown,scenario.id+': candidate must expose ranking explanation');
  assert.ok(best.explanations.some(x=>x.code==='evidence_coverage'),scenario.id+': evidence explanation missing');
  assert.ok(best.explanations.some(x=>x.code==='commercial_thesis'),scenario.id+': commercial thesis explanation missing');
 }
 results.push({id:scenario.id,expected:scenario.expected,predicted,eligibleCount:eligible.length,topStatus:best?.status??null,rankScore:best?.rankScore??null,rankTier:best?.rankTier??null,sourceCount:best?.evidenceAssessment?.independentSourceCount??0,contradictions:best?.evidenceAssessment?.contradictingSourceCount??0});
}
const precision=tp+fp?tp/(tp+fp):1,recall=tp+fn?tp/(tp+fn):1,accuracy=(tp+tn)/scenarios.length;
const started=performance.now();
const load=Array.from({length:60},(_,i)=>signal('load-'+i,'publisher-'+i+'.example',i%14,'Unrelated technical update '+i,['domain-'+(i%8)]));
await createOpportunityEngine().discover({signals:load,now,limit:10});
const runtimeMs=Number((performance.now()-started).toFixed(2));
const report={benchmark:'nexus-opportunity-scenario-evaluation-v1',type:'deterministic-adversarial-fixtures-not-live-market-accuracy',fixtures:scenarios.length,tp,fp,tn,fn,precision,recall,accuracy,loadSignals:load.length,loadRuntimeMs:runtimeMs,results};
console.log(JSON.stringify(report,null,2));
assert.equal(fp,0,'unexpected validated opportunity false positive');
assert.equal(fn,0,'missed expected opportunity fixture');
assert.ok(runtimeMs<5000,'60-signal evaluation exceeded 5 seconds');
