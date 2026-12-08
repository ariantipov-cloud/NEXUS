import {buildOpportunityDNA,compareOpportunityDNA} from './opportunity-dna.mjs';
import {validateOpportunity} from './opportunity-validation.mjs';
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const hash=s=>{let h=2166136261;for(const c of String(s)){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return(h>>>0).toString(36);};
export function mutateOpportunities(opportunities=[],{signals=[],now=Date.now(),limit=12,minParentScore=.42}={}){
 const parents=opportunities.filter(x=>x.kind!=='opportunity_mutation'&&x.confidence>=.48&&x.score>=minParentScore&&!['invalidated','expired'].includes(x.status)).slice(0,30),out=[];
 for(let i=0;i<parents.length;i++)for(let j=i+1;j<parents.length;j++){
  const a=parents[i],b=parents[j],dnaA=a.dna??buildOpportunityDNA(a),dnaB=b.dna??buildOpportunityDNA(b),relation=compareOpportunityDNA(dnaA,dnaB);
  const domains=[...new Set([...(a.domains??[]),...(b.domains??[])])],distinct=(a.domains??[]).some(x=>!(b.domains??[]).includes(x))&&(b.domains??[]).some(x=>!(a.domains??[]).includes(x));
  const sharedNeed=relation.sharedFeatures.some(x=>['needs','motifs','audience'].includes(x.type)),complementary=(a.dimensions?.demand??0)>.35&&(b.dimensions?.feasibility??0)>.35||(b.dimensions?.demand??0)>.35&&(a.dimensions?.feasibility??0)>.35;
  if(!distinct||(!sharedNeed&&!complementary)||relation.score<.12)continue;
  const ids=[...new Set([...(a.signalIds??a.hypothesis?.evidenceSignalIds??[]),...(b.signalIds??b.hypothesis?.evidenceSignalIds??[])].map(String))],available=ids.filter(id=>signals.some(s=>String(s.id)===id));
  if(available.length<3)continue;
  const candidate={kind:'opportunity_mutation',subtype:'cross_opportunity_recombination',signalIds:available,domains,compatibility:clamp(.45*relation.score+.3*(a.score+b.score)/2+.25*relation.complementarity),structured:false,hasDemand:!!(a.dimensions?.demand||b.dimensions?.demand),hasSupply:!!(a.dimensions?.feasibility||b.dimensions?.feasibility),demandTypes:[...(a.demandTypes??[]),...(b.demandTypes??[])],supplyTypes:[...(a.supplyTypes??[]),...(b.supplyTypes??[])],entities:[...(a.entities??[]),...(b.entities??[])],candidateKey:'mutation:'+ [a.fingerprint??a.id,b.fingerprint??b.id].sort().join(':')};
  const validated=validateOpportunity(candidate,{signals,now});
  const dna=buildOpportunityDNA({...validated,domains,entities:candidate.entities});
  out.push({...validated,id:'opp_mut_'+hash(candidate.candidateKey),fingerprint:candidate.candidateKey,parents:[a.id,b.id],mutation:{type:'cross_domain_recombination',dnaRelation:relation,novelty:clamp(relation.complementarity+(1-relation.score)*.35),parentIds:[a.id,b.id],hypothesis:'A capability, audience, or unmet need from one opportunity may transfer into the other domain. This is a testable transfer hypothesis, not proof of a viable business.'},dna,status:'emerging',validated:false,actionable:false,score:Number((validated.score*.82).toFixed(4)),confidence:Number((validated.confidence*.72).toFixed(4)),risk:Math.max(validated.risk,.45),nextActions:[...validated.nextActions,'Test the transfer mechanism with one low-cost cross-domain pilot.','Interview users in both parent domains before treating this recombination as a market opportunity.']});
 }
 const unique=new Map();for(const x of out){if(!unique.has(x.fingerprint)||unique.get(x.fingerprint).score<x.score)unique.set(x.fingerprint,x);}
 return [...unique.values()].sort((a,b)=>b.mutation.novelty-a.mutation.novelty||b.score-a.score).slice(0,Math.max(1,Math.min(30,limit)));
}
