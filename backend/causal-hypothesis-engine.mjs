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
const GEO_TYPES=new Set(['place','location','city','country','region','address','geographic_area','landmark','district','state','province']);
const entityKeys=raw=>{
 const keys=[],labels=[];
 for(const entity of Array.isArray(raw.entities)?raw.entities:[]){
  if(!entity||typeof entity!=='object')continue;
  const type=String(entity.type??'').normalize('NFKC').trim().toLowerCase().replaceAll(' ','_');
  if(!type||GEO_TYPES.has(type)||!entity.name)continue;
  for(const name of [entity.name,...(Array.isArray(entity.aliases)?entity.aliases:[])].map(x=>String(x??'').normalize('NFKC').trim().toLowerCase()).filter(x=>x.length>=3)){
   const key='name:'+type+':'+name;keys.push(key);labels.push({key,name:String(entity.name),type});
  }
  const canonical=String(entity.canonicalId??entity.canonical_id??'').normalize('NFKC').trim().toLowerCase();
  if(canonical){const key='canonical:'+type+':'+canonical;keys.push(key);labels.push({key,name:String(entity.name),type});}
  for(const [namespace,value] of Object.entries(entity.externalIds??entity.external_ids??{})){
   const id=String(value??'').normalize('NFKC').trim().toLowerCase();
   if(id){const key='external:'+type+':'+String(namespace).toLowerCase()+':'+id;keys.push(key);labels.push({key,name:String(entity.name),type});}
  }
 }
 return {keys:[...new Set(keys)],labels};
};
const overlap=(a,b)=>{if(!a.size||!b.size)return 0;let n=0;for(const t of a)if(b.has(t))n++;return n/(a.size+b.size-n);};
const CAUSE=/(because|due to|driven by|caused by|result of|leads? to|triggered by|therefore|из-за|вследствие|привел[аои]? к|причин[аы]|спровоцир)/iu;
const TEMPORAL=/(following|after|после|вслед за)/iu;
const NEGATION=/(not|no longer|without|failed to|did not|не\s|нет\s|без\s|не удалось|не привел|не вызвал)/iu;
const BENEFICIARY=/(customers?|buyers?|users?|suppliers?|manufacturers?|farmers?|patients?|schools?|hospitals?|businesses|consumers?|покупател|клиент|пользовател|поставщик|производител|фермер|пациент|школ|больниц|предприяти|потребител)/giu;
const MECHANISM=/(because|due to|driven by|caused by|result of|leads? to|triggered by|therefore|as a result|из-за|вследствие|поскольку|привел[аои]? к|причин[аы]|спровоцир|в результате|из-за|что вызвало)/iu;
const CONTRADICTION=/(no evidence|did not lead|failed to cause|unrelated|not associated|не привел|не вызвал|не связано|связи не обнаружено|не повлияло)/iu;
function relationAssessment(a,b,{explicit,temporalWording,entity,lexical,independentSources,gap}){
 const sourceText=text(a.raw)+' '+text(b.raw),mechanism=MECHANISM.test(sourceText),contradicted=CONTRADICTION.test(sourceText)||NEGATION.test(text(b.raw));
 const beneficiaryMatches=[...sourceText.matchAll(BENEFICIARY)].map(x=>x[0].toLowerCase());
 const steps=[];
 if(explicit||mechanism)steps.push({from:String(a.raw.title??'Первое наблюдение'),to:String(b.raw.title??'Второе наблюдение'),basis:'source_language'});
 else if(entity&&lexical>=.2)steps.push({from:'Общее событие или сущность',to:'Возможное изменение связанного процесса',basis:'shared_entity_inference'});
 const mechanismCompleteness=mechanism?1:entity&&lexical>=.2?.35:0;
 const temporalOrder=gap>=0;
 const status=contradicted?'contradicted':mechanism&&temporalOrder?'source_stated_mechanism':mechanismCompleteness>0?'plausible_mechanism_hypothesis':'weak_association';
 const falsification=[
  'Проверить, возникло ли предполагаемое следствие после исходного события',
  'Найти независимые данные, измеряющие промежуточный механизм',
  'Проверить альтернативные причины и случаи, где исходное событие произошло без предполагаемого следствия'
 ];
 if(beneficiaryMatches.length)falsification.push('Проверить, подтверждают ли предполагаемые группы выгодоприобретателей реальную потребность');
 const penalty=contradicted?.55:mechanismCompleteness===0?.2:0;
 const confidence=clamp((.35*clamp(lexical/.35)+.2*(entity?1:0)+.2*(independentSources?1:.25)+.15*mechanismCompleteness+.1*(temporalOrder?1:0))-penalty);
 return {status,mechanism:{description:mechanism?'Причинный механизм прямо обозначен в тексте источника.':entity?'Связь выведена из общей сущности; промежуточный механизм пока не подтверждён.':'Промежуточный механизм не установлен.',steps,completeness:Number(mechanismCompleteness.toFixed(2))},beneficiaries:[...new Set(beneficiaryMatches)].slice(0,6),confidence:Number(confidence.toFixed(4)),contradicted,falsification};
}
const EFFECT=/(result|impact|consequence|therefore|caused|trigger|increase|decrease|shortage|growth|failure|рост|снижен|увеличен|дефицит|последств|привел|вызвал)/iu;
export function buildCausalHypotheses(signals=[],{maxGapDays=60,minScore=.18,limit=40}={}){
 const rows=(signals??[]).map(raw=>({raw,time:date(raw),tokens:words(text(raw)),entities:new Set(entityKeys(raw).keys),entityLabels:entityKeys(raw).labels,domains:(raw.domains??raw.categories??[raw.domain??raw.category]).filter(Boolean).map(String),source:sourceIdentity(raw),fingerprint:contentFingerprint(raw)})).filter(x=>x.time!==null&&(x.tokens.size>=2||x.entities.size>0)).sort((a,b)=>a.time-b.time);
 const edges=[];
 for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
  const a=rows[i],b=rows[j],gap=(b.time-a.time)/86400000;if(gap<0||gap>maxGapDays)continue;
  const lexical=overlap(a.tokens,b.tokens),entity=[...a.entities].some(x=>b.entities.has(x)),domain=a.domains.some(x=>b.domains.includes(x));
  const explicit=CAUSE.test(text(b.raw))||CAUSE.test(text(a.raw)),temporalWording=TEMPORAL.test(text(b.raw))||TEMPORAL.test(text(a.raw)),effect=EFFECT.test(text(b.raw));
  const score=clamp(.34*lexical+(entity?.28:0)+(domain?.12:0)+(explicit?.18:0)+(temporalWording?.06:0)+(effect?.08:0));
  if(score<minScore||(!entity&&lexical<.14&&!explicit))continue;
  const independentSources=a.source!==b.source&&!(a.fingerprint&&a.fingerprint===b.fingerprint);
  const assessment=relationAssessment(a,b,{explicit,temporalWording,entity,lexical,independentSources,gap});
  const confidence=Math.min(clamp(score*(independentSources?1:.72)),assessment.confidence);
  edges.push({fromId:String(a.raw.id??''),toId:String(b.raw.id??''),fromTitle:a.raw.title??null,toTitle:b.raw.title??null,temporalGapDays:Number(gap.toFixed(2)),sharedEntities:[...a.entities].filter(x=>b.entities.has(x)),sharedEntityLabels:[...a.entities].filter(x=>b.entities.has(x)).map(key=>a.entityLabels.find(entity=>entity.key===key)?.name??key),sharedTerms:[...a.tokens].filter(x=>b.tokens.has(x)).slice(0,8),score:Number(score.toFixed(4)),confidence:Number(confidence.toFixed(4)),evidence:{explicitCausalLanguage:explicit,temporalWording,sharedEntity:entity,sharedDomain:domain,independentSources},claimType:explicit?'source_stated_relation':temporalWording?'temporal_wording_association':'temporal_association',status:assessment.status,mechanism:assessment.mechanism,beneficiaries:assessment.beneficiaries,confidenceAssessment:assessment.confidence,contradicted:assessment.contradicted,falsification:assessment.falsification,warning:'Temporal order and textual overlap do not establish causation.'});
 }
 return edges.sort((a,b)=>b.score-a.score).slice(0,Math.max(1,Math.min(200,limit)));
}
export function summarizeCausalNetwork(edges=[]){
 const nodes=new Map();for(const edge of edges){nodes.set(edge.fromId,(nodes.get(edge.fromId)??0)+1);nodes.set(edge.toId,(nodes.get(edge.toId)??0)+1);}
 return {edgeCount:edges.length,nodeCount:nodes.size,hubSignalIds:[...nodes].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([id,degree])=>({id,degree})),explicitAssociationCount:edges.filter(x=>x.claimType==='source_stated_relation').length,mechanismHypothesisCount:edges.filter(x=>['source_stated_mechanism','plausible_mechanism_hypothesis'].includes(x.status)).length,weakAssociationCount:edges.filter(x=>x.status==='weak_association').length,contradictedEdgeCount:edges.filter(x=>x.contradicted).length,averageConfidence:edges.length?Number((edges.reduce((sum,x)=>sum+x.confidence,0)/edges.length).toFixed(4)):0,falsificationCoverage:edges.length?Number((edges.filter(x=>Array.isArray(x.falsification)&&x.falsification.length>=3).length/edges.length).toFixed(4)):0,causalityProven:false};
}
