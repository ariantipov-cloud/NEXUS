import {interestCoverage,interestBridgeEvidence} from './interest-semantics.mjs';
const clamp=(n,min=0,max=1)=>Math.max(min,Math.min(max,Number(n)||0));
const clean=s=>String(s??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const SEMANTIC_OPPOSITES=[
 {a:/рассвет|восход|sunrise|dawn/i,b:/закат|sunset|dusk/i},
 {a:/купить|покупк|buy|purchase/i,b:/продать|продаж|sell|sale/i},
 {a:/бесплат|free/i,b:/платн|paid/i},
 {a:/рост|увелич|growth|increase|rising/i,b:/паден|сниж|decline|decrease|falling/i},
 {a:/север|north/i,b:/юг|south/i}
];
export function hasSemanticConflict(topic,text){
 const t=String(topic??''),s=String(text??'');
 return SEMANTIC_OPPOSITES.some(({a,b})=>(a.test(t)&&b.test(s)&&!a.test(s))||(b.test(t)&&a.test(s)&&!b.test(s)));
}

const LOCAL_PHYSICAL_OFFER=/(?:\b(?:tour|excursion|hotel|hostel|restaurant|cafe|bar|ticket|venue|resort|spa|taxi|transfer|rental|booking|guided|sightseeing)\b|экскурс|тур\b|отел|хостел|ресторан|кафе|билет|площадк|мероприят|концерт|аренд|прокат|трансфер|гид\b|достопримечатель)/iu;
const locationTokens=value=>String(value??'').split(',')[0].normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[];
/** Reject a physical local offer unless its evidence explicitly names the user's permitted coarse city. */
export function isLocalOfferLocationMismatch(location,candidate={}){
 if(!location)return false;
 const text=[candidate.title,candidate.snippet,candidate.body,candidate.description].filter(Boolean).join(' ').normalize('NFKC');
 if(!LOCAL_PHYSICAL_OFFER.test(text))return false;
 const city=locationTokens(location);
 if(!city.length)return false;
 const haystack=text.toLocaleLowerCase();
 return !city.every(token=>haystack.includes(token));
}

function lexicalFallback(a,b,candidates,location=null){
 return candidates.map(candidate=>{
  const text=[candidate.title,candidate.snippet,candidate.body].filter(Boolean).join(' ');
  const left=interestCoverage(a,text),right=interestCoverage(b,text),bridge=interestBridgeEvidence(a,b,[candidate.title,candidate.snippet,candidate.body].filter(Boolean));
  return {...candidate,leftCoverage:left.coverage,rightCoverage:right.coverage,bridgeScore:clamp((left.coverage+right.coverage)/2),_bridgeMatched:{left:left.matchedTerms,right:right.matchedTerms},_bridgeEvidence:bridge};
 }).filter(row=>row.leftCoverage>=1&&row.rightCoverage>=1&&row._bridgeEvidence.matched&&!hasSemanticConflict(a,[row.title,row.snippet,row.body].filter(Boolean).join(' '))&&!hasSemanticConflict(b,[row.title,row.snippet,row.body].filter(Boolean).join(' '))&&!isLocalOfferLocationMismatch(location,row))
  .map(({_bridgeMatched,_bridgeEvidence,...row})=>({...row,bridgeMode:'lexical_fallback',bridgeReason:'Both interests are evidenced in the same source statement: '+_bridgeMatched.left.join(', ')+' / '+_bridgeMatched.right.join(', ')}));
}
export function createBridgeDiscovery({apiKey='',baseUrl='https://api.groq.com/openai/v1',model='openai/gpt-oss-20b',provider='groq',maxCallsPerRun=4,fetchImpl=fetch,timeoutMs=25000,budgetStore=null,estimatedCallUnits=5000,inputMicroUsdPer1kTokens=2000,outputMicroUsdPer1kTokens=6000}={}){
 const stats={provider,providerCalls:0,providerSuccess:0,providerSpendMicroUsd:0,budgetReservations:0,budgetRejected:0,queryGroqSuccess:0,queryFallback:0,queryDeterministicPlans:0,judgeGroqSuccess:0,judgeFallback:0,judgeNoCandidates:0,judgeCandidatesSubmitted:0,judgeCandidatesFallback:0,judgeCandidatesEvaluated:0,judgeCandidatesAccepted:0,queryProviderSuccess:0,judgeProviderSuccess:0,queryFallbackReasons:[],judgeFallbackReasons:[]};
 let providerCooldownUntil=0;
 const isProviderCoolingDown=()=>Date.now()<providerCooldownUntil;
 const parseResetSeconds=value=>{
  const text=String(value??'').trim().toLowerCase();
  if(!text)return 0;
  if(/^\d+(?:\.\d+)?$/.test(text))return Number(text);
  const units=[...text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)];
  return units.reduce((sum,match)=>sum+Number(match[1])*({ms:.001,s:1,m:60,h:3600}[match[2]]),0);
 };
 const classifyRateLimit=message=>{
  const text=String(message??'').toLowerCase().replace(/[_-]+/g,' ');
  if(/tokens per minute|token per minute|tpm|rate_limit_exceeded.*tokens/.test(text))return'tpm';
  if(/tokens per day|token per day|tpd|daily token/.test(text))return'tpd';
  if(/requests per day|request per day|rpd|daily request/.test(text))return'rpd';
  if(/requests per minute|request per minute|rpm|too many requests/.test(text))return'rpm';
  return'unknown';
 };
 const activateProviderCooldown=(error,resetSeconds=0)=>{
  const message=String(error??'');
  if(!/http_429/.test(message))return;
  const retry=Number(message.match(/retry-after[=: ]+(\d+)/i)?.[1]??0);
  const seconds=Math.max(5,Math.min(86400,resetSeconds||retry||60));
  stats.rateLimitCount=(stats.rateLimitCount??0)+1;
  stats.rateLimitLastType=classifyRateLimit(message);
  stats.rateLimitLastCooldownSeconds=seconds;
  providerCooldownUntil=Math.max(providerCooldownUntil,Date.now()+seconds*1000);
 };
 async function ask(messages,{userId='nexus-worker',operation='bridge_ai'}={}){
  if(isProviderCoolingDown())throw new Error(provider==='groq'?'groq_cooldown_active':'provider_cooldown_active');
  if(stats.providerCalls>=Math.max(0,Number(maxCallsPerRun)||0))throw new Error('provider_call_cap_reached');
  let reservation=null,upstreamSucceeded=false;
  const estimate=Math.max(1,Number(estimatedCallUnits)||5000);
  const settle=async(usage=null)=>{
   if(!reservation)return;
   const input=Number(usage?.prompt_tokens??usage?.input_tokens??0),output=Number(usage?.completion_tokens??usage?.output_tokens??0);
   const actual=input+output>0?Math.max(1,Math.ceil((input*inputMicroUsdPer1kTokens+output*outputMicroUsdPer1kTokens)/1000)):estimate;
   const result=await budgetStore.settle(reservation,{actualUnits:actual});
   stats.providerSpendMicroUsd+=actual;
   if(result?.overBudget)stats.budgetOverrun=true;
   reservation=null;
  };
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   if(budgetStore){
    reservation=await budgetStore.reserve({userId:String(userId),operation,estimatedUnits:estimate});
    if(!reservation){stats.budgetRejected++;throw new Error('provider_budget_exhausted');}
    stats.budgetReservations++;
   }
   stats.providerCalls++;
   const response=await fetchImpl(baseUrl.replace(/\/+$/,'')+'/chat/completions',{
    method:'POST',
    headers:{authorization:'Bearer '+apiKey,'content-type':'application/json'},
    body:JSON.stringify({model,temperature:0.1,max_tokens:512,response_format:{type:'json_object'},messages}),
    signal:controller.signal
   });
   if(!response.ok){
    const detail=await response.text();
    const header=key=>response.headers?.get?.(key)??'';
    const meta=['retry-after','x-ratelimit-limit-requests','x-ratelimit-remaining-requests','x-ratelimit-limit-tokens','x-ratelimit-remaining-tokens','x-ratelimit-reset-requests','x-ratelimit-reset-tokens'].map(key=>{const value=header(key);return value?key+'='+value:null;}).filter(Boolean).join(' ');
    let bodyType='';try{const parsed=JSON.parse(detail);bodyType=[parsed?.error?.type,parsed?.error?.code,parsed?.error?.message,parsed?.message].filter(Boolean).join(' ');}catch{}
    const error=new Error(provider+'_http_'+response.status+' '+String(detail+' '+bodyType).replace(/\\s+/g,' ').slice(0,240)+' '+meta);
    const reset=Math.max(parseResetSeconds(header('x-ratelimit-reset-tokens')),parseResetSeconds(header('x-ratelimit-reset-requests')),parseResetSeconds(header('retry-after')));
    activateProviderCooldown(error,reset);throw error;
   }
   upstreamSucceeded=true;
   const payload=await response.json(),content=payload.choices?.[0]?.message?.content;
   if(typeof content!=='string')throw new Error(provider+'_empty_content');
   const data=JSON.parse(content.replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''));
   await settle(payload.usage);
   stats.providerSuccess++;
   return {data,usage:payload.usage??null};
  }catch(error){
   if(reservation){
    if(upstreamSucceeded){try{await settle(null);}catch{}}
    else{try{await budgetStore.release(reservation);reservation=null;}catch{}}
   }
   throw error;
  }finally{clearTimeout(timer);}
 }
 return {
  async generateDeterministicPlans(pairs=[]){
   stats.queryDeterministicPlans+=pairs.length;
   return pairs.map(pair=>{
    const interestA=clean(pair.interestA),interestB=clean(pair.interestB),core=interestA+' '+interestB;
    return{id:String(pair.id),interestA,interestB,bridge:interestA+' × '+interestB,queries:[core,core+' workshop event community project'],mode:'deterministic'};
   });
  },
  async generatePlans(pairs=[],{userId='nexus-worker'}={}){
   const fallback=pair=>({id:String(pair.id),interestA:clean(pair.interestA),interestB:clean(pair.interestB),bridge:'Intersection of two user interests',queries:[clean(pair.interestA)+' '+clean(pair.interestB)],mode:'lexical_fallback'});
   if(!pairs.length)return [];
   if(!apiKey){stats.queryFallback++;stats.queryFallbackReasons.push('missing_api_key');return pairs.map(fallback);}
   try{
    const {data}=await ask([
     {role:'system',content:'You are NEXUS opportunity-bridge generator. For each supplied pair, discover plausible non-obvious relationships across any subject area. Consider mechanisms, shared entities, dependencies, complementary capabilities, unmet needs, causal or temporal links, and signals that may connect distant fields. Do not force results into a predefined set of industries or opportunity types. Do not invent a specific event, offer, person or fact. Return JSON only: {plans:[{id:string,bridge:string,queries:string[]}]}. Preserve the language of each interest pair. Produce at most two concise search queries per pair that express a testable relationship or mechanism, not just the two words concatenated. Keep every supplied id exactly.'},
     {role:'user',content:JSON.stringify({pairs:pairs.map(p=>({id:String(p.id),interestA:p.interestA,interestB:p.interestB,location:p.location??null}))})}
    ],{userId,operation:'bridge_plan'});
    const rows=Array.isArray(data.plans)?data.plans:[];
    const byId=new Map(rows.map(row=>[String(row.id),row]));
    const plans=pairs.map(pair=>{
     const row=byId.get(String(pair.id));
     const queries=[...new Set((Array.isArray(row?.queries)?row.queries:[]).map(clean).filter(q=>q.length>=5&&q.length<=180))].slice(0,2);
     if(!queries.length){stats.queryFallback++;stats.queryFallbackReasons.push('missing_plan:'+String(pair.id));return fallback(pair);}
     return{id:String(pair.id),interestA:clean(pair.interestA),interestB:clean(pair.interestB),bridge:clean(row.bridge).slice(0,300)||'Intersection of two user interests',queries,mode:provider};
    });
    stats.queryProviderSuccess++;if(provider==='groq')stats.queryGroqSuccess++;
    return plans;
   }catch(error){stats.queryFallback++;stats.queryFallbackReasons.push(String(error).slice(0,500));return pairs.map(fallback);}
  },
  async judgeBatch(groups=[],{userId='nexus-worker'}={}){
   const candidates=[],seen=new Set(),queues=groups.map(group=>(group.candidates??[]).map(candidate=>({group,candidate})));
   const maxDepth=Math.max(0,...queues.map(queue=>queue.length));
   // Round-robin keeps early interest pairs from monopolizing the bounded AI evidence budget.
   for(let depth=0;depth<maxDepth&&candidates.length<6;depth++){
    for(const queue of queues){
     if(candidates.length>=6)break;
     const entry=queue[depth];if(!entry)continue;
     const raw=entry.candidate.url??entry.candidate.canonicalUrl??'';
     let key=String(raw);
     try{const url=new URL(raw);url.hash='';url.hostname=url.hostname.toLowerCase().replace(/^www\\./,'');for(const name of [...url.searchParams.keys()])if(/^(utm_|fbclid|gclid|ref$)/i.test(name))url.searchParams.delete(name);url.searchParams.sort();key=url.toString();}catch{}
     if(key&&seen.has(key))continue;if(key)seen.add(key);
     candidates.push({id:String(candidates.length),pairId:String(entry.group.id),interestA:entry.group.interestA,interestB:entry.group.interestB,bridge:entry.group.bridge,location:entry.group.location??null,candidate:entry.candidate});
    }
   }
   const fallback=()=>{
    const inputCount=groups.reduce((count,group)=>count+(group.candidates??[]).length,0);
    const rows=groups.flatMap(group=>lexicalFallback(group.interestA,group.interestB,group.candidates??[],group.location??null).map(candidate=>({...candidate,pairId:String(group.id)})));
    stats.judgeCandidatesFallback+=inputCount;stats.judgeCandidatesEvaluated+=inputCount;stats.judgeCandidatesAccepted+=rows.length;
    return rows;
   };
   if(!apiKey){stats.judgeFallback++;stats.judgeFallbackReasons.push('missing_api_key');return fallback();}
   if(!candidates.length){stats.judgeNoCandidates++;return [];}
   if(isProviderCoolingDown()){stats.judgeFallback++;stats.judgeFallbackReasons.push(provider==='groq'?'groq_cooldown_active':'provider_cooldown_active');return fallback();}
   stats.judgeCandidatesSubmitted+=candidates.length;
   try{
    const compact=candidates.map(item=>({id:item.id,interestA:item.interestA,interestB:item.interestB,bridge:item.bridge,location:item.location,title:clean(item.candidate.title).slice(0,160),snippet:clean(item.candidate.snippet??item.candidate.body).slice(0,220),url:item.candidate.url}));
    const {data}=await ask([
     {role:'system',content:'You are a strict evidence-based relevance judge for NEXUS. For each candidate, decide whether its title/snippet provides direct evidence connecting BOTH interests in that candidate’s pair. When location is supplied, reject physical places, events, tours or services explicitly tied to a different city, region or country. Keep globally applicable digital tools and information eligible. Do not assume a remote local listing is useful just because it matches the interests. Verify the exact meaning of each interest, not just a nearby topic. Explicit opposites are different concepts: sunrise is not sunset, buying is not selling, free is not paid, growth is not decline, north is not south. Reject a candidate when it only describes the opposite of an interest, even if the other interest matches. A merely imaginable connection, a single-interest match, incidental word overlap, generic directory, address result, unrelated listing, SEO bait or vague page is irrelevant. Never infer details absent from the source. Return JSON only: {results:[{id:string,relevant:boolean,score:number,reason:string}]}. Use score 0..1 and a short source-grounded reason. Keep ids exactly.'},
     {role:'user',content:JSON.stringify({candidates:compact})}
    ],{userId,operation:'bridge_judge'});
    const allowed=new Set(candidates.map(item=>item.id)),rows=Array.isArray(data.results)?data.results:[];
    stats.judgeProviderSuccess++;if(provider==='groq')stats.judgeGroqSuccess++;
    const accepted=rows.filter(row=>{if(!allowed.has(String(row.id))||row.relevant!==true||clamp(row.score)<0.72||clean(row.reason).length<10)return false;const item=candidates[Number(row.id)],text=[item.candidate.title,item.candidate.snippet,item.candidate.body].filter(Boolean).join(' ');return !hasSemanticConflict(item.interestA,text)&&!hasSemanticConflict(item.interestB,text)&&!isLocalOfferLocationMismatch(item.location,item.candidate);})
     .map(row=>{const item=candidates[Number(row.id)];return{...item.candidate,pairId:item.pairId,bridge:item.bridge,bridgeScore:clamp(row.score),bridgeMode:provider,bridgeReason:clean(row.reason).slice(0,400)};});
    stats.judgeCandidatesEvaluated+=candidates.length;stats.judgeCandidatesAccepted+=accepted.length;
    return accepted;
   }catch(error){stats.judgeFallback++;stats.judgeFallbackReasons.push(String(error).slice(0,500));return fallback();}
  },
  async generateQueries({interestA,interestB,location=null}){
   const fallback={queries:[clean(interestA)+' '+clean(interestB)],bridge:'Intersection of two user interests',mode:'lexical_fallback'};
   if(!apiKey){stats.queryFallback++;stats.queryFallbackReasons.push('missing_api_key');return fallback;}
   try{
    const data=await ask([
     {role:'system',content:'You are NEXUS opportunity-bridge generator. Find plausible concrete real-world intersections between two interests: activities, events, communities, projects, learning, earning, tools or useful resources. Do not invent a specific event, offer, person or fact. Return JSON only: {bridge:string,queries:string[]}. Produce at most two concise search queries that express a meaningful bridge, not just the two words concatenated. Preserve the language of the interests. If location is supplied, include it only where relevant.'},
     {role:'user',content:JSON.stringify({interestA,interestB,location})}
    ]);
    const queries=[...new Set((Array.isArray(data.queries)?data.queries:[]).map(clean).filter(q=>q.length>=5&&q.length<=180))].slice(0,2);
    if(queries.length){stats.queryGroqSuccess++;return{queries,bridge:clean(data.bridge).slice(0,300)||fallback.bridge,mode:provider};}
    stats.queryFallback++;stats.queryFallbackReasons.push('empty_query_plan');return fallback;
   }catch(error){stats.queryFallback++;stats.queryFallbackReasons.push(String(error).slice(0,180));return fallback;}
  },
  async judge({interestA,interestB,candidates=[],userId='nexus-worker'}){
   const compact=candidates.slice(0,20).map((c,i)=>({id:String(i),title:clean(c.title).slice(0,240),snippet:clean(c.snippet??c.body).slice(0,700),url:c.url}));
   if(!apiKey){stats.judgeFallback++;stats.judgeFallbackReasons.push('missing_api_key');return lexicalFallback(interestA,interestB,candidates);}
   if(!compact.length){stats.judgeNoCandidates++;return [];}
   try{
    const {data}=await ask([
     {role:'system',content:'You are a strict evidence-based relevance judge for NEXUS. A candidate is relevant only when its title/snippet provides direct evidence connecting BOTH user interests. Verify the exact meaning of each interest, not just a nearby topic. Explicit opposites are different concepts: sunrise is not sunset, buying is not selling, free is not paid, growth is not decline, north is not south. Reject a candidate when it only describes the opposite of an interest, even if the other interest matches. A merely imaginable connection, a single-interest match, incidental word overlap, generic directory, address result, unrelated listing, SEO bait or vague page is irrelevant. Never infer details absent from the source. Return JSON only: {results:[{id:string,relevant:boolean,score:number,reason:string}]}. Use score 0..1 and a short source-grounded reason.'},
     {role:'user',content:JSON.stringify({interestA,interestB,candidates:compact})}
    ],{userId,operation:'bridge_judge_single'});
    const allowed=new Set(compact.map(c=>c.id)),rows=Array.isArray(data.results)?data.results:[];
    stats.judgeProviderSuccess++;if(provider==='groq')stats.judgeGroqSuccess++;
    return rows.filter(x=>{if(!allowed.has(String(x.id))||x.relevant!==true||clamp(x.score)<0.72||clean(x.reason).length<10)return false;const candidate=candidates[Number(x.id)],text=[candidate.title,candidate.snippet,candidate.body].filter(Boolean).join(' ');return !hasSemanticConflict(interestA,text)&&!hasSemanticConflict(interestB,text);})
     .map(x=>({...candidates[Number(x.id)],bridgeScore:clamp(x.score),bridgeMode:provider,bridgeReason:clean(x.reason).slice(0,400)}));
   }catch(error){stats.judgeFallback++;stats.judgeFallbackReasons.push(String(error).slice(0,180));return lexicalFallback(interestA,interestB,candidates);}
  },
  getStats(){return {...stats};}
 };
}
export {lexicalFallback};
