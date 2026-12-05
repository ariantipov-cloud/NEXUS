const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const readJson=async r=>{try{return await r.json()}catch{return null}};
const bounded=(v,d,min,max)=>Number.isInteger(Number(v))?Math.max(min,Math.min(max,Number(v))):d;
const safeId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(s);
export function createApiV1Handler({authenticate,discovery,sources,searchRuntime=null,rateLimit=async()=>true}){
 if(typeof authenticate!=='function'||!discovery||!sources)throw new TypeError('authenticate, discovery and sources are required');
 return async request=>{
  const url=new URL(request.url);if(!url.pathname.startsWith('/api/v1/'))return json(404,{error:'not_found'});
  let user;try{user=await authenticate(request)}catch{return json(401,{error:'unauthorized'})}if(!user||typeof user.id!=='string'||!user.id)return json(401,{error:'unauthorized'});
  const uid=user.id;try{if(!(await rateLimit(uid,request.method,url.pathname)))return json(429,{error:'rate_limited'});}catch{return json(503,{error:'temporarily_unavailable'});}
  try{const p=url.pathname,m=request.method;
   if(p==='/api/v1/me/context'&&m==='GET')return json(200,await discovery.getContext(uid));
   if(p==='/api/v1/me/profile'&&m==='PUT'){const b=await readJson(request);if(!b||typeof b!=='object'||Array.isArray(b))return json(400,{error:'invalid_json'});if('userId'in b||'user_id'in b)return json(400,{error:'identity_fields_forbidden'});return json(200,await discovery.saveProfile(uid,b));}
   if(p==='/api/v1/me/intentions'&&m==='POST'){const b=await readJson(request);if(!b||typeof b!=='object'||Array.isArray(b))return json(400,{error:'invalid_json'});if('userId'in b||'user_id'in b)return json(400,{error:'identity_fields_forbidden'});return json(201,await discovery.addIntention(uid,b));}
   const intent=p.match(/^\/api\/v1\/me\/intentions\/([^/]+)$/);if(intent&&m==='PATCH'){const id=decodeURIComponent(intent[1]),b=await readJson(request);if(!safeId(id)||!b||!['active','paused','completed','archived'].includes(b.status))return json(400,{error:'invalid_intention_update'});return json(200,await discovery.updateIntentionStatus(uid,id,b.status));}
   if(p==='/api/v1/discover'&&m==='GET')return json(200,await discovery.discover(uid,{limit:bounded(url.searchParams.get('limit'),20,1,50)}));
   if(p==='/api/v1/search'&&m==='POST'){if(!searchRuntime?.discover)return json(503,{error:'search_runtime_unavailable'});const b=await readJson(request);if(!b||typeof b!=='object'||Array.isArray(b)||typeof b.query!=='string'||b.query.trim().length<2||b.query.length>500)return json(400,{error:'invalid_search_request'});if('userId'in b||'user_id'in b)return json(400,{error:'identity_fields_forbidden'});const profile=await discovery.getContext(uid);return json(200,await searchRuntime.discover({query:b.query.trim(),profile,limit:bounded(b.limit,10,1,20),userId:uid}));}
   const feedback=p.match(/^\/api\/v1\/discover\/([^/]+)\/feedback$/);if(feedback&&m==='POST'){const id=decodeURIComponent(feedback[1]),b=await readJson(request);if(!safeId(id)||!b||typeof b!=='object'||Array.isArray(b))return json(400,{error:'invalid_feedback'});if('userId'in b||'user_id'in b)return json(400,{error:'identity_fields_forbidden'});return json(201,await discovery.recordFeedback(uid,{...b,candidateId:id}));}
   if(p==='/api/v1/sources'&&m==='GET')return json(200,{items:await sources.listPublicStatus()});if(p==='/api/v1/health'&&m==='GET')return json(200,{status:'ok'});return json(404,{error:'not_found'});
  }catch(e){if(e?.message==='Intention not found'||e?.message==='Candidate not found for this user')return json(404,{error:'not_found'});if(e instanceof TypeError)return json(400,{error:'invalid_request'});return json(500,{error:'internal_error'});}
 };
}