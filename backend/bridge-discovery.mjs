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
 const stats={queryGroqSuccess:0,queryFallback:0,judgeGroqSuccess:0,judgeFallback:0,judgeNoCandidates:0,queryFallbackReasons:[],judgeFallbackReasons:[]};
 async function ask(messages){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl('https://api.groq.com/openai/v1/chat/completions',{
    method:'POST',
    headers:{authorization:'Bearer '+apiKey,'content-type':'application/json'},
    body:JSON.stringify({model,temperature:0.1,response_format:{type:'json_object'},messages}),
    signal:controller.signal
   });
   if(!response.ok)throw new Error('groq_http_'+response.status);
   const data=await response.json(),content=data.choices?.[0]?.message?.content;
   if(typeof content!=='string')throw new Error('groq_empty_content');
   return JSON.parse(content.replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''));
  }finally{clearTimeout(timer);}
 }
 return {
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
