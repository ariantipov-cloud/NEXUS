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
  async list(userId,{status}={}){const r=await db.query(`SELECT * FROM nexus_intentions WHERE user_id=$1 AND ($2::text IS NULL OR status=$2) ORDER BY priority DESC,created_at DESC`,[userId,status??null]);return r.rows.map(intentionFrom);},
  async get(userId,id){return intentionFrom(one(await db.query('SELECT * FROM nexus_intentions WHERE user_id=$1 AND id=$2',[userId,id])));},
  async insert(userId,i){return intentionFrom(one(await db.query(`INSERT INTO nexus_intentions(user_id,title,description,keywords,category,location,status,priority,expires_at) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9) RETURNING *`,[userId,i.title,i.description,JSON.stringify(i.keywords),i.category,i.location,i.status,i.priority,i.expiresAt])));},
  async update(userId,id,patch){return intentionFrom(one(await db.query('UPDATE nexus_intentions SET status=$3,updated_at=now() WHERE user_id=$1 AND id=$2 RETURNING *',[userId,id,patch.status])));},
  async updateStatus(userId,id,status){return this.update(userId,id,{status});}
 };
 const observations={async listRecent({limit=500}={}){const r=await db.query(`SELECT id,canonical_url AS url,source_id,source_type,title,summary,metadata,published_at,observed_at FROM nexus_observations ORDER BY COALESCE(published_at,observed_at) DESC LIMIT $1`,[Math.max(1,Math.min(1000,limit))]);return r.rows.map(x=>({...x,...(x.metadata??{}),id:x.id,url:x.url,title:x.title,summary:x.summary,body:x.summary,sourceId:x.source_id,sourceType:x.source_type,publishedAt:x.published_at}));}};
 const matches={
  async upsert(userId,observationId,score,explanations){return one(await db.query(`INSERT INTO nexus_candidate_matches(user_id,observation_id,score,explanation) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(user_id,observation_id) DO UPDATE SET score=EXCLUDED.score,explanation=EXCLUDED.explanation,matched_at=now() RETURNING id,user_id,observation_id,score,explanation,status,matched_at`,[userId,observationId,score,JSON.stringify(explanations)]));},
  async getForUser(userId,id){return one(await db.query('SELECT id,user_id,observation_id FROM nexus_candidate_matches WHERE user_id=$1 AND (id=$2 OR observation_id::text=$2)',[userId,id]));}
 };
 const feedback={async insert(userId,e){return one(await db.query(`INSERT INTO nexus_feedback(user_id,candidate_match_id,feedback_type,confidence,note,created_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,user_id,candidate_match_id,feedback_type AS type,confidence,note,created_at`,[userId,e.candidateId,e.type,e.confidence,e.note,e.createdAt]));},async listForUser(userId,{limit=500}={}){const r=await db.query(`SELECT f.feedback_type AS type,f.confidence,f.created_at AS "createdAt",m.observation_id::text AS "candidateId",m.explanation,o.source_type AS source FROM nexus_feedback f JOIN nexus_candidate_matches m ON m.user_id=f.user_id AND m.id=f.candidate_match_id LEFT JOIN nexus_observations o ON o.id=m.observation_id WHERE f.user_id=$1 AND f.candidate_match_id IS NOT NULL ORDER BY f.created_at DESC LIMIT $2`,[userId,Math.max(1,Math.min(1000,limit))]);return r.rows;}};
 const opportunities={
  async upsert(userId,o){const r=one(await db.query(`INSERT INTO nexus_opportunities(user_id,fingerprint,title,status,score,confidence,risk,kind,subtype,dimensions,hypothesis,evidence,domains,next_actions,last_seen)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,
    jsonb_set($10::jsonb,'{lifecycleHistory}',
     CASE WHEN $10::jsonb #>> '{lifecycle,state}' IS NULL THEN '[]'::jsonb
      ELSE jsonb_build_array(jsonb_build_object('from',NULL,'to',$10::jsonb #>> '{lifecycle,state}','at',now())) END,true),
    $11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,now())
   ON CONFLICT(user_id,fingerprint) DO UPDATE SET
    title=EXCLUDED.title,status=EXCLUDED.status,score=EXCLUDED.score,confidence=EXCLUDED.confidence,risk=EXCLUDED.risk,kind=EXCLUDED.kind,subtype=EXCLUDED.subtype,
    dimensions=jsonb_set(
     jsonb_set(EXCLUDED.dimensions,'{lifecycle,previousState}',COALESCE(nexus_opportunities.dimensions #> '{lifecycle,state}','null'::jsonb),true),
     '{lifecycleHistory}',
     CASE WHEN EXCLUDED.dimensions #>> '{lifecycle,state}' IS NOT NULL
       AND COALESCE(nexus_opportunities.dimensions #>> '{lifecycle,state}','') IS DISTINCT FROM EXCLUDED.dimensions #>> '{lifecycle,state}'
      THEN (SELECT COALESCE(jsonb_agg(entry ORDER BY ordinal),'[]'::jsonb) FROM (
       SELECT value AS entry,ordinality AS ordinal
       FROM jsonb_array_elements(COALESCE(nexus_opportunities.dimensions->'lifecycleHistory','[]'::jsonb)||
        jsonb_build_array(jsonb_build_object('from',nexus_opportunities.dimensions #>> '{lifecycle,state}','to',EXCLUDED.dimensions #>> '{lifecycle,state}','at',now())))
        WITH ORDINALITY ORDER BY ordinality DESC LIMIT 50
      ) AS bounded_history)
      ELSE COALESCE(nexus_opportunities.dimensions->'lifecycleHistory','[]'::jsonb) END,true),
    hypothesis=EXCLUDED.hypothesis,evidence=EXCLUDED.evidence,domains=EXCLUDED.domains,next_actions=EXCLUDED.next_actions,last_seen=now()
   RETURNING *`,[userId,o.fingerprint,o.title,o.status,o.score,o.confidence,o.risk,o.kind,o.subtype,JSON.stringify(o.dimensions),JSON.stringify(o.hypothesis),JSON.stringify(o.evidence),JSON.stringify(o.domains),JSON.stringify(o.nextActions)]));
   const saved=opportunityFrom(r);
   // Keep the JSON snapshot for backwards compatibility, but also create durable,
   // FK-validated evidence links. Only canonical UUID observation IDs can link here.
   const evidenceRows=[...(o.evidence??[])].filter(x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(x?.id??'')));
   let linkedEvidence=0;
   if(evidenceRows.length){
    const ids=[],roles=[],confidences=[],seen=new Set();
    for(const item of evidenceRows){
     const id=String(item.id);if(seen.has(id))continue;seen.add(id);
     ids.push(id);
     roles.push(['supporting','contradicting','context'].includes(item.evidenceRole)?item.evidenceRole:'context');
     const confidence=Number(item.evidenceConfidence);
     confidences.push(Number.isFinite(confidence)?Math.max(0,Math.min(1,confidence)):null);
    }
    const links=await db.query(`INSERT INTO nexus_opportunity_evidence(user_id,opportunity_id,observation_id,evidence_role,confidence)
     SELECT $1,$2,obs.id,src.evidence_role,src.confidence
     FROM unnest($3::uuid[],$4::text[],$5::numeric[]) AS src(observation_id,evidence_role,confidence)
     JOIN nexus_observations obs ON obs.id=src.observation_id
     WHERE src.evidence_role IN ('supporting','contradicting','context')
     ON CONFLICT(user_id,opportunity_id,observation_id) DO UPDATE
      SET evidence_role=EXCLUDED.evidence_role,confidence=EXCLUDED.confidence
     RETURNING observation_id`,[userId,saved.id,ids,roles,confidences]);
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
  async listFeedback(userId,{limit=500}={}){const r=await db.query(`SELECT f.feedback_type AS type,f.features,f.created_at AS "createdAt",o.kind,o.subtype,o.domains
   FROM nexus_opportunity_feedback f JOIN nexus_opportunities o ON o.user_id=f.user_id AND o.id=f.opportunity_id
   WHERE f.user_id=$1 ORDER BY f.created_at DESC LIMIT $2`,[userId,Math.max(1,Math.min(1000,limit))]);return r.rows.map(x=>({...x,features:parse(x.features)}));}
 };
 return {profiles,intentions,observations,matches,feedback,opportunities};
}