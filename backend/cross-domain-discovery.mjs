import {extractOpportunitySignals} from './opportunity-gap-detector.mjs';\nconst clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const unique=v=>[...new Set(v.filter(Boolean))];
const list=v=>Array.isArray(v)?v:[];
function domainsOf(signal){
 const explicit=[signal.domain,signal.industry,signal.category,...list(signal.domains),...list(signal.tags),...list(signal.topics)].filter(Boolean).map(x=>String(x).toLowerCase());
 return unique(explicit);
}
export function discoverCrossDomainBridges(signals=[],knowledgeGraph={}){
 const out=[],seen=new Set(),rows=signals.map(s=>({...s,domains:domainsOf(s)}));
 for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
  const a=rows[i],b=rows[j];if(!a.id||!b.id||a.id===b.id)continue;
  const shared=a.domains.filter(x=>b.domains.includes(x));
  const left=a.domains.filter(x=>!shared.includes(x)),right=b.domains.filter(x=>!shared.includes(x));
  if(!left.length||!right.length)continue;
  const key=[a.id,b.id].sort().join('|');if(seen.has(key))continue;seen.add(key);
  const evidence=[a,b].map(x=>({id:x.id,source:x.source??x.provider??'unknown',url:x.url??null,title:x.title??null,publishedAt:x.publishedAt??x.published_at??null}));
  out.push({kind:'cross_domain_bridge',signalIds:[a.id,b.id],domains:unique([...left,...right]),leftDomains:left,rightDomains:right,sharedDomains:shared,evidence,compatibility:clamp(.42+Math.min(.28,(left.length+right.length-2)*.08)),graphConnections:[]});
 }
 const entityObservation=new Map();for(const entity of list(knowledgeGraph.entities))for(const id of list(entity.evidenceObservationIds)){const bucket=entityObservation.get(id)??[];bucket.push(entity);entityObservation.set(id,bucket);}
 for(const relation of list(knowledgeGraph.relationships)){
  const from=entityObservation.get(relation.fromObservationId??'')??[],to=entityObservation.get(relation.toObservationId??'')??[];
  if(!from.length||!to.length)continue;
  const fromDomain=unique(from.flatMap(e=>[e.domain,e.type].filter(Boolean))),toDomain=unique(to.flatMap(e=>[e.domain,e.type].filter(Boolean)));
  if(!fromDomain.length||!toDomain.length||fromDomain.some(x=>toDomain.includes(x)))continue;
  out.push({kind:'knowledge_graph_bridge',signalIds:[],domains:unique([...fromDomain,...toDomain]),evidence:[],compatibility:clamp(Number(relation.confidence??.4)),graphConnections:[{id:relation.id,type:relation.type,confidence:relation.confidence,evidenceObservationIds:relation.evidenceObservationIds??[]}],relationType:relation.type});
 }
 return out;
}
