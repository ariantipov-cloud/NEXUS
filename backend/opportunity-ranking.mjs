const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(Number(n))?Number(n):a));
const unique=a=>[...new Set((a??[]).filter(Boolean))];
const rowsFor=(opportunity,signals)=>{const ids=new Set((opportunity.signalIds??[]).map(String));return signals.filter(x=>ids.has(String(x.id)));};
function parseAmount(value){
 if(typeof value==='number')return value;
 const raw=String(value??'').trim().toLowerCase().replace(/,/g,'');
 const match=raw.match(/(?:[$€£]|usd|eur|gbp)?\s*([0-9]+(?:\.[0-9]+)?)\s*(k|m|b|thousand|million|billion)?/i);
 if(!match)return NaN;
 const multiplier={k:1e3,thousand:1e3,m:1e6,million:1e6,b:1e9,billion:1e9}[match[2]]??1;
 return Number(match[1])*multiplier;
}
function explicitMarketScale(rows){
 const moneyKeys=['tam','sam','som','marketSize','annualMarketSpend','addressableRevenue','marketSpend'];
 const countKeys=['customerCount','buyerCount','activeCustomers'];
 const money=[],counts=[];
 for(const row of rows){
  for(const key of moneyKeys){const value=row[key];if(value===undefined||value===null||value==='')continue;const amount=parseAmount(value);if(Number.isFinite(amount)&&amount>0)money.push({field:key,value:amount});}
  for(const key of countKeys){const value=row[key];if(value===undefined||value===null||value==='')continue;const amount=parseAmount(value);if(Number.isFinite(amount)&&amount>0)counts.push({field:key,value:amount});}
 }
 if(money.length)return {score:clamp(Math.log10(1+Math.max(...money.map(x=>x.value))/1e3)/6),evidence:money.slice(0,10),basis:'explicit_monetary_source_fields'};
 if(counts.length)return {score:clamp(Math.log10(1+Math.max(...counts.map(x=>x.value)))/6),evidence:counts.slice(0,10),basis:'explicit_buyer_count_fields'};
 return {score:null,evidence:[],basis:'unknown'};
}

/**
 * Rank commercial opportunity quality. Popularity metrics (views, likes, shares,
 * impressions and raw mention counts) are deliberately excluded from the formula.
 */
export function rankOpportunity(opportunity,{signals=[],now=Date.now()}={}){
 const rows=rowsFor(opportunity,signals),dims=opportunity.dimensions??{},assessment=opportunity.evidenceAssessment??{},thesis=opportunity.thesis??{};
 const profileRelevance=clamp(Math.max(0,...rows.map(row=>Number(row.profileRelevance??0))));
 const supportingSources=clamp((assessment.supportingSourceCount??dims.supportingSourceCount??0)/3);
 const evidenceQuality=clamp(assessment.quality??dims.evidenceQuality??dims.evidence??0);
 const demandProof=clamp((assessment.demand?.proofCount??dims.demandProofCount??0)/3);
 const feasibilityProof=clamp((assessment.feasibility?.proofCount??dims.feasibilityProofCount??0)/3);
 const demandStrength=clamp(.55*(dims.demand??0)+.45*demandProof);
 const feasibility=clamp(.65*(dims.feasibility??0)+.35*feasibilityProof);
 const novelty=clamp(.5*(dims.signalNovelty??0)+.3*(dims.crossDomain??0)+.2*(opportunity.candidateVariants?.includes('cross_domain:multi_source_intersection')?1:0));
 const timing=clamp(.65*(dims.timing??0)+.35*(dims.signalAcceleration??0));
 const lifecycle=opportunity.lifecycle?.state??'unknown';
 const lifecycleMomentum=['nascent','emerging','accelerating','revived'].includes(lifecycle)?1:['maturing','mature'].includes(lifecycle)?.65:['declining','dormant'].includes(lifecycle)?.2:.5;
 const timingScore=clamp(.8*timing+.2*lifecycleMomentum);
 const causalEdges=(opportunity.causalHypotheses??opportunity.causalEdges??[]).filter(edge=>!edge.contradicted&&['source_stated_mechanism','plausible_mechanism_hypothesis'].includes(edge.status));
 const causalConfidence=causalEdges.length?causalEdges.reduce((sum,edge)=>sum+clamp(edge.confidence??edge.confidenceAssessment??0),0)/causalEdges.length:0;
 const independentCausal=causalEdges.some(edge=>edge.evidence?.independentSources===true);
 const causalCoherence=clamp(causalConfidence*Math.min(1,causalEdges.length/2)*(independentCausal?1:.65));
 const commercialEvidence=rows.reduce((acc,row)=>{
  if(row.paidPilot||row.signedContract||row.revenue||row.purchaseCount||row.willingnessToPay)acc.paidProof++;
  if(row.pricing||row.price||row.contractValue||row.budget)acc.pricingProof++;
  if(row.customerInterview||row.waitlistCount||row.customerCount||row.activeUsers||row.repeatUsage)acc.customerProof++;
  return acc;
 },{paidProof:0,pricingProof:0,customerProof:0});
 const commercialReadiness=clamp(Math.min(1,commercialEvidence.paidProof*.5+commercialEvidence.pricingProof*.25+commercialEvidence.customerProof*.15+(thesis.buyer?.basis==='explicit_source_field'?.1:0)));
 const marketScale=explicitMarketScale(rows);
 const marketScaleScore=marketScale.score===null?.35:marketScale.score;
 const risk=clamp(opportunity.risk??dims.risk??.5),contradiction=clamp(dims.contradiction??assessment.contradictionScore??0),learningAdjustment=clamp((opportunity.learning?.adjustment??0),-.25,.25),statusPenalty=opportunity.status==='invalidated'?.35:opportunity.status==='expired'?.2:0;
 const barrierPenalty=clamp((assessment.barriers?.length??dims.barrierCount??0)/4);
 const components={evidenceQuality,causalCoherence,causalEdgeCount:causalEdges.length,independentCausalEvidence:independentCausal,supportingSourceDiversity:supportingSources,demandStrength,feasibility,novelty,timing:timingScore,commercialReadiness,marketScale:marketScaleScore,profileRelevance,contradiction,barrierPenalty,risk,learningAdjustment,statusPenalty};
 const raw=.19*evidenceQuality+.11*supportingSources+.15*demandStrength+.14*feasibility+.10*novelty+.09*timingScore+.10*commercialReadiness+.05*marketScaleScore+.04*(1-contradiction)+.03*(1-barrierPenalty)+.05*causalCoherence-.18*risk+learningAdjustment*.08+.04*profileRelevance;
 const score=clamp(raw-statusPenalty);
 const confidenceCoverage=clamp(.35*evidenceQuality+.25*supportingSources+.2*demandProof+.2*feasibilityProof);
 const tier=statusPenalty>0?'watch':score>=.72&&confidenceCoverage>=.55&&risk<.4?'priority':score>=.5?'investigate':'watch';
 const rationale=[];
 if(commercialEvidence.paidProof)rationale.push('Direct paid, contract, or revenue evidence is present.');
 else rationale.push('Willingness to pay is not yet demonstrated.');
 if(supportingSources<.67)rationale.push('Independent supporting-source coverage is limited.');
 if(marketScale.score===null)rationale.push('Market scale is unknown; no size estimate was invented.');
 if(contradiction>0)rationale.push('Contradictory evidence reduces the rank.');
 if(barrierPenalty>0)rationale.push('Implementation barriers reduce the rank.');
 if(statusPenalty>0)rationale.push('Expired or invalidated opportunities are demoted to watch status.');
 if(profileRelevance>0)rationale.push('Evidence overlaps with the user profile or an active intention.');
 const rankBreakdown={version:'commercial-ranking-v1',score:Number(score.toFixed(4)),components,marketScaleEvidence:marketScale.evidence,marketScaleBasis:marketScale.basis,commercialEvidence,learning:{adjustment:learningAdjustment,matchedFeatures:opportunity.learning?.matchedFeatures??[]},popularityMetricsUsed:false,rationale};
 return {...opportunity,dimensions:{...(opportunity.dimensions??{}),rankScore:Number(score.toFixed(4)),rankConfidence:Number(confidenceCoverage.toFixed(4)),rankTier:tier,profileRelevance,rankBreakdown},rankScore:Number(score.toFixed(4)),rankTier:tier,rankConfidence:Number(confidenceCoverage.toFixed(4)),rankBreakdown};
}
export function rankOpportunities(opportunities=[],options={}){
 return opportunities.map(x=>rankOpportunity(x,options)).sort((a,b)=>b.rankScore-a.rankScore||b.confidence-a.confidence||String(a.id).localeCompare(String(b.id)));
}
