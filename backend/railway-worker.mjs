import pg from 'pg';
import {createHash,createHmac} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createBridgeDiscovery,sourceTextFor,hashPrimarySourceText,acceptedPairBindingFor} from './bridge-discovery.mjs';
import {normalizedTokens} from './text-normalization.mjs';
import {normalizeInterest,resolveProfileLocation,intentionTopic} from './profile-model.mjs';
import {matchDiscoveryCandidate} from './discovery-engine.mjs';
import {matchCandidate} from './matching.mjs';
import {RANK_CANDIDATE_REJECTION_CODES} from './query-planner.mjs';
import {interestCoverage,interestBridgeEvidence} from './interest-semantics.mjs';
import {normalizeObservation,resolveContentLanguage} from './information-model.mjs';
import {extractVerifiedKnowledge,createOpenAICompatibleKnowledgeExtractor} from './knowledge-extraction.mjs';
import {createPostgresKnowledgeRepository} from './postgres-knowledge-repository.mjs';
import {createPostgresRepositories} from './postgres-repositories.mjs';
import {AI_GLOBAL_DAILY_BUDGET_LIMIT_MICRO_USD,AI_GLOBAL_MONTHLY_BUDGET_LIMIT_MICRO_USD,createPostgresProviderBudgetStore} from './postgres-provider-budget.mjs';
import {checkPostgresBackupTools,runDailyPostgresBackup} from './postgres-backup.mjs';
import {createOpportunityEngine} from './opportunity-engine.mjs';
import {postgresPoolOptions} from './postgres-ssl.mjs';
import {MAX_RANKER_REJECTION_CAPTURE_SAMPLES,MAX_RANKER_REJECTION_PAIR_OFFSET,configuredRankerRejectionCapturePairOffset,createWorkerRankerRejectionSample,encryptRankerRejectionSample,isRankerRejectionCaptureEnabled} from './ranker-rejection-capture.mjs';

const {Pool}=pg;
const isMainModule=Boolean(process.argv[1])&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1]);
const DATABASE_URL=process.env.DATABASE_URL;
if(isMainModule&&!DATABASE_URL){console.error('NEXUS_WORKER missing DATABASE_URL');process.exit(1);}
const API_URL=(process.env.NEXUS_SEARCH_API_URL??'').replace(/\/$/,'');
const INTERNAL_TOKEN=process.env.NEXUS_INTERNAL_TOKEN;
const ENABLED=process.env.NEXUS_WORKER_ENABLED==='true';
const KNOWLEDGE_DAILY_BUDGET_UNITS=Number(process.env.NEXUS_KNOWLEDGE_DAILY_BUDGET_MICRO_USD??0);
const KNOWLEDGE_MONTHLY_BUDGET_UNITS=Number(process.env.NEXUS_KNOWLEDGE_MONTHLY_BUDGET_MICRO_USD??0);
const KNOWLEDGE_ESTIMATED_BATCH_UNITS=Number(process.env.NEXUS_KNOWLEDGE_ESTIMATED_BATCH_MICRO_USD??0);
const KNOWLEDGE_INPUT_RATE=Number(process.env.NEXUS_KNOWLEDGE_INPUT_MICRO_USD_PER_1K_TOKENS??0);
const KNOWLEDGE_OUTPUT_RATE=Number(process.env.NEXUS_KNOWLEDGE_OUTPUT_MICRO_USD_PER_1K_TOKENS??0);
export function resolveWorkerAiBudgetLimits(env=process.env){
 const globalDaily=Math.min(Number(env.NEXUS_AI_GLOBAL_DAILY_BUDGET_MICRO_USD??AI_GLOBAL_DAILY_BUDGET_LIMIT_MICRO_USD),AI_GLOBAL_DAILY_BUDGET_LIMIT_MICRO_USD);
 return{
  daily:Math.min(Number(env.NEXUS_AI_DAILY_BUDGET_MICRO_USD??globalDaily),globalDaily),
  globalDaily,
  monthly:Math.min(Number(env.NEXUS_AI_MONTHLY_BUDGET_MICRO_USD??AI_GLOBAL_MONTHLY_BUDGET_LIMIT_MICRO_USD),AI_GLOBAL_MONTHLY_BUDGET_LIMIT_MICRO_USD)
 };
}
const {daily:AI_DAILY_BUDGET_UNITS,globalDaily:AI_GLOBAL_DAILY_BUDGET_UNITS,monthly:AI_MONTHLY_BUDGET_UNITS}=resolveWorkerAiBudgetLimits();
const AI_ESTIMATED_CALL_UNITS=Number(process.env.NEXUS_AI_ESTIMATED_CALL_MICRO_USD??10000);
const AI_INPUT_RATE=Number(process.env.NEXUS_AI_XAI_INPUT_MICRO_USD_PER_1K_TOKENS??0);
const AI_OUTPUT_RATE=Number(process.env.NEXUS_AI_XAI_OUTPUT_MICRO_USD_PER_1K_TOKENS??0);
const AI_BUDGET_CONFIGURED=[AI_DAILY_BUDGET_UNITS,AI_GLOBAL_DAILY_BUDGET_UNITS,AI_MONTHLY_BUDGET_UNITS,AI_INPUT_RATE,AI_OUTPUT_RATE].every(x=>Number.isSafeInteger(x)&&x>0);
const INTELLIGENCE_API_KEY=process.env.XAI_API_KEY||process.env.GROQ_API_KEY||'';
const INTELLIGENCE_PROVIDER=process.env.XAI_API_KEY?'grok':'groq';
const INTELLIGENCE_BASE_URL=process.env.XAI_API_KEY?'https://api.x.ai/v1':'https://api.groq.com/openai/v1';
const INTELLIGENCE_MODEL=process.env.XAI_API_KEY?(process.env.XAI_MODEL??'grok-4.7'):(process.env.GROQ_MODEL??'openai/gpt-oss-20b');
const OPENAI_JUDGE_API_KEY=process.env.OPENAI_API_KEY??'';
const OPENAI_JUDGE_MODEL=process.env.OPENAI_MODEL??'';
const OPENAI_JUDGE_INPUT_RATE=Number(process.env.NEXUS_AI_OPENAI_INPUT_MICRO_USD_PER_1K_TOKENS??0);
const OPENAI_JUDGE_OUTPUT_RATE=Number(process.env.NEXUS_AI_OPENAI_OUTPUT_MICRO_USD_PER_1K_TOKENS??0);
const OPENAI_JUDGE_ESTIMATED_CALL_UNITS=Number(process.env.NEXUS_AI_OPENAI_ESTIMATED_CALL_MICRO_USD??0);
const KNOWLEDGE_API_KEY=process.env.NEXUS_KNOWLEDGE_API_KEY||INTELLIGENCE_API_KEY;
const KNOWLEDGE_BUDGET_CONFIGURED=[KNOWLEDGE_DAILY_BUDGET_UNITS,KNOWLEDGE_MONTHLY_BUDGET_UNITS,KNOWLEDGE_INPUT_RATE,KNOWLEDGE_OUTPUT_RATE].every(x=>Number.isSafeInteger(x)&&x>0);
const KNOWLEDGE_PROVIDER=(process.env.NEXUS_KNOWLEDGE_PROVIDER??(process.env.NEXUS_KNOWLEDGE_API_KEY?'unknown':INTELLIGENCE_PROVIDER)).trim().toLowerCase();
const KNOWLEDGE_PROVIDER_SUPPORTED=['openai','grok','xai'].includes(KNOWLEDGE_PROVIDER);
const KNOWLEDGE_EXTRACTION_ENABLED=process.env.NEXUS_KNOWLEDGE_EXTRACTION_ENABLED==='true'&&Boolean(KNOWLEDGE_API_KEY)&&KNOWLEDGE_BUDGET_CONFIGURED&&KNOWLEDGE_PROVIDER_SUPPORTED;
const knowledgeExtractor=KNOWLEDGE_EXTRACTION_ENABLED?createOpenAICompatibleKnowledgeExtractor({baseUrl:process.env.NEXUS_KNOWLEDGE_API_BASE_URL??INTELLIGENCE_BASE_URL,apiKey:KNOWLEDGE_API_KEY,model:process.env.NEXUS_KNOWLEDGE_MODEL??INTELLIGENCE_MODEL,provider:KNOWLEDGE_PROVIDER,tokenLimitField:KNOWLEDGE_PROVIDER==='openai'?'max_completion_tokens':'max_tokens',inputMicroUsdPer1kTokens:KNOWLEDGE_INPUT_RATE,outputMicroUsdPer1kTokens:KNOWLEDGE_OUTPUT_RATE,costClass:'paid'}):null;
const MAX_USERS=Number(process.env.NEXUS_WORKER_MAX_USERS??100);
export function parseWorkerUserIds(value,maxUsers=MAX_USERS){
 if(value===undefined)return null;
 if(typeof value!=='string'||!Number.isSafeInteger(maxUsers)||maxUsers<1)return[];
 const entries=value.split(',').map(id=>id.trim());
 if(entries.some(id=>!id||id.length>256||/[,\s\u0000-\u001f\u007f]/u.test(id)))return[];
 const ids=[...new Set(entries)];
 return ids.length<=maxUsers?ids:[];
}
const WORKER_USER_IDS=parseWorkerUserIds(process.env.NEXUS_WORKER_USER_IDS,MAX_USERS);
const MAX_INTERESTS=8;
const MAX_PAIRS=Number(process.env.NEXUS_WORKER_MAX_PAIRS??6);
const pool=new Pool({...postgresPoolOptions(process.env,DATABASE_URL),max:2,connectionTimeoutMillis:10000,idleTimeoutMillis:10000});
const aiBudgetStore=AI_BUDGET_CONFIGURED?createPostgresProviderBudgetStore(pool,{dailyLimitUnits:AI_DAILY_BUDGET_UNITS,globalDailyLimitUnits:AI_GLOBAL_DAILY_BUDGET_UNITS,monthlyLimitUnits:AI_MONTHLY_BUDGET_UNITS}):null;
const openAiJudgeRejectionCache=createPostgresRepositories(pool).openAiJudgeRejections;
const OPENAI_BRIDGE_JUDGE_CONFIGURED=Boolean(OPENAI_JUDGE_API_KEY&&OPENAI_JUDGE_MODEL&&aiBudgetStore&&Number.isSafeInteger(OPENAI_JUDGE_INPUT_RATE)&&OPENAI_JUDGE_INPUT_RATE>0&&Number.isSafeInteger(OPENAI_JUDGE_OUTPUT_RATE)&&OPENAI_JUDGE_OUTPUT_RATE>0);
const bridgeDiscovery=createBridgeDiscovery({apiKey:INTELLIGENCE_API_KEY,baseUrl:INTELLIGENCE_BASE_URL,model:INTELLIGENCE_MODEL,provider:INTELLIGENCE_PROVIDER,judgeProviderConfig:{provider:'openai',apiKey:OPENAI_JUDGE_API_KEY,baseUrl:process.env.OPENAI_BASE_URL??'https://api.openai.com/v1',model:OPENAI_JUDGE_MODEL,reasoningEffort:process.env.OPENAI_REASONING_EFFORT||undefined,estimatedCallUnits:OPENAI_JUDGE_ESTIMATED_CALL_UNITS,inputMicroUsdPer1kTokens:OPENAI_JUDGE_INPUT_RATE,outputMicroUsdPer1kTokens:OPENAI_JUDGE_OUTPUT_RATE,maxOutputTokens:Number(process.env.NEXUS_AI_MAX_OUTPUT_TOKENS??4096)},judgeRejectionCache:openAiJudgeRejectionCache,maxOutputTokens:Number(process.env.NEXUS_AI_MAX_OUTPUT_TOKENS??4096),maxCallsPerRun:Number(process.env.NEXUS_AI_MAX_CALLS_PER_RUN??4),timeoutMs:Number(process.env.NEXUS_AI_TIMEOUT_MS??45000),budgetStore:aiBudgetStore,estimatedCallUnits:AI_ESTIMATED_CALL_UNITS,inputMicroUsdPer1kTokens:AI_INPUT_RATE,outputMicroUsdPer1kTokens:AI_OUTPUT_RATE,decisionLogger:process.env.NEXUS_DEBUG_JUDGE_DECISIONS==='true'?decision=>{const line=formatSafeJudgeDecisionLog(decision);if(line)console.log(line);}:null,providerErrorLogger:process.env.NEXUS_DEBUG_PROVIDER_ERRORS==='true'?error=>console.log('NEXUS_PROVIDER_ERROR '+JSON.stringify(error)):null});
const knowledgeBudgetStore=KNOWLEDGE_EXTRACTION_ENABLED?createPostgresProviderBudgetStore(pool,{dailyLimitUnits:KNOWLEDGE_DAILY_BUDGET_UNITS,globalDailyLimitUnits:AI_GLOBAL_DAILY_BUDGET_UNITS,monthlyLimitUnits:KNOWLEDGE_MONTHLY_BUDGET_UNITS}):null;

const tokens=value=>normalizedTokens(value);
const unique=values=>[...new Set(values)];
const GENERIC_INTEREST_TERMS=new Set(['новости','новость','news','updates','update','информация','инфо','general'].flatMap(tokens));
const SEARCH_QUERY_STOP_WORDS=new Set(['a','an','and','are','as','at','be','best','by','can','could','does','do','find','for','from','has','have','how','in','into','is','it','latest','like','look','looking','new','of','on','or','search','that','the','their','this','to','versus','was','what','when','where','which','who','why','will','with','would','you','your','без','был','быть','в','во','для','до','если','за','и','из','искать','или','к','как','найти','на','над','не','новая','новое','новый','новые','о','об','от','по','под','поиск','при','с','со','что'].flatMap(tokens));
export {resolveProfileLocation};
export function buildProfileInterestRows(profile={},intentions=[]){
 const rows=[],seen=new Set();
 const add=(value,kind='profile',searchQuery=value)=>{
  const topic=String(value??'').normalize('NFKC').replace(/\\s+/g,' ').trim().slice(0,240),key=topic.toLocaleLowerCase();
  if(!topic||!isMeaningfulInterest(topic)||seen.has(key))return;
  seen.add(key);rows.push({id:kind+':'+rows.length,topic,searchQuery:String(searchQuery??topic).trim().slice(0,180)||topic});
 };
 for(const interest of Array.isArray(profile.interests)?profile.interests:[])add(normalizeInterest(interest));
 for(const intention of intentions){
  if(intention.status&&intention.status!=='active')continue;
  const topic=intentionTopic(intention);
  add(topic,'intention',buildCompactInterestSearchQuery(topic)||topic);
 }
 return rows.slice(0,MAX_INTERESTS);
}

export function isMeaningfulInterest(topic){return unique(tokens(topic)).some(term=>!GENERIC_INTEREST_TERMS.has(term));}
export function buildCompactInterestSearchQuery(value){
 const generic=new Set(['assistant','assistants','personal']);
 const stop=new Set(['using','while']);
 const seen=new Set(),selected=[];
 for(const term of String(value??'').normalize('NFKC').match(/[\p{L}\p{N}]{2,}/gu)??[]){
  const key=term.toLocaleLowerCase();
  if(key.length<2||SEARCH_QUERY_STOP_WORDS.has(key)||stop.has(key)||GENERIC_INTEREST_TERMS.has(key)||generic.has(key)||seen.has(key))continue;
  seen.add(key);selected.push(key);if(selected.length>=3)break;
 }
 return selected.join(' ').slice(0,180);
}
export function buildSynergyQuery(left,right){
 const a=String(left??'').normalize('NFKC').trim().replace(/\s+/g,' '),b=String(right??'').normalize('NFKC').trim().replace(/\s+/g,' ');
 if(!a||!b||a.toLocaleLowerCase()===b.toLocaleLowerCase())return '';
 return (a+' '+b).slice(0,180);
}
export function buildCompactInterestQuery(left,right){
 if(!String(left??'').trim()||!String(right??'').trim())return '';
 const termsFor=value=>{
  const seen=new Set(),generic=new Set(['software','supply','chain','tool','tooling','development','develop','personal','assistant','assistants']);
  const stop=new Set(['using','while']);
  return (String(value).normalize('NFKC').match(/[\p{L}\p{N}]{2,}/gu)??[]).filter(term=>{
   const key=tokens(term)[0]??term.toLocaleLowerCase();
   const acronym=/^[A-Z]{2,4}$/u.test(term);
   if((key.length<3&&!acronym)||SEARCH_QUERY_STOP_WORDS.has(key)||stop.has(key)||GENERIC_INTEREST_TERMS.has(key)||generic.has(key)||seen.has(key))return false;
   seen.add(key);return true;
  });
 };
 const selected=[],seen=new Set();
 const add=(terms,max)=>{let count=0;for(const term of terms){const key=tokens(term)[0]??term.toLocaleLowerCase();if(seen.has(key))continue;seen.add(key);selected.push(term.toLocaleLowerCase());if(++count>=max)break;}};
 const a=termsFor(left),b=termsFor(right);
 const keyOf=term=>tokens(term)[0]??term.toLocaleLowerCase();
 const bPrefix=new Set(b.slice(0,3).map(keyOf));
 const sharedPrefix=a.slice(0,3).filter(term=>bPrefix.has(keyOf(term)));
 const aDistinct=a.filter(term=>!b.some(other=>keyOf(term)===keyOf(other)));
 const bDistinct=b.filter(term=>!a.some(other=>keyOf(term)===keyOf(other)));
 const sharedAcronyms=a.filter(term=>/^[A-Z]{2,4}$/u.test(term)&&b.some(other=>keyOf(other)===keyOf(term)));
 const assistantPrivacyPair=/\bprivacy\b/iu.test(String(left)+' '+String(right))&&/\bassistants?\b/iu.test(String(left))&&/\bassistants?\b/iu.test(String(right));
 if(assistantPrivacyPair){
  // HN commonly calls AI assistants "agents"; this title-visible term keeps the privacy/assistant query rankable.
  add(['privacy'],1);
  add(['agents'],1);
 }
 else if(sharedAcronyms.length){
  add(sharedAcronyms,1);
  add(aDistinct,1);
  const rightSpecific=b.slice(0,3).filter(term=>!a.some(other=>keyOf(other)===keyOf(term)));
  if(rightSpecific.length)add([rightSpecific[rightSpecific.length-1]],1);
 }
 else if(sharedPrefix.length>=2)add(sharedPrefix,2);
 else{add(aDistinct.length?aDistinct:a,1);add(bDistinct.length?bDistinct:b,1);}
 if(selected.length<2)add([...a,...b],2-selected.length);
 return selected.join(' ').slice(0,180);
}
export function buildBridgeExpansionQuery(left,right){
 return buildSynergyQuery(left,right);
}
export function selectExpandedBridgeQuery(plannerQuery,compactQuery,primaryQuery){
 const key=value=>String(value??'').trim().replace(/\s+/g,' ').toLocaleLowerCase();
 const primary=key(primaryQuery),planned=String(plannerQuery??'').trim(),compact=String(compactQuery??'').trim();
 if(planned&&key(planned)!==primary)return planned;
 if(compact&&key(compact)!==primary)return compact;
 return '';
}
// SQL scopes the history to one owner. Old single and unbound decisions remain URL exclusions.
export async function loadAcceptedPairHistory(client,userId){
 const previouslyAcceptedUrls=new Set(),skipPairs=new Set(),boundPairs=new Map();
 const prior=await client.query(`SELECT o.canonical_url,m.explanation,o.metadata->>'latestSourceTextHash' AS source_hash,
      (SELECT f.feedback_type FROM nexus_feedback f WHERE f.user_id=m.user_id AND f.candidate_match_id=m.id AND f.feedback_type IN ('save','useful','not_relevant','already_seen','outdated','hide_source','dismiss') ORDER BY f.created_at DESC,f.id DESC LIMIT 1) IN ('not_relevant','already_seen','outdated','hide_source','dismiss') AS hidden
      FROM nexus_candidate_matches m JOIN nexus_observations o ON o.id=m.observation_id WHERE m.user_id=$1 AND (m.explanation @> '[{"code":"openai_bridge_evaluation"}]'::jsonb OR m.explanation @> '[{"code":"openai_search_evaluation","scope":"single_interest"}]'::jsonb)`,[String(userId)]);
 for(const record of prior.rows){
  const url=canonicalUrl(record.canonical_url);if(!url)continue;
  previouslyAcceptedUrls.add(url);
  const bindings=(Array.isArray(record.explanation)?record.explanation:[])
   .filter(e=>e?.code==='openai_bridge_evaluation'&&e.evaluator==='openai'&&e.sourceUrl===url)
   .map(e=>e.pairBinding).filter(b=>Array.isArray(b?.topics)&&b.topics.length===2&&b.topics.every(t=>typeof t==='string'&&t.length)&&b.topics[0]!==b.topics[1]&&(b.location===null||typeof b.location==='string')&&/^[0-9a-f]{64}$/.test(b.sourceTextHash));
  if(record.hidden||!bindings.length)skipPairs.add(url);
  else boundPairs.set(url,{bindings,digest:record.source_hash});
 }
 return {previouslyAcceptedUrls,skipPairs,boundPairs};
}
export function excludesAcceptedPair(prior,row,left,right,location,exclusions){
 if(!prior)return false;
 if(exclusions?.length&&matchDiscoveryCandidate({...row,body:row.primarySourceText},{exclusions}).excluded)return true;
 const digest=hashPrimarySourceText(row.primarySourceText);
 return prior.bindings.some(b=>b.sourceTextHash===digest&&b.location===location&&b.topics.includes(left)&&b.topics.includes(right));
}
export function selectPairCandidates(leftRows=[],rightRows=[],perSide=2,synergyRows=[],leftInterest='',rightInterest='',{requirePrimarySourceText=false,excludedUrls,excludeCandidate,rejectedInput,intentions=[],location=null}={}){
 const isCross=row=>{
  if(!leftInterest||!rightInterest)return false;
  const text=[row.title,row.snippet,row.body].filter(Boolean).join(' ');
  return interestBridgeEvidence(leftInterest,rightInterest,[row.title,row.snippet,row.body].filter(Boolean)).matched;
 };
 const wasRejected=(row,url,dedicated)=>{
  if(!rejectedInput)return false;
  const candidate={...row,url},group=pairJudgePriority(leftInterest,rightInterest,candidate,dedicated,intentions)
   ?{interestA:leftInterest,interestB:rightInterest,location}:buildSingleInterestJudgeGroups([candidate],intentions,{location})[0];
  return group&&rejectedInput(group,candidate);
 };
 const select=(rows,dedicated=false)=>{const seen=new Set();return [...rows].filter(row=>!requirePrimarySourceText||Boolean(String(row?.primarySourceText??'').trim())).sort((a,b)=>(Number(isCross(b))-Number(isCross(a)))||Number(b.relevance??0)-Number(a.relevance??0)).filter(row=>{const url=canonicalUrl(row.url??row.canonicalUrl);if(!url||excludedUrls?.has(url)||excludeCandidate?.(row,url)||seen.has(url)||wasRejected(row,url,dedicated||synergyRows.includes(row)))return false;seen.add(url);return true;}).slice(0,Math.max(1,perSide));};
 const merged=new Map();
 for(const row of [...select(synergyRows,true),...select(leftRows),...select(rightRows)]){const url=canonicalUrl(row.url??row.canonicalUrl);if(url&&!merged.has(url))merged.set(url,{...row,url,queryOrigin:synergyRows.includes(row)?'cross_interest':'single_interest'});}
 return [...merged.values()].sort((a,b)=>(Number(isCross(b))-Number(isCross(a)))||Number(b.relevance??0)-Number(a.relevance??0)).slice(0,Math.max(1,perSide)*2);
}
function overlap(topic,text){return interestCoverage(topic,text);}
function intentionForTopic(topic,intentions=[]){return (Array.isArray(intentions)?intentions:[]).find(intention=>{
 if(intention?.status&&intention.status!=='active')return false;
 const keywords=Array.isArray(intention?.keywords)?intention.keywords.filter(value=>typeof value==='string').slice(0,6):[];
 return [intention?.title,...keywords].filter(Boolean).join(' ')===topic;
 })??null;
}
export function matchesWorkerInterest(item,topic,intentions=[]){
 const body=String(item?.primarySourceText??item?.body??item?.snippet??''),intention=intentionForTopic(topic,intentions);
 if(intention)return matchCandidate({title:String(item?.title??''),body}, {}, [intention]).accepted;
 return overlap(topic,[item?.title,body].filter(Boolean).join(' ')).coverage>=0.5;
}
export function buildSingleInterestJudgeGroups(candidates=[],intentions=[],{idPrefix='intent',location=null}={}){
 const seen=new Set(),active=(Array.isArray(intentions)?intentions:[]).filter(item=>(item?.status??'active')==='active');
 return (Array.isArray(candidates)?candidates:[]).flatMap((candidate,index)=>{
  const url=canonicalUrl(candidate?.url??candidate?.canonicalUrl),primarySourceText=String(candidate?.primarySourceText??'').trim();
  if(!url||!primarySourceText||seen.has(url))return[];
  const best=active.map(intention=>({intention,match:matchCandidate({title:String(candidate?.title??''),body:primarySourceText},{},[intention])}))
   .filter(entry=>entry.match.accepted).sort((a,b)=>b.match.score-a.match.score)[0];
  if(!best)return[];
  seen.add(url);
  const keywords=Array.isArray(best.intention.keywords)?best.intention.keywords.filter(value=>typeof value==='string').slice(0,6):[];
  const topic=[best.intention.title,...keywords].filter(Boolean).join(' ');
  return[{id:String(idPrefix)+'-'+String(index),interestA:topic,interestB:'',bridge:'Relevant to active intention: '+String(best.intention.title??topic),location,candidates:[candidate]}];
 });
}
export function buildPerInterestJudgeGroups(interests=[],interestResults=new Map(),intentions=[],{idPrefix='interest',location=null,maxCandidates=4,perInterestLimit=2,excludedUrls=[],rejectedInput}={}){
 const active=(Array.isArray(intentions)?intentions:[]).filter(item=>(item?.status??'active')==='active'),excluded=new Set((Array.isArray(excludedUrls)?excludedUrls:[]).map(canonicalUrl).filter(Boolean)),seen=new Set(excluded),buckets=[];
 for(const row of Array.isArray(interests)?interests:[]){
  const intention=intentionForTopic(row?.topic,active);if(!intention)continue;
  const sourceRows=interestResults instanceof Map?interestResults.get(row.id):null;
  const candidates=(Array.isArray(sourceRows)?sourceRows:[]).flatMap(candidate=>{
   const url=canonicalUrl(candidate?.url??candidate?.canonicalUrl),primarySourceText=String(candidate?.primarySourceText??'').trim();
   if(!url||!primarySourceText||excluded.has(url))return[];
   if(!matchCandidate({title:String(candidate?.title??''),body:primarySourceText},{},[intention]).accepted)return[];
   const item={...candidate,url};
   return rejectedInput?.({interestA:row.topic,interestB:'',location},item)?[]:[item];
  });
  if(candidates.length)buckets.push({row,intention,candidates});
 }
 const limit=Math.max(1,Math.min(6,Number(maxCandidates)||4)),perInterest=Math.max(1,Math.min(6,Number(perInterestLimit)||2)),groups=[];
 for(let depth=0;depth<perInterest&&groups.length<limit;depth++)for(let index=0;index<buckets.length&&groups.length<limit;index++){
  const bucket=buckets[index],candidate=bucket.candidates[depth];if(!candidate)continue;
  const url=canonicalUrl(candidate.url);if(!url||seen.has(url))continue;seen.add(url);
  const keywords=Array.isArray(bucket.intention.keywords)?bucket.intention.keywords.filter(value=>typeof value==='string').slice(0,6):[];
  const topic=[bucket.intention.title,...keywords].filter(Boolean).join(' ');
  groups.push({id:String(idPrefix)+'-'+String(index)+'-'+String(depth),interestA:topic,interestB:'',bridge:'Relevant to active intention: '+String(bucket.intention.title??topic),location,candidates:[candidate]});
 }
 return groups;
}
export function hasCrossInterestEvidence(left,right,rows=[]){
 return rows.some(row=>{
  if(!canonicalUrl(row.url??row.canonicalUrl))return false;
  const text=[row.title,row.snippet,row.body].filter(Boolean).join(' ');
  return interestBridgeEvidence(left,right,[row.title,row.snippet,row.body].filter(Boolean)).matched;
 });
}
// Break ties between proposed contexts using whole words from the exact passage sent to the judge.
function coversRegularPluralsInStatement(left,right,text){
 const words=value=>String(value??'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
 const plural=word=>{
  if(!/^[a-z]{4,}$/.test(word))return null;
  if(/[^aeiou]y$/.test(word))return word.slice(0,-1)+'ies';
  return word+(/(?:s|x|z|ch|sh)$/.test(word)?'es':'s');
 };
 const a=words(left),b=words(right);
 if(!a.some(word=>word.length>=2)||!b.some(word=>word.length>=2))return false;
 const terms=[...new Set([...a,...b])];
 return text.split(/[.!?;\n\r。！？]+/u).some(statement=>{
  const found=new Set(words(statement)),missing=terms.filter(term=>!found.has(term));
  if(!missing.length)return false;
  const plurals=new Set([...found].map(plural).filter(Boolean));
  return missing.every(term=>found.has(plural(term))||plurals.has(term));
 });
}
function pairJudgePriority(interestA,interestB,candidate,dedicated,intentions){
 const text=sourceTextFor(candidate,{preserveLines:true});
 if(interestBridgeEvidence(interestA,interestB,[text],{judgeContext:true}).matched||coversRegularPluralsInStatement(interestA,interestB,text))return 3;
 return dedicated||!intentions?.length?1:0;
}
export function buildWorkerJudgeGroups(ordinaryGroups,pairs,{intentions=[],location=null,excludedUrls=new Set(),excludedOrdinaryUrls=excludedUrls}={}){
 const owners=new Map(),pairGroups=[],singles=[...ordinaryGroups];
 function offer(group,item,priority){
  const url=canonicalUrl(item.url??item.canonicalUrl);
  if(!url||excludedUrls.has(url)||!sourceTextFor(item))return;
  if(!owners.has(url)||priority>owners.get(url).priority)owners.set(url,{group,item,priority});
 }
 for(const {id,interestA,interestB,bridge,candidates} of pairs){
  const group={id,interestA,interestB,bridge,location,candidates:[]},individual=[];
  pairGroups.push(group);
  for(const candidate of candidates){
   // Lexical evidence chooses the context, never the verdict.
   const priority=pairJudgePriority(interestA,interestB,candidate,candidate.queryOrigin==='cross_interest',intentions);
   if(priority)offer(group,candidate,priority);
   else individual.push(candidate);
  }
  singles.push(...buildSingleInterestJudgeGroups(individual,intentions,{idPrefix:'ordinary-pair-'+id,location}));
 }
 const ordinary=singles.map(single=>{
  const group={...single,candidates:[]};if(!excludedOrdinaryUrls.has(canonicalUrl(single.candidates[0]?.url)))offer(group,single.candidates[0],2);return group;
 });
 for(const [url,{group,item}] of owners)group.candidates.push({...item,url});
 return [...pairGroups,...ordinary].filter(group=>group.candidates.length);
}
export function countWorkerJudgeAcceptances(verified){
 const ai=item=>['groq','grok','openai'].includes(item.bridgeMode);
 const pairs=verified.filter(item=>!String(item.pairId).startsWith('ordinary-'));
 return {pairs:pairs.filter(ai).length,ai:verified.filter(ai).length,fallback:pairs.filter(item=>!ai(item)).length};
}
export function summarizeBridgeCandidate(item,groups=[]){
 const url=canonicalUrl(item.url??item.canonicalUrl);
 const source=url?new URL(url).hostname.replace(/^www[.]/,''):'unknown';
 const group=groups.find(x=>String(x.id)===String(item.pairId));
 return {pair:group?group.interestA+' × '+group.interestB:String(item.pairId??''),title:String(item.title??'Без названия').slice(0,140),source,score:Number(Number(item.bridgeScore??0).toFixed(2)),mode:String(item.bridgeMode??'unknown'),reason:String(item.bridgeReason??'').slice(0,180)};
}
export function buildBridgeEvidenceSnippet(item){
 const label=String(item.pairId??'').startsWith('ordinary-')?'Interest: ':item.bridgeMode==='lexical_fallback'?'Possible bridge: ':'Bridge: ';
 const reason=label+String(item.bridge??'Interest intersection')+' | Evidence: '+String(item.bridgeReason??'')+(item.bridgeEvidenceQuote?' | Source quote: "'+String(item.bridgeEvidenceQuote).slice(0,300)+'"':'')+' | score='+Number(item.bridgeScore).toFixed(2);
 return reason+'\n'+String(item.snippet??item.body??'');
}
export async function extractAndPersistKnowledge({userId,items=[],extractor,repository,budgetStore=null,estimatedUnits=0,estimateActualUnits=()=>estimatedUnits,observedAt=new Date().toISOString()}={}){
 if(!extractor||!repository||!budgetStore)return{status:'disabled',observations:0,entities:0,relationships:0};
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
  const estimate=typeof extractor.estimateCostMicroUsd==='function'?extractor.estimateCostMicroUsd({observations}):estimatedUnits;
  if(!Number.isSafeInteger(estimate)||estimate<=0)return{status:'disabled',observations:0,entities:0,relationships:0};
  const reservation=await budgetStore.reserve({userId:String(userId),operation:'knowledge_extraction',estimatedUnits:estimate,...(extractor.provider?{provider:extractor.provider}:{})});
 if(!reservation)return{status:'budget_exhausted',observations:0,entities:0,relationships:0};
 let graph;
  try{graph=await extractVerifiedKnowledge({extractor,observations});}
  catch(error){
   if(error?.requestStarted===false)await budgetStore.release(reservation).catch(()=>{});
   else{const actual=extractor.costForUsage?.(error?.usage)??estimateActualUnits(error?.usage);await budgetStore.settle(reservation,{actualUnits:Number.isSafeInteger(actual)&&actual>0?actual:estimate}).catch(()=>{});}
   throw error;
  }
  const observed=extractor.costForUsage?.(graph.usage)??graph.cost?.actualMicroUsd??estimateActualUnits(graph.usage);
  await budgetStore.settle(reservation,{actualUnits:Number.isSafeInteger(observed)&&observed>0?observed:estimate});
 const persisted=await repository.persistGraph(String(userId),{observations,entities:graph.entities,relationships:graph.relationships});
 return{status:'persisted',...persisted,usage:graph.usage??null};
}
export async function saveCoreObservation(client,{url,title='',snippet='',primarySourceText='',provider='web',publishedAt=null,language=null}={},{currentPrimary=false}={}){
 const canonical=canonicalUrl(url);if(!canonical)return null;
 const host=new URL(canonical).hostname.toLowerCase().replace(/^www\./,'');
 const text=[title,snippet].filter(Boolean).join(' ');
 const domains=[];
 const tags=normalizedTokens(text).slice(0,40);
 let published=null;
 if(publishedAt!==null&&publishedAt!==undefined&&publishedAt!==''){
  const raw=String(publishedAt).trim();
  const parsed=/^\d{14}$/.test(raw)?Date.UTC(Number(raw.slice(0,4)),Number(raw.slice(4,6))-1,Number(raw.slice(6,8)),Number(raw.slice(8,10)),Number(raw.slice(10,12)),Number(raw.slice(12,14))):Date.parse(raw);
  if(Number.isFinite(parsed))published=new Date(parsed).toISOString();
 }
 const metadata={ingestion:'nexus_worker',latestSourceTextHash:hashPrimarySourceText(primarySourceText),publisherDomain:host,domains,tags,language:resolveContentLanguage(language,text),semanticExtraction:'pending'};
 const sql='INSERT INTO nexus_observations(canonical_url,source_id,source_type,title,summary,published_at,observed_at,metadata) VALUES($1,$2,$3,$4,$5,$6,NOW(),$7::jsonb) ON CONFLICT(canonical_url) DO UPDATE SET source_id=EXCLUDED.source_id,source_type=EXCLUDED.source_type,title=CASE WHEN length(EXCLUDED.title)>0 THEN EXCLUDED.title ELSE nexus_observations.title END,summary=CASE WHEN $8 OR length(EXCLUDED.summary)>length(nexus_observations.summary) THEN EXCLUDED.summary ELSE nexus_observations.summary END,published_at=COALESCE(nexus_observations.published_at,EXCLUDED.published_at),observed_at=NOW(),metadata=nexus_observations.metadata||EXCLUDED.metadata RETURNING id';
 // A shorter current primary passage must replace an older, longer summary on revalidation.
 const visible=currentPrimary&&sourceTextFor({primarySourceText}),raw=String(primarySourceText).slice(0,3000);
 const summary=visible?(sourceTextFor({primarySourceText:raw})===visible?raw:String(primarySourceText).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,3000)):String(snippet??'').slice(0,3000);
 const result=await client.query(sql,[canonical,String(provider)+':'+host,String(provider).slice(0,120),String(title??'').slice(0,500),summary,published,JSON.stringify(metadata),Boolean(visible)]);
 return result.rows[0]?.id??null;
}
export async function saveOpenAIBridgeEvaluation(client,{userId,observationId,item}={}){
 const quote=String(item?.bridgeEvidenceQuote??''),reason=String(item?.bridgeReason??'').trim().slice(0,400),sourceUrl=canonicalUrl(item?.url??item?.canonicalUrl);
 const sourceText=sourceTextFor(item);
 const score=Number(item?.bridgeScore);
 if(!client?.query||typeof userId!=='string'||!userId.trim()||!observationId||item?.bridgeMode!=='openai'||quote.length<12||!sourceText.includes(quote)||!sourceUrl||reason.length<10||!Number.isFinite(score)||score<.72)return null;
 const single=String(item.pairId??'').startsWith('ordinary-'),code=single?'openai_search_evaluation':'openai_bridge_evaluation';
 const pairBinding=acceptedPairBindingFor(item);
 const explanation=[{code,...(single?{scope:'single_interest'}:pairBinding?{pairBinding}:{}),text:'OpenAI independently assessed this source: '+reason+' Source quote: "'+quote+'"',quote,sourceUrl,evaluator:'openai',score:Number(Math.min(1,score).toFixed(4))}];
 const result=await client.query(`INSERT INTO nexus_candidate_matches(user_id,observation_id,score,explanation) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(user_id,observation_id) DO UPDATE SET explanation=(SELECT COALESCE(jsonb_agg(prior.item),'[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(nexus_candidate_matches.explanation)='array' THEN nexus_candidate_matches.explanation ELSE '[]'::jsonb END) AS prior(item) WHERE prior.item->>'code' IS DISTINCT FROM $5
 OR ($6::jsonb IS NOT NULL AND (prior.item->'pairBinding'->>'sourceTextHash')=($6::jsonb->>'sourceTextHash')
 AND NOT ((prior.item->'pairBinding'->'topics') @> ($6::jsonb->'topics') AND (prior.item->'pairBinding'->'location') IS NOT DISTINCT FROM ($6::jsonb->'location'))))||EXCLUDED.explanation,matched_at=now() RETURNING id,user_id,observation_id,score,explanation`,[userId,observationId,Number(Math.min(1,score).toFixed(5)),JSON.stringify(explanation),code,pairBinding?JSON.stringify(pairBinding):null]);
 return result.rows[0]??null;
}
export async function saveOpenAISearchEvaluation(client,{userId,observationId,item}={}){
 const evaluation=item?.openAiEvaluation,quote=String(evaluation?.quotes?.[0]?.text??'').trim(),reason=String(evaluation?.reason??'').trim().slice(0,400),sourceUrl=canonicalUrl(item?.url??item?.canonicalUrl);
 const sourceText=[item?.title,item?.snippet,item?.body,item?.summary].map(value=>String(value??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean).filter((value,index,values)=>values.indexOf(value)===index).join('\n').slice(0,1600);
 const score=Number(evaluation?.score);
 if(!client?.query||typeof userId!=='string'||!userId.trim()||!observationId||evaluation?.evaluator!=='openai'||quote.length<8||!sourceText.includes(quote)||!sourceUrl||reason.length<10||!Number.isFinite(score)||score<.35||score>1)return null;
 const explanation=[{code:'openai_search_evaluation',text:'OpenAI independently evaluated this source: '+reason+' Source quote: "'+quote+'"',quote,sourceUrl,evaluator:'openai',score:Number(score.toFixed(4))}];
 const result=await client.query(`INSERT INTO nexus_candidate_matches(user_id,observation_id,score,explanation) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(user_id,observation_id) DO UPDATE SET explanation=(SELECT COALESCE(jsonb_agg(prior.item),'[]'::jsonb) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(nexus_candidate_matches.explanation)='array' THEN nexus_candidate_matches.explanation ELSE '[]'::jsonb END) AS prior(item) WHERE prior.item->>'code' IS DISTINCT FROM 'openai_search_evaluation')||EXCLUDED.explanation,matched_at=now() RETURNING id,user_id,observation_id,score,explanation`,[userId,observationId,Number(score.toFixed(5)),JSON.stringify(explanation)]);
 return result.rows[0]??null;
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
  const normalized={...row,id:url,url,canonicalUrl:url,provider,source:String(row.source??provider).slice(0,120),title,snippet,summary:String(row.summary??snippet).slice(0,20000),body:String(row.body??snippet).slice(0,20000),publisherDomain,publishedAt:row.publishedAt??row.published_at??null};
  const prior=byUrl.get(url);
  if(!prior){byUrl.set(url,normalized);continue;}
  const preferred=Number(normalized.relevance??0)>Number(prior.relevance??0)?normalized:prior;
  byUrl.set(url,{...prior,...preferred,title:preferred.title||prior.title,snippet:preferred.snippet||prior.snippet,summary:[prior.summary,normalized.summary].filter(Boolean).sort((a,b)=>b.length-a.length)[0]??'',body:[prior.body,normalized.body].filter(Boolean).sort((a,b)=>b.length-a.length)[0]??'',publisherDomain:preferred.publisherDomain||prior.publisherDomain,domains:unique([...(prior.domains??[]),...(normalized.domains??[])]),entities:unique([...(prior.entities??[]),...(normalized.entities??[])]),demandSignals:unique([...(prior.demandSignals??[]),...(normalized.demandSignals??[])]),supplySignals:unique([...(prior.supplySignals??[]),...(normalized.supplySignals??[])]),needs:unique([...(prior.needs??[]),...(normalized.needs??[])]),problems:unique([...(prior.problems??[]),...(normalized.problems??[])]),capabilities:unique([...(prior.capabilities??[]),...(normalized.capabilities??[])]),solutions:unique([...(prior.solutions??[]),...(normalized.solutions??[])]),tags:unique([...(prior.tags??[]),...(normalized.tags??[])]),topics:unique([...(prior.topics??[]),...(normalized.topics??[])])});
 }
 return [...byUrl.values()].slice(0,Math.max(1,Math.min(500,limit)));
}
function canonicalUrl(raw){
 try{const u=new URL(raw);if(!['http:','https:'].includes(u.protocol))return null;u.hash='';u.hostname=u.hostname.toLowerCase().replace(/^www\./,'');if((u.protocol==='https:'&&u.port==='443')||(u.protocol==='http:'&&u.port==='80'))u.port='';for(const k of [...u.searchParams.keys()])if(/^(utm_|fbclid|gclid|ref$)/i.test(k))u.searchParams.delete(k);u.searchParams.sort();return u.toString().replace(/\/$/,'');}catch{return null;}
}
const RUN_JUDGE_DECISION_LIMIT=6;
const RUN_JUDGE_REASON_CODES=new Set(['accepted','judge_rejected','cached_rejection','score_below_threshold','missing_judge_reason','quote_mismatch','semantic_conflict','location_mismatch','missing_judge_result','not_accepted']);
export function hashStagingProviderQuery(value,key=INTERNAL_TOKEN){
 if(typeof value!=='string'||!value||typeof key!=='string'||!key)return null;
 return createHmac('sha256',key).update(String(value).slice(0,180)).digest('hex');
}
export function appendRunJudgeDecision(target,decision){
 if(!Array.isArray(target)||target.length>RUN_JUDGE_DECISION_LIMIT)return false;
 if(target.length===RUN_JUDGE_DECISION_LIMIT){
  if(decision?.stagingDiagnostics!==true||!['miss','disabled'].includes(decision.cacheOutcome))return false;
  const cached=target.findLastIndex(row=>row.cacheOutcome==='hit');
  if(cached<0)return false;
  target.splice(cached,1);
 }
 const url=canonicalUrl(decision?.sourceUrl);let sourceHost=null;
 if(url){try{sourceHost=new URL(url).hostname.toLowerCase().replace(/^www\./,'');}catch{}}
 const numericScore=decision?.score===null||decision?.score===undefined?NaN:Number(decision.score),score=Number.isFinite(numericScore)?Number(Math.max(0,Math.min(1,numericScore)).toFixed(3)):null;
 const reasonCode=RUN_JUDGE_REASON_CODES.has(decision?.reasonCode)?decision.reasonCode:'not_accepted';
 const sourceTextHash=typeof decision?.sourceTextHash==='string'&&/^[a-f0-9]{64}$/.test(decision.sourceTextHash)?decision.sourceTextHash:null;
 const entry={candidateHash:url?createHash('sha256').update(url).digest('hex').slice(0,16):null,sourceTextHash,sourceHost,relevant:typeof decision?.relevant==='boolean'?decision.relevant:null,score,quoteMatchesSource:typeof decision?.quoteMatchesSource==='boolean'?decision.quoteMatchesSource:null,accepted:decision?.accepted===true,outcome:decision?.accepted===true?'accepted':'rejected',reasonCode};
 if(decision?.stagingDiagnostics===true){
  const evaluationDigest=typeof decision.evaluationFingerprint==='string'&&/^[a-f0-9]{64}$/i.test(decision.evaluationFingerprint)?decision.evaluationFingerprint.toLowerCase():null;
  const provider=String(decision.provider??'').toLocaleLowerCase();
  const cacheOutcome=['hit','miss','disabled'].includes(decision.cacheOutcome)?decision.cacheOutcome:'unknown';
  const safeRunId=/^\d{1,20}$/.test(String(decision.runId??''))?String(decision.runId):null;
  const pairOffset=Number.isSafeInteger(decision.pairOffset)&&decision.pairOffset>=0?decision.pairOffset:null;
  const pairCount=Number.isSafeInteger(decision.pairCount)&&decision.pairCount>=0?decision.pairCount:null;
  Object.assign(entry,{runId:safeRunId,provider:/^[a-z][a-z0-9_-]{0,31}$/.test(provider)?provider:'other',evaluationDigest,cacheOutcome,pairOffset,pairCount});
 }
 target.push(entry);
 return true;
}
export function formatSafeJudgeDecisionLog(decision){
 const safe=[];
 if(!appendRunJudgeDecision(safe,decision))return null;
 const {candidateHash,sourceTextHash,sourceHost,relevant,score,quoteMatchesSource,accepted,reasonCode}=safe[0];
 return 'NEXUS_AI_JUDGE_DECISION '+JSON.stringify({candidateHash,sourceTextHash,sourceHost,relevant,score,quoteMatchesSource,accepted,reasonCode});
}
const SEARCH_DIAGNOSTIC_QUERY_KINDS=new Set(['interest','pair_primary','pair_expanded']);
const SEARCH_DIAGNOSTIC_PAIR_QUERY_KINDS=new Set(['pair_primary','pair_expanded']);
const STAGING_PAIR_OFFSET_LIMIT=6;
export function createRetrievalFlowDiagnostics({includeQueryDigests=false,queryDigestKey=INTERNAL_TOKEN,includePairOffsetDiagnostics=false}={}){
 const providers=new Map();
 const searchApiProviders=new Map();
 const searchApiQueryKindProviders=new Map();
 const searchApiStageByQueryKind=new Map();
 const searchApiStagesByPairOffset=new Map();
 const providerName=value=>{const raw=String(value??'unknown').toLocaleLowerCase();return /^[a-z][a-z0-9_-]{0,31}$/.test(raw)?raw:'other';};
 const providerFor=item=>{
  return providerName(item?.provider??item?.source??'unknown');
 };
 const queryKindProviderEntry=(queryKind,provider)=>{
  if(!SEARCH_DIAGNOSTIC_QUERY_KINDS.has(queryKind))return null;
  const key=queryKind+'\\0'+providerName(provider);
  if(!searchApiQueryKindProviders.has(key))searchApiQueryKindProviders.set(key,{queryKind,provider:providerName(provider),calls:0,rawResults:0,returnedResults:0,returnedWithPrimarySourceText:0,...(includeQueryDigests&&providerName(provider)==='hackernews'?{queryDigests:[]}:{})});
  return searchApiQueryKindProviders.get(key);
 };
 const addBounded=(entry,field,value=1)=>{entry[field]=Math.min(1000000000,entry[field]+Math.max(0,Math.floor(Number(value)||0)));};
 const ensure=provider=>{
  if(!providers.has(provider))providers.set(provider,{provider,fetched:0,hasPrimarySourceText:0,urls:new Set(),eligibleAfterPrefilter:new Set(),sentToJudge:new Set(),accepted:new Set()});
  return providers.get(provider);
 };
 const addCandidates=(stage,candidates)=>{
  for(const item of Array.isArray(candidates)?candidates:[]){
   const primarySourceText=String(item?.primarySourceText??'').trim(),url=canonicalUrl(item?.url??item?.canonicalUrl);
   if(!primarySourceText||!url)continue;
   ensure(providerFor(item))[stage].add(url);
  }
 };
 const providerRunErrorCode=error=>{
  if(!error)return null;
  const status=Number(error.status);
  if(Number.isInteger(status)&&status>=100&&status<=599)return`http_${status}`;
  const text=[error.name,error.message].filter(value=>typeof value==='string').join(' ').toLocaleLowerCase();
  if(/timeout|timed[ _-]?out/.test(text))return'timeout';
  if(/abort|cancel/.test(text))return'aborted';
  if(/enotfound|eai_again|econn|network|fetch failed|socket/.test(text))return'network_error';
  if(/invalid|parse|json/.test(text))return'invalid_response';
  return'provider_error';
 };
 const boundedMetric=(value,max)=>Number.isSafeInteger(Number(value))?Math.max(0,Math.min(max,Number(value))):0;
 const pairSearchEntry=(pairOffset,queryKind)=>{
  if(!includePairOffsetDiagnostics||!Number.isSafeInteger(pairOffset)||pairOffset<0||pairOffset>1000000||!SEARCH_DIAGNOSTIC_PAIR_QUERY_KINDS.has(queryKind))return null;
  if(!searchApiStagesByPairOffset.has(pairOffset)){
   if(searchApiStagesByPairOffset.size>=STAGING_PAIR_OFFSET_LIMIT)return null;
   searchApiStagesByPairOffset.set(pairOffset,{pairOffset,queries:new Map()});
  }
  const pair=searchApiStagesByPairOffset.get(pairOffset);
  if(!pair.queries.has(queryKind))pair.queries.set(queryKind,{queryKind,providers:new Map(),retrieved:0,rejectedInvalidUrl:0,rejectedByIntent:0,rankRejectionCounts:Object.fromEntries(RANK_CANDIDATE_REJECTION_CODES.map(code=>[code,0])),deterministicEligible:0,semanticRetrieved:0,semanticEligible:0,finalCount:0});
  return pair.queries.get(queryKind);
 };
 return{
  recordFetched(rows=[],queryKind=null){
   for(const item of Array.isArray(rows)?rows:[]){
    const provider=providerFor(item),entry=ensure(provider),primarySourceText=String(item?.primarySourceText??'').trim();entry.fetched++;
    if(primarySourceText)entry.hasPrimarySourceText++;
    const byQueryKind=queryKindProviderEntry(queryKind,provider);
    if(byQueryKind){addBounded(byQueryKind,'returnedResults');if(primarySourceText)addBounded(byQueryKind,'returnedWithPrimarySourceText');}
    const url=canonicalUrl(item?.url??item?.canonicalUrl);if(url)entry.urls.add(url);
   }
  },
  recordEligible(groups=[]){addCandidates('eligibleAfterPrefilter',(Array.isArray(groups)?groups:[]).flatMap(group=>Array.isArray(group?.candidates)?group.candidates:[]));},
  recordSent(candidates=[]){addCandidates('sentToJudge',candidates);},
  recordAccepted(candidates=[]){addCandidates('accepted',candidates);},
  recordProviderRuns(runs=[],queryKind=null,pairOffset=null){
   for(const run of Array.isArray(runs)?runs:[]){
    const provider=providerName(run?.provider);
    if(!searchApiProviders.has(provider))searchApiProviders.set(provider,{provider,calls:0,results:0,durationMs:0,errorCounts:new Map()});
    const entry=searchApiProviders.get(provider),errorCode=providerRunErrorCode(run?.error);
    entry.calls++;
    entry.results=Math.min(1000000000,entry.results+boundedMetric(run?.count,1000000));
    entry.durationMs=Math.min(60000000,entry.durationMs+boundedMetric(run?.durationMs,600000));
    if(errorCode)entry.errorCounts.set(errorCode,(entry.errorCounts.get(errorCode)??0)+1);
    const byQueryKind=queryKindProviderEntry(queryKind,provider);
    if(byQueryKind){
     addBounded(byQueryKind,'calls');addBounded(byQueryKind,'rawResults',boundedMetric(run?.count,1000000));
     if(includeQueryDigests&&provider==='hackernews'&&Array.isArray(byQueryKind.queryDigests)&&byQueryKind.queryDigests.length<64&&typeof run?.query==='string'){
      const digest=hashStagingProviderQuery(run.query,queryDigestKey);
      if(digest)byQueryKind.queryDigests.push(digest);
     }
    }
    const byPair=pairSearchEntry(pairOffset,queryKind);
    if(byPair){
     if(!byPair.providers.has(provider))byPair.providers.set(provider,{provider,calls:0,results:0,errorCount:0,errorCounts:new Map()});
     const pairProvider=byPair.providers.get(provider);
     addBounded(pairProvider,'calls');addBounded(pairProvider,'results',boundedMetric(run?.count,1000000));
     if(errorCode){addBounded(pairProvider,'errorCount');pairProvider.errorCounts.set(errorCode,(pairProvider.errorCounts.get(errorCode)??0)+1);}
    }
   }
  },
  recordSearchApiStages(diagnostics={},queryKind=null,pairOffset=null){
   if(!SEARCH_DIAGNOSTIC_QUERY_KINDS.has(queryKind))return;
   const key=queryKind;
   if(!searchApiStageByQueryKind.has(key))searchApiStageByQueryKind.set(key,{queryKind,retrieved:0,rejectedInvalidUrl:0,rejectedByIntent:0,rankRejectionCounts:Object.fromEntries(RANK_CANDIDATE_REJECTION_CODES.map(code=>[code,0])),deterministicEligible:0,semanticRetrieved:0,semanticEligible:0,finalCount:0});
   const entry=searchApiStageByQueryKind.get(key);
   for(const field of ['retrieved','rejectedInvalidUrl','rejectedByIntent','deterministicEligible','semanticRetrieved','semanticEligible','finalCount'])addBounded(entry,field,boundedMetric(diagnostics?.[field],1000000));
   for(const code of RANK_CANDIDATE_REJECTION_CODES)addBounded(entry.rankRejectionCounts,code,boundedMetric(diagnostics?.rankRejectionCounts?.[code],1000000));
   const byPair=pairSearchEntry(pairOffset,queryKind);
   if(byPair){
    for(const field of ['retrieved','rejectedInvalidUrl','rejectedByIntent','deterministicEligible','semanticRetrieved','semanticEligible','finalCount'])addBounded(byPair,field,boundedMetric(diagnostics?.[field],1000000));
    for(const code of RANK_CANDIDATE_REJECTION_CODES)addBounded(byPair.rankRejectionCounts,code,boundedMetric(diagnostics?.rankRejectionCounts?.[code],1000000));
   }
  },
  searchApiProviderSummary(){return[...searchApiProviders.values()].map(entry=>({provider:entry.provider,calls:entry.calls,results:entry.results,durationMs:entry.durationMs,errorCount:[...entry.errorCounts.values()].reduce((sum,count)=>sum+count,0),errorCodes:[...entry.errorCounts.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([code,count])=>({code,count}))})).sort((a,b)=>a.provider.localeCompare(b.provider));},
  searchApiQueryKindSummary(){return[...searchApiQueryKindProviders.values()].map(entry=>({...entry})).sort((a,b)=>a.queryKind.localeCompare(b.queryKind)||a.provider.localeCompare(b.provider));},
  searchApiStageSummary(){return[...searchApiStageByQueryKind.values()].sort((a,b)=>a.queryKind.localeCompare(b.queryKind)).map(entry=>({...entry,rankRejectionCounts:{...entry.rankRejectionCounts}}));},
  searchApiPairStageSummary(){return[...searchApiStagesByPairOffset.values()].sort((a,b)=>a.pairOffset-b.pairOffset).slice(0,STAGING_PAIR_OFFSET_LIMIT).map(pair=>({pairOffset:pair.pairOffset,queries:[...pair.queries.values()].sort((a,b)=>a.queryKind.localeCompare(b.queryKind)).map(entry=>({queryKind:entry.queryKind,providers:[...entry.providers.values()].sort((a,b)=>a.provider.localeCompare(b.provider)).map(provider=>({provider:provider.provider,calls:provider.calls,results:provider.results,errorCount:provider.errorCount,errorCodes:[...provider.errorCounts.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([code,count])=>({code,count}))})),retrieved:entry.retrieved,rejectedInvalidUrl:entry.rejectedInvalidUrl,rejectedByIntent:entry.rejectedByIntent,rankRejectionCounts:Object.fromEntries(Object.entries(entry.rankRejectionCounts).filter(([,count])=>count>0)),deterministicEligible:entry.deterministicEligible,semanticRetrieved:entry.semanticRetrieved,semanticEligible:entry.semanticEligible,finalCount:entry.finalCount}))}))},
  snapshot(){return[...providers.values()].map(entry=>({provider:entry.provider,fetched:entry.fetched,hasPrimarySourceText:entry.hasPrimarySourceText,uniqueCandidates:entry.urls.size,eligibleAfterPrefilter:entry.eligibleAfterPrefilter.size,sentToJudge:entry.sentToJudge.size,accepted:entry.accepted.size})).sort((a,b)=>a.provider.localeCompare(b.provider));}
 };
}
export function isStagingSearchProviderDiagnosticsEnabled(env=process.env){return env?.RAILWAY_ENVIRONMENT_NAME==='staging';}
export function formatStagingSearchQueryKindLog(entries=[],env=process.env){
 if(!isStagingSearchProviderDiagnosticsEnabled(env))return null;
 const safeCount=value=>Number.isSafeInteger(Number(value))?Math.max(0,Math.min(1000000000,Number(value))):0;
 const rows=(Array.isArray(entries)?entries:[]).slice(0,12).flatMap(entry=>{
  const queryKind=String(entry?.queryKind??''),provider=String(entry?.provider??'').toLocaleLowerCase();
  if(!SEARCH_DIAGNOSTIC_QUERY_KINDS.has(queryKind)||!/^[a-z][a-z0-9_-]{0,31}$/.test(provider))return[];
  return[{queryKind,provider,calls:safeCount(entry.calls),rawResults:safeCount(entry.rawResults),returnedResults:safeCount(entry.returnedResults),returnedWithPrimarySourceText:safeCount(entry.returnedWithPrimarySourceText)}];
 });
 return rows.length?'NEXUS_SEARCH_QUERY_KIND '+JSON.stringify(rows):null;
}
export function formatStagingWorkerCompletionLog(runId,details={},env=process.env){
 if(!isStagingSearchProviderDiagnosticsEnabled(env))return null;
 const safeCount=value=>Number.isSafeInteger(Number(value))?Math.max(0,Math.min(1000000000,Number(value))):0;
 const safeRunId=/^\d{1,20}$/.test(String(runId??''))?String(runId):null;
 const safeProvider=value=>{const name=String(value??'').toLocaleLowerCase();return /^[a-z][a-z0-9_-]{0,31}$/.test(name)?name:'other';};
 const safePairs=(Array.isArray(details.pairDiagnostics)?details.pairDiagnostics:[]).slice(0,6).map(row=>({pairOffset:safeCount(row?.pairOffset),pairCount:safeCount(row?.pairCount),selectedPairCount:safeCount(row?.selectedPairCount),plannerProvider:['grok','groq'].includes(row?.plannerProvider)?row.plannerProvider:'none',plannerOutcome:['provider_success','fallback','deterministic','unknown'].includes(row?.plannerOutcome)?row.plannerOutcome:'unknown',candidateSources:Object.fromEntries(['left','right','synergy','expanded'].map(key=>[key,safeCount(row?.candidateSources?.[key])])),uniqueCandidates:safeCount(row?.uniqueCandidates),ordinaryPrepared:safeCount(row?.ordinaryPrepared),prepared:safeCount(row?.prepared)}));
 const safeProviders=(Array.isArray(details.searchApiProviders)?details.searchApiProviders:[]).slice(0,16).map(row=>({provider:safeProvider(row?.provider),calls:safeCount(row?.calls),results:safeCount(row?.results),durationMs:safeCount(row?.durationMs),errorCount:safeCount(row?.errorCount),errorCodes:(Array.isArray(row?.errorCodes)?row.errorCodes:[]).slice(0,8).map(error=>({code:/^[a-z0-9_-]{1,32}$/.test(String(error?.code??''))?String(error.code):'provider_error',count:safeCount(error?.count)}))}));
 const safeSearchApiStages=(Array.isArray(details.searchApiStages)?details.searchApiStages:[]).slice(0,3).flatMap(row=>{
  const queryKind=String(row?.queryKind??'');
  if(!SEARCH_DIAGNOSTIC_QUERY_KINDS.has(queryKind))return[];
  const rankRejectionCounts=Object.fromEntries(RANK_CANDIDATE_REJECTION_CODES.map(code=>[code,safeCount(row?.rankRejectionCounts?.[code])]).filter(([,count])=>count>0));
  return[{queryKind,...Object.fromEntries(['retrieved','rejectedInvalidUrl','rejectedByIntent','deterministicEligible','semanticRetrieved','semanticEligible','finalCount'].map(field=>[field,safeCount(row?.[field])])),...(Object.keys(rankRejectionCounts).length?{rankRejectionCounts}:{})}];
 });
 const safePairSearchApiStages=(Array.isArray(details.pairSearchApiStages)?details.pairSearchApiStages:[]).slice(0,STAGING_PAIR_OFFSET_LIMIT).flatMap(row=>{
  const pairOffset=row?.pairOffset;
  if(!Number.isSafeInteger(pairOffset)||pairOffset<0||pairOffset>1000000)return[];
  const queries=(Array.isArray(row?.queries)?row.queries:[]).slice(0,2).flatMap(query=>{
   const queryKind=String(query?.queryKind??'');
   if(!SEARCH_DIAGNOSTIC_PAIR_QUERY_KINDS.has(queryKind))return[];
   const providers=(Array.isArray(query?.providers)?query.providers:[]).slice(0,16).flatMap(provider=>{
    const name=String(provider?.provider??'').toLocaleLowerCase();
    if(!/^[a-z][a-z0-9_-]{0,31}$/.test(name))return[];
    const errorCodes=(Array.isArray(provider?.errorCodes)?provider.errorCodes:[]).slice(0,8).flatMap(error=>{
     const code=String(error?.code??'');
     if(!/^(?:timeout|aborted|network_error|invalid_response|provider_error|http_[1-5][0-9]{2})$/.test(code))return[];
     return[{code,count:safeCount(error?.count)}];
    });
    return[{provider:name,calls:safeCount(provider?.calls),results:safeCount(provider?.results),errorCount:safeCount(provider?.errorCount),errorCodes}];
   });
   const rankRejectionCounts=Object.fromEntries(RANK_CANDIDATE_REJECTION_CODES.map(code=>[code,safeCount(query?.rankRejectionCounts?.[code])]).filter(([,count])=>count>0));
   return[{queryKind,providers,retrieved:safeCount(query?.retrieved),rejectedInvalidUrl:safeCount(query?.rejectedInvalidUrl),rejectedByIntent:safeCount(query?.rejectedByIntent),...(Object.keys(rankRejectionCounts).length?{rankRejectionCounts}:{}),deterministicEligible:safeCount(query?.deterministicEligible),semanticRetrieved:safeCount(query?.semanticRetrieved),semanticEligible:safeCount(query?.semanticEligible),finalCount:safeCount(query?.finalCount)}];
  });
  return queries.length?[{pairOffset,queries}]:[];
 });
 const queryKindLine=formatStagingSearchQueryKindLog(details.searchApiQueryKinds,env),safeQueryKinds=queryKindLine?JSON.parse(queryKindLine.slice('NEXUS_SEARCH_QUERY_KIND '.length)):[];
 for(const row of safeQueryKinds){
  row.runId=safeRunId;
  const original=(Array.isArray(details.searchApiQueryKinds)?details.searchApiQueryKinds:[]).find(entry=>entry?.queryKind===row.queryKind&&entry?.provider===row.provider);
  if(row.provider==='hackernews'&&Array.isArray(original?.queryDigests))row.queryDigests=original.queryDigests.slice(0,64).filter(value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value));
 }
 const safeDecisions=(Array.isArray(details.judgeDecisionDiagnostics)?details.judgeDecisionDiagnostics:[]).slice(0,RUN_JUDGE_DECISION_LIMIT).map(row=>({runId:safeRunId,provider:safeProvider(row?.provider),candidateHash:typeof row?.candidateHash==='string'&&/^[a-f0-9]{16}$/.test(row.candidateHash)?row.candidateHash:null,sourceTextHash:typeof row?.sourceTextHash==='string'&&/^[a-f0-9]{64}$/.test(row.sourceTextHash)?row.sourceTextHash:null,evaluationDigest:typeof row?.evaluationDigest==='string'&&/^[a-f0-9]{64}$/i.test(row.evaluationDigest)?row.evaluationDigest.toLowerCase():null,cacheOutcome:['hit','miss','disabled','unknown'].includes(row?.cacheOutcome)?row.cacheOutcome:'unknown',pairOffset:Number.isSafeInteger(row?.pairOffset)&&row.pairOffset>=0?row.pairOffset:null,pairCount:Number.isSafeInteger(row?.pairCount)&&row.pairCount>=0?row.pairCount:null,relevant:typeof row?.relevant==='boolean'?row.relevant:null,score:row?.score===null||row?.score===undefined?null:Number.isFinite(Number(row.score))?Number(Math.max(0,Math.min(1,Number(row.score))).toFixed(3)):null,quoteMatchesSource:typeof row?.quoteMatchesSource==='boolean'?row.quoteMatchesSource:null,accepted:row?.accepted===true,reasonCode:RUN_JUDGE_REASON_CODES.has(row?.reasonCode)?row.reasonCode:'not_accepted'}));
 const stats=details.bridgeStats??{};
 return 'NEXUS_WORKER completed '+JSON.stringify({runId:safeRunId,status:details.status==='partial'?'partial':'success',users:safeCount(details.users),interests:safeCount(details.interests),individualQueries:safeCount(details.individualQueries),individualResults:safeCount(details.individualResults),synergyQueries:safeCount(details.synergyQueries),synergyResults:safeCount(details.synergyResults),bridgePlans:safeCount(details.bridgePlans),bridgeCandidatesPrepared:safeCount(details.bridgeCandidatesPrepared),bridgeJudged:safeCount(details.bridgeJudged),bridgeAccepted:safeCount(details.bridgeAccepted),pairDiagnostics:safePairs,searchApiProviders:safeProviders,searchApiQueryKinds:safeQueryKinds,searchApiStages:safeSearchApiStages,pairSearchApiStages:safePairSearchApiStages,judgeDecisionDiagnostics:safeDecisions,cache:{hits:safeCount(stats.judgeRejectionCacheHits),misses:safeCount(stats.judgeRejectionCacheMisses),stored:safeCount(stats.judgeRejectionCacheStored),errors:safeCount(stats.judgeRejectionCacheErrors)},errorCount:safeCount(details.errorCount)});
}
export function isStagingRetrievalDebugEnabled(env=process.env){
 return env?.NEXUS_DEBUG_RETRIEVAL_FLOW==='true'&&env?.RAILWAY_ENVIRONMENT_NAME==='staging';
}
export function buildSearchApiUrl(apiUrl,query){
 let base=String(apiUrl??'');
 while(base.endsWith('/'))base=base.slice(0,-1);
 if(!base)throw new Error('NEXUS_SEARCH_API_URL is required');
 const url=new URL('/api/search',base);
 url.searchParams.set('q',String(query));
 url.searchParams.set('lightweight','1');
 return url.toString();
}

export function createSearchApiClient({apiUrl,token,fetchImpl=fetch,timeoutMs=45000,env=process.env,logger=console}={}){
 let circuitOpen=false,circuitReason=null;
 return {
  get circuitOpen(){return circuitOpen;},
  get circuitReason(){return circuitReason;},
  async search(query,{onProviderRuns=null,rankerRejectionCapture=null}={}){
   if(circuitOpen)return [];
   const url=buildSearchApiUrl(apiUrl,query);
   const captureState=rankerRejectionCapture?.state;
   const captureEnabled=isRankerRejectionCaptureEnabled(env)&&rankerRejectionCapture&&['pair_primary','pair_expanded'].includes(rankerRejectionCapture.queryKind)&&Number.isSafeInteger(rankerRejectionCapture.pairOffset)&&rankerRejectionCapture.pairOffset>=0&&rankerRejectionCapture.pairOffset<=MAX_RANKER_REJECTION_PAIR_OFFSET&&rankerRejectionCapture.pairOffset===configuredRankerRejectionCapturePairOffset(env)&&typeof rankerRejectionCapture.interestA==='string'&&rankerRejectionCapture.interestA.trim()&&Buffer.byteLength(rankerRejectionCapture.interestA,'utf8')<=500&&typeof rankerRejectionCapture.interestB==='string'&&rankerRejectionCapture.interestB.trim()&&Buffer.byteLength(rankerRejectionCapture.interestB,'utf8')<=500&&captureState&&!captureState.capturePending&&Number.isSafeInteger(captureState.remaining)&&captureState.remaining>0&&typeof logger?.log==='function';
   const captureLimit=captureEnabled?Math.min(MAX_RANKER_REJECTION_CAPTURE_SAMPLES,captureState.remaining):0;
   if(captureLimit)captureState.capturePending=true;
   const headers={'x-nexus-internal-token':token,'accept':'application/json'};
   if(captureLimit){
    headers['x-nexus-ranker-rejection-capture']='true';
    headers['x-nexus-query-kind']=rankerRejectionCapture.queryKind;
    headers['x-nexus-pair-offset']=String(rankerRejectionCapture.pairOffset);
    headers['x-nexus-rejection-sample-limit']=String(captureLimit);
   }
   let response;
   try{
    response=await fetchImpl(url,{headers,signal:AbortSignal.timeout(timeoutMs)});
   }catch(error){
    if(captureLimit)captureState.capturePending=false;
    circuitOpen=true;
    circuitReason=String(error?.name??'network_error').slice(0,80);
    console.warn('NEXUS search API circuit opened reason='+circuitReason);
    throw error;
   }
   if(!response.ok){
    if(captureLimit)captureState.capturePending=false;
    const detail=(await response.text()).replace(/\\s+/g,' ').slice(0,220);
    if(response.status===401||response.status===403||response.status===429||response.status>=500){
     circuitOpen=true;
     circuitReason='http_'+response.status;
     console.warn('NEXUS search API circuit opened reason='+circuitReason);
    }
    throw new Error('search_api_http_'+response.status+(detail?' '+detail:''));
   }
   let data;
   try{data=await response.json();}catch(error){if(captureLimit)captureState.capturePending=false;throw error;}
   if(captureLimit){
    let captured=0;
    const samples=Array.isArray(data?.diagnostics?.rankRejectionSamples)?data.diagnostics.rankRejectionSamples.slice(0,captureLimit):[];
    for(const sample of samples){
     try{
      const payload=createWorkerRankerRejectionSample(sample,{queryKind:rankerRejectionCapture.queryKind,interestA:rankerRejectionCapture.interestA,interestB:rankerRejectionCapture.interestB});
      if(!payload)continue;
      const envelope=encryptRankerRejectionSample(payload,env.NEXUS_RANKER_REJECTION_CAPTURE_RSA_PUBLIC_KEY);
      captured++;
      const sampleOrdinal=captureState.nextOrdinal??1;
      captureState.nextOrdinal=sampleOrdinal+1;
      logger.log('NEXUS_RANKER_REJECTION_CAPTURE '+JSON.stringify({sampleOrdinal,...envelope}));
     }catch{/* Diagnostic capture is fail-closed and never logs sample data. */}
    }
    captureState.remaining=Math.max(0,captureState.remaining-captured);
    captureState.capturePending=false;
   }
   if(typeof onProviderRuns==='function')onProviderRuns(data?.diagnostics?.providerRuns,{
    retrieved:data?.diagnostics?.retrieved,
    rejectedInvalidUrl:data?.diagnostics?.rejectedInvalidUrl,
    rejectedByIntent:data?.diagnostics?.rejectedByIntent,
   rankRejectionCounts:data?.diagnostics?.rankRejectionCounts,
    deterministicEligible:data?.diagnostics?.deterministicEligible,
    semanticRetrieved:data?.diagnostics?.semanticRetrieved,
    semanticEligible:data?.diagnostics?.semanticEligible,
    finalCount:data?.diagnostics?.finalCount
   });
   const results=Array.isArray(data.results)?data.results:[];
   return results.map(row=>({...row,url:row.url??row.canonicalUrl??row.link??row.href??row.sourceUrl??''}));
  }
 };
}
let searchShapeLogged=false;
const searchClient=createSearchApiClient({apiUrl:API_URL,token:INTERNAL_TOKEN});
async function search(query,retrievalDiagnostics=null,queryKind='interest',pairOffset=null,pairTopics=null,captureState=null){
 const results=await searchClient.search(query,{rankerRejectionCapture:pairTopics&&captureState?{queryKind,pairOffset,interestA:pairTopics[0],interestB:pairTopics[1],state:captureState}:null,onProviderRuns:(runs,stages)=>{retrievalDiagnostics?.recordProviderRuns(runs,queryKind,pairOffset);if(isStagingSearchProviderDiagnosticsEnabled(process.env))retrievalDiagnostics?.recordSearchApiStages(stages,queryKind,pairOffset);}});
 retrievalDiagnostics?.recordFetched(results,queryKind);
 if(results.length&&!searchShapeLogged){
  searchShapeLogged=true;
  const sample=results[0];let host='missing';try{host=new URL(sample.url??sample.canonicalUrl??sample.link??sample.href).hostname;}catch{}
  console.log('NEXUS search result schema fields='+Object.keys(sample).slice(0,16).join(',')+' urlHost='+host);
 }
 return results;
}
async function saveDiscovery(client,{userId,interestId=null,url,title,snippet,provider,publishedAt,feedback=null}){
 await client.query(
  'INSERT INTO nexus_demo_discoveries(user_id,interest_id,url,title,snippet,provider,published_at,feedback) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(user_id,url) DO UPDATE SET interest_id=EXCLUDED.interest_id,title=EXCLUDED.title,snippet=EXCLUDED.snippet,provider=EXCLUDED.provider,published_at=EXCLUDED.published_at,discovered_at=NOW()',
  [userId,interestId,url,title.slice(0,500),snippet.slice(0,3000),provider,publishedAt??null,feedback]
 );
}
export async function loadWorkerUsers(client,{hasDemoUsers,hasProfiles,hasIntentions},maxUsers=MAX_USERS,userIds=WORKER_USER_IDS){
 const scoped=userIds!==null;
 if(scoped&&(!Array.isArray(userIds)||userIds.length===0))return[];
 const selectedIds=scoped?[...new Set(userIds.map(id=>typeof id==='string'?id.trim():''))]:null;
 if(scoped&&(selectedIds.some(id=>!id||id.length>256||/[,\s\u0000-\u001f\u007f]/u.test(id))||selectedIds.length>maxUsers))return[];
 const userMap=new Map();
 if(hasDemoUsers){
  const query=scoped?'SELECT id FROM nexus_demo_users WHERE id::text = ANY($1::text[])':'SELECT id FROM nexus_demo_users ORDER BY created_at DESC LIMIT $1';
  const demoUsers=await client.query(query,scoped?[selectedIds]:[maxUsers]);
  for(const row of demoUsers.rows)userMap.set(String(row.id),{id:String(row.id),legacyId:row.id,profile:null,intentions:[]});
 }
 if(hasProfiles){
  const query=scoped?'SELECT user_id,interests,location,privacy,exclusions FROM nexus_user_profiles WHERE user_id = ANY($1::text[])':'SELECT user_id,interests,location,privacy,exclusions FROM nexus_user_profiles ORDER BY updated_at DESC LIMIT $1';
  const profileRows=await client.query(query,scoped?[selectedIds]:[maxUsers]);
  for(const row of profileRows.rows){
   const id=String(row.user_id),prior=userMap.get(id)??{id,legacyId:null,profile:null,intentions:[]};
   if(row.exclusions?.length)prior.exclusions=row.exclusions;
   prior.profile={interests:Array.isArray(row.interests)?row.interests:[],location:row.location??null,privacy:row.privacy??{}};
   if(hasIntentions){
    const intentionRows=await client.query("SELECT title,keywords,status FROM nexus_intentions WHERE user_id=$1 AND status='active' AND (expires_at IS NULL OR expires_at>now()) ORDER BY priority DESC,updated_at DESC LIMIT $2",[id,MAX_INTERESTS]);
    prior.intentions=intentionRows.rows;
   }
   userMap.set(id,prior);
  }
 }
 if(hasIntentions){
  const intentionQuery=hasProfiles
   ?scoped?"SELECT i.user_id FROM nexus_intentions i WHERE i.status='active' AND (i.expires_at IS NULL OR i.expires_at>now()) AND i.user_id=ANY($1::text[]) AND NOT EXISTS (SELECT 1 FROM nexus_user_profiles p WHERE p.user_id=i.user_id) GROUP BY i.user_id ORDER BY MAX(i.updated_at) DESC":"SELECT i.user_id FROM nexus_intentions i WHERE i.status='active' AND (i.expires_at IS NULL OR i.expires_at>now()) AND NOT EXISTS (SELECT 1 FROM nexus_user_profiles p WHERE p.user_id=i.user_id) GROUP BY i.user_id ORDER BY MAX(i.updated_at) DESC LIMIT $1"
   :scoped?"SELECT user_id FROM nexus_intentions WHERE user_id=ANY($1::text[]) AND status='active' AND (expires_at IS NULL OR expires_at>now()) GROUP BY user_id ORDER BY MAX(updated_at) DESC":"SELECT user_id FROM nexus_intentions WHERE status='active' AND (expires_at IS NULL OR expires_at>now()) GROUP BY user_id ORDER BY MAX(updated_at) DESC LIMIT $1";
  const intentionUsers=await client.query(intentionQuery,scoped?[selectedIds]:[maxUsers]);
  for(const row of intentionUsers.rows){
   const id=String(row.user_id),prior=userMap.get(id)??{id,legacyId:null,profile:null,intentions:[]};
   const active=await client.query("SELECT title,keywords,status FROM nexus_intentions WHERE user_id=$1 AND status='active' AND (expires_at IS NULL OR expires_at>now()) ORDER BY priority DESC,updated_at DESC LIMIT $2",[id,MAX_INTERESTS]);
   prior.intentions=active.rows;
   userMap.set(id,prior);
  }
 }
 const allowlist=scoped?new Set(selectedIds):null;
 return[...userMap.values()].filter(user=>!allowlist||allowlist.has(String(user.id))).sort((a,b)=>Number(Boolean(b.intentions?.length))-Number(Boolean(a.intentions?.length))||Number(!b.profile)-Number(!a.profile)||Number(Boolean(b.profile))-Number(Boolean(a.profile))).slice(0,maxUsers);
}
export async function run(){
 const client=await pool.connect();
 let runId=null;
 const stagingPairDiagnosticsEnabled=isStagingSearchProviderDiagnosticsEnabled(process.env);
 const retrievalDiagnostics=createRetrievalFlowDiagnostics({includeQueryDigests:stagingPairDiagnosticsEnabled,queryDigestKey:INTERNAL_TOKEN,includePairOffsetDiagnostics:stagingPairDiagnosticsEnabled});
 const rankerRejectionCaptureState={remaining:MAX_RANKER_REJECTION_CAPTURE_SAMPLES,nextOrdinal:1};
 const judgeDecisionDiagnostics=[];
 try{
  const lock=await client.query("SELECT pg_try_advisory_lock(hashtext('nexus-background-worker')) AS locked");
  if(!lock.rows[0]?.locked){console.log('NEXUS_WORKER skipped: another run holds the lock');return;}
  const started=await client.query("INSERT INTO nexus_worker_runs(status,started_at) VALUES('running',NOW()) RETURNING id");
  runId=started.rows[0].id;
  if(!ENABLED){await client.query("UPDATE nexus_worker_runs SET status='disabled',finished_at=NOW(),details=$2 WHERE id=$1",[runId,JSON.stringify({reason:'NEXUS_WORKER_ENABLED is not true'})]);console.log('NEXUS_WORKER disabled by configuration');return;}
  if(!DATABASE_URL||!API_URL||!INTERNAL_TOKEN)throw new Error('missing_required_configuration');
  let coreObservationAvailable=false,knowledgeSchemaAvailable=false,knowledgeGraphAvailable=false;
  try{const schema=await client.query("SELECT to_regclass('nexus_observations') AS table_name");coreObservationAvailable=Boolean(schema.rows[0]?.table_name);}catch{}
  // Graph consumption is independent from paid extraction. Existing graph knowledge
  // must participate in opportunity generation even when the extraction budget is off.
  try{const schema=await client.query("SELECT to_regclass('nexus_knowledge_observations') AS observations,to_regclass('nexus_knowledge_entities') AS entities,to_regclass('nexus_knowledge_relationships') AS relationships,to_regclass('nexus_knowledge_entity_evidence') AS entity_evidence,to_regclass('nexus_knowledge_observation_sources') AS observation_sources,to_regclass('nexus_knowledge_relationship_evidence') AS relationship_evidence");const row=schema.rows[0]??{};knowledgeGraphAvailable=Boolean(row.observations&&row.entities&&row.relationships&&row.entity_evidence&&row.observation_sources&&row.relationship_evidence);}catch{}
  if(KNOWLEDGE_EXTRACTION_ENABLED&&knowledgeGraphAvailable){try{const schema=await client.query("SELECT to_regclass('nexus_provider_budget_usage') AS budget_usage,to_regclass('nexus_provider_budget_reservations') AS budget_reservations");const row=schema.rows[0]??{};knowledgeSchemaAvailable=Boolean(row.budget_usage&&row.budget_reservations);}catch{}}
  const schema=await client.query("SELECT to_regclass('nexus_demo_users') AS demo_users,to_regclass('nexus_demo_interests') AS demo_interests,to_regclass('nexus_user_profiles') AS profiles,to_regclass('nexus_intentions') AS intentions,to_regclass('nexus_opportunities') AS opportunities,to_regclass('nexus_opportunity_evidence') AS opportunity_evidence");
  const schemaRow=schema.rows[0]??{},hasDemoUsers=Boolean(schemaRow.demo_users),hasDemoInterests=Boolean(schemaRow.demo_interests),hasProfiles=Boolean(schemaRow.profiles),hasIntentions=Boolean(schemaRow.intentions);
  const users=await loadWorkerUsers(client,{hasDemoUsers,hasProfiles,hasIntentions},MAX_USERS,WORKER_USER_IDS);
  let userCount=0,interestCount=0,skippedInterests=0,knowledgeExtractionBatches=0,knowledgeBudgetExhausted=0,knowledgeObservations=0,knowledgeEntities=0,knowledgeRelationships=0,knowledgeExtractionErrors=[],individualQueries=0,individualResults=0,synergyQueries=0,synergyResults=0,bridgePlans=0,bridgeCandidatesPrepared=0,bridgeJudged=0,bridgeAccepted=0,bridgeAcceptedAI=0,bridgeAcceptedFallback=0,coreObservationWrites=0,coreObservationErrors=[],searchEvaluationWrites=0,searchEvaluationRejected=0,searchEvaluationErrors=[],bridgeEvaluationWrites=0,bridgeEvaluationRejected=0,bridgeEvaluationErrors=[],saved=0,errors=[],pairDiagnostics=[],bridgeAcceptedSamples=[];
  let opportunityRuns=0,opportunitySignalsScanned=0,opportunityCandidates=0,opportunityItems=0,opportunityPersisted=0,opportunityValidated=0,opportunityActionable=0,opportunitySamples=[],opportunityErrors=[];
  for(const user of users){
   const legacyInterests=hasDemoInterests&&user.legacyId?await client.query('SELECT id,topic,TRUE AS legacy FROM nexus_demo_interests WHERE user_id=$1 ORDER BY id LIMIT $2',[user.legacyId,MAX_INTERESTS]):{rows:[]};
   const profileInterests=buildProfileInterestRows(user.profile??{},user.intentions??[]);
   const mergedInterests=[...legacyInterests.rows,...profileInterests],seenTopics=new Set();
   const interests=mergedInterests.filter(row=>{const key=String(row.topic).toLocaleLowerCase();if(seenTopics.has(key))return false;seenTopics.add(key);return true;}).slice(0,MAX_INTERESTS);
   if(!interests.length)continue;
   userCount++;
   const activeInterests=interests.filter(interest=>isMeaningfulInterest(interest.topic));
   skippedInterests+=interests.length-activeInterests.length;
   let history={previouslyAcceptedUrls:new Set(),skipPairs:new Set(),boundPairs:new Map()},historyAvailable=true;
   if(activeInterests.length>1||user.intentions?.length){
    try{history=await loadAcceptedPairHistory(client,user.id);}
    catch(error){historyAvailable=false;errors.push({userId:String(user.id),stage:'load_prior_bridge_matches',error:String(error?.code??error?.name??'query_failed').slice(0,120)});}
   }
   const {previouslyAcceptedUrls,skipPairs,boundPairs}=history,changedPrimary=new Map();
   const interestResults=new Map(),knowledgeBatch=[],opportunityBatch=[];
   for(const interest of activeInterests){
    if(searchClient.circuitOpen)break;
    interestCount++;
    try{
     const results=await search(interest.searchQuery??interest.topic,retrievalDiagnostics,'interest');individualQueries++;individualResults+=results.length;interestResults.set(interest.id,results);opportunityBatch.push(...results);
     for(const item of results){
      const url=canonicalUrl(item.url);if(!url)continue;
      const text=[item.title,item.snippet,item.body].filter(Boolean).join(' ');
      if(!matchesWorkerInterest(item,interest.topic,user.intentions))continue;
      if(coreObservationAvailable){let observationId=null;try{observationId=await saveCoreObservation(client,item,{currentPrimary:boundPairs.has(url)});coreObservationWrites++;if(observationId&&boundPairs.has(url))boundPairs.get(url).digest=hashPrimarySourceText(item.primarySourceText);}catch(error){coreObservationErrors.push(String(error).slice(0,180));coreObservationAvailable=false;}if(observationId&&item.openAiEvaluation){try{const evaluation=await saveOpenAISearchEvaluation(client,{userId:String(user.id),observationId,item});if(evaluation)searchEvaluationWrites++;else searchEvaluationRejected++;}catch(error){searchEvaluationErrors.push(String(error?.code??error?.name??'evaluation_persist_error').slice(0,120));}}}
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
   const selectedPairs=searchClient.circuitOpen||!historyAvailable?[]:rotatedPairs.slice(0,MAX_PAIRS);
   const location=resolveProfileLocation(user.profile),pairInputs=[],diagnosticsStart=pairDiagnostics.length;
   const ordinaryGroups=rejectedInput=>buildPerInterestJudgeGroups(interests,interestResults,user.intentions,{idPrefix:'ordinary',location,maxCandidates:6,perInterestLimit:3,excludedUrls:[...previouslyAcceptedUrls],rejectedInput});
   const plans=selectedPairs.length?await bridgeDiscovery.generatePlans(selectedPairs.map(([left,right],index)=>({id:String(index),interestA:left.topic,interestB:right.topic,location:resolveProfileLocation(user.profile)})),{userId:String(user.id)}):[];
   bridgePlans+=plans.length;
   for(let index=0;index<selectedPairs.length;index++){
    if(searchClient.circuitOpen)break;
    const [left,right]=selectedPairs[index],plan=plans[index];
    const diagnosticPairOffset=(pairOffset+index)%pairs.length;
    const leftRows=interestResults.get(left.id)??[],rightRows=interestResults.get(right.id)??[];
    const synergyQuery=plan?.queries?.[0]??buildSynergyQuery(left.topic,right.topic);
    const plannerExpandedQuery=plan?.queries?.[1]??'';
    const compactInterestQuery=buildCompactInterestQuery(left.topic,right.topic);
    const expandedQuery=selectExpandedBridgeQuery(plannerExpandedQuery,compactInterestQuery,synergyQuery);
    let synergyRows=[],expandedResults=0,expandedQueryAttempted=false;
    if(synergyQuery){
     synergyQueries++;
     try{synergyRows=await search(synergyQuery,retrievalDiagnostics,'pair_primary',diagnosticPairOffset,[left.topic,right.topic],rankerRejectionCaptureState);synergyResults+=synergyRows.length;opportunityBatch.push(...synergyRows);}
     catch(error){errors.push({userId:user.id,synergy:[left.topic,right.topic],query:synergyQuery,error:String(error).slice(0,180)});}
    }
    const excludeCandidate=(row,url)=>excludesAcceptedPair(boundPairs.get(url),row,left.topic,right.topic,location,user.exclusions);
    const observePairRows=rows=>{
     for(const row of rows){
      const url=canonicalUrl(row.url),prior=boundPairs.get(url);if(!prior)continue;
      const digest=hashPrimarySourceText(row.primarySourceText);if(digest&&digest!==prior.digest){changedPrimary.set(url,row);prior.digest=digest;}
     }
    };
    observePairRows([...leftRows,...rightRows,...synergyRows]);
    const selection={requirePrimarySourceText:true,excludedUrls:skipPairs,excludeCandidate};
    let candidates=selectPairCandidates(leftRows,rightRows,2,synergyRows,left.topic,right.topic,selection);
    // Expand only if the actual candidate budget contains no result spanning both interests.
    if(!searchClient.circuitOpen&&!hasCrossInterestEvidence(left.topic,right.topic,candidates)&&expandedQuery&&expandedQuery!==synergyQuery){
     expandedQueryAttempted=true;
     synergyQueries++;
      try{
      const expandedRows=await search(expandedQuery,retrievalDiagnostics,'pair_expanded',diagnosticPairOffset,[left.topic,right.topic],rankerRejectionCaptureState);expandedResults=expandedRows.length;synergyResults+=expandedResults;opportunityBatch.push(...expandedRows);
      observePairRows(expandedRows);
      const merged=new Map();
      for(const row of [...synergyRows,...expandedRows]){
       const url=canonicalUrl(row.url??row.canonicalUrl);if(!url||skipPairs.has(url)||excludeCandidate(row,url))continue;
       const prior=merged.get(url);
       if(!prior||Number(row.relevance??0)>Number(prior.relevance??0))merged.set(url,{...row,url});
      }
      synergyRows=[...merged.values()];
      candidates=selectPairCandidates(leftRows,rightRows,2,synergyRows,left.topic,right.topic,selection);
     }catch(error){errors.push({userId:user.id,synergy:[left.topic,right.topic],query:expandedQuery,error:String(error).slice(0,180)});}
    }
    pairInputs.push({id:String(index),interestA:left.topic,interestB:right.topic,bridge:plan?.bridge??'Interest intersection',candidates,
     refill:rejectedInput=>selectPairCandidates(leftRows,rightRows,2,synergyRows,left.topic,right.topic,{...selection,rejectedInput,intentions:user.intentions,location})});
    const plannerProvider=['grok','groq'].includes(plan?.mode)?plan.mode:'none';
    const plannerOutcome=plannerProvider!=='none'?'provider_success':plan?.mode==='lexical_fallback'?'fallback':plan?.mode==='deterministic'?'deterministic':'unknown';
    pairDiagnostics.push({pairOffset:diagnosticPairOffset,pairCount:pairs.length,selectedPairCount:selectedPairs.length,plannerProvider,plannerOutcome,mode:'dedicated_cross_interest_query',candidateSources:{left:leftRows.length,right:rightRows.length,synergy:synergyRows.length,expanded:expandedResults},uniqueCandidates:candidates.length});
   }
   const prepareGroups=rejectedInput=>{
    if(!historyAvailable)return [];
    const excluded=user.exclusions?.length
     ?(group,row)=>matchDiscoveryCandidate({...row,body:row.primarySourceText},{exclusions:user.exclusions}).excluded||rejectedInput?.(group,row)
     :rejectedInput;
    const available=excluded?pairInputs.map(pair=>({...pair,candidates:pair.refill(excluded)})):pairInputs;
    return buildWorkerJudgeGroups(ordinaryGroups(excluded),available,{intentions:user.intentions,location,excludedUrls:skipPairs,excludedOrdinaryUrls:previouslyAcceptedUrls});
   };
   let groups=prepareGroups();
   const evaluatedBefore=bridgeDiscovery.getStats().judgeCandidatesEvaluated;
   const stagingDiagnostics=isStagingSearchProviderDiagnosticsEnabled(process.env);
   const verified=!searchClient.circuitOpen&&groups.length?await bridgeDiscovery.judgeBatch(groups,{userId:String(user.id),stagingDiagnostics,refillGroups:rejectedInput=>(groups=prepareGroups(rejectedInput)),onCandidatesSubmitted:candidates=>retrievalDiagnostics.recordSent(candidates),onDecision:decision=>{
    const pairGroup=/^(\d+)(?:-|$)/.exec(String(decision?.pairId??'')),selectedPairIndex=pairGroup?Number(pairGroup[1]):null;
    const pairSelected=selectedPairIndex!==null&&Number.isSafeInteger(selectedPairIndex)&&selectedPairIndex>=0&&selectedPairIndex<selectedPairs.length;
    appendRunJudgeDecision(judgeDecisionDiagnostics,{...decision,stagingDiagnostics,runId:stagingDiagnostics?runId:null,pairOffset:stagingDiagnostics&&pairSelected&&pairs.length?(pairOffset+selectedPairIndex)%pairs.length:null,pairCount:stagingDiagnostics&&pairSelected?pairs.length:null});
   }}):[];
   bridgeCandidatesPrepared+=groups.reduce((sum,group)=>sum+group.candidates.length,0);
   const ordinaryPrepared=groups.filter(group=>group.id.startsWith('ordinary-')).length;
   for(const pair of pairInputs)Object.assign(pairDiagnostics[diagnosticsStart+Number(pair.id)],{ordinaryPrepared,prepared:groups.find(group=>group.id===pair.id)?.candidates.length??0});
   retrievalDiagnostics.recordEligible(groups);
   // A rejected or unselected revised source must also invalidate its old feed evidence.
   for(const [url,row] of changedPrimary){
    if(!coreObservationAvailable||verified.some(item=>canonicalUrl(item.url)===url&&acceptedPairBindingFor(item)))continue;
    try{await saveCoreObservation(client,row,{currentPrimary:true});coreObservationWrites++;}
    catch(error){coreObservationErrors.push(String(error).slice(0,180));coreObservationAvailable=false;}
   }
   retrievalDiagnostics.recordAccepted(verified);
   bridgeJudged+=bridgeDiscovery.getStats().judgeCandidatesEvaluated-evaluatedBefore;
   const accepted=countWorkerJudgeAcceptances(verified);
   bridgeAccepted+=accepted.pairs;bridgeAcceptedAI+=accepted.ai;bridgeAcceptedFallback+=accepted.fallback;
   for(const item of verified){
    const url=canonicalUrl(item.url);if(!url)continue;
    const single=String(item.pairId).startsWith('ordinary-');
    if(!single&&item.bridgeMode!=='lexical_fallback'&&bridgeAcceptedSamples.length<8)bridgeAcceptedSamples.push(summarizeBridgeCandidate(item,groups));
    if(coreObservationAvailable){let observationId=null;try{observationId=await saveCoreObservation(client,item,{currentPrimary:Boolean(acceptedPairBindingFor(item))});coreObservationWrites++;}catch(error){coreObservationErrors.push(String(error).slice(0,180));coreObservationAvailable=false;}if(observationId&&item.bridgeMode==='openai'){try{const evaluation=await saveOpenAIBridgeEvaluation(client,{userId:String(user.id),observationId,item});if(evaluation)bridgeEvaluationWrites++;else bridgeEvaluationRejected++;}catch(error){const detail=String(error).slice(0,180);bridgeEvaluationErrors.push(detail);errors.push({userId:String(user.id),stage:'persist_openai_bridge_evaluation',error:detail});}}}
    knowledgeBatch.push(item);opportunityBatch.push(item);
    if(user.legacyId)await saveDiscovery(client,{userId:user.legacyId,url,title:String(item.title??''),snippet:buildBridgeEvidenceSnippet(item),provider:(single?'':'synergy:')+String(item.provider??'web'),publishedAt:item.publishedAt});
    saved++;
   }
      const opportunitySignals=buildOpportunitySignalBatch(opportunityBatch);
   if(opportunitySignals.length){
    try{
     let knowledgeGraph={entities:[],relationships:[],available:false};
     if(knowledgeGraphAvailable){
      try{knowledgeGraph=await createPostgresKnowledgeRepository(pool).listGraph(String(user.id),{entityLimit:500,relationshipLimit:1000});}
      catch(error){opportunityErrors.push({userId:String(user.id),stage:'load_knowledge_graph',error:String(error).slice(0,240)});}
     }
     let opportunityRepository=null,priorOpportunities=[],feedbackEvents=[],previousLifecycleStates={};
     if(schemaRow.opportunities&&schemaRow.opportunity_evidence){
      try{
       opportunityRepository=createPostgresRepositories(client).opportunities;
       [priorOpportunities,feedbackEvents]=await Promise.all([
        opportunityRepository.listForUser(String(user.id),{limit:100}),
        opportunityRepository.listFeedback(String(user.id),{limit:500})
       ]);
       previousLifecycleStates=Object.fromEntries(priorOpportunities.filter(item=>item?.fingerprint).map(item=>[item.fingerprint,item.dimensions?.lifecycle?.state??null]));
      }catch(error){opportunityErrors.push({userId:String(user.id),stage:'load_opportunity_history',error:String(error).slice(0,240)});}
     }
     const result=await createOpportunityEngine({defaultLimit:10,minScore:.2}).discover({signals:opportunitySignals,profile:{...user.profile,exclusions:user.exclusions??[]},knowledgeGraph,feedbackEvents,priorOpportunities,previousLifecycleStates,now:Date.now(),limit:10});
     opportunityRuns++;opportunitySignalsScanned+=opportunitySignals.length;opportunityCandidates+=result.diagnostics.candidateCount;opportunityItems+=result.items.length;opportunityValidated+=result.diagnostics.validated;opportunityActionable+=result.diagnostics.actionable;
     if(schemaRow.opportunities&&schemaRow.opportunity_evidence){
      opportunityRepository=opportunityRepository??createPostgresRepositories(client).opportunities;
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
  const retrievalDebugEnabled=isStagingRetrievalDebugEnabled(process.env);
  const stagingSearchDiagnosticsEnabled=isStagingSearchProviderDiagnosticsEnabled(process.env);
  const details={searchApiCircuitOpen:searchClient.circuitOpen,searchApiCircuitReason:searchClient.circuitReason,backup:backupConfiguration,users:userCount,interests:interestCount,bridgeProvider:INTELLIGENCE_PROVIDER,bridgeModel:INTELLIGENCE_MODEL,bridgeJudgeProvider:'openai',bridgeOpenaiJudgeConfigured:OPENAI_BRIDGE_JUDGE_CONFIGURED,bridgeCallCap:Number(process.env.NEXUS_AI_MAX_CALLS_PER_RUN??4),aiBudgetConfigured:AI_BUDGET_CONFIGURED,aiDailyBudgetMicroUsd:AI_DAILY_BUDGET_UNITS,aiGlobalDailyBudgetMicroUsd:AI_GLOBAL_DAILY_BUDGET_UNITS,aiMonthlyBudgetMicroUsd:AI_MONTHLY_BUDGET_UNITS,skippedInterests,knowledgeExtractionEnabled:KNOWLEDGE_EXTRACTION_ENABLED,knowledgeBudgetConfigured:KNOWLEDGE_BUDGET_CONFIGURED,knowledgeSchemaAvailable,knowledgeExtractionBatches,knowledgeBudgetExhausted,knowledgeObservations,knowledgeEntities,knowledgeRelationships,knowledgeExtractionErrors:knowledgeExtractionErrors.slice(0,10),opportunityEngine:{persistenceAvailable:Boolean(schemaRow.opportunities&&schemaRow.opportunity_evidence),persistenceSchema:{opportunities:Boolean(schemaRow.opportunities),evidence:Boolean(schemaRow.opportunity_evidence)},knowledgeGraphAvailable,runs:opportunityRuns,signalsScanned:opportunitySignalsScanned,candidates:opportunityCandidates,opportunities:opportunityItems,persisted:opportunityPersisted,validated:opportunityValidated,actionable:opportunityActionable,samples:opportunitySamples,errors:opportunityErrors.slice(0,10)},individualQueries,individualResults,searchEvaluationWrites,searchEvaluationRejected,searchEvaluationErrors:searchEvaluationErrors.slice(0,10),synergyQueries,synergyResults,bridgePlans,bridgeCandidatesPrepared,bridgeJudged,bridgeAccepted,bridgeAcceptedAI,bridgeAcceptedFallback,bridgeAcceptedSamples,bridgeEvaluationWrites,bridgeEvaluationRejected,bridgeEvaluationErrors:bridgeEvaluationErrors.slice(0,10),coreObservationAvailable,coreObservationWrites,coreObservationErrors:coreObservationErrors.slice(0,10),bridgeStats:bridgeDiscovery.getStats(),pairDiagnostics:pairDiagnostics.slice(0,MAX_PAIRS),...(stagingSearchDiagnosticsEnabled?{searchApiProviders:retrievalDiagnostics.searchApiProviderSummary(),searchApiQueryKinds:retrievalDiagnostics.searchApiQueryKindSummary()}:{}),...(retrievalDebugEnabled?{retrievalFlow:retrievalDiagnostics.snapshot()}:{}),saved,errors:errors.slice(0,30)};
  details.judgeDecisionDiagnostics=judgeDecisionDiagnostics;
  await client.query("UPDATE nexus_worker_runs SET status=$2,finished_at=NOW(),details=$3 WHERE id=$1",[runId,errors.length?'partial':'success',JSON.stringify(details)]);
  const queryKindLog=formatStagingSearchQueryKindLog(details.searchApiQueryKinds,process.env);if(queryKindLog)console.log(queryKindLog);
  const safeWorkerLog=formatStagingWorkerCompletionLog(runId,{...details,searchApiStages:retrievalDiagnostics.searchApiStageSummary(),pairSearchApiStages:stagingSearchDiagnosticsEnabled?retrievalDiagnostics.searchApiPairStageSummary():[],status:errors.length?'partial':'success',errorCount:errors.length},process.env);
  console.log(safeWorkerLog??('NEXUS_WORKER completed '+JSON.stringify(details)));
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
if(isMainModule){
 if(!DATABASE_URL){console.error('NEXUS_WORKER missing DATABASE_URL');process.exit(1);}
 await ensureSchema();
 await run();
}
export {overlap,canonicalUrl};
