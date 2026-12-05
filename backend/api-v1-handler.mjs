/** Framework-neutral authenticated /api/v1 handler. Auth and persistence are injected. */
const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const readJson=async req=>{try{return await req.json()}catch{return null}};
const boundedInt=(v,def,min,max)=>Number.isInteger(Number(v))?Math.max(min,Math.min(max,Number(v))):def;
const safeId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(s);
export function createApiV1Handler({authenticate,discovery,sources,rateLimit=async()=>true}){
 if(typeof authenticate!=='function'||!discovery||!sources)throw new TypeError('authenticate, discovery and sources are required');
 return async function handle(request){
  const url=new URL(request.url); if(!url.pathname.startsWith('/api/v1/'))return json(404,{error:'not_found'});
  let user; try{user=await authenticate(request)}catch{return json(401,{error:'unauthorized'})}
  if(!user||typeof user.id!=='string'||!user.id)return json(401,{error:'unauthorized'});
  const userId=user.id;
  try{if(!(await rateLimit(userId,request.method,url.pathname)))return json(429,{error:'rate_limited'});}catch{return json(503,{error:'temporarily_unavailable'});}
  try{
   const p=url.pathname, method=request.method;
   if(p==='/api/v1/me/context'&&method==='GET')return json(200,await discovery.getContext(userId));
   if(p==='/api/v1/me/profile'&&method==='PUT'){
    const body=await readJson(request); if(!body||typeof body!=='object'||Array.isArray(body))return json(400,{error:'invalid_json'});
    if('userId'in body||'user_id'in body)return json(400,{error:'identity_fields_forbidden'});
    return json(200,await discovery.saveProfile(userId,body));
   }
   if(p==='/api/v1/me/intentions'&&method==='POST'){
    const body=await readJson(request);if(!body||typeof body!=='object'||Array.isArray(body))return json(400,{error:'invalid_json'});
    if('userId'in body||'user_id'in body)return json(400,{error:'identity_fields_forbidden'});
    return json(201,await discovery.addIntention(userId,body));
   }
   const intention=p.match(/^\/api\/v1\/me\/intentions\/([^/]+)$/);
   if(intention&&method==='PATCH'){
    const id=decodeURIComponent(intention[1]),body=await readJson(request);
    if(!safeId(id)||!body||!['active','paused','completed','archived'].includes(body.status))return json(400,{error:'invalid_intention_update'});
    return json(200,await discovery.updateIntentionStatus(userId,id,body.status));
   }
   if(p==='/api/v1/discover'&&method==='GET')return json(200,await discovery.discover(userId,{limit:boundedInt(url.searchParams.get('limit'),20,1,50)}));
   const feedback=p.match(/^\/api\/v1\/discover\/([^/]+)\/feedback$/);
   if(feedback&&method==='POST'){
    const id=decodeURIComponent(feedback[1]),body=await readJson(request);
    if(!safeId(id)||!body||typeof body!=='object'||Array.isArray(body))return json(400,{error:'invalid_feedback'});
    if('userId'in body||'user_id'in body)return json(400,{error:'identity_fields_forbidden'});
    return json(201,await discovery.recordFeedback(userId,{...body,candidateId:id}));
   }
   if(p==='/api/v1/sources'&&method==='GET')return json(200,{items:await sources.listPublicStatus()});
   if(p==='/api/v1/health'&&method==='GET')return json(200,{status:'ok'});
   return json(404,{error:'not_found'});
  }catch(error){
   if(error?.message==='Intention not found'||error?.message==='Candidate not found for this user')return json(404,{error:'not_found'});
   if(error instanceof TypeError)return json(400,{error:'invalid_request'});
   return json(500,{error:'internal_error'});
  }
 };
}
