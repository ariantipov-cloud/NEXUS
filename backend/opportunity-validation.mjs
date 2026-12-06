import {assessOpportunityEvidence} from './opportunity-evidence-assessment.mjs';
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const unique=v=>[...new Set(v.filter(Boolean))];
const date=v=>{const n=typeof v==='number'?(v<1e12?v*1000:v):Date.parse(v??'');return Number.isFinite(n)?n:null;};
function publisherIdentity(row){
 const explicit=row.publisherDomain??row.sourceDomain;
 if(explicit){try{return new URL(String(explicit).includes('://')?String(explicit):'https://'+String(explicit)).hostname.toLowerCase().replace(/^www\./,'');}catch{}}
 const raw=row.canonicalUrl??row.url??row.provenance?.url;
 if(raw){try{const u=new URL(raw);if(['http:','https:'].includes(u.protocol))return u.hostname.toLowerCase().replace(/^www\./,'');}catch{}}
 return String(row.provider??row.source??row.sourceType??'unknown').toLowerCase();
}
const NEGATIVE=/(failed|shut down|closed|cancelled|no demand|unprofitable|discontinued|опроверг|закрыл|закрыт|отмен|не востреб|убыт|провал|нет спроса)/iu;
const POSITIVE=/(growth|demand|shortage|waitlist|revenue|funding|launch|adoption|need|спрос|рост|дефицит|выручк|инвестиц|запуск|внедрен|нужд)/iu;
const COMPETITION=/(competitor|alternative|existing solution|incumbent|already offered|market leader|конкурент|альтернатив|уже есть решение|существующ.*решен)/iu;
function makeHypothesis(candidate,signals,evidenceAssessment){
 const demand=(candidate.demandTypes??[]).join(', ')||(candidate.hasDemand?'observed demand signal':'demand not yet established');
 const supply=(candidate.supplyTypes??[]).join(', ')||(candidate.hasSupply?'available capability signal':'supply not yet established');
 const domains=(candidate.domains??[]).join(' × ')||'multiple domains';
 const forecast=signals.map(x=>x.temporal?.forecast).find(Boolean);
 const motifs=(candidate.weakSignal?.motifs??[]).map(x=>typeof x==='string'?x:x.term).filter(Boolean).slice(0,6);
 const sourceDomains=unique(signals.map(publisherIdentity).filter(x=>x!=='unknown'));
 const observations=signals.slice(0,6).map(x=>({id:x.id,title:x.title??null,summary:String(x.summary??x.body??'').slice(0,320)||null,source:publisherIdentity(x),url:x.url??null,publishedAt:x.publishedAt??x.published_at??null}));
 const russian=signals.some(x=>/[А-Яа-яЁё]/u.test([x.title,x.summary,x.body].join(' ')));
 const independentlyCorroborated=(evidenceAssessment?.supportingSourceCount??0)>=2;
 const statement=russian
  ? (independentlyCorroborated?'Сигналы из нескольких доменов предварительно указывают на возможную возможность на пересечении: ':'Наблюдения указывают на возможную связь на пересечении, но независимое подтверждение пока не установлено: ')+domains+'.'
  : (independentlyCorroborated?'Signals across multiple domains provisionally indicate a possible opportunity at the intersection of ':'Observations suggest a possible connection at the intersection of '+domains+', but independent corroboration has not been established.');
 const observedPattern=motifs.length
  ? (russian?'Повторяющиеся темы в источниках: ':'Recurring motifs across sources: ')+motifs.join(', ')
  : (russian?'Связь основана на сопоставлении наблюдений и доменов.':'The connection is based on the overlap of observations and domains.');
 return {
  statement,problem:(russian?'Признаки потребности: ':'Evidence of need: ')+demand,
  potentialSolution:(russian?'Доступные возможности или ресурсы: ':'Available capabilities or resources: ')+supply,
  observedPattern,independentSources:evidenceAssessment?.supportingSourceCount??0,sourceDomains,observationCount:signals.length,motifs,
  whyNow:forecast?(russian?'Временная модель оценивает горизонт ':'Temporal signals estimate a ')+forecast.horizonDays+(russian?' дней ('+String(forecast.label??'эвристическая оценка')+').':'-day significance horizon ('+String(forecast.label??'heuristic')+').'):(russian?'Временная связь требует отдельной проверки.':'Timing requires separate validation.'),
  targetAudience:candidate.targetAudience??(russian?'Пока не установлена по источникам.':'Not yet established from available evidence.'),
  assumptions:russian?['Наблюдаемая потребность характерна для достижимой аудитории.','Выявленные возможности можно адаптировать с приемлемыми затратами.','Существующие решения не закрывают потребность полностью.']:['The observed need is representative of a reachable audience.','The identified capability can be adapted at acceptable cost.','No incumbent solution already closes the gap.'],
  counterHypotheses:russian?['Сигналы могут быть не связаны между собой.','Потребность может быть слишком малой или не иметь платёжеспособного спроса.','Существующее решение может уже закрывать этот разрыв.']:['The signals may be unrelated or coincidental.','The need may be too small or unwilling to pay.','An existing solution may already satisfy the need.'],
  evidenceSignalIds:candidate.signalIds??[],sourceSignals:observations
 };
}
function domainsTitle(domains=[]){return domains.length?domains.slice(0,3).join(' × ')+' opportunity':'Emerging opportunity hypothesis';}
export function validateOpportunity(candidate,{signals=[],now=Date.now()}={}){
 const byId=new Map(signals.map(x=>[String(x.id),x])),rows=(candidate.signalIds??[]).map(id=>byId.get(String(id))).filter(Boolean);
 const sources=unique(rows.map(publisherIdentity).filter(x=>x!=='unknown'));
 const evidenceAssessment=assessOpportunityEvidence(candidate,signals);
 const evidenceIds=unique((candidate.evidence??[]).map(x=>x.id).concat(rows.map(x=>x.id)));
 const positive=rows.filter(x=>POSITIVE.test([x.title,x.summary,x.body,x.description].join(' '))).length;
 const negative=rows.filter(x=>NEGATIVE.test([x.title,x.summary,x.body,x.description].join(' '))).length;
 const competitiveRows=rows.filter(x=>COMPETITION.test([x.title,x.summary,x.body,x.description].join(' ')));
 const competitivePressure=clamp((competitiveRows.length+(candidate.competitiveEvidence?.length??0))/Math.max(1,rows.length));
 const newest=Math.max(0,...rows.map(x=>date(x.publishedAt??x.published_at??x.observedAt)??0));
 const freshness=newest?clamp(Math.exp(-Math.max(0,now-newest)/(45*86400000))):.25;
 const temporalValues=rows.map(x=>Math.max(Number(x.temporal?.weakSignalScore??0),Number(x.temporal?.trendStrength??0),Number(x.temporal?.forecast?.impact??0))).filter(Number.isFinite);
 const rowTemporalStrength=temporalValues.length?clamp(temporalValues.reduce((a,b)=>a+b,0)/temporalValues.length):.5;
 const constellationStrength=clamp(Number(candidate.weakSignal?.score??0));
 const temporalStrength=Math.max(rowTemporalStrength,constellationStrength);
 const timing=clamp(.55*freshness+.25*rowTemporalStrength+.2*constellationStrength);
 const demandEvidence=clamp((candidate.demandTypes?.length??0)*.14+(candidate.structured ? .25 : 0)+(candidate.hasDemand ? .2 : 0)+(positive/Math.max(1,rows.length))*.16+Math.min(.25,evidenceAssessment.demand.proofCount*.12));
 const supplyEvidence=clamp((candidate.supplyTypes?.length??0)*.14+(candidate.structured ? .25 : 0)+(candidate.hasSupply ? .2 : 0)+Math.min(.3,evidenceAssessment.feasibility.proofCount*.15));
 const sourceSupport=clamp(evidenceAssessment.supportingSourceCount/3),evidenceCoverage=clamp((evidenceIds.length/3)*.55+sourceSupport*.45);
 const contradiction=clamp(Math.max(negative/Math.max(1,rows.length),evidenceAssessment.contradictionScore));
 const demand=clamp(.45*demandEvidence+.35*sourceSupport+.2*((candidate.signalIds?.length??0)>=2?1:0));
 const gapSubtype=['access_gap','capability_gap','integration_gap'].includes(candidate.subtype) ? .85 : .55;
 const gapBase=.45*(candidate.kind==='market_gap'?1:.55)+.3*gapSubtype+.25*(candidate.compatibility??.4);
 const gap=clamp(gapBase*(1-.25*competitivePressure));
 const feasibility=clamp(.55*supplyEvidence+.25*(candidate.compatibility??.4)+.2*((candidate.graphConnections?.length??0)>0?1:0));
 const crossDomain=clamp(Math.max(0,(candidate.domains?.length??0)-1)/3);
 const monetization=clamp(.5*demand+.25*gap+.25*(candidate.kind==='market_gap' ? .65 : .35));
 const evidence=clamp(.35*evidenceCoverage+.25*sourceSupport+.2*(candidate.structured?1:0)+.2*evidenceAssessment.quality);
 const risk=clamp(.35*contradiction+.25*(1-sourceSupport)+.18*(1-supplyEvidence)+.1*(1-timing)+.12*competitivePressure+.1*(1-evidenceAssessment.quality));
 const directDemandSourceCount=evidenceAssessment.demand.directSourceCount??0,directFeasibilitySourceCount=evidenceAssessment.feasibility.directSourceCount??0,commercialProofSourceCount=evidenceAssessment.commercial?.sourceCount??0;
 const dimensions={demand,gap,feasibility,timing,temporalStrength,weakSignal:constellationStrength,signalAcceleration:Number(candidate.weakSignal?.acceleration??0),signalNovelty:Number(candidate.weakSignal?.novelty??0),crossDomain,monetization,evidence,contradiction,competitivePressure,risk,evidenceCoverage,independentSourceCount:evidenceAssessment.independentSourceCount,directDemandSourceCount,directFeasibilitySourceCount,commercialProofSourceCount,signalCount:rows.length,evidenceQuality:evidenceAssessment.quality,supportingSourceCount:evidenceAssessment.supportingSourceCount,contradictingSourceCount:evidenceAssessment.contradictingSourceCount,demandProofCount:evidenceAssessment.demand.proofCount,feasibilityProofCount:evidenceAssessment.feasibility.proofCount,barrierCount:evidenceAssessment.barriers.length};
 const score=clamp(.20*demand+.15*gap+.15*feasibility+.15*timing+.10*crossDomain+.10*monetization+.15*evidence-.12*risk-.12*contradiction);
 const confidence=clamp(.32*evidence+.2*sourceSupport+.16*(rows.length>=2?1:0)+.1*(candidate.structured?1:0)+.1*constellationStrength+.12*evidenceAssessment.quality);
 const invalidated=contradiction>=.75&&rows.length>=2;
 const stale=newest>0&&now-newest>90*86400000;
 const validated=!invalidated&&!stale&&confidence>=.62&&risk<.48&&rows.length>=2&&evidenceAssessment.supportingSourceCount>=2&&evidenceAssessment.quality>=.35&&demand>=.35&&feasibility>=.3&&directDemandSourceCount>=1&&directFeasibilitySourceCount>=1;
 const actionable=validated&&score>=.58&&evidenceCoverage>=.55&&commercialProofSourceCount>=1;
 const developing=actionable&&rows.length>=4&&evidenceAssessment.supportingSourceCount>=3&&score>=.68;
 const status=invalidated?'invalidated':stale?'expired':developing?'developing':actionable?'actionable':validated?'validated':score>=.42?'emerging':'detected';
 const actions=[];
 if(!demandEvidence||directDemandSourceCount<1)actions.push('Collect direct buyer evidence: a documented customer interview, waitlist, purchase, paid pilot or contract.');
 if(directFeasibilitySourceCount<1)actions.push('Verify a concrete deliverable through a working prototype, pilot result, deployment or documented capability.');
 if(commercialProofSourceCount<1)actions.push('Do not label this actionable until willingness to pay, a purchase, paid pilot, contract or repeat usage is evidenced.');
 if(evidenceAssessment.supportingSourceCount<2)actions.push('Find an independent source confirming the same need or capability.');
 if(!supplyEvidence)actions.push('Identify a concrete provider, technology, or resource that can satisfy the need.');
 if(candidate.kind==='cross_domain')actions.push('Interview participants from both domains to test whether the connection is operationally useful.');
 if(competitiveRows.length||(candidate.competitiveEvidence?.length??0)>0)actions.push('Benchmark existing alternatives, pricing, distribution and the specific gap they leave open.');
 if(!rows.some(x=>x.pricing||x.willingnessToPay||x.revenue))actions.push('Test willingness to pay before estimating market size.');
 if(evidenceAssessment.barriers.length)actions.push('Investigate identified barriers before committing to implementation: '+evidenceAssessment.barriers.slice(0,3).join('; ')+'.');
 if(!actions.length)actions.push('Run a small pilot with a clearly defined target audience and success metric.');
 const hypothesis=makeHypothesis(candidate,rows,evidenceAssessment);
 return {...candidate,title:domainsTitle(candidate.domains),hypothesis,dimensions,score:Number(score.toFixed(4)),confidence:Number(confidence.toFixed(4)),risk:Number(risk.toFixed(4)),status,validated,actionable,evidenceAssessment,validation:{independentSourceCount:evidenceAssessment.independentSourceCount,supportingSourceCount:evidenceAssessment.supportingSourceCount,sourceDomains:sources,positiveEvidenceCount:positive,contradictoryEvidenceCount:negative,competitiveEvidenceCount:competitiveRows.length+(candidate.competitiveEvidence?.length??0),limitations:['Heuristic evidence scoring; validation additionally requires direct buyer and feasibility evidence, while actionability requires commercial commitment evidence. This is not proof of market size or profitability.','Publisher-family independence requires explicit family metadata; otherwise domains are treated as separate provisional source identities, and syndication detection is exact-content only.']},nextActions:actions,evidence:rows.map(x=>{const assessment=evidenceAssessment.supporting.find(y=>y.id===String(x.id))??evidenceAssessment.contradicting.find(y=>y.id===String(x.id))??evidenceAssessment.neutral.find(y=>y.id===String(x.id));return{id:x.id,title:x.title??null,source:x.source??x.provider??x.sourceType??'unknown',url:x.url??null,publishedAt:x.publishedAt??x.published_at??null,evidenceRole:assessment?.polarity==='contradicting'?'contradicting':assessment?.polarity==='supporting'?'supporting':'context',evidenceConfidence:assessment?.strength??0.15};})};
}
export function learnOpportunityPreferences(events=[],{priorStrength=10,maxEvents=500}={}){
 const weights={useful:1,save:1.2,validated:1.5,actionable:1.7,not_relevant:-1,already_seen:-.5,dismiss:-.7,invalidated:-1.5},totals=new Map();
 for(const event of events.slice(0,maxEvents)){const value=weights[event.type];if(!value)continue;for(const feature of event.features??event.explanation??[]){const key=typeof feature==='string'?feature:feature?.code;if(!key)continue;const row=totals.get(key)??{positive:0,negative:0,count:0};row.count++;if(value>0)row.positive+=value;else row.negative+=Math.abs(value);totals.set(key,row);}}
 const featureWeights={};for(const [key,row] of totals)featureWeights[key]=Number(clamp(.5+(row.positive-row.negative)/(priorStrength+row.count)*.3,.25,.75).toFixed(4));
 return {model:'opportunity-preference-v1',featureWeights,eventsUsed:Math.min(events.length,maxEvents)};
}
export function scoreOpportunityWithLearning(opportunity,model){
 if(!model)return opportunity;
 const dims=opportunity.dimensions??{},thesis=opportunity.thesis??{},reasons=[];
 if(dims.demand>=.55)reasons.push('reason:demand');
 if(thesis.buyer?.value)reasons.push('reason:buyer');
 if(dims.evidence>=.55||dims.evidenceQuality>=.55)reasons.push('reason:evidence');
 if(dims.feasibility>=.55)reasons.push('reason:feasibility');
 if(dims.timing>=.55)reasons.push('reason:timing');
 if(dims.signalNovelty>=.55||dims.crossDomain>=.55)reasons.push('reason:novelty');
 if((opportunity.domains??[]).length>=2)reasons.push('reason:market');
 if((thesis.commercialModel?.pricingEvidence??[]).length)reasons.push('reason:commercial');
 if(dims.risk>=.55)reasons.push('reason:risk');
 if(dims.competitivePressure>=.5||(thesis.commercialModel?.competitors??[]).length)reasons.push('reason:competition');
 const codes=[opportunity.kind,opportunity.subtype,...(opportunity.domains??[]),...reasons],values=codes.map(x=>model.featureWeights?.[x]).filter(Number.isFinite),adjustment=values.length?values.reduce((a,b)=>a+b,0)/values.length-.5:0;
 return {...opportunity,score:Number(clamp(opportunity.score+adjustment*.12).toFixed(4)),learning:{model:model.model,featuresUsed:values.length,adjustment:Number(adjustment.toFixed(4)),matchedFeatures:codes.filter(x=>Number.isFinite(model.featureWeights?.[x]))}};
}
