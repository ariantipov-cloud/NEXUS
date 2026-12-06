import {detectOpportunityGaps,extractOpportunitySignals} from './opportunity-gap-detector.mjs';
import {linkObservationEvidence} from './evidence-links.mjs';
import {discoverCrossDomainBridges} from './cross-domain-discovery.mjs';
import {detectSignalConstellations} from './signal-constellations.mjs';
const unique=v=>[...new Set(v.filter(Boolean))];
const byId=(signals)=>new Map(signals.map(x=>[String(x.id),x]));
function evidenceFor(rows){return rows.map(x=>({id:x.id,source:x.source??x.provider??x.sourceType??'unknown',url:x.url??null,title:x.title??null,publishedAt:x.publishedAt??x.published_at??null}));}
export function generateOpportunityCandidates({signals=[],knowledgeGraph={}}={}){
 const raw=signals.map(x=>({...x,id:String(x.id??'')})).filter(x=>x.id),signalIndex=byId(raw),normalized=raw.map(extractOpportunitySignals);
 const gaps=detectOpportunityGaps(raw,knowledgeGraph),bridges=discoverCrossDomainBridges(raw,knowledgeGraph),out=[];
 for(const gap of gaps){
  const ids=unique([...gap.demandSignalIds,...gap.supplySignalIds]),rows=ids.map(id=>signalIndex.get(id)).filter(Boolean);
  if(rows.length<2&&!gap.structured)continue;
  out.push({kind:'market_gap',subtype:gap.gapType,signalIds:ids,domains:gap.domains,evidence:gap.evidence,compatibility:gap.compatibility,structured:gap.structured,problem:gap.problem,solution:gap.solution,demandTypes:gap.demandTypes,supplyTypes:gap.supplyTypes,entities:unique(rows.flatMap(x=>Array.isArray(x.entities)?x.entities.map(e=>typeof e==='string'?e:e?.name):[])),targetAudience:rows.map(x=>x.targetAudience??x.audience??x.customerSegments).find(Boolean)??null,competitiveEvidence:rows.flatMap(x=>[...(Array.isArray(x.competitors)?x.competitors:[]),...(Array.isArray(x.existingSolutions)?x.existingSolutions:[]),...(Array.isArray(x.alternatives)?x.alternatives:[])]).filter(Boolean)});
 }
 for(const bridge of bridges){
  const ids=bridge.signalIds??[],rows=ids.map(id=>signalIndex.get(id)).filter(Boolean);
  if(ids.length<2&&!(bridge.graphConnections??[]).length)continue;
  const hasDemand=rows.some(row=>normalized.find(x=>x.id===row.id)?.demand.length);
  const hasSupply=rows.some(row=>normalized.find(x=>x.id===row.id)?.supply.length);
  if(!hasDemand&&!hasSupply&&!(bridge.graphConnections??[]).length)continue;
  out.push({kind:'cross_domain',subtype:bridge.kind,signalIds:ids,domains:bridge.domains,evidence:bridge.evidence.length?bridge.evidence:evidenceFor(rows),compatibility:bridge.compatibility,graphConnections:bridge.graphConnections??[],hasDemand,hasSupply,entities:unique(rows.flatMap(x=>Array.isArray(x.entities)?x.entities.map(e=>typeof e==='string'?e:e?.name):[])),targetAudience:rows.map(x=>x.targetAudience??x.audience??x.customerSegments).find(Boolean)??null,competitiveEvidence:rows.flatMap(x=>[...(Array.isArray(x.competitors)?x.competitors:[]),...(Array.isArray(x.existingSolutions)?x.existingSolutions:[]),...(Array.isArray(x.alternatives)?x.alternatives:[])]).filter(Boolean)});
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
 const constellations=detectSignalConstellations(raw);
 for(const constellation of constellations){
  out.push({...constellation,entities:unique((constellation.signalIds??[]).flatMap(id=>{const row=signalIndex.get(String(id));return Array.isArray(row?.entities)?row.entities.map(e=>typeof e==='string'?e:e?.name):[];})),targetAudience:null,competitiveEvidence:[]});
 }
 const dedup=new Map();
 for(const item of out){
  const key=[item.kind,...unique(item.signalIds??[]).sort(),...(item.graphConnections??[]).map(x=>x.id)].join(':');
  const prior=dedup.get(key);
  if(!prior||item.compatibility>prior.compatibility)dedup.set(key,item);
 }
 return [...dedup.values()].map((item,index)=>{const rows=(item.signalIds??[]).map(id=>signalIndex.get(String(id))).filter(Boolean);const entities=unique(rows.flatMap(row=>Array.isArray(row.entities)?row.entities.map(x=>typeof x==='string'?x:x?.name):[]).map(x=>String(x).toLowerCase()));const stable=item.candidateKey?[item.candidateKey]:[item.kind,item.subtype,...unique(item.domains??[]).sort(),...unique(item.demandTypes??[]).sort(),...unique(item.supplyTypes??[]).sort(),...entities.sort()];return {...item,entities,candidateKey:stable.join(':'),candidateIndex:index};});
}
