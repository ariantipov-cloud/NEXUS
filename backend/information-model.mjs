import{createHash}from'node:crypto';
const text=(v,max=20000)=>typeof v==='string'?v.normalize('NFKC').trim().slice(0,max):'';
const iso=v=>{if(v==null||v==='')return null;const d=typeof v==='number'?new Date(v<1e12?v*1000:v):new Date(v);return Number.isNaN(d.getTime())?null:d.toISOString();};
const hash=v=>createHash('sha256').update(v).digest('hex');
export function detectContentLanguage(value){const sample=String(value??'').normalize('NFKC'),cyrillic=(sample.match(/\p{Script=Cyrillic}/gu)??[]).length,latin=(sample.match(/\p{Script=Latin}/gu)??[]).length;if(cyrillic===0&&latin===0)return'und';if(cyrillic>0&&cyrillic>=latin*1.5)return'ru';if(latin>0&&latin>=cyrillic*1.5)return'en';return'und';}
export function resolveContentLanguage(value,content=''){const raw=String(value??'').trim().toLowerCase();if(raw==='english')return'en';if(raw==='russian')return'ru';if(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(raw))return raw;return detectContentLanguage(content);}
const canonicalUrl=v=>{if(!v)return null;try{const u=new URL(String(v));if(!['http:','https:'].includes(u.protocol))return null;u.hash='';u.hostname=u.hostname.toLowerCase().replace(/^www\./,'');if((u.protocol==='https:'&&u.port==='443')||(u.protocol==='http:'&&u.port==='80'))u.port='';for(const k of [...u.searchParams.keys()])if(/^(utm_.+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src)$/i.test(k))u.searchParams.delete(k);u.searchParams.sort();if(u.pathname.length>1)u.pathname=u.pathname.replace(/\/+$/,'');return u.toString();}catch{return null;}};
const publisherDomain=(raw,url)=>{const explicit=text(raw,300);try{const host=explicit?new URL(explicit.includes('://')?explicit:'https://'+explicit).hostname:new URL(url).hostname;return host.toLowerCase().replace(/^www\./,'');}catch{return null;}};
const slug=v=>text(v,500).toLocaleLowerCase().replace(/\s+/g,' ').trim();
/** Canonical evidence object. Raw provider payloads are deliberately excluded. */
export function normalizeObservation(input={}, {observedAt=new Date().toISOString()}={}){
 const provider=text(input.provider,80).toLowerCase(),url=canonicalUrl(input.canonicalUrl??input.url),title=text(input.title,1000),body=text(input.body??input.description??input.snippet,20000);
 if(!provider)throw TypeError('observation provider is required');
 if(!title&&!body)throw TypeError('observation requires title or body');
 const sourceId=text(input.sourceId,300)||null,publishedAt=iso(input.publishedAt??input.published_at),seenAt=iso(observedAt);
 if(!seenAt)throw TypeError('observedAt must be a valid timestamp');
 const identity=url??(sourceId?provider+':'+sourceId:null);
 if(!identity)throw TypeError('observation requires a canonical URL or stable sourceId');
 return {id:hash('observation:'+(url?'url:'+url:provider+':'+identity)),kind:'observation',provider,sourceId,publisherDomain:publisherDomain(input.publisherDomain??input.sourceDomain??input.domain,url),content:{title,body,language:resolveContentLanguage(input.language,[title,body].join(' ')),contentType:text(input.contentType,80)||'document'},temporal:{publishedAt,observedAt:seenAt},provenance:{url:text(input.url,2048)||null,canonicalUrl:url,attribution:text(input.attribution,500)||null,attributionUrl:canonicalUrl(input.attributionUrl)},quality:{...(Number.isFinite(input.qualityScore)?{score:Math.max(0,Math.min(1,input.qualityScore))}:{})}};
}
/** Entity identity is type-scoped; aliases do not change the canonical ID. */
export function normalizeEntity(input={}){
 const type=text(input.type,80).toLowerCase(),name=text(input.name,500),key=slug(name);
 if(!type||!key)throw TypeError('entity type and name are required');
 const aliases=[...new Set((Array.isArray(input.aliases)?input.aliases:[]).map(x=>text(x,300)).filter(x=>x&&slug(x)!==key))];
 const externalIds=Object.fromEntries(Object.entries(input.externalIds??{}).filter(([k,v])=>text(k,80)&&text(v,300)).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[text(k,80),text(v,300)]));
 return{id:hash('entity:'+type+':'+key),kind:'entity',type,name,normalizedName:key,aliases,externalIds,description:text(input.description,3000)||null};
}
/** Directed, evidence-backed relationship. No relationship is valid without evidence. */
export function normalizeRelationship(input={}){
 const fromEntityId=text(input.fromEntityId,128),toEntityId=text(input.toEntityId,128),type=text(input.type,100).toLowerCase();
 if(!fromEntityId||!toEntityId||fromEntityId===toEntityId||!type)throw TypeError('relationship requires distinct endpoints and type');
 const evidenceObservationIds=[...new Set((Array.isArray(input.evidenceObservationIds)?input.evidenceObservationIds:[]).map(x=>text(x,128)).filter(Boolean))].sort();
 if(!evidenceObservationIds.length)throw TypeError('relationship requires at least one evidence observation');
 const confidence=Number(input.confidence??0.5);if(!Number.isFinite(confidence)||confidence<0||confidence>1)throw TypeError('relationship confidence must be between 0 and 1');
 const direction=input.direction==='undirected'?'undirected':'directed',validFrom=iso(input.validFrom??input.temporal?.start),validTo=iso(input.validTo??input.temporal?.end);if(validFrom&&validTo&&Date.parse(validTo)<Date.parse(validFrom))throw TypeError('relationship validTo must not precede validFrom');const sourceDomains=[...new Set((Array.isArray(input.sourceDomains)?input.sourceDomains:[]).map(x=>text(x,300).toLowerCase()).filter(Boolean))].sort();const claimStatus=['association','attributed_claim','hypothesis'].includes(input.claimStatus)?input.claimStatus:(type==='caused_by_claim'?'attributed_claim':'association');return{id:hash('relationship:'+fromEntityId+':'+type+':'+toEntityId),kind:'relationship',fromEntityId,toEntityId,type,evidenceObservationIds,confidence,extractedBy:text(input.extractedBy,80)||'unspecified',direction,validFrom,validTo,sourceDomains,claimStatus,createdAt:iso(input.createdAt)??null};
}
