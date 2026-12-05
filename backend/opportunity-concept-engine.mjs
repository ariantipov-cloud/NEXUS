import {extractOpportunitySignals} from './opportunity-gap-detector.mjs';

const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(Number(n))?Number(n):a));
const uniq=a=>[...new Set((a??[]).filter(Boolean))];
const clean=(v,max=240)=>String(v??'').replace(/\s+/g,' ').trim().slice(0,max);
const dateOf=row=>{const v=row.publishedAt??row.published_at??row.observedAt;const n=typeof v==='number'?(v<1e12?v*1000:v):Date.parse(v??'');return Number.isFinite(n)?n:null;};
const AUDIENCE={
 tourism:'hotels, travel operators, and guest-service teams',
 healthcare:'clinics and healthcare service providers',
 education:'schools, training providers, and learning teams',
 logistics:'logistics operators and delivery teams',
 finance:'financial service providers and payment teams',
 agriculture:'farms and agricultural operators',
 manufacturing:'manufacturers and industrial operations',
 energy:'energy operators and infrastructure providers',
 media:'media teams and independent creators',
 sports:'sports organizations and active-lifestyle providers',
 software:'software teams and digital service operators'
};
const PROBLEM_LABELS={unmet_need:'an unmet customer need',cost_pressure:'high operating costs',access_barrier:'limited access to a needed service',manual_work:'manual and repetitive work'};
function publisher(row){const raw=row.publisherDomain??row.sourceDomain??row.url??row.provenance?.url;if(raw){try{return new URL(String(raw).includes('://')?String(raw):'https://'+raw).hostname.toLowerCase().replace(/^www\./,'');}catch{}}return String(row.provider??row.source??'unknown').toLowerCase();}
function deliveryModel(rows){
 const text=rows.map(x=>[x.title,x.summary,x.description,x.body].join(' ')).join(' ').toLowerCase();
 if(/\bapi\b|sdk|endpoint/.test(text))return {type:'api_or_usage_based_software',label:'API or usage-based software',basis:'A software interface or API appears in the capability evidence'};
 if(/platform|dashboard|workflow|software|сервис|платформ/.test(text))return {type:'workflow_software',label:'workflow software or SaaS',basis:'A platform or workflow capability appears in the evidence'};
 if(/service|agency|provider|managed|услуг|агентств/.test(text))return {type:'managed_service',label:'managed service or specialist provider',basis:'A service-provider model appears in the evidence'};
 return {type:'pilot_delivery',label:'a narrow pilot or concierge service',basis:'The sources do not establish a scalable delivery format'};
}
function audienceFor(demandRows,candidate){
 const explicit=demandRows.map(x=>x.targetAudience??x.audience??x.customerSegments).find(Boolean)??candidate.targetAudience;
 if(explicit)return {label:clean(Array.isArray(explicit)?explicit.join(', '):explicit),basis:'explicit audience metadata',confidence:.82,evidenceSignalIds:demandRows.filter(x=>x.targetAudience||x.audience||x.customerSegments).map(x=>x.id)};
 const domains=uniq(demandRows.flatMap(x=>extractOpportunitySignals(x).domains));
 const label=domains.map(x=>AUDIENCE[x]).find(Boolean);
 return {label:label??'the audience represented by the demand-side sources',basis:'inferred from demand-side domains; requires validation',confidence:.42,evidenceSignalIds:demandRows.map(x=>x.id)};
}

/**
 * Converts a validated candidate into an evidence-traceable product/business
 * hypothesis. It deliberately does not invent market size, pricing, or proof.
 */
export function buildOpportunityConcept(candidate={},signals=[],{now=Date.now()}={}){
 const byId=new Map(signals.map(x=>[String(x.id),x])),rows=uniq(candidate.signalIds??[]).map(id=>byId.get(String(id))).filter(Boolean);
 const demandRows=rows.filter(x=>extractOpportunitySignals(x).demand.length),supplyRows=rows.filter(x=>extractOpportunitySignals(x).supply.length);
 if(!demandRows.length&&!candidate.hasDemand)return null;
 if(!supplyRows.length&&!candidate.hasSupply)return null;
 const demandIds=demandRows.map(x=>String(x.id)),supplyIds=supplyRows.map(x=>String(x.id));
 const demandTypes=uniq(candidate.demandTypes??demandRows.flatMap(x=>extractOpportunitySignals(x).demand.map(y=>y.type)));
 const supplyTypes=uniq(candidate.supplyTypes??supplyRows.flatMap(x=>extractOpportunitySignals(x).supply.map(y=>y.type)));
 const problem=uniq(demandTypes.map(x=>PROBLEM_LABELS[x]??x.replaceAll('_',' ')));
 const problemLabel=problem.join(', ')||'a recurring problem reported by the demand-side sources';
 const capabilityLabels=supplyRows.map(x=>clean(x.title??x.summary??x.description)).filter(Boolean).slice(0,3);
 const capability=capabilityLabels.join('; ')||supplyTypes.join(', ')||'a capability described in the supply-side evidence';
 const audience=audienceFor(demandRows,candidate),delivery=deliveryModel(supplyRows);
 const explicitPricing=rows.filter(x=>x.pricing||x.price||x.revenue||x.willingnessToPay);
 const newestSupply=Math.max(0,...supplyRows.map(dateOf).filter(x=>x!==null));
 const newestDemand=Math.max(0,...demandRows.map(dateOf).filter(x=>x!==null));
 const recentCapability=newestSupply>0&&now-newestSupply<=30*86400000;
 const recentDemand=newestDemand>0&&now-newestDemand<=30*86400000;
 const whyNow=recentCapability&&recentDemand
  ?'Both a relevant capability and demand evidence have been reported recently; the timing signal is promising but not causal proof.'
  :recentCapability
   ?'A potentially relevant capability has appeared recently; demand timing still needs confirmation.'
   :recentDemand
    ?'Demand evidence is recent; the availability and maturity of a suitable capability need confirmation.'
    :'The available evidence does not establish a strong timing advantage yet.';
 const valueDrivers=uniq(demandTypes.map(x=>({cost_pressure:'reduce operating cost',manual_work:'reduce repetitive manual work',access_barrier:'improve access',unmet_need:'address an unmet customer need'}[x])).filter(Boolean));
 const productHypothesis='A '+delivery.label+' for '+audience.label+' that applies '+capability+' to address '+problemLabel+'.';
 const businessModel=explicitPricing.length
  ?{label:'pricing or revenue signals exist; validate the unit economics',status:'partial_evidence',evidenceSignalIds:explicitPricing.map(x=>String(x.id))}
  :{label:delivery.type==='api_or_usage_based_software'?'usage-based pricing is a testable hypothesis':'subscription or per-use pricing is a testable hypothesis',status:'unvalidated_hypothesis',evidenceSignalIds:[]};
 const sourceCount=uniq(rows.map(publisher)).length;
 const claims=[
  {claim:'problem',statement:problemLabel,signalIds:demandIds,confidence:Number(clamp(.35+Math.min(.45,sourceCount*.12)).toFixed(3))},
  {claim:'capability',statement:capability,signalIds:supplyIds,confidence:Number(clamp(.3+Math.min(.5,supplyRows.length*.18)).toFixed(3))},
  {claim:'target_audience',statement:audience.label,signalIds:audience.evidenceSignalIds,confidence:audience.confidence},
  {claim:'timing',statement:whyNow,signalIds:rows.filter(x=>{const t=dateOf(x);return t!==null&&now-t<=30*86400000;}).map(x=>String(x.id)),confidence:(recentCapability||recentDemand)? .55 : .3}
 ];
 return {
  status:'hypothesis_only',productHypothesis,problem:{label:problemLabel,signalIds:demandIds},proposedCapability:{label:capability,deliveryModel:delivery,signalIds:supplyIds},targetAudience:audience,
  valueProposition:{drivers:valueDrivers,statement:valueDrivers.length?'Potential value: '+valueDrivers.join(', ')+'.':'Potential value must be established in customer interviews.',status:'hypothesis'},
  businessModel,whyNow,claims,
  mvp:{scope:['Interview demand-side users and document the exact workflow and current workaround.','Build a concierge or narrow prototype that uses only the evidenced capability.','Run a time-boxed pilot and measure adoption, task completion time, operating cost, and willingness to pay.'],successMetrics:['qualified pilot adoption','task completion time','cost per completed task','repeat usage','willingness to pay']},
  goToMarket:{firstAudience:audience.label,entry:'direct discovery interviews followed by a small design-partner pilot',evidenceSignalIds:demandIds},
  validationPlan:['Confirm the problem with independent buyers, not only public discussion.','Demonstrate that the cited capability works for the target workflow.','Test pricing and willingness to pay before estimating revenue.','Check incumbent products, integration cost, regulation, and distribution access.'],
  risks:['Signals may be related by wording but not by a shared buying process.','The capability may not be mature, accessible, or legally usable.','Publicly expressed need may not translate into paid demand.'],
  evidence:{signalIds:rows.map(x=>String(x.id)),demandSignalIds:demandIds,supplySignalIds:supplyIds,publisherCount:sourceCount},
  confidence:{problem:Number(clamp(.35+Math.min(.45,sourceCount*.12)).toFixed(3)),capability:Number(clamp(.3+Math.min(.5,supplyRows.length*.18)).toFixed(3)),audience:audience.confidence,commercial:explicitPricing.length ? .55 : .2},
  limitations:['This is a structured hypothesis generated from source metadata and text patterns, not a market study.','No market size, revenue forecast, pricing level, or profitability is asserted.']
 };
}
