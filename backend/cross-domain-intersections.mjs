import {normalizedTokens} from './text-normalization.mjs';
import {extractOpportunitySignals} from './opportunity-gap-detector.mjs';

const STOP=new Set('the and for with from into over under that this these those have has are was were will can new latest says said about after before across near via при для это этот эта эти который которая которые что как где когда после перед между через также если или из под над без при от до во на по к со'.split(' '));
const GENERIC=new Set(['news','update','updates','report','reports','today','latest','market','company','business','technology','новости','новость','обновление','обновления','рынок','компания','технологии','сегодня']);
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(Number(n))?Number(n):a));
const uniq=a=>[...new Set((a??[]).filter(Boolean))];
const norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase().trim();
const tokenSet=s=>new Set(normalizedTokens(s).filter(t=>!STOP.has(t)&&!GENERIC.has(t)&&t.length>=4));
const jaccard=(a,b)=>{if(!a.size||!b.size)return 0;let n=0;for(const x of a)if(b.has(x))n++;return n/(a.size+b.size-n||1);};
const dateOf=s=>{const v=s.publishedAt??s.published_at??s.observedAt??s.createdAt;const n=typeof v==='number'?(v<1e12?v*1000:v):Date.parse(v??'');return Number.isFinite(n)?n:null;};
const publisherOf=s=>{const explicit=s.publisherDomain??s.sourceDomain;if(explicit){try{return new URL(String(explicit).includes('://')?String(explicit):'https://'+explicit).hostname.toLowerCase().replace(/^www\./,'');}catch{}}const raw=s.canonicalUrl??s.url??s.provenance?.url;if(raw){try{return new URL(raw).hostname.toLowerCase().replace(/^www\./,'');}catch{}}return norm(s.provider??s.source??s.sourceType??'unknown');};
const entityNames=s=>uniq((s.entities??[]).map(x=>norm(typeof x==='string'?x:x?.name)).filter(x=>x.length>1)).slice(0,30);
const macroDomain=d=>({tourism:'human',healthcare:'human',education:'human',sports:'human',outdoors:'human',software:'digital',media:'digital',finance:'commerce',logistics:'commerce',energy:'industrial',agriculture:'industrial',manufacturing:'industrial'})[d]??'other';
function relationScore(a,b,entityIdsA,entityIdsB,relationIndex){
 const sharedEntities=a.entities.filter(x=>b.entities.includes(x));
 const lexical=jaccard(a.tokens,b.tokens);
 let graphConfidence=0,graphEdges=[];
 for(const left of entityIdsA)for(const right of entityIdsB){const direct=relationIndex.get(left+'>'+right)??[],reverse=(relationIndex.get(right+'>'+left)??[]).filter(x=>x.direction==='undirected'),linked=[...direct,...reverse];if(linked.length){graphConfidence=Math.max(graphConfidence,...linked.map(x=>clamp(x.confidence)));graphEdges.push(...linked);}}
 const complementary=(a.extracted.demand.length&&b.extracted.supply.length)||(b.extracted.demand.length&&a.extracted.supply.length);
 const semantic=sharedEntities.length>0||graphConfidence>0||lexical>=.12;
 if(!semantic)return null;
 const gap=a.time!==null&&b.time!==null?Math.abs(a.time-b.time)/86400000:null;
 if(gap!==null&&gap>60)return null;
 const temporal=gap===null?.45:Math.exp(-gap/30);
 const score=clamp(.34*(sharedEntities.length?1:0)+.28*graphConfidence+.24*lexical+.14*(complementary?1:0));
 if(score<.18)return null;
 return {left:a.id,right:b.id,score:Number((score*(.8+.2*temporal)).toFixed(4)),sharedEntities,sharedTerms:[...a.tokens].filter(x=>b.tokens.has(x)).slice(0,8),graphConfidence:Number(graphConfidence.toFixed(4)),graphRelationshipIds:uniq(graphEdges.map(x=>x.id)),graphEvidenceObservationIds:uniq(graphEdges.flatMap(x=>x.evidenceObservationIds??[])),complementary:!!complementary,temporalGapDays:gap===null?null:Number(gap.toFixed(2))};
}

/**
 * Finds intersections supported by at least three independent publishers across
 * at least two industries. Pairwise links must have semantic/entity/graph support;
 * proximity in time alone can never create a bridge.
 */
export function discoverCrossDomainIntersections(signals=[],knowledgeGraph={},{
 now=Date.now(),maxAgeDays=90,maxSpanDays=60,minSignals=3,minPublishers=3,minDomains=2,limit=30
}={}){
 const raw=(Array.isArray(signals)?signals:[]).filter(x=>x&&x.id).slice(0,300);
 const rows=raw.map(signal=>{const extracted=extractOpportunitySignals(signal),time=dateOf(signal);return{id:String(signal.id),raw:signal,extracted,time,publisher:publisherOf(signal),domains:extracted.domains.map(norm),entities:entityNames(signal),tokens:tokenSet(extracted.text),demand:extracted.demand.length>0,supply:extracted.supply.length>0};})
  .filter(x=>x.publisher&&x.publisher!=='unknown'&&(x.time===null||(x.time<=now+86400000&&x.time>=now-maxAgeDays*86400000)));
 const entityByObservation=new Map();
 for(const entity of knowledgeGraph.entities??[])for(const observationId of [...(entity.evidenceObservationIds??[]),...(entity.knowledgeEvidenceObservationIds??[])]){const list=entityByObservation.get(String(observationId))??[];list.push(String(entity.id));entityByObservation.set(String(observationId),list);}
 const relationIndex=new Map();
 for(const edge of knowledgeGraph.relationships??[]){const key=String(edge.fromEntityId)+'>'+String(edge.toEntityId),list=relationIndex.get(key)??[];list.push(edge);relationIndex.set(key,list);}
 const enriched=rows.map(row=>({...row,entityIds:uniq(entityByObservation.get(row.id)??[]).slice(0,30)}));
 const parent=enriched.map((_,i)=>i),find=x=>parent[x]===x?x:(parent[x]=find(parent[x])),join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent[b]=a;};
 const pairEdges=[];
 for(let i=0;i<enriched.length;i++)for(let j=i+1;j<enriched.length;j++){const edge=relationScore(enriched[i],enriched[j],enriched[i].entityIds,enriched[j].entityIds,relationIndex);if(!edge)continue;pairEdges.push(edge);join(i,j);}
 const groups=new Map();enriched.forEach((row,i)=>{const root=find(i),list=groups.get(root)??[];list.push(row);groups.set(root,list);});
 const out=[];
 for(const group of groups.values()){
  if(group.length<minSignals)continue;
  const publishers=uniq(group.map(x=>x.publisher)),domains=uniq(group.flatMap(x=>x.domains));
  if(publishers.length<minPublishers||domains.length<minDomains)continue;
  const ids=new Set(group.map(x=>x.id)),links=pairEdges.filter(x=>ids.has(x.left)&&ids.has(x.right));
  if(links.length<group.length-1)continue;
  const dated=group.map(x=>x.time).filter(x=>x!==null),spanDays=dated.length>1?(Math.max(...dated)-Math.min(...dated))/86400000:null;
  if(spanDays!==null&&spanDays>maxSpanDays)continue;
  const activeDays=uniq(dated.map(x=>new Date(x).toISOString().slice(0,10)));
  const density=links.length/Math.max(1,group.length*(group.length-1)/2),meanLink=links.reduce((n,x)=>n+x.score,0)/links.length;
  const demandSignals=group.filter(x=>x.demand).map(x=>x.id),supplySignals=group.filter(x=>x.supply).map(x=>x.id),demandTypes=uniq(group.flatMap(x=>x.extracted.demand.map(y=>y.type))),supplyTypes=uniq(group.flatMap(x=>x.extracted.supply.map(y=>y.type)));
  const complementary=demandSignals.length>0&&supplySignals.length>0;
  const sourceDiversity=clamp((publishers.length-1)/3),domainDiversity=clamp((domains.length-1)/3),temporalCoherence=spanDays===null?.45:Math.exp(-spanDays/60);
  const crossMacro=uniq(domains.map(macroDomain)).length;
  const domainDistance=clamp((crossMacro-1)/2);
  const score=clamp(.28*meanLink+.18*density+.2*sourceDiversity+.14*domainDiversity+.1*temporalCoherence+.05*domainDistance+.05*(complementary?1:0));
  if(score<.32)continue;
  const termCounts=new Map(),entityCounts=new Map();
  for(const row of group){for(const term of row.tokens){const item=termCounts.get(term)??new Set();item.add(row.publisher);termCounts.set(term,item);}for(const entity of row.entities){const item=entityCounts.get(entity)??new Set();item.add(row.publisher);entityCounts.set(entity,item);}}
  const motifs=[...termCounts].filter(([,sources])=>sources.size>=2).map(([term,sources])=>({type:'term',value:term,sourceCount:sources.size})).sort((a,b)=>b.sourceCount-a.sourceCount).slice(0,8);
  const sharedEntities=[...entityCounts].filter(([,sources])=>sources.size>=2).map(([value,sources])=>({type:'entity',value,sourceCount:sources.size})).sort((a,b)=>b.sourceCount-a.sourceCount).slice(0,8);
  const signalIds=group.map(x=>x.id),evidence=group.map(x=>({id:x.id,title:x.raw.title??null,source:x.publisher,url:x.raw.url??null,publishedAt:x.raw.publishedAt??x.raw.published_at??null,domains:x.domains}));
  const roles={demandSignalIds:demandSignals,supplySignalIds:supplySignals,contextSignalIds:signalIds.filter(id=>!demandSignals.includes(id)&&!supplySignals.includes(id))};
  out.push({kind:'cross_domain_intersection',signalIds,domains,publishers,independentSourceCount:publishers.length,domainDistance:Number(domainDistance.toFixed(4)),timeSpanDays:spanDays===null?null:Number(spanDays.toFixed(2)),activeDays:activeDays.length,bridgeDensity:Number(density.toFixed(4)),pairLinks:links.slice(0,40),motifs,sharedEntities,roles,demandTypes,supplyTypes,hasDemand:demandSignals.length>0,hasSupply:supplySignals.length>0,evidence,compatibility:Number(score.toFixed(4)),candidateKey:['cross_domain_intersection',...domains.sort(),...signalIds.sort()].join(':')});
 }
 return out.sort((a,b)=>b.compatibility-a.compatibility).slice(0,Math.max(1,Math.min(100,limit)));
}
