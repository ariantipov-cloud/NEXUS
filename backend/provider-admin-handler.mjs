const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
/** Admin-only HTTP surface for provider setup. It never accepts or returns API keys. */
export function createProviderAdminHandler({controlPlane,searchRuntime=null,authenticateAdmin,logger=null}={}){
 if(!controlPlane)throw new TypeError('Provider control plane is required');if(typeof authenticateAdmin!=='function')throw new TypeError('Admin authenticator is required');
 return async function handle(request){
  const url=new URL(request.url);if(!url.pathname.startsWith('/api/admin/providers'))return null;
  if(!['GET','POST','PATCH'].includes(request.method))return json({error:'method_not_allowed'},405);
  let actor;try{actor=await authenticateAdmin(request);}catch{return json({error:'unauthorized'},401);}if(!actor)return json({error:'unauthorized'},401);
  try{
   if(url.pathname==='/api/admin/providers'&&request.method==='GET')return json(await controlPlane.list());\n   if(url.pathname==='/api/admin/providers/compare'&&request.method==='POST'){if(!searchRuntime?.compare)return json({error:'comparison_unavailable'},503);const body=await request.json();if(!body||typeof body.query!=='string'||body.query.trim().length<2||body.query.length>500)return json({error:'invalid_search_request'},400);return json(await searchRuntime.compare({query:body.query.trim(),profile:body.profile??{},limit:Math.min(20,Math.max(1,Number(body.limit)||10)),userId:actor.id}));}
   if(url.pathname==='/api/admin/providers/mode'&&request.method==='PATCH')return json(await controlPlane.setMode((await request.json()).mode));
   const match=url.pathname.match(/^\/api\/admin\/providers\/([a-z_]+)(?:\/(test))?$/);if(!match)return json({error:'not_found'},404);
   const [,id,testRoute]=match;if(testRoute&&request.method==='POST')return json(await controlPlane.test(id));
   if(!testRoute&&request.method==='PATCH')return json(await controlPlane.activate(id,(await request.json()).enabled));
   return json({error:'method_not_allowed'},405);
  }catch(error){const message=String(error?.message??'');if(message==='unknown_provider')return json({error:'unknown_provider'},404);if(message==='provider_not_ready')return json({error:'provider_not_ready'},409);if(message.includes('mode must be')||message.includes('enabled must be'))return json({error:'invalid_request'},400);logger?.warn?.('NEXUS provider admin operation failed',{name:error?.name??'Error'});return json({error:'provider_operation_failed'},502);}
 };
}
