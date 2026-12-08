import{createProviderControlPlane}from'./provider-control-plane.mjs';
import{createPostgresProviderConfigStore,createPostgresProviderMetricsStore}from'./postgres-provider-config.mjs';
import{createProviderRuntime}from'./provider-runtime.mjs';
import{createPostgresProviderBudgetStore}from'./postgres-provider-budget.mjs';
import{createPostgresKnowledgeRepository}from'./postgres-knowledge-repository.mjs';

const envBudget=(explicit,raw)=>explicit??(raw===undefined||raw===null?null:Number(raw));
export function createNexusProviderStack({db,env=process.env,fetchImpl=fetch,freeProviders=[],budgetStore=null,dailyBudgetMicroUsd=null,monthlyBudgetMicroUsd=null,providerCostUnits={},searchCostUnits={},aiCostEstimator=null,knowledgeStore=null,knowledgeExtractor=null,knowledgeExtractionCostUnits=0,logger=null}={}){
 if(!db?.query)throw TypeError('PostgreSQL client is required');
 const daily=envBudget(dailyBudgetMicroUsd,env.NEXUS_AI_DAILY_BUDGET_MICRO_USD),monthly=envBudget(monthlyBudgetMicroUsd,env.NEXUS_AI_MONTHLY_BUDGET_MICRO_USD);
 if((daily==null)!==(monthly==null))throw TypeError('Set both daily and monthly micro-USD limits');
 const durableBudgetStore=budgetStore??(daily!=null?createPostgresProviderBudgetStore(db,{dailyLimitUnits:daily,monthlyLimitUnits:monthly}):null);
 if(durableBudgetStore&&(!durableBudgetStore.reserve||!durableBudgetStore.settle||!durableBudgetStore.release))throw TypeError('Budget store must implement reserve/settle/release');
 const durableKnowledgeStore=knowledgeStore??(typeof db.connect==='function'?createPostgresKnowledgeRepository(db):null);
 const configStore=createPostgresProviderConfigStore(db),metricsStore=createPostgresProviderMetricsStore(db);
 const providerControlPlane=createProviderControlPlane({env,fetchImpl,configStore,metricsStore,budgetStore:durableBudgetStore,providerCostUnits,userId:'operator'});
 const providerRuntime=createProviderRuntime({controlPlane:providerControlPlane,freeProviders,budgetStore:durableBudgetStore,searchCostUnits,aiCostEstimator,knowledgeStore:durableKnowledgeStore,knowledgeExtractor,knowledgeExtractionCostUnits,metricsStore,userId:'anonymous',onProviderError:event=>logger?.warn?.('NEXUS provider failed',{provider:event.provider,method:event.method,errorCode:event.errorCode??event.code})});
 return{providerControlPlane,providerRuntime,configStore,metricsStore,budgetStore:durableBudgetStore,knowledgeStore:durableKnowledgeStore};
}
