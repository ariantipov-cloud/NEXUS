import {detectOpportunityGaps,extractOpportunitySignals} from './opportunity-gap-detector.mjs';
import {linkObservationEvidence} from './evidence-links.mjs';
import {discoverCrossDomainBridges} from './cross-domain-discovery.mjs';
import {detectSignalConstellations} from './signal-constellations.mjs';
import {buildCausalHypotheses} from './causal-hypothesis-engine.mjs';
import {discoverCrossDomainIntersections} from './cross-domain-intersections.mjs';
import {publisherIdentity} from './evidence-normalization.mjs';
const unique=v=>[...new Set(v.filter(Boolean))];
const publisherFamilyIdentity=row=>{
 const family=[row.publisherFamily,row.publisherGroup,row.publisherOwner,row.parentPublisher,row.sourceFamily,row.sourceNetwork,row.originalPublisher,row.syndicationSource,row.sourceOwner,row.publisherNetworkId,row.provenance?.publisherFamily,row.provenance?.publisherOwner,row.provenance?.originalPublisher,row.provenance?.syndicationSource].find(value=>typeof value==='string'&&value.trim());
 return family?'family:'+family.normalize('NFKC').trim().toLowerCase():publisherIdentity(row);
};
const byId=(signals)=>new Map(signals.map(x=>[String(x.id),x]));
function evidenceFor(rows){return rows.map(x=>({id:x.id,source:x.source??x.provider??x.sourceType??'unknown',url:x.url??null,title:x.title??null,publishedAt:x.publishedAt??x.published_at??null}));}
const NEGATIVE_EVIDENCE=/(failed|shut down|closed|cancelled|no demand|unprofitable|discontinued|rejected|low adoption|опроверг|закрыл|закрыт|отмен|не востреб|убыт|провал|нет спроса|низк.*спрос)/iu;
function overlapCount(a,b){let count=0;for(const x of a)if(b.has(x))count++;return count;}
function candidateSets(item){
 return {
  signals:new Set((item.signalIds??[]).map(String)),
  entities:new Set((item.entities??[]).map(x=>String(x).toLowerCase())),
  domains:new Set((item.domains??[]).map(x=>String(x).toLowerCase())),
  types:new Set([...(item.demandTypes??[]),...(item.supplyTypes??[])].map(String))
 };
}
function candidatesAreSameOpportunity(a,b){
 const x=candidateSets(a),y=candidateSets(b),shared=overlapCount(x.signals,y.signals),union=new Set([...x.signals,...y.signals]).size,jaccard=shared/Math.max(1,union);
 const sharedEntity=overlapCount(x.entities,y.entities)>0,sharedDomain=overlapCount(x.domains,y.domains)>0,sharedType=overlapCount(x.types,y.types)>0;
 return jaccard>=.6&&(sharedEntity||(sharedDomain&&sharedType));
}
function mergeCandidateGroup(group){
 const preferred=[...group].sort((a,b)=>(b.kind==='market_gap'?1:0)-(a.kind==='market_gap'?1:0)||(b.subtype==='multi_source_intersection'?1:0)-(a.subtype==='multi_source_intersection'?1:0)||Number(b.compatibility??0)-Number(a.compatibility??0))[0];
 const variants=unique(group.map(x=>x.kind+':'+(x.subtype??'unknown')));
 const evidenceById=new Map();for(const item of group)for(const ev of item.evidence??[])if(ev?.id&&!evidenceById.has(String(ev.id)))evidenceById.set(String(ev.id),ev);
 const graphById=new Map();for(const item of group)for(const edge of item.graphConnections??[])if(edge?.id&&!graphById.has(String(edge.id)))graphById.set(String(edge.id),edge);
 const causalByKey=new Map();for(const item of group)for(const edge of item.causalEdges??[]){const key=String(edge.fromId)+'>'+String(edge.toId);if(!causalByKey.has(key))causalByKey.set(key,edge);}
 return {...preferred,
  signalIds:unique(group.flatMap(x=>x.signalIds??[]).map(String)),
  contradictingSignalIds:unique(group.flatMap(x=>x.contradictingSignalIds??[]).map(String)),
  domains:unique(group.flatMap(x=>x.domains??[])),
  entities:unique(group.flatMap(x=>x.entities??[])),
  demandTypes:unique(group.flatMap(x=>x.demandTypes??[])),
  supplyTypes:unique(group.flatMap(x=>x.supplyTypes??[])),
  evidence:[...evidenceById.values()],
  graphConnections:[...graphById.values()],
  causalEdges:[...causalByKey.values()],
  hasCausalChain:causalByKey.size>0,
  causalityProven:false,
  compatibility:Math.max(...group.map(x=>Number(x.compatibility??0))),
  hasDemand:group.some(x=>x.hasDemand||x.kind==='market_gap'||x.kind==='supply_demand_match'),
  hasSupply:group.some(x=>x.hasSupply||x.kind==='market_gap'||x.kind==='supply_demand_match'),
  structured:group.some(x=>x.structured),
  targetAudience:group.map(x=>x.targetAudience).find(Boolean)??null,
  problem:group.map(x=>x.problem).find(Boolean)??null,
  solution:group.map(x=>x.solution).find(Boolean)??null,
  competitiveEvidence:unique(group.flatMap(x=>x.competitiveEvidence??[])),
  candidateVariants:variants,
  intersection:group.map(x=>x.intersection).find(Boolean)??preferred.intersection,
  weakSignal:group.map(x=>x.weakSignal).find(Boolean)??preferred.weakSignal
 };
}
function deduplicateRelatedCandidates(items){
 const parent=items.map((_,i)=>i),find=x=>parent[x]===x?x:(parent[x]=find(parent[x])),join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent[b]=a;};
 for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++)if(candidatesAreSameOpportunity(items[i],items[j]))join(i,j);
 const groups=new Map();items.forEach((item,i)=>{const root=find(i),group=groups.get(root)??[];group.push(item);groups.set(root,group);});
 return [...groups.values()].map(mergeCandidateGroup);
}
function relatedContradictions(baseIds,normalized,signalIndex){
 const base=baseIds.map(id=>normalized.find(x=>x.id===String(id))).filter(Boolean),entities=new Set(base.flatMap(x=>x.entities.map(v=>String(v).toLowerCase()))),domains=new Set(base.flatMap(x=>x.domains));
 const tokens=new Set(base.flatMap(x=>(x.text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)??[])).filter(x=>!['that','this','with','from','their','have','been','need','needs','service','product','guest','support'].includes(x)));
 return normalized.filter(row=>{
  if(baseIds.includes(row.id))return false;
  const raw=row.raw??signalIndex.get(row.id)??{},polarity=String(raw.evidencePolarity??raw.polarity??raw.stance??raw.evidenceRole??'').toLowerCase();
  const negative=['contradicting','contradiction','negative','against','refute','refuting'].includes(polarity)||NEGATIVE_EVIDENCE.test(row.text);
  if(!negative)return false;
  const sharedEntity=row.entities.some(x=>entities.has(String(x).toLowerCase()));
  const sameDomain=row.domains.some(x=>domains.has(x));
  const rowTokens=new Set((row.text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)??[]).filter(x=>!['that','this','with','from','their','have','been','need','needs','service','product','guest','support'].includes(x)));
  let overlap=0;for(const token of rowTokens)if(tokens.has(token))overlap++;
  const lexical=overlap/Math.max(1,rowTokens.size+tokens.size-overlap);
  return sharedEntity||(sameDomain&&lexical>=.12);
 }).map(x=>x.id);
}
export function generateOpportunityCandidates({signals=[],knowledgeGraph={}}={}){
 const raw=signals.map(x=>({...x,id:String(x.id??'')})).filter(x=>x.id),signalIndex=byId(raw),normalized=raw.map(extractOpportunitySignals);
 const gaps=detectOpportunityGaps(raw,knowledgeGraph),bridges=discoverCrossDomainBridges(raw,knowledgeGraph),out=[];
 for(const gap of gaps){
  const baseIds=unique([...gap.demandSignalIds,...gap.supplySignalIds]),contradictingSignalIds=relatedContradictions(baseIds,normalized,signalIndex),ids=unique([...baseIds,...contradictingSignalIds]),rows=ids.map(id=>signalIndex.get(id)).filter(Boolean);
  if(rows.length<2&&!gap.structured)continue;
  out.push({kind:'market_gap',subtype:gap.gapType,signalIds:ids,contradictingSignalIds,domains:gap.domains,evidence:evidenceFor(rows),compatibility:gap.compatibility,structured:gap.structured,problem:gap.problem,solution:gap.solution,demandTypes:gap.demandTypes,supplyTypes:gap.supplyTypes,entities:unique(rows.flatMap(x=>Array.isArray(x.entities)?x.entities.map(e=>typeof e==='string'?e:e?.name):[])),targetAudience:rows.map(x=>x.targetAudience??x.audience??x.customerSegments).find(Boolean)??null,competitiveEvidence:rows.flatMap(x=>[...(Array.isArray(x.competitors)?x.competitors:[]),...(Array.isArray(x.existingSolutions)?x.existingSolutions:[]),...(Array.isArray(x.alternatives)?x.alternatives:[])]).filter(Boolean)});
 }
 for(const bridge of bridges){
  const baseIds=bridge.signalIds??[],contradictingSignalIds=relatedContradictions(baseIds,normalized,signalIndex),ids=unique([...baseIds,...contradictingSignalIds]),rows=ids.map(id=>signalIndex.get(id)).filter(Boolean);
  if(ids.length<2&&!(bridge.graphConnections??[]).length)continue;
  const hasDemand=rows.some(row=>normalized.find(x=>x.id===row.id)?.demand.length);
  const hasSupply=rows.some(row=>normalized.find(x=>x.id===row.id)?.supply.length);
  if(!hasDemand&&!hasSupply&&!(bridge.graphConnections??[]).length)continue;
  out.push({kind:'cross_domain',subtype:bridge.kind,signalIds:ids,contradictingSignalIds,domains:bridge.domains,evidence:evidenceFor(rows),compatibility:bridge.compatibility,graphConnections:bridge.graphConnections??[],hasDemand,hasSupply,entities:unique(rows.flatMap(x=>Array.isArray(x.entities)?x.entities.map(e=>typeof e==='string'?e:e?.name):[])),targetAudience:rows.map(x=>x.targetAudience??x.audience??x.customerSegments).find(Boolean)??null,competitiveEvidence:rows.flatMap(x=>[...(Array.isArray(x.competitors)?x.competitors:[]),...(Array.isArray(x.existingSolutions)?x.existingSolutions:[]),...(Array.isArray(x.alternatives)?x.alternatives:[])]).filter(Boolean)});
 }
 const intersections=discoverCrossDomainIntersections(raw,knowledgeGraph);
 for(const intersection of intersections){
  const baseIds=intersection.signalIds.map(String),contradictingSignalIds=relatedContradictions(baseIds,normalized,signalIndex),ids=unique([...baseIds,...contradictingSignalIds]),rows=ids.map(id=>signalIndex.get(String(id))).filter(Boolean);
  if(!intersection.hasDemand&&!intersection.hasSupply&&!intersection.pairLinks.some(x=>x.graphRelationshipIds.length))continue;
  const graphConnections=intersection.pairLinks.filter(x=>x.graphRelationshipIds.length).map(x=>({id:x.graphRelationshipIds.join('+'),type:'cross_domain_evidence_path',confidence:x.graphConfidence,evidenceObservationIds:x.graphEvidenceObservationIds??[]})).slice(0,20);
  out.push({kind:'cross_domain',subtype:'multi_source_intersection',signalIds:ids,contradictingSignalIds,domains:intersection.domains,evidence:evidenceFor(rows),compatibility:intersection.compatibility,graphConnections,hasDemand:intersection.hasDemand,hasSupply:intersection.hasSupply,demandTypes:intersection.demandTypes,supplyTypes:intersection.supplyTypes,structured:rows.some(x=>(x.demandSignals??[]).length||(x.supplySignals??[]).length||(x.needs??[]).length||(x.problems??[]).length||(x.capabilities??[]).length||(x.solutions??[]).length),problem:intersection.demandTypes.join(', '),solution:intersection.supplyTypes.join(', '),entities:unique([...rows.flatMap(x=>Array.isArray(x.entities)?x.entities.map(e=>typeof e==='string'?e:e?.name):[]),...intersection.sharedEntities.map(x=>x.value)]),candidateKey:['multi_source_intersection',...intersection.domains.slice().sort(),...intersection.motifs.map(x=>x.value).sort(),...intersection.sharedEntities.map(x=>x.value).sort()].join(':'),targetAudience:rows.map(x=>x.targetAudience??x.audience??x.customerSegments).find(Boolean)??null,competitiveEvidence:rows.flatMap(x=>[...(Array.isArray(x.competitors)?x.competitors:[]),...(Array.isArray(x.existingSolutions)?x.existingSolutions:[]),...(Array.isArray(x.alternatives)?x.alternatives:[])]).filter(Boolean),intersection,weakSignal:{score:intersection.compatibility,acceleration:0,novelty:intersection.domainDistance,motifs:intersection.motifs.filter(x=>x.type==='term').map(x=>({term:x.value,sourceCount:x.sourceCount}))}});
 }
 // Demand-to-supply matching uses evidence links and graph relations, not token overlap alone.
 const demands=normalized.filter(x=>x.demand.length),supplies=normalized.filter(x=>x.supply.length);
 for(const demand of demands)for(const supply of supplies){
  if(demand.id===supply.id)continue;
  const compatible=demand.demand.some(x=>['unmet_need','access_barrier','cost_pressure','manual_work'].includes(x.type));
  const link=linkObservationEvidence(demand.raw,supply.raw,knowledgeGraph);
  if(!compatible||!link.linked)continue;
  const baseIds=[demand.id,supply.id],contradictingSignalIds=relatedContradictions(baseIds,normalized,signalIndex),ids=unique([...baseIds,...contradictingSignalIds]),rows=ids.map(id=>signalIndex.get(id)).filter(Boolean);
  out.push({kind:'supply_demand_match',subtype:'demand_to_capability',signalIds:ids,contradictingSignalIds,domains:unique([...demand.domains,...supply.domains]),evidence:evidenceFor(rows),compatibility:Math.min(.95,.38+link.score*.55),demandTypes:demand.demand.map(x=>x.type),supplyTypes:supply.supply.map(x=>x.type),structured:demand.explicitDemand&&supply.explicitSupply,graphConnections:link.graphConnections??[],evidenceLinks:[{leftId:demand.id,rightId:supply.id,kind:link.kind,sharedTerms:link.sharedTerms,sharedEntities:link.sharedEntities,score:link.score}],entities:unique([...(demand.entities??[]),...(supply.entities??[])]),targetAudience:demand.raw.targetAudience??demand.raw.audience??demand.raw.customerSegments??null,competitiveEvidence:[...(demand.raw.competitors??[]),...(demand.raw.existingSolutions??[]),...(demand.raw.alternatives??[])]});
 }
 const causalEdges=buildCausalHypotheses(raw,{limit:200});
 if(causalEdges.length){
  const parent=new Map(),find=id=>{if(!parent.has(id))parent.set(id,id);const p=parent.get(id);if(p!==id)parent.set(id,find(p));return parent.get(id);},join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent.set(b,a);};
  for(const edge of causalEdges)join(String(edge.fromId),String(edge.toId));
  const components=new Map();
  for(const edge of causalEdges){const root=find(String(edge.fromId)),group=components.get(root)??{ids:new Set(),edges:[]};group.ids.add(String(edge.fromId));group.ids.add(String(edge.toId));group.edges.push(edge);components.set(root,group);}
  for(const group of components.values()){
   const ids=[...group.ids],rows=ids.map(id=>signalIndex.get(id)).filter(Boolean),publishers=unique(rows.map(publisherFamilyIdentity).filter(identity=>identity&&identity!=='unknown'));
   const supported=group.edges.some(edge=>['source_stated_mechanism','plausible_mechanism_hypothesis'].includes(edge.status)&&!edge.contradicted);
   if(ids.length<3||publishers.length<2||!supported)continue;
   const contradictingSignalIds=relatedContradictions(ids,normalized,signalIndex);
   out.push({kind:'causal_chain',subtype:'evidence_linked_event_sequence',signalIds:unique([...ids,...contradictingSignalIds]),contradictingSignalIds,domains:unique(rows.flatMap(row=>normalized.find(x=>x.id===String(row.id))?.domains??[])),evidence:evidenceFor(rows),compatibility:Number((group.edges.reduce((sum,edge)=>sum+edge.confidence,0)/group.edges.length).toFixed(4)),causalEdges:group.edges,graphConnections:group.edges.map(edge=>({id:edge.fromId+'>'+edge.toId,type:edge.claimType,confidence:edge.confidence,evidenceObservationIds:[edge.fromId,edge.toId]})),hasDemand:rows.some(row=>normalized.find(x=>x.id===String(row.id))?.demand.length),hasSupply:rows.some(row=>normalized.find(x=>x.id===String(row.id))?.supply.length),entities:unique(rows.flatMap(row=>Array.isArray(row.entities)?row.entities.map(entity=>typeof entity==='string'?entity:entity?.name):[])),targetAudience:null,competitiveEvidence:[],causalityProven:false});
  }
 }
 const constellations=detectSignalConstellations(raw);
 for(const constellation of constellations){
  out.push({...constellation,entities:unique((constellation.signalIds??[]).flatMap(id=>{const row=signalIndex.get(String(id));return Array.isArray(row?.entities)?row.entities.map(e=>typeof e==='string'?e:e?.name):[];})),targetAudience:null,competitiveEvidence:[]});
 }
 const deduplicated=deduplicateRelatedCandidates(out);
 return deduplicated.map((item,index)=>{const rows=(item.signalIds??[]).map(id=>signalIndex.get(String(id))).filter(Boolean);const entities=unique([...rows.flatMap(row=>Array.isArray(row.entities)?row.entities.map(x=>typeof x==='string'?x:x?.name):[]),...(item.entities??[])].map(x=>String(x).toLowerCase()));const stable=item.candidateKey?[item.candidateKey]:[item.kind,item.subtype,...unique(item.domains??[]).sort(),...unique(item.demandTypes??[]).sort(),...unique(item.supplyTypes??[]).sort(),...entities.sort()];return {...item,entities,candidateKey:stable.join(':'),candidateIndex:index};});
}
