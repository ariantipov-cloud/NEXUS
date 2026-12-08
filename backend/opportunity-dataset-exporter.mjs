import {writeFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {postgresSslOptions} from './postgres-ssl.mjs';

const unique=a=>[...new Set((a??[]).filter(Boolean))];
const hostOf=value=>{try{return new URL(String(value).includes('://')?value:'https://'+value).hostname.toLowerCase().replace(/^www\./,'');}catch{return null;}};

/** Pure mapping function, deliberately limited to the selected tenant's graph. */
export function mapPostgresRowsToEvaluationDataset({userId,observations=[],entities=[],relationships=[],name}={}){
 if(typeof userId!=='string'||!userId.trim())throw new TypeError('An explicit NEXUS_EVAL_USER_ID is required');
 const entityEvidence=new Map();
 for(const entity of entities)for(const observationId of entity.evidenceObservationIds??entity.evidence_observation_ids??[]){const list=entityEvidence.get(String(observationId))??[];list.push({id:entity.id,name:entity.name,type:entity.entityType??entity.entity_type});entityEvidence.set(String(observationId),list);}
 const signals=observations.map(row=>{
  const sources=Array.isArray(row.sources)?row.sources:[];
  const canonical=row.canonical_url??row.canonicalUrl??row.source_url??row.sourceUrl;
  const publisherDomain=hostOf(canonical)??hostOf(row.attribution_url??row.attributionUrl)??hostOf(sources[0]?.url)??null;
  return {
   id:String(row.id),title:String(row.title??''),summary:String(row.body??row.summary??''),
   provider:row.provider??'unknown',sourceType:row.content_type??row.source_type??'document',
   url:canonical??row.source_url??row.sourceUrl??null,canonicalUrl:canonical??null,
   publisherDomain:typeof publisherDomain==='string'?publisherDomain:null,publisherName:row.attribution??null,
   publishedAt:row.published_at??row.publishedAt??null,observedAt:row.observed_at??row.observedAt??null,
   language:row.language??null,entities:(entityEvidence.get(String(row.id))??[]).map(x=>({id:x.id,name:x.name,type:x.type})),
   provenance:{attribution:row.attribution??null,sourceCount:sources.length,sources}
  };
 });
 const graphEntities=entities.map(row=>({id:String(row.id),name:row.name,type:row.entity_type??row.entityType,evidenceObservationIds:unique(row.evidenceObservationIds??row.evidence_observation_ids??[])}));
 const graphRelationships=relationships.map(row=>({
  id:String(row.id),fromEntityId:String(row.from_entity_id??row.fromEntityId),toEntityId:String(row.to_entity_id??row.toEntityId),
  type:row.relationship_type??row.type,confidence:Number(row.confidence??.5),
  evidenceObservationIds:unique(row.evidenceObservationIds??row.evidence_observation_ids??[]),direction:row.direction??'directed',
  validFrom:row.valid_from??row.validFrom??null,validTo:row.valid_to??row.validTo??null,
  sourceDomains:row.source_domains??row.sourceDomains??[],claimStatus:row.claim_status??row.claimStatus??'association'
 }));
 return {name:name??'nexus-tenant-export',exportedAt:new Date().toISOString(),signals,knowledgeGraph:{entities:graphEntities,relationships:graphRelationships}};
}

export async function exportTenantOpportunityDataset({databaseUrl,userId,outputPath,limit=1000}={}){
 if(!databaseUrl)throw new TypeError('DATABASE_URL is required');
 if(!userId)throw new TypeError('NEXUS_EVAL_USER_ID is required');
 if(!outputPath)throw new TypeError('NEXUS_EVAL_OUTPUT is required');
 const cap=Math.max(1,Math.min(1000,Number(limit)||1000)),pool=new Pool({connectionString:databaseUrl,ssl:postgresSslOptions(process.env,databaseUrl),max:1,connectionTimeoutMillis:10000});
 const client=await pool.connect();
 try{
  await client.query('BEGIN READ ONLY');
  await client.query("SET LOCAL statement_timeout='20s'");
  const observations=await client.query(`SELECT o.*,COALESCE(jsonb_agg(jsonb_build_object('provider',s.provider,'sourceId',s.source_id,'url',s.source_url,'attribution',s.attribution,'attributionUrl',s.attribution_url)) FILTER(WHERE s.provider IS NOT NULL),'[]'::jsonb) AS sources FROM nexus_knowledge_observations o LEFT JOIN nexus_knowledge_observation_sources s ON s.user_id=o.user_id AND s.observation_id=o.id WHERE o.user_id=$1 GROUP BY o.user_id,o.id ORDER BY COALESCE(o.published_at,o.observed_at) DESC,o.id LIMIT $2`,[userId,cap]);
  const entities=await client.query(`SELECT e.*,COALESCE(array_agg(ev.observation_id) FILTER(WHERE ev.observation_id IS NOT NULL),'{}') AS evidence_observation_ids FROM nexus_knowledge_entities e LEFT JOIN nexus_knowledge_entity_evidence ev ON ev.user_id=e.user_id AND ev.entity_id=e.id WHERE e.user_id=$1 GROUP BY e.user_id,e.id ORDER BY e.updated_at DESC LIMIT 1000`,[userId]);
  const relationships=await client.query(`SELECT r.*,COALESCE(array_agg(ev.observation_id) FILTER(WHERE ev.observation_id IS NOT NULL),'{}') AS evidence_observation_ids FROM nexus_knowledge_relationships r LEFT JOIN nexus_knowledge_relationship_evidence ev ON ev.user_id=r.user_id AND ev.relationship_id=r.id WHERE r.user_id=$1 GROUP BY r.user_id,r.id ORDER BY r.confidence DESC,r.created_at DESC LIMIT 2000`,[userId]);
  await client.query('COMMIT');
  const dataset=mapPostgresRowsToEvaluationDataset({userId,observations:observations.rows,entities:entities.rows,relationships:relationships.rows});
  await writeFile(outputPath,JSON.stringify(dataset,null,2),'utf8');
  return {outputPath,signalCount:dataset.signals.length,entityCount:dataset.knowledgeGraph.entities.length,relationshipCount:dataset.knowledgeGraph.relationships.length,readOnly:true};
 }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}
 finally{client.release();await pool.end();}
}

if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
 const result=await exportTenantOpportunityDataset({databaseUrl:process.env.DATABASE_URL,userId:process.env.NEXUS_EVAL_USER_ID,outputPath:process.env.NEXUS_EVAL_OUTPUT,limit:process.env.NEXUS_EVAL_LIMIT});
 console.log(JSON.stringify(result,null,2));
}
