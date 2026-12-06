/**
 * Canonical evidence contract shared by retrieval, discovery and temporal scoring.
 * Keeps source identity and provenance explicit; never invents missing evidence.
 */
const clean=(value,max=12000)=>String(value??'').normalize('NFKC').replace(/\s+/g,' ').trim().slice(0,max);
const first=(...values)=>values.find(value=>value!==undefined&&value!==null&&String(value).trim()!=='');
export function safeEvidenceUrl(value){try{const url=new URL(String(value));return ['http:','https:'].includes(url.protocol)?url.toString():null;}catch{return null;}}
export function canonicalizeEvidenceUrl(value){
 try{
  const url=new URL(String(value));
  if(!['http:','https:'].includes(url.protocol))return null;
  url.hash='';
  url.hostname=url.hostname.toLowerCase().replace(/^www\./,'');
  if((url.protocol==='https:'&&url.port==='443')||(url.protocol==='http:'&&url.port==='80'))url.port='';
  for(const key of [...url.searchParams.keys()])if(/^(utm_.+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src)$/i.test(key))url.searchParams.delete(key);
  url.searchParams.sort();
  if(url.pathname.length>1)url.pathname=url.pathname.replace(/\/+$/,'');
  return url.toString();
 }catch{return null;}
}
export function publisherIdentity(candidate={}){
 const explicit=first(candidate.publisherDomain,candidate.sourceDomain,candidate.domain,candidate.host,candidate.provenance?.publisherDomain);
 if(explicit){try{const url=new URL(explicit.includes('://')?explicit:'https://'+explicit);if(['http:','https:'].includes(url.protocol)&&url.hostname)return url.hostname.toLowerCase().replace(/^www\./,'');}catch{}}
 const raw=first(candidate.canonicalUrl,candidate.url,candidate.provenance?.url);
 if(raw){try{const url=new URL(raw);if(['http:','https:'].includes(url.protocol)&&url.hostname)return url.hostname.toLowerCase().replace(/^www\./,'');}catch{}}
 const provider=clean(first(candidate.publisher,candidate.provider,candidate.sourceName,candidate.source,candidate.sourceType,'unknown'),120).toLowerCase();
 return provider||'unknown';
}
export function normalizeObservation(input={},index=0){
 const content=input.content&&typeof input.content==='object'?input.content:{};
 const provenance=input.provenance&&typeof input.provenance==='object'?input.provenance:{};
 const urlCandidates=[input.canonicalUrl,input.url,provenance.canonicalUrl,provenance.url];
 const canonicalUrl=urlCandidates.map(canonicalizeEvidenceUrl).find(Boolean)??null;
 const publishedAt=first(input.publishedAt,input.published_at,input.createdAt,input.created_at,input.temporal?.publishedAt,null);
 const parsedDate=publishedAt===null?null:(typeof publishedAt==='number'?(publishedAt<1e12?publishedAt*1000:publishedAt):Date.parse(publishedAt));
 const validDate=Number.isFinite(parsedDate)?new Date(parsedDate).toISOString():null;
 const title=clean(first(input.title,content.title,''),500);
 const body=clean(first(input.body,input.text,content.body,content.text,input.description,''),12000);
 const summary=clean(first(input.summary,content.summary,input.snippet,''),3000);
 const publisherDomain=publisherIdentity({...input,canonicalUrl});
 const provider=clean(first(input.provider,input.source,input.sourceType,input.source_type,input.sourceName,publisherDomain),120).toLowerCase();
 const id=clean(first(input.id,input.observationId,input.observation_id,canonicalUrl,provider+':'+title+':'+index),180);
 const sourceCandidates=[input.url,provenance.url,input.canonicalUrl,provenance.canonicalUrl];
 const sourceUrl=sourceCandidates.map(safeEvidenceUrl).find(Boolean)??canonicalUrl;
 const evidence={id,title,url:sourceUrl||null,canonicalUrl,publisherDomain,provider,publishedAt:validDate};
 const sourceEvidence=Array.isArray(provenance.sourceEvidence)?provenance.sourceEvidence:[];
 const alternatePublisherDomains=[...new Set([...(Array.isArray(input.alternatePublisherDomains)?input.alternatePublisherDomains:[]),...sourceEvidence.map(item=>clean(item?.publisherDomain,300).toLowerCase()).filter(Boolean)])].filter(domain=>domain!==publisherDomain).slice(0,20);
 const alternateSources=[...new Set([...(Array.isArray(input.alternateSources)?input.alternateSources:[]),...sourceEvidence.map(item=>clean(item?.provider,120).toLowerCase()).filter(Boolean)])].filter(source=>source!==provider).slice(0,20);
 return {
  ...input,id,title,body,summary,url:sourceUrl||null,canonicalUrl,publisherDomain,provider,alternatePublisherDomains,alternateSources,
  publishedAt:validDate,location:clean(first(input.location,input.geo?.label,input.geo?.city,''),160)||null,
  language:clean(first(input.language,input.lang,''),12)||null,
  entities:Array.isArray(input.entities)?input.entities:[],
  provenance:{...provenance,...evidence,sourceId:first(provenance.sourceId,input.sourceId,input.source_id,null)},
  evidence
 };
}
export function normalizeEvidenceBatch(rows=[]){
 const items=[],rejected=[],seen=new Set();let duplicateCount=0;
 for(let i=0;i<(Array.isArray(rows)?rows:[]).length;i++){
  const raw=rows[i];
  if(!raw||typeof raw!=='object'||Array.isArray(raw)){rejected.push({index:i,reason:'not_an_object'});continue;}
  const item=normalizeObservation(raw,i);
  if(!item.title&&!item.body&&!item.summary){rejected.push({index:i,reason:'empty_content'});continue;}
  const key=item.canonicalUrl?'url:'+item.canonicalUrl:'id:'+item.id;
  if(seen.has(key))duplicateCount++;
  seen.add(key);items.push(item);
 }
 return {items,rejected,duplicateCount};
}
