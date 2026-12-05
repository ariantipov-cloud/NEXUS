import { createPostgresRepositories } from './postgres-repositories.mjs';
import { createDiscoveryService } from './discovery-service.mjs';
import { createApiV1Handler } from './api-v1-handler.mjs';
import { createProviderAdminHandler } from './provider-admin-handler.mjs';
export function createNexusServer({db,authenticate,rateLimit,sources,providerControlPlane=null,authenticateAdmin=null,logger=null}){
 if(!db||typeof db.query!=='function')throw new TypeError('A PostgreSQL Pool/Client is required');
 if(typeof authenticate!=='function')throw new TypeError('A real session/token verifier is required');
 if(typeof rateLimit!=='function')throw new TypeError('A production rate limiter is required');
 if(!sources||typeof sources.listPublicStatus!=='function')throw new TypeError('A source-status provider is required');
 const repositories=createPostgresRepositories(db),discovery=createDiscoveryService(repositories),api=createApiV1Handler({authenticate,discovery,sources,rateLimit});
 const providerAdmin=providerControlPlane?createProviderAdminHandler({controlPlane:providerControlPlane,authenticateAdmin,logger}):null;
 return{repositories,discovery,async handle(request){try{const adminResponse=providerAdmin?await providerAdmin(request):null;if(adminResponse)return adminResponse;return await api(request);}catch(error){logger?.error?.('NEXUS request failed',{name:error?.name??'Error'});return new Response(JSON.stringify({error:'internal_error'}),{status:500,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});}}};
}
export async function assertNexusSchema(db){
 if(!db||typeof db.query!=='function')throw new TypeError('A PostgreSQL Pool/Client is required');
 const required=['nexus_user_profiles','nexus_intentions','nexus_observations','nexus_candidate_matches','nexus_feedback'];
 const result=await db.query('SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ANY($1::text[])',[required]);
 const present=new Set(result.rows.map(row=>row.table_name)),missing=required.filter(name=>!present.has(name));
 if(missing.length){const error=new Error(`NEXUS schema is incomplete: ${missing.join(', ')}`);error.code='NEXUS_SCHEMA_NOT_READY';error.missingTables=missing;throw error;}
 return{ready:true,tables:required};
}
export async function createNexusProductionServer({db,env=process.env,sources,providerControlPlane=null,authenticateAdmin=null,logger=null,rateLimitOptions={}}){
 const{createPostgresRateLimiter}=await import('./postgres-rate-limiter.mjs');const authMode=env.NEXUS_AUTH_MODE??'hs256';let authenticate;
 if(authMode==='jwks'){const{createJwksAuthenticator}=await import('./auth-jwks.mjs');authenticate=createJwksAuthenticator({jwksUrl:env.NEXUS_AUTH_JWKS_URL,issuer:env.NEXUS_AUTH_ISSUER,audience:env.NEXUS_AUTH_AUDIENCE});}
 else if(authMode==='hs256'){const{createHs256Authenticator}=await import('./auth-hs256.mjs');authenticate=createHs256Authenticator({secret:env.NEXUS_AUTH_SECRET,issuer:env.NEXUS_AUTH_ISSUER,audience:env.NEXUS_AUTH_AUDIENCE});}
 else throw new TypeError('NEXUS_AUTH_MODE must be hs256 or jwks');
 const rateLimit=createPostgresRateLimiter(db,rateLimitOptions);await assertNexusSchema(db);
 const limiterSchema=await db.query("SELECT to_regclass('nexus_rate_limits') AS table_name");
 if(!limiterSchema.rows[0]?.table_name){const error=new Error('NEXUS rate-limit schema is not ready; apply migration 003');error.code='NEXUS_RATE_LIMIT_SCHEMA_NOT_READY';throw error;}
 return createNexusServer({db,authenticate,rateLimit,sources,providerControlPlane,authenticateAdmin,logger});
}
