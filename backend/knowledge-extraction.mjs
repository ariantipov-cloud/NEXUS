import { normalizeEntity, normalizeRelationship } from './information-model.mjs';
const ENTITY_TYPES=new Set(['person','organization','company','product','service','technology','place','event','project','concept']);
const RELATIONSHIP_TYPES=new Set(['works_for','founded','created','owns','partners_with','competes_with','located_in','part_of','uses','offers','related_to','attended','participates_in','funded','acquired','developed','announced']);
const clean=(v,max=500)=>typeof v==='string'?v.normalize('NFKC').trim().slice(0,max):'';
/** Model output is untrusted: every entity and edge must quote an input observation. */
export function validateKnowledgeExtraction(observations,candidate){
 if(!Array.isArray(observations)||!candidate||typeof candidate!=='object'||Array.isArray(candidate))throw new TypeError('Invalid knowledge extraction input/output');
 const sourceById=new Map(observations.map(o=>[o.id,o])),entities=new Map();
 const evidenceFor=(row,requiredNames=[])=>{const id=clean(row?.observationId,128),o=sourceById.get(id);if(!o)throw Error('Extraction references an unknown observation');const quote=clean(row?.quote,1000);if(quote.length<12)throw Error('Evidence quote is too short');const source=[o.content?.title,o.content?.body].filter(Boolean).join('\\n');if(!source.toLocaleLowerCase().includes(quote.toLocaleLowerCase()))throw Error('Evidence quote is not present in the source observation');for(const name of requiredNames)if(!quote.toLocaleLowerCase().includes(name.toLocaleLowerCase()))throw Error('Evidence quote does not contain the extracted entity name');return id;};
 const rawEntities=Array.isArray(candidate.entities)?candidate.entities:[];if(rawEntities.length>100)throw RangeError('Too many extracted entities');
 for(const raw of rawEntities){const type=clean(raw?.type,80).toLowerCase(),name=clean(raw?.name,500);if(!ENTITY_TYPES.has(type)||!name)throw Error('Unsupported or empty extracted entity');const evidenceId=evidenceFor(raw,[name]);const e=normalizeEntity({type,name,aliases:Array.isArray(raw.aliases)?raw.aliases.slice(0,10):[],description:clean(raw.description,1000)});const prior=entities.get(e.id);entities.set(e.id,{...e,evidenceObservationIds:[...new Set([...(prior?.evidenceObservationIds??[]),evidenceId])]});}
 const relationships=[],rawRelations=Array.isArray(candidate.relationships)?candidate.relationships:[];if(rawRelations.length>200)throw RangeError('Too many extracted relationships');
 for(const raw of rawRelations){const type=clean(raw?.type,100).toLowerCase();if(!RELATIONSHIP_TYPES.has(type))throw Error('Unsupported extracted relationship type');const from=normalizeEntity({type:clean(raw?.from?.type,80).toLowerCase(),name:clean(raw?.from?.name,500)}),to=normalizeEntity({type:clean(raw?.to?.type,80).toLowerCase(),name:clean(raw?.to?.name,500)});entities.set(from.id,entities.get(from.id)??from);entities.set(to.id,entities.get(to.id)??to);const observationId=evidenceFor(raw,[from.name,to.name]),confidence=Number(raw.confidence);if(!Number.isFinite(confidence)||confidence<.55||confidence>1)throw Error('Extracted relationship confidence must be between 0.55 and 1');for(const entity of [from,to]){const prior=entities.get(entity.id);entities.set(entity.id,{...(prior??entity),evidenceObservationIds:[...new Set([...(prior?.evidenceObservationIds??[]),observationId])]});}relationships.push(normalizeRelationship({fromEntityId:from.id,toEntityId:to.id,type,evidenceObservationIds:[observationId],confidence,extractedBy:clean(candidate.extractedBy,80)||'knowledge-extractor'}));}
 return{entities:[...entities.values()],relationships};
}
export async function extractVerifiedKnowledge({extractor,observations}){
 if(!extractor||typeof extractor.extract!=='function')throw TypeError('A knowledge extractor adapter is required');if(!Array.isArray(observations)||observations.length>40)throw RangeError('Knowledge extraction batch must contain at most 40 observations');
 const compact=observations.map(o=>({id:o.id,title:o.content?.title??'',body:String(o.content?.body??'').slice(0,6000),canonicalUrl:o.provenance?.canonicalUrl??null,provider:o.provider}));
 return validateKnowledgeExtraction(observations,await extractor.extract({observations:compact}));
}

/** OpenAI-compatible structured-output adapter. Cost is unknown unless explicitly declared free. */
export function createOpenAICompatibleKnowledgeExtractor({baseUrl='https://api.openai.com/v1',apiKey='',model,costClass='unknown',fetchImpl=fetch,timeoutMs=30000}={}){
 if(!model)throw TypeError('A model name is required for knowledge extraction');
 if(!['free','paid','unknown'].includes(costClass))throw TypeError('Invalid knowledge extractor cost class');
 const endpoint=baseUrl.replace(/\/+$/,'')+'/chat/completions';
 return{provider:'openai-compatible',model,costClass,async extract({observations}={}){
  if(!Array.isArray(observations)||observations.length>40)throw RangeError('Knowledge extraction batch must contain at most 40 observations');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(apiKey?{Authorization:'Bearer '+apiKey}:{})},body:JSON.stringify({model,temperature:0.1,response_format:{type:'json_object'},messages:[{role:'system',content:'Extract only explicitly stated entities and relationships from the supplied source observations. Never infer missing facts. Return JSON only.'},{role:'user',content:JSON.stringify({observations,requiredEntityFields:['type','name','observationId','quote'],requiredRelationshipFields:['from','to','type','observationId','quote','confidence'],allowedEntityTypes:[...ENTITY_TYPES],allowedRelationshipTypes:[...RELATIONSHIP_TYPES]})}] }),signal:controller.signal});
   if(!response.ok)throw Error('Knowledge extraction HTTP '+response.status);
   const payload=await response.json(),content=payload.choices?.[0]?.message?.content;
   if(typeof content!=='string')throw Error('Knowledge extraction response content is missing');
   const parsed=JSON.parse(content.trim().replace(/^\u0060\u0060\u0060(?:json)?\s*/i,'').replace(/\s*\u0060\u0060\u0060$/,''));
   if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('Knowledge extraction response must be a JSON object');
   return parsed;
  }finally{clearTimeout(timer);}
 }};
}
