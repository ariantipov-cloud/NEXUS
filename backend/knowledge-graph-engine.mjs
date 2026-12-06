import {createHash} from 'node:crypto';
import {publisherIdentity} from './evidence-normalization.mjs';

const NODE_KINDS=new Set(['observation','entity','event','need','capability','opportunity']);
const EDGE_KINDS=new Set(['mentions','describes_event','precedes','co_occurs_with','expresses_need','offers_capability','addresses','supports','contradicts','contextualizes','related_to','caused_by_claim','associated_with','works_for','founded','created','owns','partners_with','competes_with','located_in','part_of','uses','offers','attended','participates_in','funded','acquired','developed','announced']);
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(Number(n))?Number(n):a));
const clean=(v,max=300)=>typeof v==='string'?v.normalize('NFKC').trim().slice(0,max):'';
const uniq=a=>[...new Set((Array.isArray(a)?a:[]).map(x=>clean(String(x),128)).filter(Boolean))];
const digest=v=>createHash('sha256').update(v).digest('hex');
const nodeKey=(kind,id)=>kind+':'+id;
const validTime=v=>{if(v==null||v==='')return null;const d=new Date(v);return Number.isNaN(d.getTime())?null:d.toISOString();};
const publisherFamily=row=>{
 const family=[row.publisherFamily,row.publisherGroup,row.publisherOwner,row.parentPublisher,row.sourceFamily,row.sourceNetwork,row.originalPublisher,row.syndicationSource,row.sourceOwner,row.publisherNetworkId,row.provenance?.publisherFamily,row.provenance?.publisherOwner,row.provenance?.originalPublisher,row.provenance?.syndicationSource].find(v=>typeof v==='string'&&v.trim());
 return family?'family:'+family.normalize('NFKC').trim().toLowerCase():'publisher:'+publisherIdentity(row);
};
const articleFingerprint=row=>{
 const title=String(row.title??row.content?.title??'').normalize('NFKC').toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu,' ').trim();
 const body=String(row.body??row.summary??row.description??row.content?.body??'').normalize('NFKC').toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu,' ').trim();
 if(title.length<18||body.length<120)return null;
 return digest(body.length>=240?body:title+'|'+body);
};
const buildIndependentEvidenceIndex=observations=>{
 const parent=new Map(),find=x=>{if(!parent.has(x))parent.set(x,x);const p=parent.get(x);if(p!==x)parent.set(x,find(p));return parent.get(x);};
 const join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent.set(b,a);};
 const keysById=new Map();
 for(const row of observations){
  const id=clean(row.id,256);if(!id)continue;
  const keys=[publisherFamily(row)];const fingerprint=articleFingerprint(row);if(fingerprint)keys.push('article:'+fingerprint);
  keysById.set(id,keys);for(const key of keys)find(key);
  for(let i=1;i<keys.length;i++)join(keys[0],keys[i]);
 }
 return new Map([...keysById].map(([id,keys])=>[id,find(keys[0])]));
};


/**
 * Builds a typed, provenance-first graph. Edges are associations or attributed
 * claims, never proof of causation. Every edge must cite existing observations.
 */
export function buildTypedKnowledgeGraph(input={}){
 const nodes=new Map(),edges=new Map(),observations=Array.isArray(input.observations)?input.observations:[],entities=Array.isArray(input.entities)?input.entities:[];
 const addNode=(kind,row)=>{const id=clean(row?.id,256);if(!NODE_KINDS.has(kind)||!id)return;const key=nodeKey(kind,id),prior=nodes.get(key);nodes.set(key,{id,kind,label:clean(row.name??row.title??row.label,500)||id,metadata:prior?.metadata??row.metadata??{},temporal:{...(prior?.temporal??{}),...(row.temporal??{})}});};
 for(const row of observations)addNode('observation',{...row,title:row.title??row.content?.title,temporal:row.temporal??{publishedAt:row.publishedAt??row.published_at}});
 for(const row of entities)addNode('entity',row);
 for(const [kind,key] of [['event','events'],['need','needs'],['capability','capabilities'],['opportunity','opportunities']])for(const row of Array.isArray(input[key])?input[key]:[])addNode(kind,row);
 const observationIds=new Set(observations.map(x=>clean(x.id,256)).filter(Boolean));
 const observationById=new Map(observations.map(x=>[clean(x.id,256),x]));
 const independentEvidenceIndex=buildIndependentEvidenceIndex(observations);
 const provenanceFor=id=>{const row=observationById.get(String(id));if(!row)return null;const source=publisherFamily(row);return {observationId:String(id),sourceIdentity:source,independenceKey:independentEvidenceIndex.get(String(id))??source,sourceDomain:publisherIdentity(row),canonicalUrl:row.canonicalUrl??null,publishedAt:validTime(row.publishedAt??row.published_at)};};
 let acceptedEdgeCount=0,rejectedEdgeCount=0;
 const addEdge=(raw,defaults={})=>{
  const fromKind=clean(raw.fromKind??defaults.fromKind,40),toKind=clean(raw.toKind??defaults.toKind,40),fromId=clean(raw.fromId??defaults.fromId,256),toId=clean(raw.toId??defaults.toId,256),type=clean(raw.type??defaults.type,80).toLowerCase();
  const evidenceObservationIds=uniq(raw.evidenceObservationIds??defaults.evidenceObservationIds);
  if(!NODE_KINDS.has(fromKind)||!NODE_KINDS.has(toKind)||!fromId||!toId||fromId===toId||!EDGE_KINDS.has(type)||!nodes.has(nodeKey(fromKind,fromId))||!nodes.has(nodeKey(toKind,toId))){rejectedEdgeCount++;return false;}
  if(!evidenceObservationIds.length||evidenceObservationIds.some(id=>!observationIds.has(id))){rejectedEdgeCount++;return false;}
  const confidence=clamp(raw.confidence??defaults.confidence??.5);
  const identity=[fromKind,fromId,type,toKind,toId].join('|'),id='edge_'+digest(identity).slice(0,40),prior=edges.get(id);
  const sources=uniq(raw.sourceDomains??defaults.sourceDomains),evidenceProvenance=evidenceObservationIds.map(provenanceFor).filter(Boolean),sourceIdentities=uniq(evidenceProvenance.map(x=>x.sourceIdentity)),independentEvidenceKeys=uniq(evidenceProvenance.map(x=>x.independenceKey));
  const edge={id,from:{kind:fromKind,id:fromId},to:{kind:toKind,id:toId},type,confidence:Math.max(confidence,prior?.confidence??0),evidenceObservationIds:uniq([...(prior?.evidenceObservationIds??[]),...evidenceObservationIds]),sourceDomains:uniq([...(prior?.sourceDomains??[]),...sources]),sourceIdentities:uniq([...(prior?.sourceIdentities??[]),...sourceIdentities]),independentEvidenceKeys:uniq([...(prior?.independentEvidenceKeys??[]),...independentEvidenceKeys]),evidenceProvenance:[...(prior?.evidenceProvenance??[]),...evidenceProvenance.filter(x=>!(prior?.evidenceProvenance??[]).some(p=>p.observationId===x.observationId))],temporal:{start:validTime(raw.validFrom??defaults.validFrom)??prior?.temporal?.start??null,end:validTime(raw.validTo??defaults.validTo)??prior?.temporal?.end??null},direction:raw.direction==='undirected'||(!raw.direction&&prior?.direction==='undirected')?'undirected':'directed',claimStatus:['association','attributed_claim','hypothesis'].includes(raw.claimStatus)?raw.claimStatus:(prior?.claimStatus??(type==='caused_by_claim'?'attributed_claim':'association'))};
  edges.set(id,edge);acceptedEdgeCount++;return true;
 };
 for(const row of input.relationships??[])addEdge({fromKind:'entity',toKind:'entity',fromId:row.fromEntityId,toId:row.toEntityId,type:row.type,confidence:row.confidence,direction:row.direction,validFrom:row.validFrom,validTo:row.validTo,claimStatus:row.claimStatus,evidenceObservationIds:row.evidenceObservationIds,sourceDomains:row.sourceDomains});
 for(const row of input.observationEntityLinks??[])addEdge({fromKind:'observation',toKind:'entity',fromId:row.observationId,toId:row.entityId,type:row.type??'mentions',confidence:row.confidence,direction:'undirected',evidenceObservationIds:row.evidenceObservationIds??[row.observationId],sourceDomains:row.sourceDomains});
 for(const row of input.eventLinks??[])addEdge(row);
 for(const row of input.needCapabilityLinks??[])addEdge(row);
 for(const row of input.opportunityLinks??[])addEdge(row);
 for(const row of input.additionalEdges??[])addEdge(row);
 return {version:'typed-knowledge-graph-v1',nodes:[...nodes.values()],edges:[...edges.values()],diagnostics:{nodeCount:nodes.size,edgeCount:edges.size,acceptedEdgeCount,rejectedEdgeCount,orphanEvidenceRejected:true,causalityProven:false}};
}

/** Finds bounded simple paths; every hop retains its own evidence and confidence. */
export function findEvidencePaths(graph,{from,to,maxDepth=3,limit=30,minConfidence=.15}={}){
 const nodes=new Map((graph?.nodes??[]).map(n=>[nodeKey(n.kind,n.id),n]));
 const start=typeof from==='string'?from:nodeKey(from?.kind,from?.id),target=typeof to==='string'?to:nodeKey(to?.kind,to?.id);
 if(!nodes.has(start)||!nodes.has(target)||start===target)return [];
 const depth=Math.max(1,Math.min(5,Math.floor(Number(maxDepth)||3))),cap=Math.max(1,Math.min(100,Math.floor(Number(limit)||30))),threshold=clamp(minConfidence);
 const adjacency=new Map();
 for(const edge of graph?.edges??[]){for(const [a,b] of [[nodeKey(edge.from.kind,edge.from.id),nodeKey(edge.to.kind,edge.to.id)],...(edge.direction==='undirected'?[[nodeKey(edge.to.kind,edge.to.id),nodeKey(edge.from.kind,edge.from.id)]]:[])]){const list=adjacency.get(a)??[];list.push({edge,next:b});adjacency.set(a,list);}}
 const queue=[{at:start,pathNodes:[start],pathEdges:[]}],found=[];
 while(queue.length&&found.length<cap){const current=queue.shift();if(current.pathEdges.length>=depth)continue;for(const hop of adjacency.get(current.at)??[]){if(hop.edge.confidence<threshold||current.pathNodes.includes(hop.next))continue;const pathNodes=[...current.pathNodes,hop.next],pathEdges=[...current.pathEdges,hop.edge];if(hop.next===target){const confidence=pathEdges.reduce((n,e)=>n*clamp(e.confidence),1)**(1/pathEdges.length),evidence=[...new Set(pathEdges.flatMap(e=>e.evidenceObservationIds))],sources=[...new Set(pathEdges.flatMap(e=>e.sourceIdentities??e.sourceDomains))],independentEvidence=[...new Set(pathEdges.flatMap(e=>e.independentEvidenceKeys??e.sourceIdentities??e.sourceDomains))];found.push({nodes:pathNodes.map(key=>nodes.get(key)),edges:pathEdges,depth:pathEdges.length,confidence:Number(confidence.toFixed(4)),evidenceObservationIds:evidence,independentSourceCount:independentEvidence.length,sourceIdentityCount:sources.length,interpretation:'multi_hop_association_not_causation'});if(found.length>=cap)break;}else queue.push({at:hop.next,pathNodes,pathEdges});}}
 return found.sort((a,b)=>b.confidence-a.confidence||b.independentSourceCount-a.independentSourceCount||a.depth-b.depth);
}
