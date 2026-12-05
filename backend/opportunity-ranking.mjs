const clamp=n=>Math.max(0,Math.min(1,Number.isFinite(Number(n))?Number(n):0));
const unique=a=>[...new Set((a??[]).filter(Boolean))];
const rowsFor=(opportunity,signals)=>{const ids=new Set((opportunity.signalIds??[]).map(String));return signals.filter(x=>ids.has(String(x.id)));};
function explicitMarketScale(rows){
 const values=[];
 for(const row of rows){
  for(const key of ['tam','sam','som','marketSize','annualMarketSpend','addressableRevenue','customerCount','buyerCount','activeCustomers','marketSpend']){
   const value=row[key];
   if(value===undefined||value===null||value==='')continue;
   const number=typeof value==='number'?value:Number(String(value).replace(/[^0-9.]/g,''));
   if(Number.isFinite(number)&&number>0)values.push({field:key,value:number});
  }
 }
 return values.length?{score:clamp(Math.log10(1+Math.max(...values.map(x=>x.value)))/8),evidence:values.slice(0,10),basis:'explicit_source_fields'}:{score:null,evidence:[],basis:'unknown'};
}

/**
 * Rank commercial opportunity quality. Popularity metrics (views, likes, shares,
 * impressions and raw mention counts) are deliberately excluded from the formula.
 */
export function rankOpportunity(opportunity,{signals=[],now=Date.now()}={}){
 const rows=rowsFor(opportunity,signals),dims=opportunity.dimensions??{},assessment=opportunity.evidenceAssessment??{},thesis=opportunity.thesis??{};
 const supportingSources=clamp((assessment.supportingSourceCount??dims.supportingSourceCount??0)/3);
 const evidenceQuality=clamp(assessment.quality??dims.evidenceQuality??dims.evidence??0);
 const demandProof=clamp((assessment.demand?.proofCount??dims.demandProofCount??0)/3);
 const feasibilityProof=clamp((assessment.feasibility?.proofCount??dims.feasibilityProofCount??0)/3);
 const demandStrength=clamp(.55*(dims.demand??0)+.45*demandProof);
 const feasibility=clamp(.65*(dims.feasibility??0)+.35*feasibilityProof);
 const novelty=clamp(.5*(dims.signalNovelty??0)+.3*(dims.crossDomain??0)+.2*(opportunity.subtype==='multi_source_intersection'?1:0));
 const timing=clamp(.65*(dims.timing??0)+.35*(dims.signalAcceleration??0));
 const lifecycle=opportunity.lifecycle?.state??'unknown';
 const lifecycleMomentum=['nascent','emerging','accelerating','revived'].includes(lifecycle)?1:['maturing','mature'].includes(lifecycle)?.65:['declining','dormant'].includes(lifecycle)?.2:.5;
 const timingScore=clamp(.8*timing+.2*lifecycleMomentum);
 const commercialEvidence=rows.reduce((acc,row)=>{
  if(row.paidPilot||row.signedContract||row.revenue||row.purchaseCount||row.willingnessToPay)acc.paidProof++;
  if(row.pricing||row.price||row.contractValue||row.budget)acc.pricingProof++;
  if(row.customerInterview||row.waitlistCount||row.customerCount||row.activeUsers||row.repeatUsage)acc.customerProof++;
  return acc;
 },{paidProof:0,pricingProof:0,customerProof:0});
 const commercialReadiness=clamp(Math.min(1,commercialEvidence.paidProof*.5+commercialEvidence.pricingProof*.25+commercialEvidence.customerProof*.15+(thesis.buyer?.basis==='explicit_source_field'?.1:0)));
 const marketScale=explicitMarketScale(rows);
 const marketScaleScore=marketScale.score===null?.35:marketScale.score;
 const risk=clamp(opportunity.risk??dims.risk??.5),contradiction=clamp(dims.contradiction??assessment.contradictionScore??0);
 const barrierPenalty=clamp((assessment.barriers?.length??dims.barrierCount??0)/4);
 const components={evidenceQuality,supportingSourceDiversity:supportingSources,demandStrength,feasibility,novelty,timing:timingScore,commercialReadiness,marketScale:marketScaleScore,contradiction,barrierPenalty,risk};
 const raw=.20*evidenceQuality+.12*supportingSources+.16*demandStrength+.14*feasibility+.10*novelty+.09*timingScore+.10*commercialReadiness+.05*marketScaleScore+.04*(1-contradiction)+.03*(1-barrierPenalty)-.18*risk;
 const score=clamp(raw);
 const confidenceCoverage=clamp(.35*evidenceQuality+.25*supportingSources+.2*demandProof+.2*feasibilityProof);
 const tier=score>=.72&&confidenceCoverage>=.55&&risk<.4?'priority':score>=.5?'investigate':'watch';
 const rationale=[];
 if(commercialEvidence.paidProof)rationale.push('Direct paid, contract, or revenue evidence is present.');
 else rationale.push('Willingness to pay is not yet demonstrated.');
 if(supportingSources<.67)rationale.push('Independent supporting-source coverage is limited.');
 if(marketScale.score===null)rationale.push('Market scale is unknown; no size estimate was invented.');
 if(contradiction>0)rationale.push('Contradictory evidence reduces the rank.');
 if(barrierPenalty>0)rationale.push('Implementation barriers reduce the rank.');
 return {...opportunity,dimensions:{...(opportunity.dimensions??{}),rankScore:Number(score.toFixed(4)),rankConfidence:Number(confidenceCoverage.toFixed(4)),rankTier:tier},rankScore:Number(score.toFixed(4)),rankTier:tier,rankConfidence:Number(confidenceCoverage.toFixed(4)),rankBreakdown:{version:'commercial-ranking-v1',score:Number(score.toFixed(4)),components,marketScaleEvidence:marketScale.evidence,marketScaleBasis:marketScale.basis,commercialEvidence,popularityMetricsUsed:false,rationale}};
}
export function rankOpportunities(opportunities=[],options={}){
 return opportunities.map(x=>rankOpportunity(x,options)).sort((a,b)=>b.rankScore-a.rankScore||b.confidence-a.confidence||String(a.id).localeCompare(String(b.id)));
}
