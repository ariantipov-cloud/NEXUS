import test from 'node:test';
import assert from 'node:assert/strict';
import {formulateOpportunityThesis} from './opportunity-thesis.mjs';

const now=Date.parse('2026-12-06T12:00:00Z');
const signals=[
 {id:'n1',publisherDomain:'hotels.example',publishedAt:new Date(now-3*86400000).toISOString(),title:'Small hotels need affordable multilingual guest support',problem:'Manual guest support is expensive',buyer:'small hotel operators',endUser:'front desk teams',demandSignals:['unmet_need'],domains:['tourism']},
 {id:'n2',publisherDomain:'dev.example',publishedAt:new Date(now-2*86400000).toISOString(),title:'Translation API automates multilingual support',solution:'Translation API for guest messaging',supplySignals:['technology'],domains:['software']},
 {id:'n3',publisherDomain:'clinic.example',publishedAt:new Date(now-86400000).toISOString(),title:'Clinics seek multilingual patient communication',domains:['healthcare'],pricing:'$49 per month',competitors:['Legacy translation vendor']}
];
test('formulates buyer, problem, solution, timing, commercial evidence and validation tests',()=>{
 const thesis=formulateOpportunityThesis({signalIds:['n1','n2','n3'],domains:['tourism','software','healthcare'],problem:'Manual guest support is expensive',solution:'Translation API for guest messaging',demandTypes:['unmet_need'],supplyTypes:['technology']},signals,{now});
 assert.match(thesis.oneLine,/small hotel operators/);
 assert.equal(thesis.buyer.basis,'explicit_source_field');
 assert.equal(thesis.problem.basis,'explicit_or_extracted_signal');
 assert.equal(thesis.solution.basis,'explicit_or_extracted_signal');
 assert.equal(thesis.whyNow.basis,'observation_recency');
 assert.deepEqual(thesis.commercialModel.competitors,['Legacy translation vendor']);
 assert.deepEqual(thesis.commercialModel.pricingEvidence,['$49 per month']);
 assert.equal(thesis.validationExperiments.length,3);
 assert.ok(thesis.evidence.supporting.length===3);
 assert.ok(thesis.guardrails.length>=3);
});
test('does not invent a buyer, pricing or a solution when the signals do not support them',()=>{
 const thesis=formulateOpportunityThesis({signalIds:['x'],domains:['aviation']},[{id:'x',provider:'feed',title:'Airport terminal renovation begins'}],{now,language:'ru'});
 assert.match(thesis.buyer.value,/aviation/);
 assert.equal(thesis.buyer.basis,'domain_level_inference');
 assert.equal(thesis.solution.value,null);
 assert.equal(thesis.commercialModel.revenueModel.basis,'commercial_hypothesis_not_observed');
 assert.ok(thesis.missingEvidence.includes('willingness to pay and price evidence'));
 assert.equal(thesis.confidenceLabel,'early_hypothesis');
});
test('keeps contradictory evidence visible rather than hiding it',()=>{
 const thesis=formulateOpportunityThesis({signalIds:['x','y'],domains:['software']},[
  {id:'x',publisherDomain:'a.example',title:'Teams need automation'},
  {id:'y',publisherDomain:'b.example',title:'The automation product failed and was discontinued'}
 ],{now});
 assert.equal(thesis.evidence.contradicting.length,1);
});

test('does not inflate thesis confidence with syndicated domains from one publisher family',()=>{
 const body='A detailed report describes the same market observation, the same product capabilities, and the same customer demand across multiple regional editions. '.repeat(3);
 const rows=['a','b','c'].map((id,index)=>({id,publisherFamily:'same-publisher-network',publisherDomain:'edition-'+index+'.example',title:'A syndicated report on customer demand and product adoption',body,problem:'Repeated customer demand',solution:'A deployable capability',demandSignals:['unmet_need'],supplySignals:['technology']}));
 const thesis=formulateOpportunityThesis({signalIds:['a','b','c'],domains:['software','services']},rows,{now});
 assert.equal(thesis.evidence.independentPublisherCount,1);
 assert.equal(thesis.evidence.independentSourceCount,1);
 assert.equal(thesis.evidence.supportingPublisherCount,1);
});

test('early Russian opportunity hypotheses avoid synthetic English capability boilerplate',()=>{
 const thesis=formulateOpportunityThesis({signalIds:['a','b'],domains:['sports','photography','tourism'],demandTypes:['unmet_need'],supplyTypes:['technology']},[
  {id:'a',publisherDomain:'a.example',title:'Растёт интерес к спортивной фотографии',summary:'Командам нужны доступные решения для съёмки соревнований'},
  {id:'b',publisherDomain:'b.example',title:'Новые инструменты автоматизируют обработку фотографий',summary:'Технология помогает спортивным фотографам'}
 ],{now});
 assert.match(thesis.oneLine,/Гипотеза на стыке/);
 assert.doesNotMatch(thesis.oneLine,/Combine available capabilities|Evidence indicates demand signals/);
 assert.match(thesis.oneLine,/Нужны подтверждения/);
 assert.match(thesis.buyer.value,/Организации в сфере/);
 assert.match(thesis.problem.value,/Наблюдаются признаки спроса/);
 assert.match(thesis.solution.value,/Доступные возможности/);
 assert.doesNotMatch([thesis.buyer.value,thesis.problem.value,thesis.solution.value].join(' '),/Organizations operating|Evidence indicates|Combine available capabilities/);
});
test('uses the user language instead of inheriting English from source material',()=>{
 const thesis=formulateOpportunityThesis({signalIds:['en-a','en-b'],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology']},[
  {id:'en-a',publisherDomain:'buyer.example',title:'Small hotels report growing demand for multilingual guest support',summary:'Hotel teams need affordable automation for guest communication.'},
  {id:'en-b',publisherDomain:'vendor.example',title:'Translation API automates multilingual customer support',summary:'A software capability for tourism operators.'}
 ],{now,language:'ru'});
 assert.equal(thesis.language,'ru');
 assert.match(thesis.oneLine,/Гипотеза на стыке/);
 assert.match(thesis.buyer.value,/Организации в смежных отраслях/);
 assert.match(thesis.problem.value,/Наблюдаются признаки спроса/);
 assert.match(thesis.solution.value,/Доступные возможности/);
 assert.match(thesis.whyNow.claim,/Нет надёжных временных меток/);
 assert.match(thesis.validationExperiments[0].method,/Провести/);
 assert.doesNotMatch([thesis.oneLine,thesis.buyer.value,thesis.problem.value,thesis.solution.value].join(' '),/Organizations operating|Evidence indicates|Combine available capabilities/);
});

test('explicit English user language overrides Cyrillic source language',()=>{
 const thesis=formulateOpportunityThesis({signalIds:['ru-a','ru-b'],domains:['tourism','software'],demandTypes:['unmet_need'],supplyTypes:['technology']},[
  {id:'ru-a',publisherDomain:'buyer.example',title:'Отели сообщают о росте спроса на поддержку гостей'},
  {id:'ru-b',publisherDomain:'vendor.example',title:'Новая технология автоматизирует обслуживание клиентов'}
 ],{now,language:'en'});
 assert.equal(thesis.language,'en');
 assert.match(thesis.oneLine,/Hypothesis across/);
 assert.match(thesis.buyer.value,/Organizations operating in/);
 assert.match(thesis.problem.value,/Evidence indicates demand signals/);
 assert.match(thesis.solution.value,/Combine available capabilities/);
});
