import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOpportunityDNA,compareOpportunityDNA,findSimilarOpportunityDNA} from './opportunity-dna.mjs';
import {buildCausalHypotheses,summarizeCausalNetwork} from './causal-hypothesis-engine.mjs';
import {evaluateOpportunityLifecycle} from './opportunity-lifecycle.mjs';
import {mutateOpportunities} from './opportunity-mutation.mjs';
const now=Date.parse('2026-12-06T00:00:00Z');
const signal=(id,provider,days,title,domains,extra={})=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString(),title,summary:title,domains,...extra});
test('Opportunity DNA detects structural analogies across different sectors',()=>{
 const a={id:'a',kind:'market_gap',subtype:'automation_gap',domains:['tourism'],demandTypes:['multilingual_support'],supplyTypes:['workflow_automation'],hypothesis:{problem:'hotels need multilingual support',potentialSolution:'automated workflow',motifs:['guest support','translation']},confidence:.8};
 const b={id:'b',kind:'market_gap',subtype:'automation_gap',domains:['healthcare'],demandTypes:['multilingual_support'],supplyTypes:['workflow_automation'],hypothesis:{problem:'clinics need multilingual support',potentialSolution:'automated workflow',motifs:['guest support','translation']},confidence:.7};
 const relation=compareOpportunityDNA(buildOpportunityDNA(a),buildOpportunityDNA(b));
 assert.ok(relation.score>.3);assert.equal(relation.crossDomain,true);assert.ok(findSimilarOpportunityDNA([a,b]).length);
});
test('causal hypotheses preserve temporal order and explicitly disclaim proof',()=>{
 const rows=[signal('a','source-a',5,'A new regulation changes import requirements',['trade']),signal('b','source-b',2,'Import costs rise after new regulation changes requirements',['trade'])];
 const edges=buildCausalHypotheses(rows);
 assert.ok(edges.length);assert.equal(edges[0].fromId,'a');assert.equal(edges[0].toId,'b');assert.equal(summarizeCausalNetwork(edges).causalityProven,false);
});
test('lifecycle distinguishes emergence, maturity, decline and revival',()=>{
 const rows=[1,2,3,4,5,6].map((d,i)=>signal('s'+i,'p'+i,d,'Same opportunity signal',['software']));
 const emerging=evaluateOpportunityLifecycle({signalIds:rows.map(x=>x.id)},{signals:rows,now});
 assert.ok(['emerging','accelerating','maturing'].includes(emerging.state));
 const old=rows.map(x=>({...x,publishedAt:new Date(now-60*86400000).toISOString()}));
 assert.equal(evaluateOpportunityLifecycle({signalIds:old.map(x=>x.id)},{signals:old,now}).state,'dormant');
 assert.equal(evaluateOpportunityLifecycle({signalIds:rows.map(x=>x.id)},{signals:rows,now,previousState:'dormant'}).state,'revived');
});
test('mutation combines two qualified parent opportunities without claiming validation',()=>{
 const rows=[signal('a','a',1,'Hotels need multilingual guest support',['tourism'],{demandSignals:['unmet_need']}),signal('b','b',2,'Clinics need multilingual patient support',['healthcare'],{demandSignals:['unmet_need']}),signal('c','c',3,'Workflow automation enables multilingual support',['software'],{supplySignals:['technology']}),signal('d','d',4,'Translation API reduces support costs',['software'],{supplySignals:['technology']})];
 const parents=[{id:'p1',fingerprint:'f1',kind:'market_gap',subtype:'automation_gap',domains:['tourism'],signalIds:['a','c'],score:.7,confidence:.7,status:'validated',dimensions:{demand:.7,feasibility:.6},demandTypes:['multilingual_support'],supplyTypes:['automation'],hypothesis:{problem:'multilingual support',potentialSolution:'workflow automation',motifs:['guest support','translation']}},{id:'p2',fingerprint:'f2',kind:'market_gap',subtype:'automation_gap',domains:['healthcare'],signalIds:['b','d'],score:.68,confidence:.69,status:'validated',dimensions:{demand:.65,feasibility:.62},demandTypes:['multilingual_support'],supplyTypes:['automation'],hypothesis:{problem:'multilingual support',potentialSolution:'workflow automation',motifs:['guest support','translation']}}];
 const out=mutateOpportunities(parents,{signals:rows,now});
 assert.ok(out.length);assert.equal(out[0].status,'emerging');assert.equal(out[0].kind,'opportunity_mutation');assert.equal(out[0].validated,false);assert.equal(out[0].parents.length,2);
});

test('mutation engine rejects unrelated opportunities without a transferable mechanism',()=>{
 const rows=[signal('x','x',1,'Museum conservation project expands',['culture']),signal('y','y',2,'Aircraft engine maintenance costs rise',['aviation']),signal('z','z',3,'New marine weather sensor launches',['climate'])];
 const parents=[{id:'culture',kind:'research',subtype:'conservation',domains:['culture'],signalIds:['x'],score:.7,confidence:.8,status:'validated',dimensions:{demand:.7,feasibility:.2},hypothesis:{problem:'museum artifact restoration',potentialSolution:'archival conservation'}},{id:'aviation',kind:'market_gap',subtype:'maintenance',domains:['aviation'],signalIds:['y'],score:.7,confidence:.8,status:'validated',dimensions:{demand:.2,feasibility:.7},hypothesis:{problem:'aircraft engine maintenance',potentialSolution:'engine diagnostics'}}];
 assert.equal(mutateOpportunities(parents,{signals:rows,now}).length,0);
});
