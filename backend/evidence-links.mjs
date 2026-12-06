import {normalizedTokens} from './text-normalization.mjs';
const STOP=new Set('the and for with from into over under that this these those have has are was were will can new latest says said about after before across near via при для это этот эта эти который которая которые что как где когда после перед между через также если или из под над без при от до во на по к со a an of to in on at by is be this find search need needs demand tool tools platform service services solution solutions system systems product products technology technologies model models ai api software data company companies business businesses market markets industry industries team teams project projects customer customers user users provider providers announcement announcements report reports news updates компания компаниями новый новые which where when'.split(/\s+/u));
const clean=value=>String(value??'').normalize('NFKC').toLocaleLowerCase().trim();
const terms=row=>new Set(normalizedTokens([row.title,row.summary,row.description,row.body,row.content?.title,row.content?.summary,row.content?.body].filter(Boolean).join(' ')).filter(x=>x.length>=4&&!STOP.has(x)));
const GEO_TYPES=new Set(['place','location','city','country','region','address','geographic_area','landmark','district','state','province']);
const entityEvidence=row=>{
 const typed=new Set(),untyped=new Set();
 for(const entity of Array.isArray(row.entities)?row.entities:[]){
  if(typeof entity==='string'){const name=clean(entity);if(name)untyped.add(name);continue;}
  const type=clean(entity?.type).replaceAll(' ','_');
  if(!type||GEO_TYPES.has(type))continue;
  const names=[entity.name,...(Array.isArray(entity.aliases)?entity.aliases:[])].map(clean).filter(name=>name.length>=3);
  for(const name of names)typed.add('name:'+type+':'+name);
  const canonical=clean(entity.canonicalId??entity.canonical_id);
  if(canonical)typed.add('canonical:'+type+':'+canonical);
  for(const [namespace,value] of Object.entries(entity.externalIds??entity.external_ids??{})){
   const ns=clean(namespace),id=clean(value);
   if(ns&&id)typed.add('external:'+type+':'+ns+':'+id);
  }
 }
 return{typed,untyped};
};
const list=value=>Array.isArray(value)?value:[];
/**
 * Establishes a domain-neutral evidence link between two observations.
 * Shared geography, provider, or broad category is deliberately insufficient.
 */
export function linkObservationEvidence(left,right,knowledgeGraph={}){
 const leftId=String(left?.id??''),rightId=String(right?.id??'');
 if(!leftId||!rightId||leftId===rightId)return {linked:leftId===rightId,score:leftId===rightId?1:0,kind:leftId===rightId?'same_observation':null,sharedTerms:[],sharedEntities:[],graphConnections:[]};
 const sharedTerms=[...terms(left)].filter(x=>terms(right).has(x));
 const leftEntities=entityEvidence(left),rightEntities=entityEvidence(right);
 const sharedTyped=[...leftEntities.typed].filter(x=>rightEntities.typed.has(x));
 const sharedUntyped=[...leftEntities.untyped].filter(x=>rightEntities.untyped.has(x));
 const sharedEntities=[...sharedTyped,...sharedUntyped];
 const entities=new Map(list(knowledgeGraph.entities).map(x=>[String(x.id),x]));
 const relations=[];
 for(const relation of list(knowledgeGraph.relationships)){
  const direct=list(relation.evidenceObservationIds).map(String);if(!direct.length)continue;
  const from=entities.get(String(relation.fromEntityId)),to=entities.get(String(relation.toEntityId));
  if(GEO_TYPES.has(clean(from?.type).replaceAll(' ','_'))||GEO_TYPES.has(clean(to?.type).replaceAll(' ','_')))continue;
  const fromIds=[...list(from?.evidenceObservationIds),...list(from?.knowledgeEvidenceObservationIds)].map(String),toIds=[...list(to?.evidenceObservationIds),...list(to?.knowledgeEvidenceObservationIds)].map(String);
  const directEvidence=direct.includes(leftId)&&direct.includes(rightId);
  const endpointEvidence=(fromIds.includes(leftId)&&toIds.includes(rightId))||(fromIds.includes(rightId)&&toIds.includes(leftId));
  if(directEvidence||endpointEvidence)relations.push({id:relation.id??null,type:relation.type??'related',confidence:Math.max(0,Math.min(1,Number(relation.confidence??.5))),evidenceObservationIds:direct.length?direct:[...fromIds,...toIds]});
 }
 if(relations.length)return {linked:true,score:Math.max(...relations.map(x=>x.confidence)),kind:'knowledge_graph_relation',sharedTerms,sharedEntities,graphConnections:relations};
 if(sharedTyped.length||sharedUntyped.length>=2)return {linked:true,score:.72,kind:'shared_entity',sharedTerms,sharedEntities,graphConnections:[]};
 if(sharedTerms.length>=2)return {linked:true,score:Math.min(.68,.38+sharedTerms.length*.06),kind:'shared_specific_terms',sharedTerms,sharedEntities:[],graphConnections:[]};
 return {linked:false,score:0,kind:null,sharedTerms,sharedEntities,graphConnections:[]};
}
