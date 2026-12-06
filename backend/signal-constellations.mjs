/**
 * NEXUS Signal Constellations
 * Finds coherent, accelerating patterns before they become obvious trends.
 * Deterministic heuristics only: outputs hypotheses with provenance, never causal claims.
 */
import {normalizedTokens} from './text-normalization.mjs';
import {publisherIdentity} from './evidence-normalization.mjs';
const STOP=new Set(('the and for with from into over under that this these those have has are was were will can new latest says said about after before across near into via при для это этот эта эти который которая которые что как где когда после перед между через также если или илиже из под над без при от до во на по к со').split(/\s+/));
const GENERIC=new Set(['news','update','updates','report','reports','today','latest','market','company','business','technology','model','models','project','projects','announcement','announcements','analysis','новости','новость','обновление','обновления','рынок','компания','технологии','сегодня']);
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const uniq=a=>[...new Set(a)];
const norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase();
const terms=s=>uniq(normalizedTokens(norm(s)).filter(x=>!STOP.has(x)&&!GENERIC.has(x)&&!['новост','обновлен','технолог'].includes(x)));
const timeOf=x=>{const v=x.publishedAt??x.published_at??x.observedAt??x.createdAt;const n=typeof v==='number'?(v<1e12?v*1000:v):Date.parse(v??'');return Number.isFinite(n)?n:null;};
const sourceOf=x=>publisherIdentity(x);
const sourceFamily=x=>{
 const family=[x.publisherFamily,x.publisherGroup,x.publisherOwner,x.parentPublisher,x.sourceFamily,x.sourceNetwork,x.originalPublisher,x.syndicationSource,x.sourceOwner,x.publisherNetworkId,x.provenance?.publisherFamily,x.provenance?.publisherOwner,x.provenance?.originalPublisher,x.provenance?.syndicationSource].find(v=>typeof v==='string'&&v.trim());
 return family?'family:'+family.normalize('NFKC').trim().toLowerCase():publisherIdentity(x);
};
const contentFingerprint=x=>{
 const title=String(x.title??'').normalize('NFKC').toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu,' ').trim();
 const body=String(x.body??x.summary??x.description??'').normalize('NFKC').toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu,' ').trim();
 return title.length>=18&&body.length>=120?(body.length>=240?body:title+'|'+body):null;
};
const independentIndex=rows=>{
 const parent=new Map(),find=x=>{if(!parent.has(x))parent.set(x,x);const p=parent.get(x);if(p!==x)parent.set(x,find(p));return parent.get(x);},join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent.set(b,a);};
 const keys=rows.map(row=>[row.family,row.fingerprint?'article:'+row.fingerprint:null].filter(Boolean));
 for(const list of keys){for(const key of list)find(key);for(let i=1;i<list.length;i++)join(list[0],list[i]);}
 return keys.map(list=>list.length?find(list[0]):'unknown');
};
const domainOf=x=>(Array.isArray(x.domains)?x.domains:Array.isArray(x.categories)?x.categories:[x.domain??x.category]).filter(Boolean).map(v=>norm(v).trim()).filter(Boolean);
const textOf=x=>[x.title,x.summary,x.body,x.description,x.problem,x.solution].filter(Boolean).join(' ');
const overlap=(a,b)=>{const A=new Set(a),B=new Set(b);if(!A.size||!B.size)return 0;let n=0;for(const t of A)if(B.has(t))n++;return n/(A.size+B.size-n);};
const canonical=x=>String(x.id??x.url??x.title??'');
function components(rows,threshold){
 const parent=rows.map((_,i)=>i),find=x=>parent[x]===x?x:(parent[x]=find(parent[x]));
 const join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent[b]=a;};
 const edges=[];
 for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
  const commonTerms=rows[i].terms.filter(term=>rows[j].terms.includes(term)).length;
  const lexical=overlap(rows[i].terms,rows[j].terms);
  const sharedEntity=rows[i].entities.some(e=>rows[j].entities.includes(e));
  const sharedDomain=rows[i].domains.some(d=>rows[j].domains.includes(d));
  const temporal=Math.abs(rows[i].time-rows[j].time)<=21*86400000;
  const score=clamp(lexical*.78+(sharedEntity?.3:0)+(sharedDomain?.04:0)+(temporal?.04:0));
  if((commonTerms>=2||sharedEntity)&&score>=threshold){join(i,j);edges.push({a:i,b:j,score});}
 }
 const groups=new Map();rows.forEach((r,i)=>{const root=find(i);if(!groups.has(root))groups.set(root,[]);groups.get(root).push(r);});
 return [...groups.values()].filter(g=>g.length>=3);
}
export function detectSignalConstellations(signals=[],{now=Date.now(),windowDays=45,minSignals=3,minSources=2,minActiveDays=2}={}){
 const geoTypes=new Set(['place','location','city','country','region','address','geographic_area','landmark','district','state','province']);
 const rows=(signals??[]).map(raw=>({raw,id:canonical(raw),time:timeOf(raw),source:sourceOf(raw),family:sourceFamily(raw),fingerprint:contentFingerprint(raw),domains:domainOf(raw),entities:(raw.entities??[]).filter(e=>typeof e==='object'&&e?.name&&!geoTypes.has(norm(e?.type).replaceAll(' ','_'))).map(e=>norm(e.name)).filter(Boolean),terms:terms(textOf(raw))}))
  .filter(x=>x.id&&x.time!==null&&x.time<=now+86400000&&x.time>=now-windowDays*86400000&&x.terms.length>=2);
 const identities=independentIndex(rows);rows.forEach((row,index)=>{row.independenceKey=identities[index];});
 const groups=components(rows,.13),out=[];
 for(const group of groups){
  const sources=uniq(group.map(x=>x.independenceKey).filter(x=>x!=='unknown'));
  const days=uniq(group.map(x=>new Date(x.time).toISOString().slice(0,10)));
  if(group.length<minSignals||sources.length<minSources||days.length<minActiveDays)continue;
  const freq=new Map();
  for(const row of group)for(const term of row.terms){const x=freq.get(term)??{count:0,sources:new Set(),days:new Set(),ids:[]};x.count++;x.sources.add(row.family);x.days.add(new Date(row.time).toISOString().slice(0,10));x.ids.push(row.id);freq.set(term,x);}
  const motifs=[...freq.entries()].filter(([term,x])=>term.length>=4&&x.count>=2&&x.sources.size>=2).map(([term,x])=>({term,count:x.count,sourceCount:x.sources.size,activeDays:x.days.size,signalIds:uniq(x.ids)})).sort((a,b)=>b.sourceCount-a.sourceCount||b.activeDays-a.activeDays||b.count-a.count).slice(0,8);
  if(!motifs.length)continue;
  const ordered=[...group].sort((a,b)=>a.time-b.time),split=ordered[Math.floor(ordered.length/2)],older=ordered.filter(x=>x.time<=split.time),recent=ordered.filter(x=>x.time>split.time);
  const oldSet=new Set(older.flatMap(x=>x.terms)),newSet=new Set(recent.flatMap(x=>x.terms));
  const acceleration=clamp((recent.length/Math.max(1,older.length)-.7)/1.8);
  const novelty=clamp([...newSet].filter(x=>!oldSet.has(x)).length/Math.max(1,newSet.size));
  const domainMap=new Map();for(const row of group)for(const d of row.domains){const ids=domainMap.get(d)??[];ids.push(row.id);domainMap.set(d,ids);}
  const domains=[...domainMap.keys()];
  const crossDomain=domains.length>=2;
  const motifCoverage=motifs.slice(0,4).reduce((n,x)=>n+x.sourceCount,0)/Math.max(1,sources.length* Math.min(4,motifs.length));
  const temporalSpread=clamp(days.length/Math.min(8,group.length));
  const corroboration=clamp((sources.length-1)/2);
  const weakSignalScore=clamp(.26*corroboration+.22*temporalSpread+.18*acceleration+.14*motifCoverage+.1*(crossDomain?1:0)+.1*novelty);
  const newest=ordered.at(-1).time,ageDays=(now-newest)/86400000;
  const recency=clamp(Math.exp(-Math.max(0,ageDays)/18));
  const risk=clamp(.42*(1-corroboration)+.25*(1-temporalSpread)+.18*(1-motifCoverage)+.15*(group.length<4?1:0));
  if(weakSignalScore<.34||risk>.72)continue;
  const signalIds=uniq(group.map(x=>x.id));
  const evidence=group.map(x=>({id:x.id,title:x.raw.title??null,source:x.source,url:x.raw.url??null,publishedAt:new Date(x.time).toISOString()}));
  out.push({kind:'temporal_constellation',subtype:crossDomain?'cross_domain_weak_signal':'emerging_signal_convergence',signalIds,domains,evidence,compatibility:Number(clamp(.35+.45*weakSignalScore+.2*recency).toFixed(4)),structured:false,hasDemand:group.some(x=>/need|demand|shortage|спрос|нужд|дефицит/i.test(textOf(x.raw))),hasSupply:group.some(x=>/launch|tool|platform|api|capability|technology|запуск|платформ|сервис|технолог/i.test(textOf(x.raw))),weakSignal:{score:Number(weakSignalScore.toFixed(4)),acceleration:Number(acceleration.toFixed(4)),novelty:Number(novelty.toFixed(4)),temporalSpread:Number(temporalSpread.toFixed(4)),corroboration:Number(corroboration.toFixed(4)),risk:Number(risk.toFixed(4)),motifs,activeDays:days.length,sourceCount:sources.length,signalCount:group.length},candidateKey:['temporal_constellation',...domains.sort(),...motifs.slice(0,4).map(x=>x.term).sort()].join(':')});
 }
 return out.sort((a,b)=>b.weakSignal.score-a.weakSignal.score);
}
