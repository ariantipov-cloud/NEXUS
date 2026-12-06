import {publisherIdentity} from './evidence-normalization.mjs';
/**
 * NEXUS temporal intelligence and transparent feedback learning.
 * Scores are heuristic discovery priorities, not claims of factual causation.
 */
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const uniq=x=>[...new Set(x)];
const STOP=new Set(['который','которые','этого','этот','этим','the','and','for','with','from','that','this','have','will']);
const terms=v=>uniq((String(v??'').toLocaleLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]{3,}/gu)??[]).filter(x=>!STOP.has(x)));
const overlap=(a,b)=>{const A=new Set(a),B=new Set(b);if(!A.size||!B.size)return 0;let n=0;for(const x of A)if(B.has(x))n++;return n/(A.size+B.size-n);};
const date=c=>{const v=c.publishedAt??c.published_at??c.temporal?.publishedAt??c.observedAt??c.temporal?.observedAt;const n=typeof v==='number'?(v<1e12?v*1000:v):Date.parse(v??'');return Number.isFinite(n)?n:null;};
const source=c=>{const explicit=c.publisherDomain??c.sourceDomain??c.domain;if(explicit){try{return new URL(String(explicit).includes('://')?String(explicit):'https://'+String(explicit)).hostname.toLowerCase().replace(/^www\./,'');}catch{}}const raw=c.canonicalUrl??c.url??c.provenance?.url;if(raw){try{return new URL(raw).hostname.toLowerCase().replace(/^www\./,'');}catch{}}return String(c.provider??c.source??c.sourceType??c.sourceName??'unknown').toLowerCase();};
const sourceFamily=c=>{
 const family=[c.publisherFamily,c.publisherGroup,c.publisherOwner,c.parentPublisher,c.sourceFamily,c.sourceNetwork,c.provenance?.publisherFamily,c.provenance?.publisherOwner].find(v=>typeof v==='string'&&v.trim());
 return family?'family:'+family.normalize('NFKC').trim().toLowerCase():publisherIdentity(c);
};
const body=c=>[c.title,c.body,c.summary,c.description,c.content?.title,c.content?.body,c.content?.summary].filter(Boolean).join(' ');

export function analyzeTemporalSignals(cluster=[],{now=Date.now(),windowDays=30}={}){
 const rows=cluster.map(c=>({candidate:c,time:date(c),source:source(c),family:sourceFamily(c),terms:terms(body(c))})).filter(x=>x.time!==null&&x.time<=now+86400000);
 const sources=uniq(rows.map(x=>x.family).filter(x=>x!=='unknown')),independentRows=[];for(const row of rows){const syndicated=independentRows.some(prior=>prior.family!==row.family&&overlap(prior.terms,row.terms)>=.82);row.independent=!syndicated;if(!syndicated)independentRows.push(row);}const independentSources=uniq(independentRows.map(x=>x.family).filter(x=>x!=='unknown')),days=uniq(rows.map(x=>new Date(x.time).toISOString().slice(0,10)));
 const recent=rows.filter(x=>x.time>=now-windowDays*86400000),older=rows.filter(x=>x.time<now-windowDays*86400000&&x.time>=now-windowDays*2*86400000);
 const countRecent=recent.length,countOlder=older.length,rateRecent=countRecent/Math.max(1,windowDays),rateOlder=countOlder/Math.max(1,windowDays);
 const growth=countOlder===0?(countRecent>=3?1:0):clamp((rateRecent-rateOlder)/(rateOlder+.05),0,1);
 const freq=new Map();for(const row of recent)for(const term of row.terms){if(term.length<4)continue;const x=freq.get(term)??{count:0,sources:new Set(),dates:new Set()};x.count++;if(row.independent)x.sources.add(row.family);x.dates.add(new Date(row.time).toISOString().slice(0,10));freq.set(term,x);}
 const emerging=[...freq.entries()].filter(([,v])=>v.count>=2&&v.sources.size>=2).map(([term,v])=>({term,count:v.count,sourceCount:v.sources.size,activeDays:v.dates.size})).sort((a,b)=>b.sourceCount-a.sourceCount||b.count-a.count).slice(0,8);
 const temporalSpread=clamp(days.length/Math.max(2,Math.min(10,rows.length))),independence=independentSources.length<=1?0:clamp((independentSources.length-1)/2);
 const sameSourceConcentration=rows.length?Math.max(...sources.map(s=>rows.filter(x=>x.family===s).length))/rows.length:1;
 const repetitionPenalty=clamp(Math.max(0,sameSourceConcentration-.5)*1.5);
 const recency=rows.length?clamp(Math.exp(-Math.max(0,now-Math.max(...rows.map(x=>x.time)))/(21*86400000))):0;
 const weakSignal=clamp((Math.min(1,rows.length/4)*.25)+(independence*.3)+(temporalSpread*.2)+(growth*.25));
 const corroboration=clamp(independence*.55+temporalSpread*.25+(emerging.length?Math.min(.2,emerging.length*.05):0)-repetitionPenalty*.25);
 const noiseRisk=clamp(.55*(1-independence)+.15*(1-temporalSpread)+.25*repetitionPenalty+.15*(rows.length<2?1:0));
 const trendStrength=clamp(.4*growth+.25*independence+.2*temporalSpread+.15*Math.min(1,emerging.length/4));
 const forecastHorizonDays=trendStrength>=.75?30:trendStrength>=.5?14:7;
 const forecastConfidence=clamp(.45*corroboration+.35*temporalSpread+.2*recency);
 const forecastImpact=clamp(.4*trendStrength+.35*corroboration+.25*recency);
 const eventTimeline=rows.sort((a,b)=>a.time-b.time).map(x=>({at:new Date(x.time).toISOString(),source:x.source,title:x.candidate.title??x.candidate.content?.title??null,id:x.candidate.id??null}));
 const flags=[];
 if(rows.length<2)flags.push('insufficient_temporal_evidence');
 if(sources.length<2)flags.push('single_source_only');
 if(noiseRisk>=.65)flags.push('high_false_positive_risk');
 if(countRecent<2)flags.push('no_recent_acceleration');
 return {eventTimeline,observationCount:rows.length,independentSourceCount:independentSources.length,observedProviderCount:uniq(rows.map(x=>x.source).filter(x=>x!=='unknown')).length,observedPublisherFamilyCount:sources.length,activeDays:days.length,weakSignalScore:Number(weakSignal.toFixed(4)),trendStrength:Number(trendStrength.toFixed(4)),growth:Number(growth.toFixed(4)),emergingTopics:emerging,corroboration:Number(corroboration.toFixed(4)),noiseRisk:Number(noiseRisk.toFixed(4)),repetitionPenalty:Number(repetitionPenalty.toFixed(4)),forecast:{horizonDays:forecastHorizonDays,impact:Number(forecastImpact.toFixed(4)),confidence:Number(forecastConfidence.toFixed(4)),label:forecastImpact>=.7&&forecastConfidence>=.55?'high_potential':forecastImpact>=.4?'watch':'uncertain'},flags,eligibleForEmergingTrend:rows.length>=3&&independentSources.length>=2&&days.length>=2&&emerging.length>=1&&trendStrength>=.35&&noiseRisk<.7};
}

const FEEDBACK={useful:1,save:1.25,not_relevant:-1,already_seen:-.45,dismiss:-.7,hide_source:-.9};
const FEATURES=['cross_interest','active_intention','knowledge_graph_link','independent_sources','clustered_evidence','fresh','novel','weak_signal','emerging_trend','forecast_potential'];
/** Learn conservative per-user explanation-feature weights from explicitly submitted feedback. */
export function learnRankingWeights(events=[],{priorStrength=8,maxEvents=500}={}){
 const totals=new Map(FEATURES.map(k=>[k,{positive:0,negative:0,count:0}])),sourceTotals=new Map();
 const ordered=events.slice(0,maxEvents);
 for(const event of ordered){
  const label=FEEDBACK[event.type];if(!label)continue;
  const weight=(event.confidence==='strong'?1.5:1)*label;
  const codes=Array.isArray(event.explanation)?event.explanation.map(x=>typeof x==='string'?x:x?.code).filter(Boolean):[];
  for(const code of uniq(codes)){if(!totals.has(code))continue;const row=totals.get(code);row.count++;if(weight>0)row.positive+=weight;else row.negative+=Math.abs(weight);}
  const provider=String(event.source??'').toLowerCase();if(provider&&provider!=='unknown'){const row=sourceTotals.get(provider)??{positive:0,negative:0};if(weight>0)row.positive+=weight;else row.negative+=Math.abs(weight);sourceTotals.set(provider,row);}
 }
 const featureWeights={};for(const [key,row] of totals){const evidence=row.positive-row.negative;featureWeights[key]=Number(clamp(.5+evidence/(priorStrength+row.count)*.35,.25,.75).toFixed(4));}
 const sourceWeights={};for(const [key,row] of sourceTotals){sourceWeights[key]=Number(clamp(.5+(row.positive-row.negative)/(priorStrength+row.positive+row.negative)*.35,.25,.75).toFixed(4));}
 return {featureWeights,sourceWeights,eventsUsed:ordered.length,model:'bayesian-smoothed-feedback-v1'};
}
export function applyRankingLearning(score,explanations=[],provider='unknown',model){
 if(!model)return clamp(score);
 const codes=uniq(explanations.map(x=>typeof x==='string'?x:x?.code).filter(Boolean)),weights=codes.map(x=>model.featureWeights?.[x]).filter(Number.isFinite);
 const featureAdjustment=weights.length?weights.reduce((a,b)=>a+b,0)/weights.length-.5:0;
 const sourceAdjustment=(model.sourceWeights?.[String(provider).toLowerCase()]??.5)-.5;
 return Number(clamp(score+featureAdjustment*.16+sourceAdjustment*.08).toFixed(4));
}
