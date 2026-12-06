import {generateOpportunityCandidates} from './opportunity-candidate-generator.mjs';
import {learnOpportunityPreferences,scoreOpportunityWithLearning,validateOpportunity} from './opportunity-validation.mjs';
import {buildOpportunityDNA,findSimilarOpportunityDNA} from './opportunity-dna.mjs';
import {buildCausalHypotheses,summarizeCausalNetwork} from './causal-hypothesis-engine.mjs';
import {evaluateOpportunityLifecycle} from './opportunity-lifecycle.mjs';
import {mutateOpportunities} from './opportunity-mutation.mjs';
import {formulateOpportunityThesis} from './opportunity-thesis.mjs';
import {rankOpportunities} from './opportunity-ranking.mjs';
import {buildOpportunityEvidenceGraph} from './opportunity-evidence-graph.mjs';
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const hash=value=>{let h=2166136261;for(const c of String(value)){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);};
function excluded(candidate,profile){
 const exclusions=(profile.exclusions??[]).map(x=>String(typeof x==='string'?x:x?.name??'').toLowerCase()).filter(Boolean);
 const hay=[candidate.domains,candidate.problem,candidate.solution].flat().join(' ').toLowerCase();
 return exclusions.some(x=>hay.includes(x));
}
export function createOpportunityEngine({defaultLimit=10,minScore=.2}={}){
 return {async discover({signals=[],profile={},knowledgeGraph={},feedbackEvents=[],previousLifecycleStates={},priorOpportunities=[],now=Date.now(),limit=defaultLimit}={}){
  const started=Date.now(),candidates=generateOpportunityCandidates({signals,knowledgeGraph});
  const model=profile?.privacy?.allowProfileLearning===false?null:learnOpportunityPreferences(feedbackEvents);
  const opportunities=[];
  for(const candidate of candidates){
   if(excluded(candidate,profile))continue;
   let opportunity=validateOpportunity(candidate,{signals,now,language:profile.language});
   if(opportunity.score<minScore)continue;
   opportunity.thesis=formulateOpportunityThesis(candidate,signals,{now,language:profile.language});
   opportunity.thesis.evidenceAssessment=opportunity.evidenceAssessment;
   opportunity.hypothesis.commercialThesis=opportunity.thesis;
   opportunity=scoreOpportunityWithLearning(opportunity,model);
   const identity=opportunity.candidateKey??[opportunity.kind,...(opportunity.signalIds??[]).sort()].join(':');
   opportunities.push({...opportunity,id:'opp_'+hash(identity),fingerprint:identity,explanations:[
    {code:opportunity.kind,text:'Кандидат сформирован алгоритмом '+opportunity.kind,evidence:opportunity.signalIds??[]},
    {code:'evidence_coverage',text:'Подтверждающие наблюдения: '+opportunity.dimensions.signalCount+', независимые источники: '+opportunity.dimensions.independentSourceCount,evidence:opportunity.evidence.map(x=>x.id)},
    {code:'opportunity_risk',text:'Риск ложной гипотезы: '+opportunity.risk.toFixed(2),evidence:[]},
    {code:'commercial_thesis',text:opportunity.thesis.oneLine,evidence:opportunity.thesis.evidence.supporting.map(x=>x.signalId)},
    {code:'evidence_assessment',text:'Подтверждающих источников: '+opportunity.evidenceAssessment.supportingSourceCount+'; противоречащих: '+opportunity.evidenceAssessment.contradictingSourceCount+'; качество доказательств: '+opportunity.evidenceAssessment.quality.toFixed(2),evidence:[...opportunity.evidenceAssessment.supporting,...opportunity.evidenceAssessment.contradicting].map(x=>x.id)},
    {code:'observed_pattern',text:opportunity.hypothesis.observedPattern,evidence:opportunity.hypothesis.evidenceSignalIds??[]},
    {code:'independent_sources',text:'Независимых источников: '+opportunity.hypothesis.independentSources+'; наблюдений: '+opportunity.hypothesis.observationCount,evidence:opportunity.hypothesis.evidenceSignalIds??[]}
   ]});
  }
  const causalEdges=buildCausalHypotheses(signals,{limit:60});
  const causalBySignal=new Map();
  for(const edge of causalEdges){for(const id of [edge.fromId,edge.toId]){const list=causalBySignal.get(id)??[];list.push(edge);causalBySignal.set(id,list);}}
  for(const opportunity of opportunities){
   opportunity.causalHypotheses=(opportunity.signalIds??[]).flatMap(id=>causalBySignal.get(String(id))??[]).filter((edge,index,all)=>all.findIndex(x=>x.fromId===edge.fromId&&x.toId===edge.toId)===index).slice(0,8);
   opportunity.causalNetwork=summarizeCausalNetwork(opportunity.causalHypotheses);
   opportunity.evidenceGraph=buildOpportunityEvidenceGraph(opportunity,{signals,causalEdges:opportunity.causalHypotheses});
   opportunity.explanations.push({code:'evidence_graph',text:'Собран проверяемый граф происхождения, поддержки, противоречий, временных гипотез и повторяющихся мотивов.',evidence:opportunity.signalIds??[]});
   opportunity.lifecycle=evaluateOpportunityLifecycle(opportunity,{signals,now,previousState:previousLifecycleStates[opportunity.fingerprint]??null});
   opportunity.dimensions.lifecycle=opportunity.lifecycle;
   opportunity.dna=buildOpportunityDNA(opportunity);
   opportunity.explanations.push({code:'opportunity_dna',text:'Структурный профиль возможности сформирован для поиска аналогий между отраслями.',evidence:opportunity.signalIds??[]});
   if(opportunity.causalHypotheses.length)opportunity.explanations.push({code:'causal_hypotheses',text:'Найдены временные и текстовые связи; причинность не доказана.',evidence:opportunity.causalHypotheses.flatMap(x=>[x.fromId,x.toId])});
   opportunity.explanations.push({code:'opportunity_lifecycle',text:'Текущая стадия жизненного цикла: '+opportunity.lifecycle.state,evidence:opportunity.signalIds??[]});
  }
  const mutationParents=new Map();
  for(const parent of [...priorOpportunities,...opportunities]){if(parent.fingerprint)mutationParents.set(parent.fingerprint,parent);}
  const mutations=mutateOpportunities([...mutationParents.values()],{signals,now,limit:Math.min(12,limit)});
  for(const mutation of mutations){mutation.thesis=formulateOpportunityThesis(mutation,signals,{now,language:profile.language});mutation.thesis.evidenceAssessment=mutation.evidenceAssessment;mutation.hypothesis.commercialThesis=mutation.thesis;mutation.dimensions.commercialThesisConfidence=mutation.thesis.confidence;mutation.dimensions.missingCommercialEvidence=mutation.thesis.missingEvidence.length;mutation.lifecycle=evaluateOpportunityLifecycle(mutation,{signals,now});mutation.dimensions.lifecycle=mutation.lifecycle;mutation.explanations=[{code:'opportunity_mutation',text:'Гипотеза получена комбинированием двух родительских возможностей; требуется отдельная проверка.',evidence:mutation.signalIds??[]},{code:'evidence_coverage',text:'Подтверждающие наблюдения: '+(mutation.dimensions.signalCount??0)+', независимые источники: '+(mutation.dimensions.independentSourceCount??0),evidence:(mutation.evidence??[]).map(x=>x.id)},{code:'independent_sources',text:'Независимых источников: '+(mutation.hypothesis.independentSources??0)+'; наблюдений: '+(mutation.hypothesis.observationCount??0),evidence:mutation.hypothesis.evidenceSignalIds??[]},{code:'commercial_thesis',text:mutation.thesis.oneLine,evidence:mutation.thesis.evidence.supporting.map(x=>x.signalId)},{code:'evidence_assessment',text:'Подтверждающих источников: '+mutation.evidenceAssessment.supportingSourceCount+'; противоречащих: '+mutation.evidenceAssessment.contradictingSourceCount,evidence:[...mutation.evidenceAssessment.supporting,...mutation.evidenceAssessment.contradicting].map(x=>x.id)}];}
  opportunities.push(...mutations);
  const dnaRelations=findSimilarOpportunityDNA(opportunities.filter(x=>x.kind!=='opportunity_mutation'),{minScore:.24,limit:40});
  const dnaById=new Map();
  for(const relation of dnaRelations){for(const id of [relation.leftId,relation.rightId]){const list=dnaById.get(id)??[];list.push(relation);dnaById.set(id,list);}}
  for(const opportunity of opportunities){
   if(!opportunity.evidenceGraph){opportunity.evidenceGraph=buildOpportunityEvidenceGraph(opportunity,{signals,causalEdges:opportunity.causalHypotheses??[]});opportunity.explanations.push({code:'evidence_graph',text:'Собран проверяемый граф происхождения, поддержки, противоречий, временных гипотез и повторяющихся мотивов.',evidence:opportunity.signalIds??[]});}
   opportunity.structuralAnalogies=(dnaById.get(opportunity.id)??[]).slice(0,5);
   opportunity.hypothesis.intelligence={dna:opportunity.dna??null,causalHypotheses:opportunity.causalHypotheses??[],causalNetwork:opportunity.causalNetwork??null,lifecycle:opportunity.lifecycle??null,structuralAnalogies:opportunity.structuralAnalogies??[],mutation:opportunity.mutation??null};
   opportunity.dimensions.commercialThesisConfidence=opportunity.thesis?.confidence??0;
   opportunity.dimensions.missingCommercialEvidence=opportunity.thesis?.missingEvidence?.length??0;
   opportunity.dimensions.intelligence={dnaScore:opportunity.dna?.complexity??0,causalEdgeCount:opportunity.causalHypotheses?.length??0,structuralAnalogyCount:opportunity.structuralAnalogies.length,mutationNovelty:opportunity.mutation?.novelty??null};
   opportunity.hypothesis.explanations=opportunity.explanations??[];
  }
  const rankedOpportunities=rankOpportunities(opportunities,{signals,now});
  const selected=rankedOpportunities.slice(0,Math.max(1,Math.min(50,limit)));
  return {items:selected,diagnostics:{candidateCount:candidates.length,opportunities:opportunities.length,actionable:selected.filter(x=>x.actionable).length,validated:selected.filter(x=>x.validated).length,invalidated:opportunities.filter(x=>x.status==='invalidated').length,feedbackEventsUsed:model?.eventsUsed??0,personalized:!!model,personalizedCandidates:opportunities.filter(x=>(x.learning?.featuresUsed??0)>0).length,elapsedMs:Date.now()-started,engineVersion:'2.6.0',crossDomainIntersections:candidates.filter(x=>x.candidateVariants?.includes('cross_domain:multi_source_intersection')).length,causalHypotheses:causalEdges.length,structuralAnalogies:dnaRelations.length,mutations:mutations.length,rankTiers:Object.fromEntries(['priority','investigate','watch'].map(tier=>[tier,rankedOpportunities.filter(x=>x.rankTier===tier).length])),topRankScore:rankedOpportunities[0]?.rankScore??null,lifecycleStates:Object.fromEntries([...new Set(opportunities.map(x=>x.lifecycle?.state??x.status))].map(state=>[state,opportunities.filter(x=>(x.lifecycle?.state??x.status)===state).length]))}};
 }};
}
export {generateOpportunityCandidates};
