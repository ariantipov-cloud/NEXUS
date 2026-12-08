import test from 'node:test';import assert from 'node:assert/strict';import{createPostgresProviderBudgetStore}from'./postgres-provider-budget.mjs';
function fake({daily=true,monthly=true,spent=0,reserved=10}={}){const calls=[];let n=0;const c={query:async(sql,params)=>{calls.push({sql,params});if(sql.startsWith('UPDATE nexus_provider_budget_usage')){n++;return{rows:n===1?(daily?[{user_id:'u'}]:[]):(monthly?[{user_id:'u'}]:[])};}if(sql.startsWith('SELECT user_id'))return{rows:[{user_id:'u',estimated_units:10,day_start:'2026-12-05',month_start:'2026-12-01'}]};if(sql.startsWith('SELECT period_type'))return{rows:[{period_type:'day',spent_units:String(spent),reserved_units:String(reserved)},{period_type:'month',spent_units:String(spent),reserved_units:String(reserved)}]};return{rows:[]};},release(){}};return{calls,db:{connect:async()=>c}};}
const store=f=>createPostgresProviderBudgetStore(f.db,{dailyLimitUnits:100,monthlyLimitUnits:500,clock:()=>Date.parse('2026-12-05T12:00:00Z')});
test('reserve checks daily and monthly micro-dollar caps',async()=>{const f=fake(),s=store(f);const r=await s.reserve({userId:'u',operation:'brave',estimatedUnits:10});assert.equal(r.estimatedUnits,10);assert.ok(f.calls.some(x=>x.sql.includes("period_type='day'")));assert.ok(f.calls.some(x=>x.sql.includes("period_type='month'")));});
test('monthly limit failure rolls back reservation',async()=>{const f=fake({monthly:false}),s=store(f);assert.equal(await s.reserve({userId:'u',operation:'x',estimatedUnits:10}),null);assert.ok(f.calls.some(x=>x.sql==='ROLLBACK'));});
test('settle and release are state guarded',async()=>{const f=fake(),s=store(f);assert.deepEqual(await s.settle({id:'r'},{actualUnits:12}),{settled:true,overBudget:false,actualUnits:12});assert.equal(await s.release({id:'r'}),true);assert.ok(f.calls.some(x=>x.sql.includes("state='settled'")));assert.ok(f.calls.some(x=>x.sql.includes("state='released'")));});
test('actual provider overage is recorded and explicitly flagged',async()=>{const f=fake({spent:95,reserved:10}),s=store(f);const result=await s.settle({id:'r'},{actualUnits:20});assert.equal(result.settled,true);assert.equal(result.overBudget,true);const update=f.calls.find(x=>x.sql.includes('over_budget=$3'));assert.equal(update.params[2],true);});
test('requires pool and positive limits',()=>{assert.throws(()=>createPostgresProviderBudgetStore({},{}),/connect/);assert.throws(()=>createPostgresProviderBudgetStore({connect:async()=>{}},{dailyLimitUnits:0,monthlyLimitUnits:1}),/positive safe integer/);});

function campaignDb({startedAt=null,campaignSpent=0,weeklySpent={}}={}){
 let state={campaign:startedAt?{started_at:startedAt,spent_units:String(campaignSpent),reserved_units:'0'}:null,weekly:new Map(Object.entries(weeklySpent).map(([key,spent])=>[key,{spent_units:String(spent),reserved_units:'0'}])),usage:new Map(),reservations:new Map()},snapshot=null,connects=0;const queries=[];
 const copy=source=>({campaign:source.campaign?{...source.campaign}:null,weekly:new Map([...source.weekly].map(([key,value])=>[key,{...value}])),usage:new Map([...source.usage].map(([key,value])=>[key,{...value}])),reservations:new Map([...source.reservations].map(([key,value])=>[key,{...value}]))});
 const usageKey=(user,period,date)=>`${user}|${period}|${date}`,weeklyKey=(provider,index)=>`${provider}|${index}`;
 const client={async query(sql,params=[]){queries.push(sql);
  if(sql==='BEGIN'){snapshot=copy(state);return{rows:[]};}
  if(sql==='COMMIT'){snapshot=null;return{rows:[]};}
  if(sql==='ROLLBACK'){if(snapshot)state=snapshot;snapshot=null;return{rows:[]};}
  if(sql.includes('INSERT INTO nexus_ai_budget_campaign')){if(!state.campaign)state.campaign={started_at:params[0],spent_units:'0',reserved_units:'0'};return{rows:[]};}
  if(sql.includes('SELECT started_at,spent_units,reserved_units FROM nexus_ai_budget_campaign'))return{rows:state.campaign?[{...state.campaign}]:[]};
  if(sql.includes('INSERT INTO nexus_ai_provider_budget_usage')){const key=weeklyKey(params[0],params[1]);if(!state.weekly.has(key))state.weekly.set(key,{spent_units:'0',reserved_units:'0'});return{rows:[]};}
  if(sql.startsWith('UPDATE nexus_ai_provider_budget_usage')){
   const key=weeklyKey(params[0],params[1]),row=state.weekly.get(key);if(!row)return{rows:[]};
   if(sql.includes('RETURNING provider')){if(BigInt(row.spent_units)+BigInt(row.reserved_units)+BigInt(params[2])>BigInt(params[3]))return{rows:[]};row.reserved_units=String(BigInt(row.reserved_units)+BigInt(params[2]));return{rows:[{provider:params[0]}]};}
   if(sql.includes('spent_units=spent_units+$4')){row.reserved_units=String(BigInt(row.reserved_units)-BigInt(params[2]));row.spent_units=String(BigInt(row.spent_units)+BigInt(params[3]));return{rows:[]};}
   row.reserved_units=String(BigInt(row.reserved_units)-BigInt(params[2]));return{rows:[]};
  }
  if(sql.includes('SELECT spent_units,reserved_units FROM nexus_ai_provider_budget_usage')){const row=state.weekly.get(weeklyKey(params[0],params[1]));return{rows:row?[{...row}]:[]};}
  if(sql.startsWith('UPDATE nexus_ai_budget_campaign')){
   const row=state.campaign;if(!row)return{rows:[]};
   if(sql.includes('spent_units+reserved_units+$1 <= $2')){if(BigInt(row.spent_units)+BigInt(row.reserved_units)+BigInt(params[0])>BigInt(params[1]))return{rows:[]};row.reserved_units=String(BigInt(row.reserved_units)+BigInt(params[0]));return{rows:[{singleton_id:true}]};}
   if(sql.includes('spent_units=spent_units+$2')){row.reserved_units=String(BigInt(row.reserved_units)-BigInt(params[0]));row.spent_units=String(BigInt(row.spent_units)+BigInt(params[1]));return{rows:[]};}
   row.reserved_units=String(BigInt(row.reserved_units)-BigInt(params[0]));return{rows:[]};
  }
  if(sql.includes('SELECT spent_units,reserved_units FROM nexus_ai_budget_campaign'))return{rows:state.campaign?[{spent_units:state.campaign.spent_units,reserved_units:state.campaign.reserved_units}]:[]};
  if(sql.includes('INSERT INTO nexus_provider_budget_usage')){for(const[period,date]of[['day',params[1]],['month',params[2]]]){const key=usageKey(params[0],period,date);if(!state.usage.has(key))state.usage.set(key,{period_type:period,period_start:date,spent_units:'0',reserved_units:'0'});}return{rows:[]};}
  if(sql.startsWith('UPDATE nexus_provider_budget_usage')){
   const period=sql.includes("period_type='day'")?'day':'month',row=state.usage.get(usageKey(params[0],period,params[1]));if(!row)return{rows:[]};
   if(sql.includes('spent_units+reserved_units+$3 <= $4')){if(BigInt(row.spent_units)+BigInt(row.reserved_units)+BigInt(params[2])>BigInt(params[3]))return{rows:[]};row.reserved_units=String(BigInt(row.reserved_units)+BigInt(params[2]));return{rows:[{user_id:params[0]}]};}
   if(sql.includes('spent_units=spent_units+$4')){row.reserved_units=String(BigInt(row.reserved_units)-BigInt(params[2]));row.spent_units=String(BigInt(row.spent_units)+BigInt(params[3]));return{rows:[]};}
   row.reserved_units=String(BigInt(row.reserved_units)-BigInt(params[2]));return{rows:[]};
  }
  if(sql.includes('INSERT INTO nexus_provider_budget_reservations')){state.reservations.set(params[0],{id:params[0],user_id:params[1],operation:params[2],estimated_units:String(params[3]),state:'reserved',day_start:params[4],month_start:params[5],provider:params[6],provider_week_index:params[7]});return{rows:[]};}
  if(sql.includes('SELECT user_id,estimated_units,day_start,month_start,provider,provider_week_index FROM nexus_provider_budget_reservations')){const row=state.reservations.get(params[0]);return{rows:row?.state==='reserved'?[{...row}]:[]};}
  if(sql.includes('SELECT period_type,spent_units,reserved_units FROM nexus_provider_budget_usage'))return{rows:[...state.usage.values()].filter(row=>row.period_start===params[1]||row.period_start===params[2]).map(row=>({...row}))};
  if(sql.includes("SET state='settled'")){const row=state.reservations.get(params[0]);if(row){row.state='settled';row.actual_units=String(params[1]);row.over_budget=params[2];}return{rows:[]};}
  if(sql.includes("SET state='released'")){const row=state.reservations.get(params[0]);if(row)row.state='released';return{rows:[]};}
  throw Error('Unexpected budget SQL: '+sql);
 },release(){}};
 return{db:{async connect(){connects++;return client;}},getState:()=>state,getQueries:()=>queries,get connects(){return connects;}};
}

const campaignStore=(fixture,clock)=>createPostgresProviderBudgetStore(fixture.db,{dailyLimitUnits:35_000_000,monthlyLimitUnits:35_000_000,clock});
test('xAI and Grok share the Grok weekly cap and settlement frees the reservation',async()=>{
 const now=Date.parse('2026-12-08T12:00:00Z'),f=campaignDb(),s=campaignStore(f,()=>now);
 const first=await s.reserve({userId:'tenant-a',operation:'grok-plan',estimatedUnits:4_000_000,provider:'xai'});
 assert.equal(first.provider,'grok');assert.equal(first.providerWeekIndex,0);
 assert.equal(await s.reserve({userId:'tenant-b',operation:'grok-judge',estimatedUnits:1_000_001,provider:'grok'}),null);
 assert.equal(await s.settle(first,{actualUnits:3_500_000}).then(x=>x.overBudget),false);
 const transactionStart=f.getQueries().lastIndexOf('BEGIN'),settlementQueries=f.getQueries().slice(transactionStart);
 const campaignLock=settlementQueries.findIndex(sql=>sql.includes('SELECT spent_units,reserved_units FROM nexus_ai_budget_campaign'));
 const weeklyLock=settlementQueries.findIndex(sql=>sql.includes('SELECT spent_units,reserved_units FROM nexus_ai_provider_budget_usage'));
 const tenantLock=settlementQueries.findIndex(sql=>sql.includes('SELECT period_type,spent_units,reserved_units FROM nexus_provider_budget_usage'));
 assert.ok(campaignLock>=0&&weeklyLock>campaignLock&&tenantLock>weeklyLock,'settlement follows the reservation lock order');
 const second=await s.reserve({userId:'tenant-b',operation:'grok-judge',estimatedUnits:1_500_000,provider:'grok'});
 assert.ok(second);assert.equal(await s.settle(second,{actualUnits:1_500_000}).then(x=>x.settled),true);
 const weekly=f.getState().weekly.get('grok|0');assert.equal(weekly.spent_units,'5000000');assert.equal(weekly.reserved_units,'0');
});
test('OpenAI and Grok share the $35 campaign ceiling',async()=>{
 const now=Date.parse('2026-12-08T12:00:00Z'),f=campaignDb({startedAt:new Date(now).toISOString(),campaignSpent:34_000_000}),s=campaignStore(f,()=>now);
 const last=await s.reserve({userId:'tenant-a',operation:'openai-judge',estimatedUnits:1_000_000,provider:'openai'});assert.ok(last);
 assert.equal(await s.reserve({userId:'tenant-b',operation:'grok-plan',estimatedUnits:1,provider:'grok'}),null);
 assert.equal(f.getState().campaign.reserved_units,'1000000');
});
test('OpenAI campaign ends after three seven-day windows while Grok has four',async()=>{
 const started=Date.parse('2026-12-01T00:00:00Z'),now=started+21*24*60*60*1000,f=campaignDb({startedAt:new Date(started).toISOString()}),s=campaignStore(f,()=>now);
 assert.equal(await s.reserve({userId:'tenant-a',operation:'openai-judge',estimatedUnits:1,provider:'openai'}),null);
 const grok=await s.reserve({userId:'tenant-a',operation:'grok-plan',estimatedUnits:1,provider:'xai'});assert.equal(grok.providerWeekIndex,3);
});
test('unknown paid providers are denied instead of being charged to the Grok cap',async()=>{
 const f=campaignDb(),s=campaignStore(f,()=>Date.parse('2026-12-08T12:00:00Z'));
 assert.equal(await s.reserve({userId:'tenant-a',operation:'groq-call',estimatedUnits:1,provider:'groq'}),null);assert.equal(f.connects,0);
});
