import {detectOpportunityGaps,extractOpportunitySignals} from './opportunity-gap-detector.mjs';
import {discoverCrossDomainBridges} from './cross-domain-discovery.mjs';
import {detectSignalConstellations} from './signal-constellations.mjs';
import {discoverCrossDomainIntersections} from './cross-domain-intersections.mjs';
const unique=v=>[...new Set(v.filter(Boolean))];
const byId=(signals)=>new Map(signals.map(x=>[String(x.id),x]));
function evidenceFor(rows){return rows.map(x=>({id:x.id,source:x.source??x.provider??x.sourceType??'unknown',url:x.url??null,title:x.title??null,publishedAt:x.publishedAt??x.published_at??null}));}
const NEGATIVE_EVIDENCE=/(failed|shut down|closed|cancelled|no demand|unprofitable|discontinued|rejected|low adoption|опроверг|закрыл|закрыт|отмен|не востреб|убыт|провал|нет спроса|низк.*спрос)/iu;
function relatedContradictions(baseIds,normalized,signalIndex){
 const base=baseIds.map(id=>normalized.find(x=>x.id===String(id))).filter(Boolean),entities=new Set(base.flatMap(x=>x.entities.map(v=>String(v).toLowerCase()))),domains=new Set(base.flatMap(x=>x.domains));
 const tokens=new Set(base.flatMap(x=>(x.text.toLowerCase().match(/[\\p{L}\\p{N}]{4,}/gu)??[])).filter(x=>!['that','this','with','from','their','have','been','need','needs','service','product','guest','support'].includes(x)));
 return normalized.filter(row=>{
  if(baseIds.includes(row.id))return false;
  const raw=row.raw??signalIndex.get(row.id)??{},polarity=String(raw.evidencePolarity??raw.polarity??raw.stance??raw.evidenceRole??'').toLowerCase();
  const negative=['contradicting','contradiction','negative','against','refute','refuting'].includes(polarity)||NEGATIVE_EVIDENCE.test(row.text);
  if(!negative)return false;
  const sharedEntity=row.entities.some(x=>entities.has(String(x).toLowerCase()));
  const sameDomain=row.domains.some(x=>domains.has(x));
  const rowTokens=new Set((row.text.toLowerCase().match(/[\\p{L}\\p{N}]{4,}/gu)??[]).filter(x=>!['that','this','with','from','their','have','been','need','needs','service','product','guest','support'].includes(x)));
  let overlap=0;for(const token of rowTokens)if(tokens.has(token))overlap++;
  const lexical=overlap/Math.max(1,rowTokens.size+tokens.size-overlap);
  return sharedEntity||(sameDomain&&lexical>=.12);
 }).map(x=>x.id);
}
export function generateOpportunityCandidates({signals=[],knowledgeGraph={}}={}){
 const raw=signals.map(x=>({...x,id:String(x.id??'')})).filter(x=>x.id),signalIndex=byId(raw),normalized=raw.map(extractOpportunitySignals);
 const gaps=detectOpportunityGaps(raw),bridges=discoverCrossDomainBridges(raw,knowledgeGraph),out=[];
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
 // Demand-to-supply matching: explicit/lexical supply can satisfy a distinct demand.
 const demands=normalized.filter(x=>x.demand.length),supplies=normalized.filter(x=>x.supply.length);
 for(const demand of demands)for(const supply of supplies){
  if(demand.id===supply.id)continue;
  const sameDomain=demand.domains.some(x=>supply.domains.includes(x));
  const sharedTerms=new Set(demand.text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)??[]);
  const supplyTerms=supply.text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)??[];
  const lexicalOverlap=supplyTerms.filter(x=>sharedTerms.has(x)).length;
  const compatible=demand.demand.some(x=>x.type==='unmet_need'||x.type==='access_barrier'||x.type==='cost_pressure'||x.type==='manual_work');
  if(!compatible||(!sameDomain&&!demand.domains.length&&!supply.domains.length))continue;
  const baseIds=[demand.id,supply.id],contradictingSignalIds=relatedContradictions(baseIds,normalized,signalIndex),ids=unique([...baseIds,...contradictingSignalIds]),rows=ids.map(id=>signalIndex.get(id)).filter(Boolean);
  out.push({kind:'supply_demand_match',subtype:'demand_to_capability',signalIds:ids,contradictingSignalIds,domains:unique([...demand.domains,...supply.domains]),evidence:evidenceFor(rows),compatibility:Math.min(.9,.48+lexicalOverlap*.05+(sameDomain ? .12 : 0)),demandTypes:demand.demand.map(x=>x.type),supplyTypes:supply.supply.map(x=>x.type),structured:demand.explicitDemand||supply.explicitSupply,entities:unique([...(demand.entities??[]),...(supply.entities??[])]),targetAudience:demand.raw.targetAudience??demand.raw.audience??demand.raw.customerSegments??null,competitiveEvidence:[...(demand.raw.competitors??[]),...(demand.raw.existingSolutions??[]),...(demand.raw.alternatives??[])]});
 }
 const constellations=detectSignalConstellations(raw);
 for(const constellation of constellations){
  out.push({...constellation,entities:unique((constellation.signalIds??[]).flatMap(id=>{const row=signalIndex.get(String(id));return Array.isArray(row?.entities)?row.entities.map(e=>typeof e==='string'?e:e?.name):[];})),targetAudience:null,competitiveEvidence:[]});
 }
 const dedup=new Map();
 for(const item of out){
  const key=[item.kind,item.subtype??'',...unique(item.signalIds??[]).sort(),...(item.graphConnections??[]).map(x=>x.id)].join(':');
  const prior=dedup.get(key);
  if(!prior||item.compatibility>prior.compatibility)dedup.set(key,item);
 }
 return [...dedup.values()].map((item,index)=>{const rows=(item.signalIds??[]).map(id=>signalIndex.get(String(id))).filter(Boolean);const entities=unique([...rows.flatMap(row=>Array.isArray(row.entities)?row.entities.map(x=>typeof x==='string'?x:x?.name):[]),...(item.entities??[])].map(x=>String(x).toLowerCase()));const stable=item.candidateKey?[item.candidateKey]:[item.kind,item.subtype,...unique(item.domains??[]).sort(),...unique(item.demandTypes??[]).sort(),...unique(item.supplyTypes??[]).sort(),...entities.sort()];return {...item,entities,candidateKey:stable.join(':'),candidateIndex:index};});
}
