import {publisherIdentity} from './evidence-normalization.mjs';
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const words=s=>new Set((String(s??'').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[]));
const date=x=>{const v=x.publishedAt??x.published_at??x.observedAt??x.createdAt;const n=typeof v==='number'?(v<1e12?v*1000:v):Date.parse(v??'');return Number.isFinite(n)?n:null;};
const text=x=>[x.title,x.summary,x.body,x.description].filter(Boolean).join(' ');
const sourceIdentity=x=>{
 const family=[x.publisherFamily,x.publisherGroup,x.publisherOwner,x.parentPublisher,x.sourceFamily,x.sourceNetwork,x.originalPublisher,x.syndicationSource,x.sourceOwner,x.publisherNetworkId,x.provenance?.publisherFamily,x.provenance?.publisherOwner,x.provenance?.originalPublisher,x.provenance?.syndicationSource].find(v=>typeof v==='string'&&v.trim());
 return family?'family:'+family.normalize('NFKC').trim().toLowerCase():publisherIdentity(x);
};
const contentFingerprint=x=>{
 const title=String(x.title??'').normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const body=String(x.body??x.summary??x.description??'').normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 return title.length>=18&&body.length>=120?(body.length>=240?body:title+'|'+body):null;
};
const overlap=(a,b)=>{if(!a.size||!b.size)return 0;let n=0;for(const t of a)if(b.has(t))n++;return n/(a.size+b.size-n);};
const CAUSE=/(because|due to|driven by|caused by|result of|leads? to|triggered by|therefore|из-за|вследствие|привел[аои]? к|причин[аы]|спровоцир)/iu;
const TEMPORAL=/(following|after|после|вслед за)/iu;
const EFFECT=/(result|impact|consequence|therefore|caused|trigger|increase|decrease|shortage|growth|failure|рост|снижен|увеличен|дефицит|последств|привел|вызвал)/iu;
export function buildCausalHypotheses(signals=[],{maxGapDays=60,minScore=.18,limit=40}={}){
 const rows=(signals??[]).map(raw=>({raw,time:date(raw),tokens:words(text(raw)),entities:new Set((raw.entities??[]).map(e=>String(typeof e==='string'?e:e?.name??'').toLowerCase()).filter(Boolean)),domains:(raw.domains??raw.categories??[raw.domain??raw.category]).filter(Boolean).map(String),source:sourceIdentity(raw),fingerprint:contentFingerprint(raw)})).filter(x=>x.time!==null&&x.tokens.size>=2).sort((a,b)=>a.time-b.time);
 const edges=[];
 for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
  const a=rows[i],b=rows[j],gap=(b.time-a.time)/86400000;if(gap<0||gap>maxGapDays)continue;
  const lexical=overlap(a.tokens,b.tokens),entity=[...a.entities].some(x=>b.entities.has(x)),domain=a.domains.some(x=>b.domains.includes(x));
  const explicit=CAUSE.test(text(b.raw))||CAUSE.test(text(a.raw)),temporalWording=TEMPORAL.test(text(b.raw))||TEMPORAL.test(text(a.raw)),effect=EFFECT.test(text(b.raw));
  const score=clamp(.34*lexical+(entity?.28:0)+(domain?.12:0)+(explicit?.18:0)+(temporalWording?.06:0)+(effect?.08:0));
  if(score<minScore||(!entity&&lexical<.14&&!explicit))continue;
  const independentSources=a.source!==b.source&&!(a.fingerprint&&a.fingerprint===b.fingerprint);
  const confidence=clamp(score*(independentSources?1:.72));
  edges.push({fromId:String(a.raw.id??''),toId:String(b.raw.id??''),fromTitle:a.raw.title??null,toTitle:b.raw.title??null,temporalGapDays:Number(gap.toFixed(2)),sharedEntities:[...a.entities].filter(x=>b.entities.has(x)),sharedTerms:[...a.tokens].filter(x=>b.tokens.has(x)).slice(0,8),score:Number(score.toFixed(4)),confidence:Number(confidence.toFixed(4)),evidence:{explicitCausalLanguage:explicit,temporalWording,sharedEntity:entity,sharedDomain:domain,independentSources},claimType:explicit?'source_stated_relation':temporalWording?'temporal_wording_association':'temporal_association',status:'hypothesis_requires_validation',warning:'Temporal order and textual overlap do not establish causation.'});
 }
 return edges.sort((a,b)=>b.score-a.score).slice(0,Math.max(1,Math.min(200,limit)));
}
export function summarizeCausalNetwork(edges=[]){
 const nodes=new Map();for(const edge of edges){nodes.set(edge.fromId,(nodes.get(edge.fromId)??0)+1);nodes.set(edge.toId,(nodes.get(edge.toId)??0)+1);}
 return {edgeCount:edges.length,nodeCount:nodes.size,hubSignalIds:[...nodes].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([id,degree])=>({id,degree})),explicitAssociationCount:edges.filter(x=>x.claimType==='source_stated_relation').length,causalityProven:false};
}
