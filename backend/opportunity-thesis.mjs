import {assessOpportunityEvidence} from './opportunity-evidence-assessment.mjs';
const unique=values=>[...new Set((values??[]).filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()))];
const text=value=>typeof value==='string'?value.trim():'';
const first=values=>values.map(text).find(Boolean)??null;
const clamp=n=>Math.max(0,Math.min(1,Number.isFinite(Number(n))?Number(n):0));
const sourceOf=row=>{try{const raw=row.publisherDomain??row.sourceDomain??row.url??row.canonicalUrl;if(raw)return new URL(String(raw).includes('://')?raw:'https://'+raw).hostname.replace(/^www\./,'').toLowerCase();}catch{}return text(row.provider??row.source)||'unknown';};
const evidenceRef=row=>({signalId:String(row.id),title:text(row.title)||null,source:sourceOf(row),url:text(row.url??row.canonicalUrl)||null,publishedAt:row.publishedAt??row.published_at??null});
const fieldValues=(rows,keys)=>unique(rows.flatMap(row=>keys.flatMap(key=>Array.isArray(row[key])?row[key].map(x=>typeof x==='string'?x:x?.name??x?.label??''):[row[key]])));
function compact(values,max=4){return unique(values).slice(0,max);}
const isRussian=(rows,language=null)=>language?/^ru(?:-|$)/i.test(String(language)):rows.some(row=>/[А-Яа-яЁё]/u.test([row.title,row.summary,row.body].join(' ')));
const RU_TAXONOMY={
 sports:'спорта',photography:'фотографии',tourism:'туризма',software:'разработки ПО',healthcare:'здравоохранения',
 aviation:'авиации',finance:'финансов',education:'образования',retail:'розничной торговли',technology:'технологий',
 unmet_need:'неудовлетворённая потребность',demand:'спрос',automation:'автоматизация',services:'услуги'
};
function localizedTerms(values,russian){
 const items=compact(values??[],4);
 return russian?items.map(value=>RU_TAXONOMY[value]??String(value).replaceAll('_',' ')):items;
}
function inferBuyer(candidate,rows,language){
 const explicit=first([candidate.targetAudience,...fieldValues(rows,['buyer','customer','customerSegment','customerSegments','targetAudience','audience','userSegment'])]);
 if(explicit)return {value:explicit,basis:'explicit_source_field'};
 const industries=compact(candidate.domains??[],3);
 if(industries.length)return {value:(isRussian(rows,language)?'Организации в смежных отраслях: ':'Organizations operating in ')+localizedTerms(industries,isRussian(rows,language)).join(', '),basis:'domain_level_inference'};
 return {value:null,basis:'not_established'};
}
function inferProblem(candidate,rows,language){
 const candidateProblem=candidate.problem&&candidate.demandTypes?.length&&candidate.problem===(candidate.demandTypes??[]).join(', ')?null:candidate.problem;
 const explicit=first([...fieldValues(rows,['problem','painPoint','unmetNeed','need','challenge']),candidateProblem]);
 if(explicit)return {value:explicit,basis:candidate.demandTypes?.length&&explicit===(candidate.demandTypes??[]).join(', ')?'demand_type_inference':'explicit_or_extracted_signal'};
 const demand=compact(candidate.demandTypes??[],4);
 return demand.length?{value:(isRussian(rows,language)?'Наблюдаются признаки спроса: ':'Evidence indicates demand signals: ')+localizedTerms(demand,isRussian(rows,language)).join(', '),basis:'demand_type_inference'}:{value:null,basis:'not_established'};
}
function inferSolution(candidate,rows,language){
 const candidateSolution=candidate.solution&&candidate.supplyTypes?.length&&candidate.solution===(candidate.supplyTypes??[]).join(', ')?null:candidate.solution;
 const explicit=first([...fieldValues(rows,['solution','capability','product','technology','offering']),candidateSolution]);
 if(explicit)return {value:explicit,basis:candidate.supplyTypes?.length&&explicit===(candidate.supplyTypes??[]).join(', ')?'capability_type_inference':'explicit_or_extracted_signal'};
 const supply=compact(candidate.supplyTypes??[],4);
 return supply.length?{value:(isRussian(rows,language)?'Доступные возможности: ':'Combine available capabilities: ')+localizedTerms(supply,isRussian(rows,language)).join(', '),basis:'capability_type_inference'}:{value:null,basis:'not_established'};
}
function timingAssessment(candidate,rows,now,language){
 const dates=rows.map(row=>{const raw=row.publishedAt??row.published_at??row.observedAt;const n=typeof raw==='number'?(raw<1e12?raw*1000:raw):Date.parse(raw??'');return Number.isFinite(n)?n:null;}).filter(x=>x!==null);
 const russian=isRussian(rows,language);
 if(!dates.length)return {claim:russian?'Нет надёжных временных меток публикации; время неизвестно.':'No reliable publication timestamps; timing is unknown.',basis:'missing_timestamps',newestAt:null,spanDays:null};
 const newest=Math.max(...dates),oldest=Math.min(...dates),ageDays=Math.max(0,(now-newest)/86400000),spanDays=(newest-oldest)/86400000;
 const forecast=rows.map(x=>x.temporal?.forecast).find(Boolean);
 const motifs=compact((candidate.weakSignal?.motifs??[]).map(x=>typeof x==='string'?x:x.term),5);
 let claim=russian?(ageDays<=14?'Недавние наблюдения указывают, что сигнал остаётся активным.':ageDays<=45?'Есть недавние подтверждения сигнала, но ускорение пока не установлено.':'Наблюдения недостаточно свежие для вывода о срочности.'):(ageDays<=14?'Recent observations indicate the pattern is active.':ageDays<=45?'The pattern has recent supporting observations, but acceleration is not established.':'The observations are not recent enough to support a strong urgency claim.');
 if(forecast?.horizonDays)claim+=russian?' Отдельная временная модель оценивает горизонт значимости в '+forecast.horizonDays+' дней.':' A separate temporal model estimates a '+forecast.horizonDays+'-day significance horizon.';
 if(motifs.length)claim+=(russian?' Повторяющиеся мотивы: ':' Repeated motifs: ')+motifs.join(', ')+'.';
 return {claim,basis:forecast?'timestamps_and_temporal_forecast':'observation_recency',newestAt:new Date(newest).toISOString(),spanDays:Number(spanDays.toFixed(2)),ageDays:Number(ageDays.toFixed(1))};
}

/**
 * Turns a validated candidate into an explicit, falsifiable opportunity thesis.
 * Every material statement carries a basis label; unknown commercial facts stay unknown.
 */
export function formulateOpportunityThesis(candidate,signals=[],{now=Date.now(),language=null}={}){
 const byId=new Map(signals.map(row=>[String(row.id),row]));
 const rows=unique((candidate.signalIds??[]).map(String)).map(id=>byId.get(id)).filter(Boolean);
 const russian=isRussian(rows,language),buyer=inferBuyer(candidate,rows,language),problem=inferProblem(candidate,rows,language),solution=inferSolution(candidate,rows,language);
 const pricing=fieldValues(rows,['pricing','price','willingnessToPay','revenue','contractValue','budget']);
 const competitor=fieldValues(rows,['competitors','existingSolutions','alternatives']);
 const geography=fieldValues(rows,['geography','region','country','marketLocation']);
 const channels=fieldValues(rows,['distributionChannel','salesChannel','channel']);
 const user=first(fieldValues(rows,['endUser','user','operator','beneficiary']));
 const timing=timingAssessment(candidate,rows,now,language);
 const hasNeed=!!problem.value&&problem.basis!=='demand_type_inference',hasOffer=!!solution.value&&solution.basis!=='capability_type_inference',hasBuyer=!!buyer.value&&buyer.basis==='explicit_source_field';
 const valueMechanism=russian?(hasNeed&&hasOffer?'Проверить, уменьшает ли указанная возможность подтверждённую проблему конкретного покупателя.':hasNeed?'Найти реализуемое решение для подтверждённой проблемы.':hasOffer?'Найти покупателя с доказанной и затратной потребностью в этой возможности.':'Сначала установить конкретную проблему и реализуемое решение, не называя это коммерческой возможностью.'):(hasNeed&&hasOffer?'Test whether the identified capability reduces the observed problem for the identified buyer.':hasNeed?'Find a deliverable that addresses the observed problem.':hasOffer?'Find a buyer with a demonstrated, costly need for the available capability.':'Establish a specific problem and a deliverable before treating this as a commercial opportunity.');
 const revenueModel=pricing.length?{candidates:compact(pricing,5),basis:'source_evidence'}:{candidates:hasBuyer&&hasOffer?['subscription','usage-based pricing','service or implementation fee']:[],basis:'commercial_hypothesis_not_observed'};
 const counterEvidence=rows.filter(row=>/(failed|shut down|closed|cancelled|no demand|unprofitable|discontinued|опроверг|закрыл|закрыт|отмен|не востреб|убыт|провал|нет спроса)/iu.test([row.title,row.summary,row.body].join(' '))).map(evidenceRef);
 const evidence=rows.map(evidenceRef);
 const evidenceAssessment=assessOpportunityEvidence(candidate,signals);
 const independentPublisherCount=evidenceAssessment.supportingSourceCount,totalIndependentSourceCount=evidenceAssessment.independentSourceCount;
 const confidence=clamp(.3*(hasNeed?1:0)+.2*(hasOffer?1:0)+.15*(hasBuyer?1:0)+.2*clamp(independentPublisherCount/3)+.15*clamp(evidence.length/3)-.15*clamp(counterEvidence.length/Math.max(1,evidence.length)));
 const validationExperiments=russian?[
  {id:'problem_interviews',question:'Испытывают ли целевые покупатели эту проблему достаточно часто, чтобы решать её?',method:'Провести 8–12 интервью с покупателями; запросить недавние примеры, текущий обходной путь, частоту и стоимость проблемы.',successMetric:'Не менее 5 независимых покупателей описывают одну повторяющуюся проблему и используемый обходной путь.',evidenceNeeded:['интервью покупателей','примеры рабочих процессов','базовая оценка затрат или времени']},
  {id:'solution_pilot',question:'Решает ли предлагаемая возможность проблему в реальном процессе?',method:'Провести узкий пилот с 2–3 организациями и измеримым показателем до/после.',successMetric:'Участники завершают целевой процесс с измеримым улучшением и повторным использованием.',evidenceNeeded:['завершение пилота','показатель до/после','повторное использование']},
  {id:'willingness_to_pay',question:'Готов ли владелец бюджета платить за улучшение?',method:'Предложить квалифицированным покупателям пилот с указанной ценой или письмо о намерениях.',successMetric:'Не менее 2 квалифицированных покупателей принимают платный пилот или дают достоверное обязательство по закупке.',evidenceNeeded:['установленный владелец бюджета','реакция на цену','платный пилот или письмо о намерениях']}
 ]:[
  {id:'problem_interviews',question:'Do target buyers experience this problem frequently enough to prioritize it?',method:'Interview 8–12 target buyers; ask for recent examples, current workaround, frequency and cost.',successMetric:'At least 5 independent buyers describe the same recurring problem and a current workaround.',evidenceNeeded:['buyer interviews','workflow examples','cost or time baseline']},
  {id:'solution_pilot',question:'Can the proposed capability solve the problem in a real workflow?',method:'Run a narrow pilot with 2–3 target organizations using a measurable before/after baseline.',successMetric:'Pilot users complete the target workflow with measurable improvement and repeat usage.',evidenceNeeded:['pilot completion','before/after metric','repeat usage']},
  {id:'willingness_to_pay',question:'Will a budget owner pay for the improvement?',method:'Offer a priced pilot or letter of intent to qualified buyers.',successMetric:'At least 2 qualified buyers accept a paid pilot or provide a credible procurement commitment.',evidenceNeeded:['named budget owner','price response','paid pilot or LOI']}
 ];
 const missing=[];
 if(!hasBuyer)missing.push('specific buyer and budget owner');
 if(!hasNeed)missing.push('verified customer problem');
 if(!hasOffer)missing.push('deliverable capability or solution');
 if(!pricing.length)missing.push('willingness to pay and price evidence');
 if(!competitor.length)missing.push('competitor and substitute analysis');
 if(!geography.length)missing.push('initial target geography');
 return {
  version:'opportunity-thesis-v1',language:russian?'ru':'en',
  oneLine:hasNeed&&hasOffer&&hasBuyer
   ? (isRussian(rows,language)
      ? 'Проверить, может ли '+solution.value+' решить проблему «'+problem.value+'» для '+buyer.value+'.'
      : 'Test whether '+solution.value+' can solve '+problem.value+' for '+buyer.value+'.')
   : (isRussian(rows,language)
      ? 'Гипотеза на стыке '+localizedTerms(candidate.domains??[],true).slice(0,3).join(' × ')+'. Нужны подтверждения конкретной проблемы, решения и покупателя.'
      : 'Hypothesis across '+compact(candidate.domains??[],3).join(' × ')+'. A specific problem, solution and buyer still need evidence.'),
  buyer:{...buyer,endUser:user,geography:compact(geography,5)},
  problem,solution,valueMechanism,
  whyNow:timing,
  commercialModel:{revenueModel,distributionChannels:compact(channels,5),competitors:compact(competitor,8),pricingEvidence:compact(pricing,8),basis:pricing.length?'partly_observed':'unvalidated'},
  evidence:{supporting:evidence,contradicting:counterEvidence,independentPublisherCount,independentSourceCount:totalIndependentSourceCount,supportingPublisherCount:evidenceAssessment.supportingSourceCount,contradictingPublisherCount:evidenceAssessment.contradictingSourceCount},
  confidence:Number(confidence.toFixed(3)),
  confidenceLabel:confidence>=.75?'well_supported_components':confidence>=.45?'partially_supported':'early_hypothesis',
  missingEvidence:missing,
  validationExperiments,
  guardrails:russian?['Это проверяемая коммерческая гипотеза, а не доказательство соответствия продукта рынку.','Выручка, размер рынка, прибыльность и готовность платить не выводятся из просмотров или количества публикаций.','Факты из источников отделяются от отраслевых предположений и непроверенных коммерческих гипотез.']:['This is a testable commercial hypothesis, not proof of product-market fit.','Revenue, market size, profitability, and willingness to pay are not inferred from attention or publication volume.','A source-derived statement is distinguished from a domain-level inference or an unvalidated commercial hypothesis.']
 };
}
