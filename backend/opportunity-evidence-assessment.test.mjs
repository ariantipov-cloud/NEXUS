import test from 'node:test';
import assert from 'node:assert/strict';
import {assessOpportunityEvidence} from './opportunity-evidence-assessment.mjs';
import {validateOpportunity} from './opportunity-validation.mjs';

test('separates direct demand, capability, neutral and contradictory evidence',()=>{
 const rows=[
  {id:'a',publisherDomain:'buyer.example',title:'Paid pilot signed by a customer',paidPilot:true,customerInterview:true},
  {id:'b',publisherDomain:'vendor.example',title:'Working prototype deployed',workingPrototype:true},
  {id:'c',publisherDomain:'analyst.example',title:'Market overview published'},
  {id:'d',publisherDomain:'review.example',title:'Product failed and was discontinued'}
 ];
 const result=assessOpportunityEvidence({signalIds:rows.map(x=>x.id)},rows);
 assert.equal(result.supporting.length,2);
 assert.equal(result.neutral.length,1);
 assert.equal(result.contradicting.length,1);
 assert.equal(result.demand.proofCount,1);
 assert.equal(result.feasibility.proofCount,2);
 assert.ok(result.barriers.length===0);
 assert.ok(result.contradictionScore>0);
});

test('explicit evidence polarity overrides generic text and barriers remain visible',()=>{
 const rows=[
  {id:'a',publisherDomain:'one.example',title:'Strong market growth',evidencePolarity:'contradicting',barriers:['Regulatory approval required']},
  {id:'b',publisherDomain:'two.example',title:'No demand reported',evidencePolarity:'supporting',paidPilot:true}
 ];
 const result=assessOpportunityEvidence({signalIds:['a','b']},rows);
 assert.equal(result.supporting.length,1);
 assert.equal(result.contradicting.length,1);
 assert.equal(result.contradicting[0].strength,.95);
 assert.ok(result.barriers.includes('Regulatory approval required'));
});

test('publisher aliases do not inflate independent evidence counts',()=>{
 const rows=[
  {id:'a',publisherDomain:'publisher.example',provider:'aggregator-a',title:'Customer demand is rising'},
  {id:'b',url:'https://www.publisher.example/reposted',provider:'aggregator-b',title:'Customers need the product'}
 ];
 const result=assessOpportunityEvidence({signalIds:['a','b']},rows);
 assert.equal(result.independentSourceCount,1);
 assert.equal(result.supportingSourceCount,1);
});


test('publisher groups collapse multiple domains into one independent source family',()=>{
 const rows=[
  {id:'a',publisherDomain:'daily.example',publisherFamily:'global-media-network',title:'Demand for the service is rising',body:'A detailed publisher article about demand, customers, adoption, pricing, revenue, deployment, market growth and commercial activity across several regions.',paidPilot:true},
  {id:'b',publisherDomain:'regional.example',publisherFamily:'global-media-network',title:'Customers need the service',body:'A separate detailed publisher article about customer needs, product adoption, commercial demand, pricing, investment, deployment, revenue and business growth.',customerInterview:true},
  {id:'c',publisherDomain:'buyer.example',publisherFamily:'independent-buyer',title:'A customer signed a paid pilot',paidPilot:true}
 ];
 const result=assessOpportunityEvidence({signalIds:rows.map(x=>x.id)},rows);
 assert.equal(result.sourceDomainCount,3);
 assert.equal(result.independentSourceCount,2);
 assert.equal(result.supportingSourceCount,2);
 assert.equal(result.supportingDomainCount,3);
});

test('identical syndicated article copies do not count as independent corroboration',()=>{
 const article='A detailed report describes the same commercial launch, customer demand, deployment results, pricing, and market adoption across several regions. The report includes identical analysis and a long matching body of text. It repeats the same detailed account of customer demand, regional deployment, pricing and commercial adoption without adding new reporting.';
 const rows=[
  {id:'a',publisherDomain:'publisher-a.example',title:'A report on a commercial launch',body:article,paidPilot:true},
  {id:'b',publisherDomain:'publisher-b.example',title:'A detailed report about a commercial launch',body:article,paidPilot:true}
 ];
 const result=assessOpportunityEvidence({signalIds:['a','b']},rows);
 assert.equal(result.sourceDomainCount,2);
 assert.equal(result.independentSourceCount,1);
 assert.equal(result.supportingSourceCount,1);
});


test('cross-domain mirrors from one publisher family cannot validate an opportunity',()=>{
 const rows=[
  {id:'a',publisherDomain:'daily.example',publisherFamily:'same-media-group',title:'Customers are paying for this solution',paidPilot:true,demandSignals:['unmet_need'],domains:['tourism']},
  {id:'b',publisherDomain:'regional.example',publisherFamily:'same-media-group',title:'A prototype is available for deployment',workingPrototype:true,supplySignals:['technology'],domains:['software']}
 ];
 const candidate={kind:'market_gap',subtype:'multi_source_intersection',signalIds:['a','b'],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology'],hasDemand:true,hasSupply:true,structured:true,compatibility:.95,evidence:[]};
 const result=validateOpportunity(candidate,{signals:rows,now:Date.parse('2026-12-06T12:00:00Z')});
 assert.equal(result.evidenceAssessment.sourceDomainCount,2);
 assert.equal(result.evidenceAssessment.supportingSourceCount,1);
 assert.equal(result.dimensions.independentSourceCount,1);
 assert.notEqual(result.status,'actionable');
 assert.equal(result.validated,false);
});


test('upstream syndication metadata consolidates domains even without matching text',()=>{
 const rows=[
  {id:'a',publisherDomain:'wire-a.example',originalPublisher:'origin.example',title:'Demand for industrial cooling grows',paidPilot:true},
  {id:'b',publisherDomain:'wire-b.example',syndicationSource:'origin.example',title:'Customers sign contracts for cooling systems',paidPilot:true},
  {id:'c',publisherDomain:'buyer.example',title:'Buyer confirms a paid deployment',paidPilot:true}
 ];
 const result=assessOpportunityEvidence({signalIds:rows.map(x=>x.id)},rows);
 assert.equal(result.sourceDomainCount,3);
 assert.equal(result.independentSourceCount,2);
 assert.equal(result.supportingSourceCount,2);
});

test('commercial text requires a real commitment phrase, not arbitrary wording',()=>{
 const positive=[{id:'a',publisherDomain:'buyer.example',title:'Buyer is willing to pay for deployment',willingnessToPay:'Buyer is willing to pay $500 monthly'}];
 const negative=[{id:'b',publisherDomain:'buyer.example',title:'Buyer is not willing to pay',willingnessToPay:'No willingness to pay; no budget approved'}];
 const a=assessOpportunityEvidence({signalIds:['a']},positive);
 const b=assessOpportunityEvidence({signalIds:['b']},negative);
 assert.equal(a.commercial.sourceCount,1);
 assert.equal(b.commercial.sourceCount,0);
});

test('unconfirmed commercial amounts do not count as paid commitments',()=>{
 const rows=[
  {id:'amount-only',publisherDomain:'buyer-a.example',title:'A customer discusses a possible pilot',paidPilot:{amount:500}},
  {id:'pending',publisherDomain:'buyer-b.example',title:'A pilot is pending approval',paidPilot:{amount:900,status:'pending'}},
  {id:'explicit-false',publisherDomain:'buyer-c.example',title:'A pilot proposal is not approved',paidPilot:{amount:1200,confirmed:false,status:'proposed'}},
  {id:'paid',publisherDomain:'buyer-d.example',title:'A customer paid for a pilot',paidPilot:{amount:500,status:'paid'}}
 ];
 const assessments=rows.map(row=>assessOpportunityEvidence({signalIds:[row.id]},[row]));
 assert.equal(assessments[0].commercial.sourceCount,0);
 assert.equal(assessments[1].commercial.sourceCount,0);
 assert.equal(assessments[2].commercial.sourceCount,0);
 assert.equal(assessments[3].commercial.sourceCount,1);
});
test('explicitly confirmed commitment requires supporting details',()=>{
 const noDetails={id:'confirmed-empty',publisherDomain:'buyer-a.example',title:'A buyer is considering a pilot',paidPilot:{confirmed:true}};
 const withDetails={id:'confirmed-detail',publisherDomain:'buyer-b.example',title:'A buyer confirmed a paid pilot',paidPilot:{confirmed:true,amount:250}};
 assert.equal(assessOpportunityEvidence({signalIds:[noDetails.id]},[noDetails]).commercial.sourceCount,0);
 assert.equal(assessOpportunityEvidence({signalIds:[withDetails.id]},[withDetails]).commercial.sourceCount,1);
});


test('validated opportunity snapshots retain supporting, contradictory and context evidence roles',()=>{
 const rows=[
  {id:'support',publisherDomain:'buyer.example',title:'Customers signed paid pilots',paidPilot:true},
  {id:'against',publisherDomain:'review.example',title:'The product failed and was discontinued'},
  {id:'context',publisherDomain:'analyst.example',title:'A neutral market overview'}
 ];
 const candidate={kind:'market_gap',subtype:'multi_source_intersection',signalIds:rows.map(x=>x.id),domains:['software'],demandTypes:['unmet_need'],supplyTypes:['technology'],hasDemand:true,hasSupply:true,structured:true,compatibility:.8,evidence:[]};
 const result=validateOpportunity(candidate,{signals:rows,now:Date.parse('2026-12-06T12:00:00Z')});
 const byId=Object.fromEntries(result.evidence.map(x=>[x.id,x]));
 assert.equal(byId.support.evidenceRole,'supporting');
 assert.equal(byId.against.evidenceRole,'contradicting');
 assert.equal(byId.context.evidenceRole,'context');
 assert.ok(byId.against.evidenceConfidence>0);
});
