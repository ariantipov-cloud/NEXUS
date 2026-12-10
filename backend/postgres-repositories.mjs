import {hashPrimarySourceText} from './bridge-discovery.mjs';
/** Parameterized PostgreSQL repositories for the discovery service. Pass a pg Pool/client. */
const one = r => r.rows[0] ?? null;
const parse = v => typeof v === 'string' ? JSON.parse(v) : (v ?? []);
const profileFrom = r => r && ({userId:r.user_id,language:r.language,timezone:r.timezone,location:r.location,interests:parse(r.interests),exclusions:parse(r.exclusions),preferredSources:parse(r.preferred_sources),privacy:parse(r.privacy),createdAt:r.created_at,updatedAt:r.updated_at});
const intentionFrom = r => r && ({id:r.id,userId:r.user_id,title:r.title,description:r.description,keywords:parse(r.keywords),category:r.category,location:r.location,status:r.status,priority:r.priority,expiresAt:r.expires_at,createdAt:r.created_at,updatedAt:r.updated_at});
const opportunityFrom = r => {
 if(!r)return null;
 const dimensions=parse(r.dimensions),hypothesis=parse(r.hypothesis),evidence=parse(r.evidence),thesis=hypothesis.commercialThesis??null;
 return {id:r.id,userId:r.user_id,fingerprint:r.fingerprint,title:r.title,status:r.status,score:Number(r.score),confidence:Number(r.confidence),risk:Number(r.risk),kind:r.kind,subtype:r.subtype,dimensions,hypothesis,evidence,domains:parse(r.domains),nextActions:parse(r.next_actions),rankScore:Number(dimensions.rankScore??r.score),rankTier:dimensions.rankTier??'watch',rankConfidence:Number(dimensions.rankConfidence??0),rankBreakdown:dimensions.rankBreakdown??null,thesis,evidenceAssessment:thesis?.evidenceAssessment??null,explanations:hypothesis.explanations??[],firstSeen:r.first_seen,lastSeen:r.last_seen,expiresAt:r.expires_at};
};
export function createPostgresRepositories(db){
 if(!db || typeof db.query!=='function') throw new TypeError('A PostgreSQL query client is required');
 const profiles={
  async get(userId){return profileFrom(one(await db.query('SELECT * FROM nexus_user_profiles WHERE user_id=$1',[userId])));},
  async upsert(userId,p){const r=one(await db.query(`INSERT INTO nexus_user_profiles(user_id,language,timezone,location,interests,exclusions,preferred_sources,privacy,updated_at)
   VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,now())
   ON CONFLICT(user_id) DO UPDATE SET language=EXCLUDED.language,timezone=EXCLUDED.timezone,location=EXCLUDED.location,interests=EXCLUDED.interests,exclusions=EXCLUDED.exclusions,preferred_sources=EXCLUDED.preferred_sources,privacy=EXCLUDED.privacy,updated_at=now() RETURNING *`,[userId,p.language,p.timezone,JSON.stringify(p.location),JSON.stringify(p.interests),JSON.stringify(p.exclusions),JSON.stringify(p.preferredSources),JSON.stringify(p.privacy)]));return profileFrom(r);}
 };
 const intentions={
  async list(userId,{status}={}){const r=await db.query(`SELECT * FROM nexus_intentions WHERE user_id=$1 AND ($2::text IS NULL OR status=$2) AND ($2::text IS DISTINCT FROM 'active' OR expires_at IS NULL OR expires_at>now()) ORDER BY priority DESC,created_at DESC`,[userId,status??null]);return r.rows.map(intentionFrom);},
  async get(userId,id){return intentionFrom(one(await db.query('SELECT * FROM nexus_intentions WHERE user_id=$1 AND id=$2',[userId,id])));},
  async insert(userId,i){return intentionFrom(one(await db.query(`INSERT INTO nexus_intentions(user_id,title,description,keywords,category,location,status,priority,expires_at) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9) RETURNING *`,[userId,i.title,i.description,JSON.stringify(i.keywords),i.category,i.location,i.status,i.priority,i.expiresAt])));},
  async update(userId,id,patch){const columns={title:'title',description:'description',keywords:'keywords',category:'category',location:'location',status:'status',priority:'priority',expiresAt:'expires_at'},entries=Object.entries(patch??{}).filter(([key])=>Object.hasOwn(columns,key));if(!entries.length)return this.get(userId,id);const values=[userId,id],sets=entries.map(([key,value])=>{values.push(key==='keywords'?JSON.stringify(value):value);const index=values.length;return columns[key]+'=$'+index+(key==='keywords'?'::jsonb':'');});const row=one(await db.query('UPDATE nexus_intentions SET '+sets.join(',')+',updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING *',values));return intentionFrom(row);},
  async updateStatus(userId,id,status){return this.update(userId,id,{status});}
 };
 const observations={async upsert(input={}){const rawUrl=String(input.canonicalUrl??input.url??'');let url;try{url=new URL(rawUrl);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error();}catch{throw new TypeError('A safe HTTP observation URL is required');}const canonicalUrl=String(input.canonicalUrl??rawUrl),provider=String(input.provider??input.sourceType??'').trim().slice(0,120);if(!provider)throw new TypeError('Observation provider is required');const host=url.hostname.toLowerCase().replace(/^www\./,'');const metadata={publisherDomain:host,language:input.language??null,contentType:input.contentType??'document',...(input.qualityScore===undefined?{}:{qualityScore:input.qualityScore}),...(input.metadata&&typeof input.metadata==='object'?input.metadata:{}),latestSourceTextHash:hashPrimarySourceText(input.body??input.summary)};return one(await db.query('INSERT INTO nexus_observations(canonical_url,source_id,source_type,title,summary,published_at,observed_at,metadata) VALUES($1,$2,$3,$4,$5,$6,NOW(),$7::jsonb) ON CONFLICT(canonical_url) DO UPDATE SET source_id=EXCLUDED.source_id,source_type=EXCLUDED.source_type,title=CASE WHEN length(EXCLUDED.title)>0 THEN EXCLUDED.title ELSE nexus_observations.title END,summary=CASE WHEN length(EXCLUDED.summary)>length(nexus_observations.summary) THEN EXCLUDED.summary ELSE nexus_observations.summary END,published_at=COALESCE(nexus_observations.published_at,EXCLUDED.published_at),observed_at=NOW(),metadata=nexus_observations.metadata||EXCLUDED.metadata RETURNING id',[canonicalUrl,provider+':'+host,provider,String(input.title??'').slice(0,500),String(input.body??input.summary??'').slice(0,3000),input.publishedAt??null,JSON.stringify(metadata)]));},async listRecent({limit=500}={}){const r=await db.query(`SELECT id,canonical_url AS url,source_id,source_type,title,summary,metadata - 'latestSourceTextHash' AS metadata,published_at,observed_at FROM nexus_observations ORDER BY COALESCE(published_at,observed_at) DESC LIMIT $1`,[Math.max(1,Math.min(1000,limit))]);return r.rows.map(x=>({...x,...(x.metadata??{}),id:x.id,url:x.url,title:x.title,summary:x.summary,body:x.summary,sourceId:x.source_id,sourceType:x.source_type,publishedAt:x.published_at}));}};
 const matches={
  async listPairEvaluations(userId,ids){
   if(!ids.length)return [];
   return (await db.query(`SELECT m.id,m.observation_id,m.explanation,o.metadata->>'latestSourceTextHash' AS source_hash FROM nexus_candidate_matches m JOIN nexus_observations o ON o.id=m.observation_id WHERE m.user_id=$1 AND m.observation_id=ANY($2::uuid[]) AND m.explanation @> '[{"code":"openai_bridge_evaluation"}]'::jsonb`,[userId,ids])).rows;
  },
  async upsert(userId,observationId,score,explanations){return one(await db.query(`INSERT INTO nexus_candidate_matches(user_id,observation_id,score,explanation) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(user_id,observation_id) DO UPDATE SET score=EXCLUDED.score,explanation=(SELECT COALESCE(jsonb_agg(prior.item),'[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(nexus_candidate_matches.explanation)='array' THEN nexus_candidate_matches.explanation ELSE '[]'::jsonb END) AS prior(item) WHERE prior.item->>'code'='openai_bridge_evaluation' OR (prior.item->>'code'='openai_search_evaluation' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(EXCLUDED.explanation) AS incoming(item) WHERE incoming.item->>'code'='openai_search_evaluation')))||EXCLUDED.explanation,matched_at=now() RETURNING id,user_id,observation_id,score,explanation,status,matched_at`,[userId,observationId,score,JSON.stringify(explanations)]));},
  async getForUser(userId,id){return one(await db.query('SELECT id,user_id,observation_id FROM nexus_candidate_matches WHERE user_id=$1 AND (id::text=$2 OR observation_id::text=$2)',[userId,id]));}
 };
 const feedback={async insert(userId,e){return one(await db.query(`INSERT INTO nexus_feedback(user_id,candidate_match_id,feedback_type,confidence,note,created_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,user_id,candidate_match_id,feedback_type AS type,confidence,note,created_at`,[userId,e.candidateId,e.type,e.confidence,e.note,e.createdAt]));},async listForUser(userId,{limit=500}={}){const r=await db.query(`SELECT f.feedback_type AS type,f.confidence,f.created_at AS "createdAt",m.observation_id::text AS "candidateId",m.explanation,o.source_type AS source FROM nexus_feedback f JOIN nexus_candidate_matches m ON m.user_id=f.user_id AND m.id=f.candidate_match_id LEFT JOIN nexus_observations o ON o.id=m.observation_id WHERE f.user_id=$1 AND f.candidate_match_id IS NOT NULL ORDER BY f.created_at DESC,f.id DESC LIMIT $2`,[userId,Math.max(1,Math.min(1000,limit))]);return r.rows;},async listSuppressed(userId,{limit=1000}={}){const r=await db.query("SELECT latest.observation_id::text AS candidate_id FROM (SELECT DISTINCT ON (m.observation_id) m.observation_id,f.feedback_type FROM nexus_feedback f JOIN nexus_candidate_matches m ON m.user_id=f.user_id AND m.id=f.candidate_match_id WHERE f.user_id=$1 AND f.candidate_match_id IS NOT NULL AND f.feedback_type IN ('useful','save','not_relevant','already_seen','outdated','dismiss') ORDER BY m.observation_id,f.created_at DESC,f.id DESC) latest WHERE latest.feedback_type IN ('not_relevant','already_seen','outdated','dismiss') ORDER BY latest.observation_id LIMIT $2",[userId,Math.max(1,Math.min(2000,limit))]);return r.rows.map(row=>row.candidate_id);}};
 const opportunities={
  async upsert(userId,o){const r=one(await db.query(`INSERT INTO nexus_opportunities(user_id,fingerprint,title,status,score,confidence,risk,kind,subtype,dimensions,hypothesis,evidence,domains,next_actions,last_seen)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,now())
   ON CONFLICT(user_id,fingerprint) DO UPDATE SET title=EXCLUDED.title,status=EXCLUDED.status,score=EXCLUDED.score,confidence=EXCLUDED.confidence,risk=EXCLUDED.risk,kind=EXCLUDED.kind,subtype=EXCLUDED.subtype,dimensions=jsonb_set(EXCLUDED.dimensions,'{lifecycle,previousState}',COALESCE(nexus_opportunities.dimensions #> '{lifecycle,state}','null'::jsonb),true),hypothesis=EXCLUDED.hypothesis,evidence=EXCLUDED.evidence,domains=EXCLUDED.domains,next_actions=EXCLUDED.next_actions,last_seen=now()
   RETURNING *`,[userId,o.fingerprint,o.title,o.status,o.score,o.confidence,o.risk,o.kind,o.subtype,JSON.stringify(o.dimensions),JSON.stringify(o.hypothesis),JSON.stringify(o.evidence),JSON.stringify(o.domains),JSON.stringify(o.nextActions)]));
   const saved=opportunityFrom(r);
   // Keep the JSON snapshot for backwards compatibility, but also create durable,
   // FK-validated evidence links. Only canonical UUID observation IDs can link here.
   const evidenceIds=[...new Set((o.evidence??[]).map(x=>String(x?.id??'')).filter(x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x)))];
   let linkedEvidence=0;
   if(evidenceIds.length){
    const links=await db.query(`INSERT INTO nexus_opportunity_evidence(user_id,opportunity_id,observation_id,evidence_role,confidence)
     SELECT $1,$2,obs.id,'supporting',NULL FROM nexus_observations obs WHERE obs.id=ANY($3::uuid[])
     ON CONFLICT(user_id,opportunity_id,observation_id) DO NOTHING RETURNING observation_id`,[userId,saved.id,evidenceIds]);
    linkedEvidence=links.rowCount??links.rows.length;
   }
   return {...saved,evidenceLinkCount:linkedEvidence};
  },
  async getForUser(userId,id){return opportunityFrom(one(await db.query('SELECT * FROM nexus_opportunities WHERE user_id=$1 AND id=$2',[userId,id])));},
  async listForUser(userId,{limit=20,status=null}={}){const r=await db.query("SELECT * FROM nexus_opportunities WHERE user_id=$1 AND ($2::text IS NULL OR status=$2) ORDER BY COALESCE((dimensions->>'rankScore')::numeric,score) DESC,last_seen DESC LIMIT $3",[userId,status,Math.max(1,Math.min(100,limit))]);return r.rows.map(opportunityFrom);},
  async recordFeedback(userId,opportunityId,event){return one(await db.query(`INSERT INTO nexus_opportunity_feedback(user_id,opportunity_id,feedback_type,features,note)
   SELECT $1,o.id,$3,$4::jsonb,$5 FROM nexus_opportunities o WHERE o.user_id=$1 AND o.id=$2
   RETURNING id,user_id,opportunity_id,feedback_type AS type,features,note,created_at`,[userId,opportunityId,event.type,JSON.stringify(event.features??[]),event.note??'']));},
  async expireStale(userId,{staleDays=45}={}){const r=await db.query(`UPDATE nexus_opportunities SET status='expired',last_seen=last_seen WHERE user_id=$1 AND status IN ('detected','emerging','validated','actionable','developing') AND last_seen < now()-($2::text||' days')::interval RETURNING id`,[userId,Math.max(7,Math.min(365,staleDays))]);return r.rowCount??r.rows.length;},
  async listLatestFeedback(userId,opportunityIds){
   if(!opportunityIds.length)return [];
   const result=await db.query(`SELECT DISTINCT ON (f.opportunity_id) f.opportunity_id,f.feedback_type AS type
    FROM nexus_opportunity_feedback f JOIN nexus_opportunities o ON o.user_id=f.user_id AND o.id=f.opportunity_id
    WHERE f.user_id=$1 AND f.opportunity_id=ANY($2::uuid[])
    ORDER BY f.opportunity_id,f.created_at DESC,f.id DESC`,[userId,opportunityIds]);
   return result.rows;
  },
  async listFeedback(userId,{limit=500}={}){const r=await db.query(`SELECT f.feedback_type AS type,f.features,f.created_at AS "createdAt",o.kind,o.subtype,o.domains
   FROM nexus_opportunity_feedback f JOIN nexus_opportunities o ON o.user_id=f.user_id AND o.id=f.opportunity_id
   WHERE f.user_id=$1 ORDER BY f.created_at DESC LIMIT $2`,[userId,Math.max(1,Math.min(1000,limit))]);return r.rows.map(x=>({...x,features:parse(x.features)}));}
 };
 const workerRuns={async latestCompleted(){
  try{
   const row=one(await db.query(`SELECT status,started_at,finished_at,details->>'bridgeAcceptedAI' AS accepted_by_ai
    FROM nexus_worker_runs WHERE finished_at IS NOT NULL ORDER BY finished_at DESC,id DESC LIMIT 1`));
   if(!row)return null;
   const count=row.accepted_by_ai===null?null:Number(row.accepted_by_ai);
   return {status:String(row.status),startedAt:row.started_at,finishedAt:row.finished_at,acceptedByAI:Number.isSafeInteger(count)&&count>=0?count:null};
  }catch(error){if(error?.code==='42P01')return null;throw error;}
 }};
 const openAiJudgeRejections={
  async hasRejected({userId,fingerprint}={}){
   if(typeof userId!=='string'||!userId.trim())throw new TypeError('Authenticated userId is required');
   if(typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))throw new TypeError('A SHA-256 evaluation fingerprint is required');
   return Boolean(one(await db.query("SELECT 1 FROM nexus_openai_judge_rejection_cache WHERE user_id=$1 AND evaluation_fingerprint=$2 AND outcome='rejected' LIMIT 1",[userId,fingerprint])));
  },
  async recordRejected({userId,fingerprint}={}){
   if(typeof userId!=='string'||!userId.trim())throw new TypeError('Authenticated userId is required');
   if(typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))throw new TypeError('A SHA-256 evaluation fingerprint is required');
   return Boolean(one(await db.query("INSERT INTO nexus_openai_judge_rejection_cache(user_id,evaluation_fingerprint) VALUES($1,$2) ON CONFLICT(user_id,evaluation_fingerprint) DO NOTHING RETURNING evaluation_fingerprint",[userId,fingerprint])));
  }
 };
 return {profiles,intentions,observations,matches,feedback,opportunities,workerRuns,openAiJudgeRejections};
}
