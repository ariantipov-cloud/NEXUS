/** PostgreSQL-backed provider flags and operational metrics. Secrets are never stored here. */
export function createPostgresProviderConfigStore(db){
 if(!db||typeof db.query!=='function')throw new TypeError('PostgreSQL client is required');
 return{
  async get(){const result=await db.query('SELECT config FROM nexus_provider_config WHERE singleton_id = TRUE');return result.rows[0]?.config??{mode:'free',providers:{}};},
  async set(config){
   const safe={mode:config.mode==='hybrid'?'hybrid':'free',providers:{}};
   for(const[id,state]of Object.entries(config.providers??{})){if(!/^[a-z_]{2,40}$/.test(id))continue;safe.providers[id]={enabled:state.enabled===true,lastTestAt:typeof state.lastTestAt==='string'?state.lastTestAt:null,lastTestStatus:['ok','failed','not_tested'].includes(state.lastTestStatus)?state.lastTestStatus:'not_tested',lastLatencyMs:Number.isFinite(state.lastLatencyMs)?Math.max(0,Math.min(600000,state.lastLatencyMs)):null,lastError:typeof state.lastError==='string'?state.lastError.slice(0,240):null};}
   await db.query('INSERT INTO nexus_provider_config(singleton_id,config,updated_at) VALUES(TRUE,$1::jsonb,now()) ON CONFLICT(singleton_id) DO UPDATE SET config=EXCLUDED.config,updated_at=now()',[JSON.stringify(safe)]);return safe;
  }
 };
}
export function createPostgresProviderMetricsStore(db){
 if(!db||typeof db.query!=='function')throw new TypeError('PostgreSQL client is required');
 return{async record(event){
  const usage=event.usage??{},boundedInteger=value=>Number.isSafeInteger(Number(value))?Math.max(0,Math.min(Number.MAX_SAFE_INTEGER,Number(value))):null;
  const error=event.errorCode??event.error??null;
  await db.query('INSERT INTO nexus_provider_metrics(provider_id,operation,status,latency_ms,error_code,input_tokens,output_tokens,estimated_cost_micro_usd,actual_cost_micro_usd,actual_cost_confirmed,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())',[
   String(event.provider).slice(0,64),String(event.operation).slice(0,64),String(event.status).slice(0,24),Math.max(0,Math.min(600000,Number(event.latencyMs)||0)),error?String(error).slice(0,240):null,
   boundedInteger(usage.prompt_tokens??usage.input_tokens),boundedInteger(usage.completion_tokens??usage.output_tokens),boundedInteger(event.estimatedCostMicroUsd),boundedInteger(event.actualCostMicroUsd),event.actualCostConfirmed===true
  ]);
 }};
}
