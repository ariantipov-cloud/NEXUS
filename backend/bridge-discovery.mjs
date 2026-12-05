const clamp=(n,min=0,max=1)=>Math.max(min,Math.min(max,Number(n)||0));
const clean=s=>String(s??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const tokens=s=>new Set((String(s??'').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[]));
function lexicalFallback(a,b,candidates){
 const left=tokens(a),right=tokens(b);
 return candidates.filter(c=>{
  const text=tokens([c.title,c.snippet,c.body].filter(Boolean).join(' '));
  const covers=terms=>terms.size>0&&[...terms].every(t=>text.has(t));
  return covers(left)&&covers(right);
 }).map(c=>({...c,bridgeScore:0.55,bridgeMode:'lexical_fallback',bridgeReason:'Lexical fallback: source contains all meaningful terms from both interests'}));
}
export function createBridgeDiscovery({apiKey='',model='openai/gpt-oss-20b',fetchImpl=fetch,timeoutMs=12000}={}){
 const stats={queryGroqSuccess:0,queryFallback:0,queryDeterministicPlans:0,judgeGroqSuccess:0,judgeFallback:0,judgeNoCandidates:0,queryFallbackReasons:[],judgeFallbackReasons:[]};
 async function ask(messages){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl('https://api.groq.com/openai/v1/chat/completions',{
    method:'POST',
    headers:{authorization:'Bearer '+apiKey,'content-type':'application/json'},
    body:JSON.stringify({model,temperature:0.1,max_tokens:600,response_format:{type:'json_object'},messages}),
    signal:controller.signal
   });
   if(!response.ok){const detail=await response.text();const meta=['retry-after','x-ratelimit-limit-requests','x-ratelimit-remaining-requests','x-ratelimit-limit-tokens','x-ratelimit-remaining-tokens','x-ratelimit-reset-requests','x-ratelimit-reset-tokens'].map(key=>{const value=response.headers?.get?.(key);return value?key+'='+value:null;}).filter(Boolean).join(' ');throw new Error('groq_http_'+response.status+' '+detail.replace(/\\s+/g,' ').slice(0,240)+' '+meta);}
   const data=await response.json(),content=data.choices?.[0]?.message?.content;
   if(typeof content!=='string')throw new Error('groq_empty_content');
   return JSON.parse(content.replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''));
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
  async generatePlans(pairs=[]){
   const fallback=pair=>({id:String(pair.id),interestA:clean(pair.interestA),interestB:clean(pair.interestB),bridge:'Intersection of two user interests',queries:[clean(pair.interestA)+' '+clean(pair.interestB)],mode:'lexical_fallback'});
   if(!pairs.length)return [];
   if(!apiKey){stats.queryFallback++;stats.queryFallbackReasons.push('missing_api_key');return pairs.map(fallback);}
   try{
    const data=await ask([
     {role:'system',content:'You are NEXUS opportunity-bridge generator. For each supplied pair, find a plausible concrete real-world intersection: activities, events, communities, projects, learning, earning, tools or useful resources. Do not invent a specific event, offer, person or fact. Return JSON only: {plans:[{id:string,bridge:string,queries:string[]}]}. Preserve the language of each interest pair. Produce at most two concise search queries per pair that express a meaningful bridge, not just the two words concatenated. Keep every supplied id exactly.'},
     {role:'user',content:JSON.stringify({pairs:pairs.map(p=>({id:String(p.id),interestA:p.interestA,interestB:p.interestB,location:p.location??null}))})}
    ]);
    const rows=Array.isArray(data.plans)?data.plans:[];
    const byId=new Map(rows.map(row=>[String(row.id),row]));
    const plans=pairs.map(pair=>{
     const row=byId.get(String(pair.id));
     const queries=[...new Set((Array.isArray(row?.queries)?row.queries:[]).map(clean).filter(q=>q.length>=5&&q.length<=180))].slice(0,2);
     if(!queries.length){stats.queryFallback++;stats.queryFallbackReasons.push('missing_plan:'+String(pair.id));return fallback(pair);}
     return{id:String(pair.id),interestA:clean(pair.interestA),interestB:clean(pair.interestB),bridge:clean(row.bridge).slice(0,300)||'Intersection of two user interests',queries,mode:'groq'};
    });
    stats.queryGroqSuccess++;
    return plans;
   }catch(error){stats.queryFallback++;stats.queryFallbackReasons.push(String(error).slice(0,180));return pairs.map(fallback);}
  },
  async judgeBatch(groups=[]){
   const candidates=[];
   for(const group of groups){
    for(const candidate of (group.candidates??[])){
     if(candidates.length>=24)break;
     candidates.push({id:String(candidates.length),pairId:String(group.id),interestA:group.interestA,interestB:group.interestB,bridge:group.bridge,candidate});
    }
    if(candidates.length>=24)break;
   }
   const fallback=()=>groups.flatMap(group=>lexicalFallback(group.interestA,group.interestB,group.candidates??[]).map(candidate=>({...candidate,pairId:String(group.id)})));
   if(!apiKey){stats.judgeFallback++;stats.judgeFallbackReasons.push('missing_api_key');return fallback();}
   if(!candidates.length){stats.judgeNoCandidates++;return [];}
   try{
    const compact=candidates.map(item=>({id:item.id,interestA:item.interestA,interestB:item.interestB,bridge:item.bridge,title:clean(item.candidate.title).slice(0,220),snippet:clean(item.candidate.snippet??item.candidate.body).slice(0,420),url:item.candidate.url}));
    const data=await ask([
     {role:'system',content:'You are a strict evidence-based relevance judge for NEXUS. For each candidate, decide whether its title/snippet provides direct evidence connecting BOTH interests in that candidate’s pair. A merely imaginable connection, a single-interest match, incidental word overlap, generic directory, address result, unrelated listing, SEO bait or vague page is irrelevant. Never infer details absent from the source. Return JSON only: {results:[{id:string,relevant:boolean,score:number,reason:string}]}. Use score 0..1 and a short source-grounded reason. Keep ids exactly.'},
     {role:'user',content:JSON.stringify({candidates:compact})}
    ]);
    const allowed=new Set(candidates.map(item=>item.id)),rows=Array.isArray(data.results)?data.results:[];
    stats.judgeGroqSuccess++;
    return rows.filter(row=>allowed.has(String(row.id))&&row.relevant===true&&clamp(row.score)>=0.72&&clean(row.reason).length>=10)
     .map(row=>{const item=candidates[Number(row.id)];return{...item.candidate,pairId:item.pairId,bridge:item.bridge,bridgeScore:clamp(row.score),bridgeMode:'groq',bridgeReason:clean(row.reason).slice(0,400)};});
   }catch(error){stats.judgeFallback++;stats.judgeFallbackReasons.push(String(error).slice(0,180));return fallback();}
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
    if(queries.length){stats.queryGroqSuccess++;return{queries,bridge:clean(data.bridge).slice(0,300)||fallback.bridge,mode:'groq'};}
    stats.queryFallback++;stats.queryFallbackReasons.push('empty_query_plan');return fallback;
   }catch(error){stats.queryFallback++;stats.queryFallbackReasons.push(String(error).slice(0,180));return fallback;}
  },
  async judge({interestA,interestB,candidates=[]}){
   const compact=candidates.slice(0,20).map((c,i)=>({id:String(i),title:clean(c.title).slice(0,240),snippet:clean(c.snippet??c.body).slice(0,700),url:c.url}));
   if(!apiKey){stats.judgeFallback++;stats.judgeFallbackReasons.push('missing_api_key');return lexicalFallback(interestA,interestB,candidates);}
   if(!compact.length){stats.judgeNoCandidates++;return [];}
   try{
    const data=await ask([
     {role:'system',content:'You are a strict evidence-based relevance judge for NEXUS. A candidate is relevant only when its title/snippet provides direct evidence connecting BOTH user interests. A merely imaginable connection, a single-interest match, incidental word overlap, generic directory, address result, unrelated listing, SEO bait or vague page is irrelevant. Never infer details absent from the source. Return JSON only: {results:[{id:string,relevant:boolean,score:number,reason:string}]}. Use score 0..1 and a short source-grounded reason.'},
     {role:'user',content:JSON.stringify({interestA,interestB,candidates:compact})}
    ]);
    const allowed=new Set(compact.map(c=>c.id)),rows=Array.isArray(data.results)?data.results:[];
    stats.judgeGroqSuccess++;
    return rows.filter(x=>allowed.has(String(x.id))&&x.relevant===true&&clamp(x.score)>=0.72&&clean(x.reason).length>=10)
     .map(x=>({...candidates[Number(x.id)],bridgeScore:clamp(x.score),bridgeMode:'groq',bridgeReason:clean(x.reason).slice(0,400)}));
   }catch(error){stats.judgeFallback++;stats.judgeFallbackReasons.push(String(error).slice(0,180));return lexicalFallback(interestA,interestB,candidates);}
  },
  getStats(){return {...stats};}
 };
}
export {lexicalFallback};
