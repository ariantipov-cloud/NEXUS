/**
 * Universal discovery contract.
 * One evidence envelope for every discovery type; utility policies vary by type.
 * Commercial opportunity validation remains owned by Opportunity Engine.
 */
const TYPES=new Set(['general','content','event','product','place','community','social','opportunity']);
const clean=(value,max=500)=>String(value??'').normalize('NFKC').trim().slice(0,max);
const clamp=(value)=>Math.max(0,Math.min(1,Number.isFinite(Number(value))?Number(value):0));
const safeUrl=(value)=>{try{const u=new URL(String(value));return ['http:','https:'].includes(u.protocol)?u.toString():null;}catch{return null;}};
const POLICIES={
 general:{weights:{relevance:.34,freshness:.12,quality:.16,actionability:.10,sourceDiversity:.12,novelty:.16},minimum:.12},
 content:{weights:{relevance:.38,freshness:.12,quality:.20,actionability:.08,sourceDiversity:.10,novelty:.12},minimum:.12},
 event:{weights:{relevance:.30,freshness:.24,quality:.12,actionability:.18,sourceDiversity:.08,novelty:.08},minimum:.14},
 product:{weights:{relevance:.30,freshness:.12,quality:.20,actionability:.18,sourceDiversity:.10,novelty:.10},minimum:.14},
 place:{weights:{relevance:.34,freshness:.08,quality:.16,actionability:.18,sourceDiversity:.10,novelty:.14},minimum:.14},
 community:{weights:{relevance:.38,freshness:.08,quality:.16,actionability:.10,sourceDiversity:.12,novelty:.16},minimum:.14},
 social:{weights:{relevance:.48,freshness:.08,quality:.18,actionability:.04,sourceDiversity:.12,novelty:.10},minimum:.20},
 opportunity:{weights:{relevance:.20,freshness:.08,quality:.18,actionability:.12,sourceDiversity:.12,novelty:.10},minimum:.20,delegated:true}
};
const SOURCE_STRATEGIES={
 general:{sourceKinds:['web','news','configured_feeds'],freshness:'query_dependent'},
 content:{sourceKinds:['web','news','configured_feeds','public_communities'],freshness:'topic_dependent'},
 event:{sourceKinds:['event_listings','venues','organizers','public_communities'],freshness:'time_critical'},
 product:{sourceKinds:['marketplaces','retailers','classifieds','public_communities'],freshness:'price_and_inventory_time_critical'},
 place:{sourceKinds:['maps_and_places','official_sites','local_directories','public_communities'],freshness:'hours_and_status_time_critical'},
 community:{sourceKinds:['public_communities','official_groups','event_listings'],freshness:'activity_time_critical'},
 social:{sourceKinds:['consented_public_profiles','user_authorized_networks'],freshness:'permission_and_visibility_bound',requiresConsent:true},
 opportunity:{sourceKinds:['configured_sources'],freshness:'evidence_lifecycle',delegated:true}
};
export function normalizeDiscoveryRecord(input={},now=Date.now()){
 const type=TYPES.has(input.type)?input.type:(TYPES.has(input.categoryType)?input.categoryType:'general');
 const source=clean(input.source??input.provider??input.provenance?.provider,160)||'unknown';
 const url=safeUrl(input.url??input.provenance?.url);
 const retrievedAt=input.retrievedAt??input.provenance?.retrievedAt??new Date(now).toISOString();
 const evidence=Array.isArray(input.evidence)?input.evidence.filter(Boolean):[];
 const explanations=Array.isArray(input.explanations)?input.explanations.filter(x=>x&&typeof x.text==='string'):Array.isArray(input.match?.explanations)?input.match.explanations.filter(x=>x&&typeof x.text==='string'):[];
 const actions=(Array.isArray(input.actions)?input.actions:[]).map(a=>({type:clean(a?.type,40)||'open',label:clean(a?.label,100),url:safeUrl(a?.url)})).filter(a=>a.label&&a.url);
 return {
  ...input,type,
  provenance:{source,url,retrievedAt,sourceId:clean(input.provenance?.sourceId??input.sourceId,180)||null},
  evidence,
  explanations,
  actions,
  discoveryContractVersion:'1.0'
 };
}
export function discoverySourceStrategy(type='general'){
 const key=TYPES.has(type)?type:'general';
 return {...SOURCE_STRATEGIES[key],type:key};
}
export function evaluateDiscoveryUtility(record={},dimensions={}){
 const normalized=normalizeDiscoveryRecord(record);
 const policy=POLICIES[normalized.type]??POLICIES.general;
 const consented=normalized.type!=='social'||(record.consent===true&&record.visibility==='public');
 const delegated=policy.delegated===true;
 const features={
  relevance:clamp(dimensions.relevance??record.match?.score??record.score),
  freshness:clamp(dimensions.freshness),
  quality:clamp(dimensions.confidence??dimensions.quality),
  actionability:clamp(dimensions.actionability),
  sourceDiversity:clamp(dimensions.sourceDiversity),
  novelty:clamp(dimensions.novelty)
 };
 const score=Object.entries(policy.weights).reduce((sum,[key,weight])=>sum+features[key]*weight,0);
 const eligible=consented&&!delegated&&score>=policy.minimum&&normalized.explanations.length>0&&normalized.evidence.length>0;
 const reasons=[];
 if(!consented)reasons.push('social_requires_consent_and_public_visibility');
 if(delegated)reasons.push('commercial_opportunity_delegated_to_opportunity_engine');
 if(!normalized.evidence.length)reasons.push('evidence_missing');
 if(!normalized.explanations.length)reasons.push('explanation_missing');
 if(score<policy.minimum)reasons.push('below_type_specific_utility_threshold');
 return {type:normalized.type,score:Number(score.toFixed(4)),minimum:policy.minimum,eligible,delegated,features,policyVersion:'1.0',reasons};
}
export function buildDiscoveryEnvelope(record={},dimensions={},now=Date.now()){
 const normalized=normalizeDiscoveryRecord(record,now);
 const utility=evaluateDiscoveryUtility(normalized,dimensions);
 return {...normalized,utility,sourceStrategy:discoverySourceStrategy(normalized.type)};
}
