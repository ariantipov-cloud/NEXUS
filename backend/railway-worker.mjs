import pg from 'pg';
import {loadMigrations,planMigrations,assertBackupConfirmed,assertMigrationExecutionEnabled,applyMigrations} from './migrate.mjs';
import {createBridgeDiscovery} from './bridge-discovery.mjs';
import {normalizedTokens} from './text-normalization.mjs';
import {interestCoverage,interestBridgeEvidence} from './interest-semantics.mjs';
import {normalizeObservation} from './information-model.mjs';
import {extractVerifiedKnowledge,createOpenAICompatibleKnowledgeExtractor} from './knowledge-extraction.mjs';
import {createPostgresKnowledgeRepository} from './postgres-knowledge-repository.mjs';
import {createPostgresRepositories} from './postgres-repositories.mjs';
import {createPostgresProviderBudgetStore} from './postgres-provider-budget.mjs';
import {checkPostgresBackupTools,runDailyPostgresBackup} from './postgres-backup.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';

const {Pool}=pg;
const DATABASE_URL=process.env.DATABASE_URL;
if(import.meta.url===`file://${process.argv[1]}`&&!DATABASE_URL){console.error('NEXUS_WORKER missing DATABASE_URL');process.exit(1);}
const API_URL=(process.env.NEXUS_SEARCH_API_URL??'').replace(/\/$/,'');
const INTERNAL_TOKEN=process.env.NEXUS_INTERNAL_TOKEN;
const ENABLED=process.env.NEXUS_WORKER_ENABLED==='true';
const KNOWLEDGE_DAILY_BUDGET_UNITS=Number(process.env.NEXUS_KNOWLEDGE_DAILY_BUDGET_MICRO_USD??0);
const KNOWLEDGE_MONTHLY_BUDGET_UNITS=Number(process.env.NEXUS_KNOWLEDGE_MONTHLY_BUDGET_MICRO_USD??0);
const KNOWLEDGE_ESTIMATED_BATCH_UNITS=Number(process.env.NEXUS_KNOWLEDGE_ESTIMATED_BATCH_MICRO_USD??0);
const KNOWLEDGE_INPUT_RATE=Number(process.env.NEXUS_KNOWLEDGE_INPUT_MICRO_USD_PER_1K_TOKENS??0);
const KNOWLEDGE_OUTPUT_RATE=Number(process.env.NEXUS_KNOWLEDGE_OUTPUT_MICRO_USD_PER_1K_TOKENS??0);
const AI_DAILY_BUDGET_UNITS=Number(process.env.NEXUS_AI_DAILY_BUDGET_MICRO_USD??250000);
const AI_MONTHLY_BUDGET_UNITS=Number(process.env.NEXUS_AI_MONTHLY_BUDGET_MICRO_USD??5000000);
const AI_ESTIMATED_CALL_UNITS=Number(process.env.NEXUS_AI_ESTIMATED_CALL_MICRO_USD??10000);
const AI_INPUT_RATE=Number(process.env.NEXUS_AI_INPUT_MICRO_USD_PER_1K_TOKENS??2000);
const AI_OUTPUT_RATE=Number(process.env.NEXUS_AI_OUTPUT_MICRO_USD_PER_1K_TOKENS??6000);
const AI_BUDGET_CONFIGURED=[AI_DAILY_BUDGET_UNITS,AI_MONTHLY_BUDGET_UNITS,AI_ESTIMATED_CALL_UNITS,AI_INPUT_RATE,AI_OUTPUT_RATE].every(x=>Number.isSafeInteger(x)&&x>0);
const INTELLIGENCE_API_KEY=process.env.XAI_API_KEY||process.env.GROQ_API_KEY||'';
const INTELLIGENCE_PROVIDER=process.env.XAI_API_KEY?'grok':'groq';
const INTELLIGENCE_BASE_URL=process.env.XAI_API_KEY?'https://api.x.ai/v1':'https://api.groq.com/openai/v1';
const INTELLIGENCE_MODEL=process.env.XAI_API_KEY?(process.env.XAI_MODEL??'grok-4.7'):(process.env.GROQ_MODEL??'openai/gpt-oss-20b');
const KNOWLEDGE_API_KEY=process.env.NEXUS_KNOWLEDGE_API_KEY||INTELLIGENCE_API_KEY;
const KNOWLEDGE_BUDGET_CONFIGURED=[KNOWLEDGE_DAILY_BUDGET_UNITS,KNOWLEDGE_MONTHLY_BUDGET_UNITS,KNOWLEDGE_ESTIMATED_BATCH_UNITS,KNOWLEDGE_INPUT_RATE,KNOWLEDGE_OUTPUT_RATE].every(x=>Number.isSafeInteger(x)&&x>0);
const KNOWLEDGE_EXTRACTION_ENABLED=process.env.NEXUS_KNOWLEDGE_EXTRACTION_ENABLED==='true'&&Boolean(KNOWLEDGE_API_KEY)&&KNOWLEDGE_BUDGET_CONFIGURED;
const knowledgeExtractor=KNOWLEDGE_EXTRACTION_ENABLED?createOpenAICompatibleKnowledgeExtractor({baseUrl:process.env.NEXUS_KNOWLEDGE_API_BASE_URL??INTELLIGENCE_BASE_URL,apiKey:KNOWLEDGE_API_KEY,model:process.env.NEXUS_KNOWLEDGE_MODEL??INTELLIGENCE_MODEL,costClass:'paid'}):null;
const MAX_USERS=Number(process.env.NEXUS_WORKER_MAX_USERS??100);
const MAX_INTERESTS=8;
const MAX_PAIRS=Number(process.env.NEXUS_WORKER_MAX_PAIRS??6);
const pool=new Pool({connectionString:DATABASE_URL,ssl:process.env.PGSSLMODE==='disable'?false:{rejectUnauthorized:false},max:2,connectionTimeoutMillis:10000,idleTimeoutMillis:10000});
const aiBudgetStore=AI_BUDGET_CONFIGURED?createPostgresProviderBudgetStore(pool,{dailyLimitUnits:AI_DAILY_BUDGET_UNITS,monthlyLimitUnits:AI_MONTHLY_BUDGET_UNITS}):null;
const bridgeDiscovery=createBridgeDiscovery({apiKey:INTELLIGENCE_API_KEY,baseUrl:INTELLIGENCE_BASE_URL,model:INTELLIGENCE_MODEL,provider:INTELLIGENCE_PROVIDER,maxCallsPerRun:Number(process.env.NEXUS_AI_MAX_CALLS_PER_RUN??4),timeoutMs:Number(process.env.NEXUS_AI_TIMEOUT_MS??45000),budgetStore:aiBudgetStore,estimatedCallUnits:AI_ESTIMATED_CALL_UNITS,inputMicroUsdPer1kTokens:AI_INPUT_RATE,outputMicroUsdPer1kTokens:AI_OUTPUT_RATE});
const knowledgeBudgetStore=KNOWLEDGE_EXTRACTION_ENABLED?createPostgresProviderBudgetStore(pool,{dailyLimitUnits:KNOWLEDGE_DAILY_BUDGET_UNITS,monthlyLimitUnits:KNOWLEDGE_MONTHLY_BUDGET_UNITS}):null;

const tokens=value=>normalizedTokens(value);
const unique=values=>[...new Set(values)];
const GENERIC_INTEREST_TERMS=new Set(['новости','новость','news','updates','update','информация','инфо','general'].flatMap(tokens));
export function resolveProfileLocation(profile={}){
 if(profile?.privacy?.useLocation!==true)return null;
 const location=profile.location;
 if(typeof location==='string')return location.trim().slice(0,160)||null;
 if(!location||typeof location!=='object'||Array.isArray(location))return null;
 // Use only coarse city/region/country fields; never send street addresses or coordinates to search providers.
 const parts=[location.city,location.region,location.country].map(value=>String(value??'').trim()).filter(Boolean);
 return parts.join(', ').slice(0,160)||null;
}
export function buildProfileInterestRows(profile={},intentions=[]){
 const rows=[],seen=new Set();
 const add=(value,kind='profile')=>{
  const topic=String(value??'').normalize('NFKC').replace(/\\s+/g,' ').trim().slice(0,240),key=topic.toLocaleLowerCase();
  if(!topic||!isMeaningfulInterest(topic)||seen.has(key))return;
  seen.add(key);rows.push({id:kind+':'+rows.length,topic});
 };
 for(const interest of Array.isArray(profile.interests)?profile.interests:[])add(typeof interest==='string'?interest:interest?.name??interest?.topic);
 for(const intention of intentions){
  if(intention.status&&intention.status!=='active')continue;
  const keywords=Array.isArray(intention.keywords)?intention.keywords.filter(x=>typeof x==='string').slice(0,6):[];
  add([intention.title,...keywords].filter(Boolean).join(' '),'intention');
 }
 return rows.slice(0,MAX_INTERESTS);
}

export function isMeaningfulInterest(topic){return unique(tokens(topic)).some(term=>!GENERIC_INTEREST_TERMS.has(term));}
export function buildSynergyQuery(left,right){
 const a=String(left??'').normalize('NFKC').trim().replace(/\s+/g,' '),b=String(right??'').normalize('NFKC').trim().replace(/\s+/g,' ');
 if(!a||!b||a.toLocaleLowerCase()===b.toLocaleLowerCase())return '';
 return (a+' '+b).slice(0,180);
}
export function buildBridgeExpansionQuery(left,right){
 return buildSynergyQuery(left,right);
}
export function selectPairCandidates(leftRows=[],rightRows=[],perSide=2,synergyRows=[],leftInterest='',rightInterest=''){
 const isCross=row=>{
  if(!leftInterest||!rightInterest)return false;
  const text=[row.title,row.snippet,row.body].filter(Boolean).join(' ');
  return interestBridgeEvidence(leftInterest,rightInterest,[row.title,row.snippet,row.body].filter(Boolean)).matched;
 };
 const select=rows=>{const seen=new Set();return [...rows].sort((a,b)=>(Number(isCross(b))-Number(isCross(a)))||Number(b.relevance??0)-Number(a.relevance??0)).filter(row=>{const url=canonicalUrl(row.url??row.canonicalUrl);if(!url||seen.has(url))return false;seen.add(url);return true;}).slice(0,Math.max(1,perSide));};
 const merged=new Map();
 for(const row of [...select(synergyRows),...select(leftRows),...select(rightRows)]){const url=canonicalUrl(row.url??row.canonicalUrl);if(url&&!merged.has(url))merged.set(url,{...row,url,queryOrigin:synergyRows.includes(row)?'cross_interest':'single_interest'});}
 return [...merged.values()].sort((a,b)=>(Number(isCross(b))-Number(isCross(a)))||Number(b.relevance??0)-Number(a.relevance??0)).slice(0,Math.max(1,perSide)*2);
}
function overlap(topic,text){return interestCoverage(topic,text);}
export function hasCrossInterestEvidence(left,right,rows=[]){
 return rows.some(row=>{
  if(!canonicalUrl(row.url??row.canonicalUrl))return false;
  const text=[row.title,row.snippet,row.body].filter(Boolean).join(' ');
  return interestBridgeEvidence(left,right,[row.title,row.snippet,row.body].filter(Boolean)).matched;
 });
}
export function summarizeBridgeCandidate(item,groups=[]){
 const url=canonicalUrl(item.url??item.canonicalUrl);
 const source=url?new URL(url).hostname.replace(/^www[.]/,''):'unknown';
 const group=groups.find(x=>String(x.id)===String(item.pairId));
 return {pair:group?group.interestA+' × '+group.interestB:String(item.pairId??''),title:String(item.title??'Без названия').slice(0,140),source,score:Number(Number(item.bridgeScore??0).toFixed(2)),mode:String(item.bridgeMode??'unknown'),reason:String(item.bridgeReason??'').slice(0,180)};
}
export async function extractAndPersistKnowledge({userId,items=[],extractor,repository,budgetStore=null,estimatedUnits=0,estimateActualUnits=()=>estimatedUnits,observedAt=new Date().toISOString()}={}){
 if(!extractor||!repository||!budgetStore||!Number.isSafeInteger(estimatedUnits)||estimatedUnits<=0)return{status:'disabled',observations:0,entities:0,relationships:0};
 const byId=new Map();
 for(const item of items){
  const url=item?.canonicalUrl??item?.url,provider=String(item?.provider??item?.sourceType??'web');
  try{
   const observation=normalizeObservation({provider,sourceId:item?.sourceId??url,url,canonicalUrl:url,title:item?.title??item?.content?.title??'',body:item?.body??item?.snippet??item?.summary??item?.content?.body??'',publishedAt:item?.publishedAt??item?.published_at??null,language:item?.language??null,qualityScore:item?.qualityScore??null},{observedAt});
   byId.set(observation.id,observation);
  }catch{/* Skip malformed candidates without failing the rest of the batch. */}
 }
 const observations=[...byId.values()];
 if(!observations.length)return{status:'empty',observations:0,entities:0,relationships:0};
 const reservation=await budgetStore.reserve({userId:String(userId),operation:'knowledge_extraction',estimatedUnits});
 if(!reservation)return{status:'budget_exhausted',observations:0,entities:0,relationships:0};
 let graph;
 try{graph=await extractVerifiedKnowledge({extractor,observations});}
 catch(error){await budgetStore.release(reservation).catch(()=>{});throw error;}
 const actualUnits=estimateActualUnits(graph.usage);
 await budgetStore.settle(reservation,{actualUnits:Number.isSafeInteger(actualUnits)&&actualUnits>0?actualUnits:estimatedUnits});
 const persisted=await repository.persistGraph(String(userId),{observations,entities:graph.entities,relationships:graph.relationships});
 return{status:'persisted',...persisted,usage:graph.usage??null};
}
function boundedStringArray(value,{limit=40,itemLength=160}={}){
 if(!Array.isArray(value))return [];
 return [...new Set(value.filter(x=>typeof x==='string').map(x=>x.trim().slice(0,itemLength)).filter(Boolean))].slice(0,limit);
}
function boundedEvidenceObject(value,fields){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const out={};
 for(const [key,type] of Object.entries(fields)){
  const raw=value[key];
  if(type==='string'&&typeof raw==='string'&&raw.trim())out[key]=raw.trim().slice(0,500);
  else if(type==='boolean'&&typeof raw==='boolean')out[key]=raw;
  else if(type==='number'&&Number.isFinite(Number(raw)))out[key]=Math.max(0,Math.min(1000000,Number(raw)));
 }
 return Object.keys(out).length?out:null;
}
export async function saveCoreObservation(client,input={}){
 const {url,title='',snippet='',provider='web',publishedAt=null}=input;
 const canonical=canonicalUrl(url);if(!canonical)return null;
 const host=new URL(canonical).hostname.toLowerCase().replace(/^www\\./,'');
 const text=[title,snippet].filter(Boolean).join(' ');
 const metadata={
  ingestion:'nexus_worker',
  publisherDomain:String(input.publisherDomain??input.sourceDomain??host).toLowerCase().slice(0,180),
  domains:boundedStringArray(input.domains,{limit:20,itemLength:100}),
  tags:[...boundedStringArray(input.tags,{limit:40,itemLength:80}),...normalizedTokens(text)].slice(0,60),
  semanticExtraction:'pending'
 };
 for(const key of ['demandSignals','supplySignals','needs','problems','capabilities','solutions','entities','topics','barriers','competitors','pricingEvidence']){
  const values=boundedStringArray(input[key],{limit:30,itemLength:180});
  if(values.length)metadata[key]=values;
 }
 for(const key of ['publisherFamily','originalPublisher','syndicationSource','language']){
  if(typeof input[key]==='string'&&input[key].trim())metadata[key]=input[key].trim().slice(0,180);
 }
 if(['supporting','contradicting','neutral'].includes(input.evidencePolarity))metadata.evidencePolarity=input.evidencePolarity;
 for(const key of ['profileRelevance','qualityScore','relevance','waitlistCount','purchaseCount','revenue','pricing','willingnessToPay']){
  if(input[key]!==undefined&&input[key]!==null&&Number.isFinite(Number(input[key])))metadata[key]=Math.max(0,Math.min(100000000,Number(input[key])));
 }
 for(const key of ['paidPilot','customerCommitment','repeatUsage','purchaseConfirmed']){
  if(typeof input[key]==='boolean')metadata[key]=input[key];
 }
 const customerInterview=boundedEvidenceObject(input.customerInterview,{participants:'number',repeatedProblem:'boolean',problemStatement:'string'});
 const workingPrototype=boundedEvidenceObject(input.workingPrototype,{name:'string',status:'string',verified:'boolean'});
 if(customerInterview)metadata.customerInterview=customerInterview;
 if(workingPrototype)metadata.workingPrototype=workingPrototype;
 if(input.temporal&&typeof input.temporal==='object'&&!Array.isArray(input.temporal)){
  const temporal=boundedEvidenceObject(input.temporal,{weakSignalScore:'number',trendStrength:'number'});
  if(temporal)metadata.temporal=temporal;
 }
 let published=null;
 if(publishedAt!==null&&publishedAt!==undefined&&publishedAt!==''){
  const raw=String(publishedAt).trim();
  const parsed=/^\d{14}$/.test(raw)?Date.UTC(Number(raw.slice(0,4)),Number(raw.slice(4,6))-1,Number(raw.slice(6,8)),Number(raw.slice(8,10)),Number(raw.slice(10,12)),Number(raw.slice(12,14))):Date.parse(raw);
  if(Number.isFinite(parsed))published=new Date(parsed).toISOString();
 }
 const sql='INSERT INTO nexus_observations(canonical_url,source_id,source_type,title,summary,published_at,observed_at,metadata) VALUES($1,$2,$3,$4,$5,$6,NOW(),$7::jsonb) ON CONFLICT(canonical_url) DO UPDATE SET source_id=EXCLUDED.source_id,source_type=EXCLUDED.source_type,title=CASE WHEN length(EXCLUDED.title)>0 THEN EXCLUDED.title ELSE nexus_observations.title END,summary=CASE WHEN length(EXCLUDED.summary)>length(nexus_observations.summary) THEN EXCLUDED.summary ELSE nexus_observations.summary END,published_at=COALESCE(nexus_observations.published_at,EXCLUDED.published_at),observed_at=NOW(),metadata=nexus_observations.metadata||EXCLUDED.metadata RETURNING id';
 const result=await client.query(sql,[canonical,String(provider)+':'+host,String(provider).slice(0,120),String(title??'').slice(0,500),String(snippet??'').slice(0,3000),published,JSON.stringify(metadata)]);
 return result.rows[0]?.id??null;
}
export async function loadOpportunityContext(repository,userId){
 if(!repository||typeof repository.listForUser!=='function'||typeof repository.listFeedback!=='function')throw new TypeError('Opportunity repository with history methods is required');
 const [priorOpportunities,feedbackEvents]=await Promise.all([
  repository.listForUser(String(userId),{limit:100}),
  repository.listFeedback(String(userId),{limit:500})
 ]);
 const previousLifecycleStates=Object.fromEntries((priorOpportunities??[]).filter(item=>item?.fingerprint).map(item=>[item.fingerprint,item.dimensions?.lifecycle??null]));
 return {priorOpportunities:priorOpportunities??[],feedbackEvents:feedbackEvents??[],previousLifecycleStates};
}
export async function loadOpportunityKnowledgeGraph(repository,userId,{entityLimit=500,relationshipLimit=1000}={}){
 if(!repository||typeof repository.listGraph!=='function')return{entities:[],relationships:[],available:false};
 const graph=await repository.listGraph(String(userId),{entityLimit,relationshipLimit});
 return{entities:Array.isArray(graph?.entities)?graph.entities:[],relationships:Array.isArray(graph?.relationships)?graph.relationships:[],available:graph?.available!==false};
}
export function mergeOpportunitySignalHistory(currentSignals=[],historicalSignals=[]){
 const current=Array.isArray(currentSignals)?currentSignals:[],historical=Array.isArray(historicalSignals)?historicalSignals:[];
 const seenIds=new Set(),seenUrls=new Set(),merged=[];
 const add=(row)=>{
  if(!row?.id)return;
  const id=String(row.id),url=canonicalUrl(row.url??row.canonicalUrl??row.signalUrl);
  if(seenIds.has(id)||(url&&seenUrls.has(url)))return;
  seenIds.add(id);if(url)seenUrls.add(url);merged.push(row);
 };
 // Current search data is fresher and keeps its canonical core-observation ID.
 for(const row of current)add(row);
 // Older knowledge-graph observations may have a different ID for the same URL.
 // URL identity prevents counting one publication twice across the two stores.
 for(const row of historical)add(row);
 return merged;
}
export async function loadOpportunityKnowledgeSignals(repository,userId,{limit=150}={}){
 if(!repository||typeof repository.listObservations!=='function')return[];
 const observations=await repository.listObservations(String(userId),{limit:Math.max(1,Math.min(200,Number(limit)||150))});
 return (Array.isArray(observations)?observations:[]).filter(row=>row?.id&&row?.kind==='observation').map(row=>{
  const url=row.provenance?.canonicalUrl??row.provenance?.url??null;
  let publisherDomain=null;try{publisherDomain=url?new URL(url).hostname.replace(/^www\\./u,''):null;}catch{}
  return{id:String(row.id),provider:row.provider??'knowledge_graph',source:row.provider??'knowledge_graph',url,title:row.content?.title??'',summary:row.content?.body??'',body:row.content?.body??'',description:row.content?.body??'',publishedAt:row.temporal?.publishedAt??row.temporal?.observedAt??null,publisherDomain,domains:[],knowledgeObservation:true,qualityScore:row.quality?.score??null};
 });
}
export async function persistOpportunityObservations(client,rows=[],{limit=150}={}){
 const byUrl=new Map();
 for(const row of Array.isArray(rows)?rows:[]){
  const url=canonicalUrl(row?.url??row?.canonicalUrl??row?.link??row?.href);
  if(!url)continue;
  const prior=byUrl.get(url);
  if(!prior||Number(row.relevance??0)>Number(prior.relevance??0))byUrl.set(url,{...prior,...row,url});
 }
 const selected=[...byUrl.entries()].slice(0,Math.max(1,Math.min(500,Number(limit)||150)));
 const ids=new Map(),errors=[];
 for(const [url,row] of selected){
  try{
   const observationId=await saveCoreObservation(client,{...row,url});
   if(observationId)ids.set(url,observationId);
  }catch(error){errors.push({url,error:String(error).slice(0,180)});}
 }
 const enriched=(Array.isArray(rows)?rows:[]).map(row=>{
  const url=canonicalUrl(row?.url??row?.canonicalUrl??row?.link??row?.href);
  const observationId=url?ids.get(url):null;
  return observationId?{...row,observationId}:row;
 });
 return {rows:enriched,writes:ids.size,errors,selected: selected.length};
}
export function buildOpportunitySignalBatch(rows=[],{limit=150}={}){
 const byUrl=new Map();
 for(const row of Array.isArray(rows)?rows:[]){
  const url=canonicalUrl(row?.url??row?.canonicalUrl??row?.link??row?.href);if(!url)continue;
  const provider=String(row.provider??row.source??row.sourceType??'web').slice(0,120);
  const title=String(row.title??row.headline??row.content?.title??'').slice(0,1000);
  const snippet=String(row.snippet??row.description??row.summary??row.body??row.content?.body??'').slice(0,20000);
  let publisherDomain=String(row.publisherDomain??row.sourceDomain??row.domain??'').toLowerCase();
  if(!publisherDomain){try{publisherDomain=new URL(url).hostname.toLowerCase().replace(/^www\\./,'');}catch{}}
  // Opportunity extraction reads summary/body. Preserve the provider snippet in both fields.
  const normalized={...row,id:row.observationId??url,signalUrl:url,url,canonicalUrl:url,provider,source:String(row.source??provider).slice(0,120),title,snippet,summary:String(row.summary??snippet).slice(0,20000),body:String(row.body??snippet).slice(0,20000),publisherDomain,publishedAt:row.publishedAt??row.published_at??null};
  const prior=byUrl.get(url);
  if(!prior){byUrl.set(url,normalized);continue;}
  const preferred=Number(normalized.relevance??0)>Number(prior.relevance??0)?normalized:prior;
  byUrl.set(url,{...prior,...preferred,id:preferred.observationId??prior.observationId??url,signalUrl:url,observationId:preferred.observationId??prior.observationId??null,title:preferred.title||prior.title,snippet:preferred.snippet||prior.snippet,summary:[prior.summary,normalized.summary].filter(Boolean).sort((a,b)=>b.length-a.length)[0]??'',body:[prior.body,normalized.body].filter(Boolean).sort((a,b)=>b.length-a.length)[0]??'',publisherDomain:preferred.publisherDomain||prior.publisherDomain,domains:unique([...(prior.domains??[]),...(normalized.domains??[])]),entities:unique([...(prior.entities??[]),...(normalized.entities??[])]),demandSignals:unique([...(prior.demandSignals??[]),...(normalized.demandSignals??[])]),supplySignals:unique([...(prior.supplySignals??[]),...(normalized.supplySignals??[])]),needs:unique([...(prior.needs??[]),...(normalized.needs??[])]),problems:unique([...(prior.problems??[]),...(normalized.problems??[])]),capabilities:unique([...(prior.capabilities??[]),...(normalized.capabilities??[])]),solutions:unique([...(prior.solutions??[]),...(normalized.solutions??[])]),tags:unique([...(prior.tags??[]),...(normalized.tags??[])]),topics:unique([...(prior.topics??[]),...(normalized.topics??[])])});
 }
 return [...byUrl.values()].slice(0,Math.max(1,Math.min(500,limit)));
}
function canonicalUrl(raw){
 try{const u=new URL(raw);if(!['http:','https:'].includes(u.protocol))return null;u.hash='';u.hostname=u.hostname.toLowerCase().replace(/^www\./,'');if((u.protocol==='https:'&&u.port==='443')||(u.protocol==='http:'&&u.port==='80'))u.port='';for(const k of [...u.searchParams.keys()])if(/^(utm_|fbclid|gclid|ref$)/i.test(k))u.searchParams.delete(k);u.searchParams.sort();return u.toString().replace(/\/$/,'');}catch{return null;}
}
let searchShapeLogged=false;
async function search(query){
 const url=API_URL+'/api/search?q='+encodeURIComponent(query);
 const response=await fetch(url,{headers:{'x-nexus-internal-token':INTERNAL_TOKEN,'accept':'application/json'},signal:AbortSignal.timeout(45000)});
 if(!response.ok){const detail=(await response.text()).replace(/\\s+/g,' ').slice(0,220);throw new Error('search_api_http_'+response.status+(detail?' '+detail:''));}
 const data=await response.json();
 const results=Array.isArray(data.results)?data.results:[];
 if(results.length&&!searchShapeLogged){
  searchShapeLogged=true;
  const sample=results[0];let host='missing';try{host=new URL(sample.url??sample.canonicalUrl??sample.link??sample.href).hostname;}catch{}
  console.log('NEXUS search result schema fields='+Object.keys(sample).slice(0,16).join(',')+' urlHost='+host);
 }
 return results.map(row=>({...row,url:row.url??row.canonicalUrl??row.link??row.href??row.sourceUrl??''}));
}
async function saveDiscovery(client,{userId,interestId=null,url,title,snippet,provider,publishedAt,feedback=null}){
 await client.query(
  'INSERT INTO nexus_demo_discoveries(user_id,interest_id,url,title,snippet,provider,published_at,feedback) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(user_id,url) DO UPDATE SET interest_id=EXCLUDED.interest_id,title=EXCLUDED.title,snippet=EXCLUDED.snippet,provider=EXCLUDED.provider,published_at=EXCLUDED.published_at,discovered_at=NOW()',
  [userId,interestId,url,title.slice(0,500),snippet.slice(0,3000),provider,publishedAt??null,feedback]
 );
}
async function run(){
 const client=await pool.connect();
 let runId=null;
 try{
  const lock=await client.query("SELECT pg_try_advisory_lock(hashtext('nexus-background-worker')) AS locked");
  if(!lock.rows[0]?.locked){console.log('NEXUS_WORKER skipped: another run holds the lock');return;}
  const started=await client.query("INSERT INTO nexus_worker_runs(status,started_at) VALUES('running',NOW()) RETURNING id");
  runId=started.rows[0].id;
  if(!ENABLED){await client.query("UPDATE nexus_worker_runs SET status='disabled',finished_at=NOW(),details=$2 WHERE id=$1",[runId,JSON.stringify({reason:'NEXUS_WORKER_ENABLED is not true'})]);console.log('NEXUS_WORKER disabled by configuration');return;}
  if(process.env.NEXUS_APPLY_MIGRATIONS==='true'){
   assertMigrationExecutionEnabled({applyFlag:process.env.NEXUS_APPLY_MIGRATIONS,backupFlag:process.env.NEXUS_BACKUP_CONFIRMED});
   const migrations=await loadMigrations();
   const migrationPlan=await planMigrations(client,migrations);
   assertBackupConfirmed(migrationPlan,true);
   const migrationResult=await applyMigrations(client,migrations);
   console.log('NEXUS_SCHEMA_MIGRATIONS '+JSON.stringify({applied:migrationResult.applied,pendingBefore:migrationPlan.filter(item=>item.status==='pending').length}));
  }
  if(!DATABASE_URL||!API_URL||!INTERNAL_TOKEN)throw new Error('missing_required_configuration');
  let coreObservationAvailable=false,knowledgeSchemaAvailable=false;
  try{const schema=await client.query("SELECT to_regclass('nexus_observations') AS table_name");coreObservationAvailable=Boolean(schema.rows[0]?.table_name);}catch{}
  try{const schema=await client.query("SELECT to_regclass('nexus_knowledge_observations') AS observations,to_regclass('nexus_knowledge_entities') AS entities,to_regclass('nexus_knowledge_relationships') AS relationships,to_regclass('nexus_knowledge_entity_evidence') AS entity_evidence,to_regclass('nexus_knowledge_observation_sources') AS observation_sources,to_regclass('nexus_knowledge_relationship_evidence') AS relationship_evidence");const row=schema.rows[0]??{};knowledgeSchemaAvailable=Boolean(row.observations&&row.entities&&row.relationships&&row.entity_evidence&&row.observation_sources&&row.relationship_evidence);}catch{}
  const schema=await client.query("SELECT to_regclass('nexus_demo_users') AS demo_users,to_regclass('nexus_demo_interests') AS demo_interests,to_regclass('nexus_user_profiles') AS profiles,to_regclass('nexus_intentions') AS intentions,to_regclass('nexus_opportunities') AS opportunities,to_regclass('nexus_opportunity_evidence') AS opportunity_evidence");
  const schemaRow=schema.rows[0]??{},hasDemoUsers=Boolean(schemaRow.demo_users),hasDemoInterests=Boolean(schemaRow.demo_interests),hasProfiles=Boolean(schemaRow.profiles),hasIntentions=Boolean(schemaRow.intentions);
  const userMap=new Map();
  if(hasDemoUsers){
   const demoUsers=await client.query('SELECT id FROM nexus_demo_users ORDER BY created_at DESC LIMIT $1',[MAX_USERS]);
   for(const row of demoUsers.rows)userMap.set(String(row.id),{id:String(row.id),legacyId:row.id,profile:null,intentions:[]});
  }
  if(hasProfiles){
   const profileRows=await client.query('SELECT user_id,interests,location,privacy FROM nexus_user_profiles ORDER BY updated_at DESC LIMIT $1',[MAX_USERS]);
   for(const row of profileRows.rows){
    const id=String(row.user_id),prior=userMap.get(id)??{id,legacyId:null,profile:null,intentions:[]};
    prior.profile={interests:Array.isArray(row.interests)?row.interests:[],location:row.location??null,privacy:row.privacy??{}};
    if(hasIntentions){
     const intentionRows=await client.query("SELECT title,keywords,status FROM nexus_intentions WHERE user_id=$1 AND status='active' ORDER BY priority DESC,updated_at DESC LIMIT $2",[id,MAX_INTERESTS]);
     prior.intentions=intentionRows.rows;
    }
    userMap.set(id,prior);
   }
  }
  const users=[...userMap.values()].sort((a,b)=>Number(Boolean(b.profile))-Number(Boolean(a.profile))).slice(0,MAX_USERS);
  let userCount=0,interestCount=0,skippedInterests=0,knowledgeExtractionBatches=0,knowledgeBudgetExhausted=0,knowledgeObservations=0,knowledgeEntities=0,knowledgeRelationships=0,knowledgeExtractionErrors=[],individualQueries=0,individualResults=0,synergyQueries=0,synergyResults=0,bridgePlans=0,bridgeCandidatesPrepared=0,bridgeJudged=0,bridgeAccepted=0,bridgeAcceptedAI=0,bridgeAcceptedFallback=0,coreObservationWrites=0,coreObservationErrors=[],saved=0,errors=[],pairDiagnostics=[],bridgeAcceptedSamples=[];
  let opportunityRuns=0,opportunitySignalsScanned=0,opportunityCandidates=0,opportunityItems=0,opportunityPersisted=0,opportunityValidated=0,opportunityActionable=0,opportunityGraphLoads=0,opportunityGraphEntities=0,opportunityGraphRelationships=0,opportunityHistoricalSignalsLoaded=0,opportunitySamples=[],opportunityErrors=[];
  for(const user of users){
   const legacyInterests=hasDemoInterests&&user.legacyId?await client.query('SELECT id,topic,TRUE AS legacy FROM nexus_demo_interests WHERE user_id=$1 ORDER BY id LIMIT $2',[user.legacyId,MAX_INTERESTS]):{rows:[]};
   const profileInterests=buildProfileInterestRows(user.profile??{},user.intentions??[]);
   const mergedInterests=[...legacyInterests.rows,...profileInterests],seenTopics=new Set();
   const interests=mergedInterests.filter(row=>{const key=String(row.topic).toLocaleLowerCase();if(seenTopics.has(key))return false;seenTopics.add(key);return true;}).slice(0,MAX_INTERESTS);
   if(!interests.length)continue;
   userCount++;
   const activeInterests=interests.filter(interest=>isMeaningfulInterest(interest.topic));
   skippedInterests+=interests.length-activeInterests.length;
   const interestResults=new Map(),knowledgeBatch=[],opportunityBatch=[];
   for(const interest of activeInterests){
    interestCount++;
    try{
     const results=await search(interest.topic);individualQueries++;individualResults+=results.length;interestResults.set(interest.id,results);opportunityBatch.push(...results);
     for(const item of results){
      const url=canonicalUrl(item.url);if(!url)continue;
      const text=[item.title,item.snippet,item.body].filter(Boolean).join(' ');
      const match=overlap(interest.topic,text);
      if(match.coverage<0.5)continue;
      knowledgeBatch.push(item);
      if(interest.legacy&&user.legacyId)await saveDiscovery(client,{userId:user.legacyId,interestId:interest.id,url,title:String(item.title??''),snippet:String(item.snippet??item.body??''),provider:String(item.provider??'web'),publishedAt:item.publishedAt});
      saved++;
     }
    }catch(error){errors.push({userId:user.id,interest:interest.topic,error:String(error).slice(0,180)});}
   }
   const pairs=[];
   for(let a=0;a<activeInterests.length;a++)for(let b=a+1;b<activeInterests.length;b++)pairs.push([activeInterests[a],activeInterests[b]]);
   const pairOffset=pairs.length?((Math.max(0,Number(runId)-1)*MAX_PAIRS)%pairs.length):0;
   const rotatedPairs=pairs.length?[...pairs.slice(pairOffset),...pairs.slice(0,pairOffset)]:[];
   const selectedPairs=rotatedPairs.slice(0,MAX_PAIRS);
   const plans=await bridgeDiscovery.generatePlans(selectedPairs.map(([left,right],index)=>({id:String(index),interestA:left.topic,interestB:right.topic,location:resolveProfileLocation(user.profile)})),{userId:String(user.id)});
   bridgePlans+=plans.length;
   const groups=[];
   for(let index=0;index<selectedPairs.length;index++){
    const [left,right]=selectedPairs[index],plan=plans[index];
    const leftRows=interestResults.get(left.id)??[],rightRows=interestResults.get(right.id)??[];
    const synergyQuery=plan?.queries?.[0]??buildSynergyQuery(left.topic,right.topic);
    const expandedQuery=plan?.queries?.[1]??'';
    let synergyRows=[],expandedResults=0,expandedQueryAttempted=false;
    if(synergyQuery){
     synergyQueries++;
     try{synergyRows=await search(synergyQuery);synergyResults+=synergyRows.length;opportunityBatch.push(...synergyRows);}
     catch(error){errors.push({userId:user.id,synergy:[left.topic,right.topic],query:synergyQuery,error:String(error).slice(0,180)});}
    }
    let candidates=selectPairCandidates(leftRows,rightRows,2,synergyRows,left.topic,right.topic);
    // Expand only if the actual candidate budget contains no result spanning both interests.
    if(!hasCrossInterestEvidence(left.topic,right.topic,candidates)&&expandedQuery&&expandedQuery!==synergyQuery){
     expandedQueryAttempted=true;
     synergyQueries++;
     try{
      const expandedRows=await search(expandedQuery);expandedResults=expandedRows.length;synergyResults+=expandedResults;opportunityBatch.push(...expandedRows);
      const merged=new Map();
      for(const row of [...synergyRows,...expandedRows]){
       const url=canonicalUrl(row.url??row.canonicalUrl);if(!url)continue;
       const prior=merged.get(url);
       if(!prior||Number(row.relevance??0)>Number(prior.relevance??0))merged.set(url,{...row,url});
      }
      synergyRows=[...merged.values()];
      candidates=selectPairCandidates(leftRows,rightRows,2,synergyRows,left.topic,right.topic);
     }catch(error){errors.push({userId:user.id,synergy:[left.topic,right.topic],query:expandedQuery,error:String(error).slice(0,180)});}
    }
    bridgeCandidatesPrepared+=candidates.length;
    pairDiagnostics.push({pair:[left.topic,right.topic],mode:'dedicated_cross_interest_query',query:synergyQuery,expandedQuery:expandedQueryAttempted?expandedQuery:null,candidateSources:{left:leftRows.length,right:rightRows.length,synergy:synergyRows.length,expanded:expandedResults},uniqueCandidates:candidates.length,prepared:candidates.length});
    groups.push({id:String(index),interestA:left.topic,interestB:right.topic,bridge:plan?.bridge??'Interest intersection',location:resolveProfileLocation(user.profile),candidates});
   }
   const evaluatedBefore=bridgeDiscovery.getStats().judgeCandidatesEvaluated;
   const verified=await bridgeDiscovery.judgeBatch(groups,{userId:String(user.id)});
   bridgeJudged+=bridgeDiscovery.getStats().judgeCandidatesEvaluated-evaluatedBefore;
   for(const item of verified){
    const url=canonicalUrl(item.url);if(!url)continue;
    if(bridgeAcceptedSamples.length<8)bridgeAcceptedSamples.push(summarizeBridgeCandidate(item,groups));
    knowledgeBatch.push(item);opportunityBatch.push(item);
    const reason='Bridge: '+String(item.bridge??'Interest intersection')+' | Evidence: '+item.bridgeReason+' | score='+Number(item.bridgeScore).toFixed(2);
    if(user.legacyId)await saveDiscovery(client,{userId:user.legacyId,url,title:String(item.title??''),snippet:(reason+'\n'+String(item.snippet??item.body??'')),provider:'synergy:'+String(item.provider??'web'),publishedAt:item.publishedAt});
    bridgeAccepted++;
    if(['groq','grok'].includes(item.bridgeMode))bridgeAcceptedAI++;else bridgeAcceptedFallback++;
    saved++;
   }
      let opportunitySignals=buildOpportunitySignalBatch(opportunityBatch);
      if(coreObservationAvailable&&opportunitySignals.length){
       const persistedBatch=await persistOpportunityObservations(client,opportunitySignals,{limit:150});
       opportunitySignals=persistedBatch.rows.map(row=>({...row,id:row.observationId??row.id}));
       coreObservationWrites+=persistedBatch.writes;
       if(persistedBatch.errors.length)coreObservationErrors.push(...persistedBatch.errors.slice(0,20));
      }
   if(opportunitySignals.length){
    try{
     let opportunityContext={feedbackEvents:[],priorOpportunities:[],previousLifecycleStates:{}};
     if(schemaRow.opportunities&&schemaRow.opportunity_evidence){
      try{
       const opportunityRepositories=createPostgresRepositories(client).opportunities;
       opportunityContext=await loadOpportunityContext(opportunityRepositories,String(user.id));
      }catch(error){
       opportunityErrors.push({userId:String(user.id),stage:'load_learning_context',error:String(error).slice(0,240)});
      }
     }
     let opportunityGraph={entities:[],relationships:[],available:false};
     let historicalKnowledgeSignals=[];
     if(knowledgeSchemaAvailable){
      const knowledgeRepository=createPostgresKnowledgeRepository(pool);
      try{opportunityGraph=await loadOpportunityKnowledgeGraph(knowledgeRepository,String(user.id));opportunityGraphLoads+=opportunityGraph.available?1:0;opportunityGraphEntities+=opportunityGraph.entities.length;opportunityGraphRelationships+=opportunityGraph.relationships.length;}
      catch(error){opportunityErrors.push({userId:String(user.id),stage:'load_knowledge_graph',error:String(error).slice(0,240)});}
      try{historicalKnowledgeSignals=await loadOpportunityKnowledgeSignals(knowledgeRepository,String(user.id),{limit:150});}
      catch(error){opportunityErrors.push({userId:String(user.id),stage:'load_historical_knowledge_signals',error:String(error).slice(0,240)});}
     }
     const engineSignals=mergeOpportunitySignalHistory(opportunitySignals,historicalKnowledgeSignals);
     opportunityHistoricalSignalsLoaded+=engineSignals.length-opportunitySignals.length;
     const result=await createOpportunityEngine({defaultLimit:10,minScore:.2}).discover({signals:engineSignals,profile:user.profile??{},knowledgeGraph:opportunityGraph,...opportunityContext,now:Date.now(),limit:10});
     opportunityRuns++;opportunitySignalsScanned+=engineSignals.length;opportunityCandidates+=result.diagnostics.candidateCount;opportunityItems+=result.items.length;opportunityValidated+=result.diagnostics.validated;opportunityActionable+=result.diagnostics.actionable;
     if(schemaRow.opportunities&&schemaRow.opportunity_evidence){
      const opportunityRepository=createPostgresRepositories(client).opportunities;
      for(const item of result.items){
       try{
        await opportunityRepository.upsert(String(user.id),{fingerprint:String(item.fingerprint??item.id),title:String(item.title??item.thesis?.oneLine??'Untitled opportunity').slice(0,500),status:String(item.status??'detected'),score:Number(item.score??item.rankScore??0),confidence:Number(item.confidence??0),risk:Number(item.risk??1),kind:String(item.kind??'emerging_opportunity'),subtype:String(item.subtype??'general'),dimensions:item.dimensions??{},hypothesis:item.hypothesis??{},evidence:Array.isArray(item.evidence)?item.evidence:[],domains:Array.isArray(item.domains)?item.domains:[],nextActions:Array.isArray(item.nextActions)?item.nextActions:[]});
        opportunityPersisted++;
       }catch(error){opportunityErrors.push({userId:String(user.id),fingerprint:String(item.fingerprint??item.id),error:String(error).slice(0,240)});}
      }
     }
     if(opportunitySamples.length<8)opportunitySamples.push(...result.items.slice(0,8-opportunitySamples.length).map(item=>({title:item.thesis?.oneLine??item.title,kind:item.kind,subtype:item.subtype,score:item.rankScore,confidence:item.confidence,risk:item.risk,status:item.status,validated:item.validated,actionable:item.actionable,rankTier:item.rankTier,domains:item.domains,signalCount:item.dimensions?.signalCount,independentSources:item.dimensions?.independentSourceCount,missingEvidence:item.thesis?.missingEvidence??[]})));
    }catch(error){opportunityErrors.push({userId:String(user.id),error:String(error).slice(0,240)});}
   }
   if(KNOWLEDGE_EXTRACTION_ENABLED&&knowledgeSchemaAvailable&&knowledgeBatch.length){
    for(let offset=0;offset<knowledgeBatch.length;offset+=40){
     try{
      const result=await extractAndPersistKnowledge({userId:String(user.id),items:knowledgeBatch.slice(offset,offset+40),extractor:knowledgeExtractor,repository:createPostgresKnowledgeRepository(pool),budgetStore:knowledgeBudgetStore,estimatedUnits:KNOWLEDGE_ESTIMATED_BATCH_UNITS,estimateActualUnits:usage=>{const input=Number(usage?.prompt_tokens??usage?.input_tokens??0),output=Number(usage?.completion_tokens??usage?.output_tokens??0);return input+output>0?Math.max(1,Math.ceil((input*KNOWLEDGE_INPUT_RATE+output*KNOWLEDGE_OUTPUT_RATE)/1000)):KNOWLEDGE_ESTIMATED_BATCH_UNITS;}});
      if(result.status==='persisted'){knowledgeExtractionBatches++;knowledgeObservations+=result.observations;knowledgeEntities+=result.entities;knowledgeRelationships+=result.relationships;}else if(result.status==='budget_exhausted')knowledgeBudgetExhausted++;
     }catch(error){knowledgeExtractionErrors.push({userId:String(user.id),error:String(error).slice(0,240)});}
    }
   }
  }
  const backupToolchain=await checkPostgresBackupTools();
  let backupExecution={status:'not_run'};
  try{backupExecution=await runDailyPostgresBackup({client,toolchain:backupToolchain});}
  catch(error){backupExecution={status:'failed',error:String(error?.message??error).slice(0,240)};}
  const backupConfiguration={databaseConfigured:Boolean(DATABASE_URL),r2Configured:['R2_ACCOUNT_ID','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_BUCKET_NAME','R2_ENDPOINT'].every(name=>Boolean(process.env[name])),toolchain:backupToolchain,execution:backupExecution,backupExecuted:['uploaded_and_verified','existing_backup_verified','already_backed_up_verified'].includes(backupExecution.status)};
  const details={backup:backupConfiguration,users:userCount,interests:interestCount,bridgeProvider:INTELLIGENCE_PROVIDER,bridgeModel:INTELLIGENCE_MODEL,bridgeCallCap:Number(process.env.NEXUS_AI_MAX_CALLS_PER_RUN??4),aiBudgetConfigured:AI_BUDGET_CONFIGURED,aiDailyBudgetMicroUsd:AI_DAILY_BUDGET_UNITS,aiMonthlyBudgetMicroUsd:AI_MONTHLY_BUDGET_UNITS,skippedInterests,knowledgeExtractionEnabled:KNOWLEDGE_EXTRACTION_ENABLED,knowledgeBudgetConfigured:KNOWLEDGE_BUDGET_CONFIGURED,knowledgeSchemaAvailable,knowledgeExtractionBatches,knowledgeBudgetExhausted,knowledgeObservations,knowledgeEntities,knowledgeRelationships,knowledgeExtractionErrors:knowledgeExtractionErrors.slice(0,10),opportunityEngine:{persistenceAvailable:Boolean(schemaRow.opportunities&&schemaRow.opportunity_evidence),knowledgeGraph:{schemaAvailable:knowledgeSchemaAvailable,loadedUsers:opportunityGraphLoads,entities:opportunityGraphEntities,relationships:opportunityGraphRelationships,historicalSignalsLoaded:opportunityHistoricalSignalsLoaded},persistenceSchema:{opportunities:Boolean(schemaRow.opportunities),evidence:Boolean(schemaRow.opportunity_evidence)},runs:opportunityRuns,signalsScanned:opportunitySignalsScanned,candidates:opportunityCandidates,opportunities:opportunityItems,persisted:opportunityPersisted,validated:opportunityValidated,actionable:opportunityActionable,samples:opportunitySamples,errors:opportunityErrors.slice(0,10)},individualQueries,individualResults,synergyQueries,synergyResults,bridgePlans,bridgeCandidatesPrepared,bridgeJudged,bridgeAccepted,bridgeAcceptedAI,bridgeAcceptedFallback,bridgeAcceptedSamples,coreObservationAvailable,coreObservationWrites,coreObservationErrors:coreObservationErrors.slice(0,10),bridgeStats:bridgeDiscovery.getStats(),pairDiagnostics:pairDiagnostics.slice(0,MAX_PAIRS),saved,errors:errors.slice(0,30)};
  await client.query("UPDATE nexus_worker_runs SET status=$2,finished_at=NOW(),details=$3 WHERE id=$1",[runId,errors.length?'partial':'success',JSON.stringify(details)]);
  console.log('NEXUS_WORKER completed '+JSON.stringify(details));
 }catch(error){
  if(runId!==null)await client.query("UPDATE nexus_worker_runs SET status='failed',finished_at=NOW(),error=$2 WHERE id=$1",[runId,String(error).slice(0,1000)]).catch(()=>{});
  console.error('NEXUS_WORKER failed',error);process.exitCode=1;
 }finally{
  await client.query("SELECT pg_advisory_unlock(hashtext('nexus-background-worker'))").catch(()=>{});
  client.release();await pool.end();
 }
}
export async function ensureSchema(db=pool){
 // The worker and the Opportunity Intelligence API share this evidence table.
 // Keep this additive and idempotent so a fresh/legacy worker database can ingest
 // observations even when the full application migration has not yet been applied.
 await db.query(`CREATE TABLE IF NOT EXISTS nexus_observations(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_url TEXT NOT NULL UNIQUE,
  source_id TEXT NOT NULL,
  source_type TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
 )`);
 await db.query('CREATE INDEX IF NOT EXISTS nexus_observations_published_idx ON nexus_observations(published_at DESC)');
 // Provision the paid-AI ledger before any provider call can be reserved.
 await db.query(`CREATE TABLE IF NOT EXISTS nexus_provider_budget_usage(
  user_id TEXT NOT NULL,period_type TEXT NOT NULL CHECK(period_type IN('day','month')),period_start DATE NOT NULL,
  reserved_units BIGINT NOT NULL DEFAULT 0 CHECK(reserved_units>=0),spent_units BIGINT NOT NULL DEFAULT 0 CHECK(spent_units>=0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(user_id,period_type,period_start)
 )`);
 await db.query(`CREATE TABLE IF NOT EXISTS nexus_provider_budget_reservations(
  id UUID PRIMARY KEY,user_id TEXT NOT NULL,operation TEXT NOT NULL,estimated_units BIGINT NOT NULL CHECK(estimated_units>0),
  actual_units BIGINT CHECK(actual_units>=0),state TEXT NOT NULL CHECK(state IN('reserved','settled','released')),
  day_start DATE NOT NULL,month_start DATE NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),settled_at TIMESTAMPTZ,
  over_budget BOOLEAN NOT NULL DEFAULT FALSE
 )`);
 await db.query('ALTER TABLE nexus_provider_budget_reservations ADD COLUMN IF NOT EXISTS over_budget BOOLEAN NOT NULL DEFAULT FALSE');
 await db.query('CREATE INDEX IF NOT EXISTS nexus_provider_budget_reservations_user_created_idx ON nexus_provider_budget_reservations(user_id,created_at DESC)');
 await db.query(`CREATE TABLE IF NOT EXISTS nexus_worker_runs(
  id BIGSERIAL PRIMARY KEY,status TEXT NOT NULL,started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,details JSONB,error TEXT
 )`);
}
if(import.meta.url===`file://${process.argv[1]}`){
 if(!DATABASE_URL){console.error('NEXUS_WORKER missing DATABASE_URL');process.exit(1);}
 await ensureSchema();
 await run();
}
export {overlap,canonicalUrl};
