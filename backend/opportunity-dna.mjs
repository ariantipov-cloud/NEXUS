const norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const uniq=a=>[...new Set((a??[]).map(norm).filter(x=>x.length>1))];
const set=(...a)=>new Set(a.flatMap(x=>Array.isArray(x)?x:[x]).map(norm).filter(x=>x.length>1));
const terms=(...a)=>new Set(a.flatMap(x=>Array.isArray(x)?x:[x]).flatMap(v=>norm(v).split(' ')).filter(x=>x.length>2));
const jaccard=(a,b)=>{if(!a.size&&!b.size)return 0;let n=0;for(const x of a)if(b.has(x))n++;return n/(a.size+b.size-n);};
const weighted=(pairs)=>pairs.reduce((s,[w,v])=>s+w*v,0)/Math.max(.0001,pairs.reduce((s,[w])=>s+w,0));
export function buildOpportunityDNA(opportunity){
 const h=opportunity.hypothesis??{},d=opportunity.dimensions??{};
 const domains=set(opportunity.domains),entities=set((opportunity.entities??[]).map(x=>typeof x==='string'?x:x?.name),h.entities),motifs=set(opportunity.weakSignal?.motifs?.map(x=>typeof x==='string'?x:x.term),h.motifs);
 const needs=new Set([...set(opportunity.demandTypes),...terms(h.problem,opportunity.hasDemand?'observed demand':null)]);
 const capabilities=new Set([...set(opportunity.supplyTypes),...terms(h.potentialSolution,opportunity.hasSupply?'available capability':null)]);
 const audience=terms(opportunity.targetAudience,h.targetAudience);
 const mechanics=new Set([...set(opportunity.subtype,opportunity.kind),...terms(h.observedPattern)]);
 const economics=set(opportunity.economicModel,opportunity.pricingModel);
 const features={domains:[...domains],entities:[...entities],motifs:[...motifs],needs:[...needs],capabilities:[...capabilities],audience:[...audience],mechanics:[...mechanics],economics:[...economics]};
 const signature=Object.entries(features).flatMap(([k,v])=>v.map(x=>k+':'+x)).sort().join('|');
 return {version:'opportunity-dna-v1',features,signature,complexity:Object.values(features).reduce((n,v)=>n+v.length,0),confidence:Number(Math.max(0,Math.min(1,Number(opportunity.confidence??0))).toFixed(4))};
}
export function compareOpportunityDNA(left,right){
 const a=left?.features?left:buildOpportunityDNA(left),b=right?.features?right:buildOpportunityDNA(right);
 const score=weighted([[.12,jaccard(new Set(a.features.domains),new Set(b.features.domains))],[.12,jaccard(new Set(a.features.entities),new Set(b.features.entities))],[.18,jaccard(new Set(a.features.motifs),new Set(b.features.motifs))],[.18,jaccard(new Set(a.features.needs),new Set(b.features.needs))],[.18,jaccard(new Set(a.features.capabilities),new Set(b.features.capabilities))],[.08,jaccard(new Set(a.features.audience),new Set(b.features.audience))],[.1,jaccard(new Set(a.features.mechanics),new Set(b.features.mechanics))],[.04,jaccard(new Set(a.features.economics),new Set(b.features.economics))]]);
 const domainOverlap=jaccard(new Set(a.features.domains),new Set(b.features.domains)),crossDomain=domainOverlap<.5&&a.features.domains.some(x=>!b.features.domains.includes(x))&&b.features.domains.some(x=>!a.features.domains.includes(x));
 const shared=Object.entries(a.features).flatMap(([key,values])=>values.filter(x=>b.features[key]?.includes(x)).map(value=>({type:key,value})));
 return {score:Number(score.toFixed(4)),crossDomain,sharedFeatures:shared.slice(0,12),complementarity:Number((crossDomain?Math.min(1,shared.length/4)*.7+.3:0).toFixed(4)),interpretation:score>=.55?'strong_structural_analogy':score>=.3?'partial_structural_analogy':'weak_or_unproven_analogy'};
}
export function findSimilarOpportunityDNA(opportunities=[],{minScore=.24,limit=30}={}){
 const rows=opportunities.map(item=>({...item,dna:item.dna??buildOpportunityDNA(item)})),pairs=[];
 for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
  const relation=compareOpportunityDNA(rows[i].dna,rows[j].dna);
  if(relation.score<minScore)continue;
  pairs.push({leftId:rows[i].id,rightId:rows[j].id,...relation,domains:[...new Set([...(rows[i].domains??[]),...(rows[j].domains??[])])]});
 }
 return pairs.sort((a,b)=>b.score-a.score).slice(0,Math.max(1,Math.min(100,limit)));
}
