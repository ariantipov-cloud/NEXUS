import {extractOpportunitySignals} from './opportunity-gap-detector.mjs';
import {linkObservationEvidence} from './evidence-links.mjs';
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const unique=v=>[...new Set(v.filter(Boolean))];
const list=v=>Array.isArray(v)?v:[];
const GEO_TYPES=new Set(['place','location','city','country','region','address','geographic_area','landmark','district','state','province']);
function domainsOf(signal){return extractOpportunitySignals(signal).domains;}
export function discoverCrossDomainBridges(signals=[],knowledgeGraph={}){
 const out=[],seen=new Set(),rows=signals.map(s=>({...s,domains:domainsOf(s)})),signalById=new Map(rows.map(x=>[String(x.id),x]));
 for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
  const a=rows[i],b=rows[j];if(!a.id||!b.id||a.id===b.id)continue;
  const shared=a.domains.filter(x=>b.domains.includes(x)),left=a.domains.filter(x=>!shared.includes(x)),right=b.domains.filter(x=>!shared.includes(x));
  if(!left.length||!right.length)continue;
  const link=linkObservationEvidence(a,b,knowledgeGraph);if(!link.linked)continue;
  const key=[a.id,b.id].sort().join('|');if(seen.has(key))continue;seen.add(key);
  const evidence=[a,b].map(x=>({id:x.id,source:x.source??x.provider??'unknown',url:x.url??null,title:x.title??null,publishedAt:x.publishedAt??x.published_at??null}));
  out.push({kind:'cross_domain_bridge',signalIds:[a.id,b.id],domains:unique([...left,...right]),leftDomains:left,rightDomains:right,sharedDomains:shared,evidence,compatibility:clamp(.3+link.score*.6),graphConnections:link.graphConnections??[],evidenceLinks:[{kind:link.kind,sharedTerms:link.sharedTerms,sharedEntities:link.sharedEntities,score:link.score}]});
 }
 const entities=new Map(list(knowledgeGraph.entities).map(x=>[String(x.id),x]));
 for(const relation of list(knowledgeGraph.relationships)){
  if(!list(relation.evidenceObservationIds).length)continue;
  const from=entities.get(String(relation.fromEntityId)),to=entities.get(String(relation.toEntityId));if(!from||!to||GEO_TYPES.has(String(from.type??'').toLowerCase().replaceAll(' ','_'))||GEO_TYPES.has(String(to.type??'').toLowerCase().replaceAll(' ','_')))continue;
  const fromIds=[...list(from.evidenceObservationIds),...list(from.knowledgeEvidenceObservationIds)],toIds=[...list(to.evidenceObservationIds),...list(to.knowledgeEvidenceObservationIds)];
  const left=fromIds.map(id=>signalById.get(String(id))).filter(Boolean),right=toIds.map(id=>signalById.get(String(id))).filter(Boolean);
  if(!left.length||!right.length)continue;
  const leftDomains=unique(left.flatMap(domainsOf)),rightDomains=unique(right.flatMap(domainsOf));
  if(leftDomains.length&&rightDomains.length&&leftDomains.some(x=>rightDomains.includes(x)))continue;
  const linked=unique([...left,...right].map(x=>String(x.id)));
  out.push({kind:'knowledge_graph_bridge',signalIds:linked,domains:unique([...leftDomains,...rightDomains]),evidence:linked.map(id=>signalById.get(id)).map(x=>({id:x.id,source:x.source??x.provider??'unknown',url:x.url??null,title:x.title??null,publishedAt:x.publishedAt??x.published_at??null})),compatibility:clamp(Number(relation.confidence??.4)),graphConnections:[{id:relation.id,type:relation.type,confidence:relation.confidence,evidenceObservationIds:relation.evidenceObservationIds??[]}],relationType:relation.type});
 }
 return out;
}
