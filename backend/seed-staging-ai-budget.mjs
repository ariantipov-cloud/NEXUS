import pg from 'pg';
import {postgresPoolOptions} from './postgres-ssl.mjs';

const env=process.env;
const day='2026-12-09';
const startedAt='2026-12-08T22:22:39.896Z';
const expectedCampaign=126073;
const expectedProviderSpend={grok:65138,openai:60935};
const expectedDaySpend=102578;

if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.RAILWAY_SERVICE_NAME!=='nexus-staging-api')throw Error('Staging API only');
if(!env.DATABASE_URL)throw Error('Staging database unavailable');
const databaseHost=new URL(env.DATABASE_URL).hostname.toLowerCase();
if(!databaseHost.endsWith('.railway.internal'))throw Error('Private staging database required');
if(new Date().toISOString().slice(0,10)!==day||Date.now()<Date.parse(startedAt)||Date.now()-Date.parse(startedAt)>=7*24*60*60*1000)throw Error('Verified campaign window expired');

const pool=new pg.Pool({...postgresPoolOptions(env,env.DATABASE_URL),max:1,connectionTimeoutMillis:10000});
let client,phase='connect';
try{
 client=await pool.connect();
 await client.query('BEGIN');
 phase='active reservations';
 const active=await client.query('SELECT COUNT(*)::int AS count FROM nexus_provider_budget_reservations WHERE state=$1',['reserved']);
 if(active.rows[0].count!==0)throw Error('Active reservations exist');
 phase='campaign ledger';
 await client.query('INSERT INTO nexus_ai_budget_campaign(singleton_id,started_at,spent_units,reserved_units) VALUES(TRUE,$1::timestamptz,$2,0) ON CONFLICT(singleton_id) DO NOTHING',[startedAt,expectedCampaign]);
 const campaign=await client.query('SELECT started_at,spent_units::text,reserved_units::text FROM nexus_ai_budget_campaign WHERE singleton_id=TRUE FOR UPDATE');
 const campaignRow=campaign.rows[0];
 if(!campaignRow||new Date(campaignRow.started_at).getTime()!==Date.parse(startedAt)||campaignRow.spent_units!==String(expectedCampaign)||campaignRow.reserved_units!=='0')throw Error('Campaign differs from verified ledger');
 phase='provider week ledger';
 for(const [provider,spent] of Object.entries(expectedProviderSpend)){
  await client.query('INSERT INTO nexus_ai_provider_budget_usage(provider,week_index,spent_units,reserved_units) VALUES($1,0,$2,0) ON CONFLICT(provider,week_index) DO NOTHING',[provider,spent]);
  const usage=await client.query('SELECT spent_units::text,reserved_units::text FROM nexus_ai_provider_budget_usage WHERE provider=$1 AND week_index=0 FOR UPDATE',[provider]);
  if(usage.rows[0]?.spent_units!==String(spent)||usage.rows[0]?.reserved_units!=='0')throw Error('Provider week differs from verified ledger');
 }
 phase='global UTC day ledger';
 await client.query('INSERT INTO nexus_ai_global_daily_budget_usage(day_start,spent_units,reserved_units) VALUES($1::date,$2,0) ON CONFLICT(day_start) DO NOTHING',[day,expectedDaySpend]);
 const globalDay=await client.query('SELECT spent_units::text,reserved_units::text FROM nexus_ai_global_daily_budget_usage WHERE day_start=$1::date FOR UPDATE',[day]);
 if(globalDay.rows[0]?.spent_units!==String(expectedDaySpend)||globalDay.rows[0]?.reserved_units!=='0')throw Error('Global UTC day differs from verified ledger');
 await client.query('COMMIT');
 console.log('NEXUS staging budget baseline verified');
}catch(error){
 if(client)await client.query('ROLLBACK').catch(()=>{});
 const code=String(error?.code??'guard').replace(/[^a-z0-9_.-]/gi,'').slice(0,40);
 console.error(`NEXUS staging budget baseline rejected at ${phase} (${code})`);
 process.exitCode=1;
}finally{
 client?.release();
 await pool.end();
}
