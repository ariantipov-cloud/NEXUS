import {randomUUID} from 'node:crypto';

const DAY_MS=24*60*60*1000;
const WEEK_MS=7*DAY_MS;
export const AI_PROVIDER_WEEKLY_LIMIT_MICRO_USD=5_000_000;
export const AI_CAMPAIGN_LIMIT_MICRO_USD=35_000_000;
export const AI_GLOBAL_DAILY_BUDGET_LIMIT_MICRO_USD=1_000_000;
export const AI_GLOBAL_MONTHLY_BUDGET_LIMIT_MICRO_USD=30_000_000;
export const AI_PROVIDER_CAMPAIGN_WEEKS=Object.freeze({openai:3,grok:4});

const dates=t=>{const d=new Date(t),day=d.toISOString().slice(0,10);return{day,month:day.slice(0,7)+'-01'};};
const positive=n=>{if(!Number.isSafeInteger(n)||n<=0)throw TypeError('Budget units must be a positive safe integer');return n;};
export function normalizeAiBudgetProvider(value){
 const provider=String(value??'').trim().toLowerCase();
 if(provider==='openai')return'openai';
 if(provider==='grok'||provider==='xai')return'grok';
 return null;
}

/** Integer micro-USD ledger. Reservations share global UTC daily/monthly, campaign, provider and tenant caps. */
export function createPostgresProviderBudgetStore(db,{dailyLimitUnits,globalDailyLimitUnits=dailyLimitUnits,monthlyLimitUnits,clock=()=>Date.now()}={}){
 if(typeof db?.connect!=='function')throw TypeError('PostgreSQL pool with connect() is required');
 positive(dailyLimitUnits);const globalDailyCap=Math.min(positive(globalDailyLimitUnits),AI_GLOBAL_DAILY_BUDGET_LIMIT_MICRO_USD);positive(monthlyLimitUnits);
 const tx=async fn=>{const c=await db.connect();try{await c.query('BEGIN');const value=await fn(c);await c.query('COMMIT');return value;}catch(error){try{await c.query('ROLLBACK');}catch{}throw error;}finally{c.release();}};
 const exhausted=()=>Object.assign(Error('provider_budget_exhausted'),{code:'BUDGET_EXHAUSTED'});

 return{
  async reserve({userId,operation,estimatedUnits,provider:rawProvider}={}){
   if(typeof userId!=='string'||!userId.trim())throw TypeError('Authenticated userId is required');
   const amount=positive(estimatedUnits),now=clock(),{day,month}=dates(now),id=randomUUID();
   const provider=rawProvider===undefined||rawProvider===null?null:normalizeAiBudgetProvider(rawProvider);
   if(rawProvider!==undefined&&rawProvider!==null&&!provider)return null;
   let providerWeekIndex=null;
   try{return await tx(async c=>{
    if(provider){
     // Lock one campaign row so simultaneous OpenAI and Grok reservations share the $35 cap.
     await c.query(`INSERT INTO nexus_ai_budget_campaign(singleton_id,started_at) VALUES(TRUE,$1::timestamptz) ON CONFLICT(singleton_id) DO NOTHING`,[new Date(now).toISOString()]);
     const campaignResult=await c.query(`SELECT started_at,spent_units,reserved_units FROM nexus_ai_budget_campaign WHERE singleton_id=TRUE FOR UPDATE`);
     const campaign=campaignResult.rows[0];if(!campaign)throw Error('ai_budget_campaign_row_missing');
     const startedAt=Date.parse(campaign.started_at),elapsed=now-startedAt,providerWeeks=AI_PROVIDER_CAMPAIGN_WEEKS[provider];
     if(!Number.isFinite(startedAt)||elapsed<0||elapsed>=providerWeeks*WEEK_MS)throw exhausted();
     const weekIndex=Math.floor(elapsed/WEEK_MS);
     await c.query(`INSERT INTO nexus_ai_provider_budget_usage(provider,week_index) VALUES($1,$2) ON CONFLICT(provider,week_index) DO NOTHING`,[provider,weekIndex]);
     const weekly=await c.query(`UPDATE nexus_ai_provider_budget_usage SET reserved_units=reserved_units+$3,updated_at=now() WHERE provider=$1 AND week_index=$2 AND spent_units+reserved_units+$3 <= $4 RETURNING provider`,[provider,weekIndex,amount,AI_PROVIDER_WEEKLY_LIMIT_MICRO_USD]);
     if(!weekly.rows.length)throw exhausted();
     const total=await c.query(`UPDATE nexus_ai_budget_campaign SET reserved_units=reserved_units+$1,updated_at=now() WHERE singleton_id=TRUE AND spent_units+reserved_units+$1 <= $2 RETURNING singleton_id`,[amount,AI_CAMPAIGN_LIMIT_MICRO_USD]);
     if(!total.rows.length)throw exhausted();
     providerWeekIndex=weekIndex;
    }
    // This row is shared by every tenant and provider for the UTC day. The conditional
    // UPDATE is atomic in PostgreSQL, so concurrent reservations cannot overspend it.
    await c.query(`INSERT INTO nexus_ai_global_daily_budget_usage(day_start) VALUES($1::date) ON CONFLICT(day_start) DO NOTHING`,[day]);
    const globalDaily=await c.query(`UPDATE nexus_ai_global_daily_budget_usage SET reserved_units=reserved_units+$2,updated_at=now() WHERE day_start=$1::date AND spent_units+reserved_units+$2 <= $3 RETURNING day_start`,[day,amount,globalDailyCap]);
    if(!globalDaily.rows.length)throw exhausted();
    await c.query(`INSERT INTO nexus_ai_global_monthly_budget_usage(month_start) VALUES($1::date) ON CONFLICT(month_start) DO NOTHING`,[month]);
    const globalMonthly=await c.query(`UPDATE nexus_ai_global_monthly_budget_usage SET reserved_units=reserved_units+$2,updated_at=now() WHERE month_start=$1::date AND spent_units+reserved_units+$2 <= $3 RETURNING month_start`,[month,amount,AI_GLOBAL_MONTHLY_BUDGET_LIMIT_MICRO_USD]);
    if(!globalMonthly.rows.length)throw exhausted();
    await c.query(`INSERT INTO nexus_provider_budget_usage(user_id,period_type,period_start) VALUES($1,'day',$2::date),($1,'month',$3::date) ON CONFLICT DO NOTHING`,[userId,day,month]);
    const daily=await c.query(`UPDATE nexus_provider_budget_usage SET reserved_units=reserved_units+$3,updated_at=now() WHERE user_id=$1 AND period_type='day' AND period_start=$2::date AND spent_units+reserved_units+$3 <= $4 RETURNING user_id`,[userId,day,amount,dailyLimitUnits]);
    if(!daily.rows.length)throw exhausted();
    const monthly=await c.query(`UPDATE nexus_provider_budget_usage SET reserved_units=reserved_units+$3,updated_at=now() WHERE user_id=$1 AND period_type='month' AND period_start=$2::date AND spent_units+reserved_units+$3 <= $4 RETURNING user_id`,[userId,month,amount,monthlyLimitUnits]);
    if(!monthly.rows.length)throw exhausted();
    await c.query(`INSERT INTO nexus_provider_budget_reservations(id,user_id,operation,estimated_units,state,day_start,month_start,provider,provider_week_index) VALUES($1,$2,$3,$4,'reserved',$5::date,$6::date,$7,$8)`,[id,userId,String(operation??'provider_call').slice(0,120),amount,day,month,provider,provider?providerWeekIndex:null]);
    return{id,userId,provider,providerWeekIndex:provider?providerWeekIndex:null,estimatedUnits:amount};
   });}catch(error){if(error.code==='BUDGET_EXHAUSTED')return null;throw error;}
  },
  async settle(reservation,{actualUnits}={}){
   const actual=positive(actualUnits);
   return tx(async c=>{
    const result=await c.query(`SELECT user_id,estimated_units,day_start,month_start,provider,provider_week_index FROM nexus_provider_budget_reservations WHERE id=$1 AND state='reserved' FOR UPDATE`,[reservation?.id]);
    if(!result.rows.length)return{settled:false,overBudget:false};
    const row=result.rows[0];let campaign=null,weekly=null;
    // Keep lock order aligned with reserve(): campaign, provider week, global day, tenant day/month.
    if(row.provider){
     const campaignResult=await c.query(`SELECT spent_units,reserved_units FROM nexus_ai_budget_campaign WHERE singleton_id=TRUE FOR UPDATE`);
     campaign=campaignResult.rows[0]??null;
     const weeklyResult=await c.query(`SELECT spent_units,reserved_units FROM nexus_ai_provider_budget_usage WHERE provider=$1 AND week_index=$2 FOR UPDATE`,[row.provider,row.provider_week_index]);
     weekly=weeklyResult.rows[0]??null;
    }
    const globalResult=await c.query(`SELECT spent_units,reserved_units FROM nexus_ai_global_daily_budget_usage WHERE day_start=$1::date FOR UPDATE`,[row.day_start]);
    const globalDaily=globalResult.rows[0]??null;
    if(!globalDaily)throw Error('provider_budget_global_daily_row_missing');
    const globalMonthlyResult=await c.query(`SELECT spent_units,reserved_units FROM nexus_ai_global_monthly_budget_usage WHERE month_start=$1::date FOR UPDATE`,[row.month_start]);
    const globalMonthly=globalMonthlyResult.rows[0]??null;
    if(!globalMonthly)throw Error('provider_budget_global_monthly_row_missing');
    const usage=await c.query(`SELECT period_type,spent_units,reserved_units FROM nexus_provider_budget_usage WHERE user_id=$1 AND ((period_type='day' AND period_start=$2::date) OR (period_type='month' AND period_start=$3::date)) FOR UPDATE`,[row.user_id,row.day_start,row.month_start]);
    const byType=new Map(usage.rows.map(item=>[item.period_type,item]));
    const exceeds=(period,cap)=>{const item=byType.get(period);if(!item)throw Error('provider_budget_usage_row_missing');return BigInt(item.spent_units)+BigInt(item.reserved_units)-BigInt(row.estimated_units)+BigInt(actual)>BigInt(cap);};
    const nextGlobalDaily=BigInt(globalDaily.spent_units)+BigInt(globalDaily.reserved_units)-BigInt(row.estimated_units)+BigInt(actual);
    const nextGlobalMonthly=BigInt(globalMonthly.spent_units)+BigInt(globalMonthly.reserved_units)-BigInt(row.estimated_units)+BigInt(actual);
    let overBudget=nextGlobalDaily>BigInt(globalDailyCap)||nextGlobalMonthly>BigInt(AI_GLOBAL_MONTHLY_BUDGET_LIMIT_MICRO_USD)||exceeds('day',dailyLimitUnits)||exceeds('month',monthlyLimitUnits);
    await c.query(`UPDATE nexus_ai_global_daily_budget_usage SET reserved_units=GREATEST(0,reserved_units-$2),spent_units=spent_units+$3,updated_at=now() WHERE day_start=$1::date`,[row.day_start,row.estimated_units,actual]);
    await c.query(`UPDATE nexus_ai_global_monthly_budget_usage SET reserved_units=GREATEST(0,reserved_units-$2),spent_units=spent_units+$3,updated_at=now() WHERE month_start=$1::date`,[row.month_start,row.estimated_units,actual]);
    if(row.provider){
     if(!campaign||!weekly)throw Error('ai_provider_budget_usage_row_missing');
     const nextCampaign=BigInt(campaign.spent_units)+BigInt(campaign.reserved_units)-BigInt(row.estimated_units)+BigInt(actual);
     const nextWeekly=BigInt(weekly.spent_units)+BigInt(weekly.reserved_units)-BigInt(row.estimated_units)+BigInt(actual);
     overBudget=overBudget||nextCampaign>BigInt(AI_CAMPAIGN_LIMIT_MICRO_USD)||nextWeekly>BigInt(AI_PROVIDER_WEEKLY_LIMIT_MICRO_USD);
     await c.query(`UPDATE nexus_ai_budget_campaign SET reserved_units=GREATEST(0,reserved_units-$1),spent_units=spent_units+$2,updated_at=now() WHERE singleton_id=TRUE`,[row.estimated_units,actual]);
     await c.query(`UPDATE nexus_ai_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-$3),spent_units=spent_units+$4,updated_at=now() WHERE provider=$1 AND week_index=$2`,[row.provider,row.provider_week_index,row.estimated_units,actual]);
    }
    await c.query(`UPDATE nexus_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-$3),spent_units=spent_units+$4,updated_at=now() WHERE user_id=$1 AND period_type='day' AND period_start=$2::date`,[row.user_id,row.day_start,row.estimated_units,actual]);
    await c.query(`UPDATE nexus_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-$3),spent_units=spent_units+$4,updated_at=now() WHERE user_id=$1 AND period_type='month' AND period_start=$2::date`,[row.user_id,row.month_start,row.estimated_units,actual]);
    await c.query(`UPDATE nexus_provider_budget_reservations SET state='settled',actual_units=$2,over_budget=$3,settled_at=now() WHERE id=$1`,[reservation.id,actual,overBudget]);
    return{settled:true,overBudget,actualUnits:actual};
   });
  },
  async release(reservation){
   return tx(async c=>{
    const result=await c.query(`SELECT user_id,estimated_units,day_start,month_start,provider,provider_week_index FROM nexus_provider_budget_reservations WHERE id=$1 AND state='reserved' FOR UPDATE`,[reservation?.id]);
    if(!result.rows.length)return false;
    const row=result.rows[0];
    if(row.provider){
     await c.query(`UPDATE nexus_ai_budget_campaign SET reserved_units=GREATEST(0,reserved_units-$1),updated_at=now() WHERE singleton_id=TRUE`,[row.estimated_units]);
     await c.query(`UPDATE nexus_ai_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-$3),updated_at=now() WHERE provider=$1 AND week_index=$2`,[row.provider,row.provider_week_index,row.estimated_units]);
    }
    await c.query(`UPDATE nexus_ai_global_daily_budget_usage SET reserved_units=GREATEST(0,reserved_units-$2),updated_at=now() WHERE day_start=$1::date`,[row.day_start,row.estimated_units]);
    await c.query(`UPDATE nexus_ai_global_monthly_budget_usage SET reserved_units=GREATEST(0,reserved_units-$2),updated_at=now() WHERE month_start=$1::date`,[row.month_start,row.estimated_units]);
    await c.query(`UPDATE nexus_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-$3),updated_at=now() WHERE user_id=$1 AND period_type='day' AND period_start=$2::date`,[row.user_id,row.day_start,row.estimated_units]);
    await c.query(`UPDATE nexus_provider_budget_usage SET reserved_units=GREATEST(0,reserved_units-$3),updated_at=now() WHERE user_id=$1 AND period_type='month' AND period_start=$2::date`,[row.user_id,row.month_start,row.estimated_units]);
    await c.query(`UPDATE nexus_provider_budget_reservations SET state='released',settled_at=now() WHERE id=$1`,[reservation.id]);
    return true;
   });
  }
 };
}
