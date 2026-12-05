import assert from 'node:assert/strict';
import {createOpportunityEngine} from './opportunity-engine.mjs';
const now=Date.parse('2026-12-05T12:00:00Z');
const make=(id,provider,days,title,domains,extra={})=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),url:'https://'+provider+'.test/'+id,title,summary:title,domains,...extra});
const fixtures=[
 {id:'real-gap-cross-domain',expected:true,signals:[
  make('need','forum',2,'Small hotels need affordable multilingual customer support tourism demand', ['tourism'],{demandSignals:['unmet_need','cost_pressure']}),
  make('capability','devnews',1,'New translation API enables low-cost multilingual support software technology',['software'],{supplySignals:['technology','capability']})
 ]},
 {id:'coincidental-domains',expected:false,signals:[
  make('museum','local',2,'Museum restoration begins',['culture']),
  make('airline','aviation',1,'Airline changes baggage policy',['aviation'])
 ]},
 {id:'single-source-unstructured',expected:false,signals:[
  make('one','feed',1,'AI technology trends in several sectors',['software']),
 ]},
 {id:'same-domain-unmet-need-and-capability',expected:true,signals:[
  make('need2','users',2,'Small clinics need lower cost patient scheduling',['healthcare'],{demandSignals:['unmet_need','cost_pressure']}),
  make('tool2','vendor',1,'Clinic scheduling software automation tool',['healthcare'],{supplySignals:['technology','capability']})
 ]}
];
let tp=0,fp=0,tn=0,fn=0;
for(const f of fixtures){const result=await createOpportunityEngine().discover({signals:f.signals,profile:{privacy:{allowProfileLearning:true}},now});const predicted=result.items.some(x=>x.status==='validated'||x.status==='actionable');if(predicted&&f.expected)tp++;else if(predicted&&!f.expected)fp++;else if(!predicted&&!f.expected)tn++;else fn++;}
const precision=tp+fp?tp/(tp+fp):1,recall=tp+fn?tp/(tp+fn):1;
const report={benchmark:'nexus-opportunity-synthetic-regression-v1',type:'synthetic-fixtures-not-live-market-validation',fixtures:fixtures.length,tp,fp,tn,fn,precision,recall};
console.log(JSON.stringify(report,null,2));
assert.equal(fp,0,'unexpected false positive opportunity');
assert.equal(fn,0,'missed expected opportunity fixture');
