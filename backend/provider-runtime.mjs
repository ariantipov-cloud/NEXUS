import {createProviderRegistry} from './provider-registry.mjs';
import {createFreeIntelligence} from './ai-config.mjs';
import {createResilientIntelligence} from './ai-runtime.mjs';
import {runNexusSearch} from './pipeline.mjs';
/** Builds an executable search runtime from explicitly enabled provider modules. */
export function createProviderRuntime({controlPlane,freeProviders=[],budgetStore=null,userId='anonymous',onProviderError=()=>{}}={}){
 if(!controlPlane||typeof controlPlane.list!=='function'||typeof controlPlane.getEnabledAdapters!=='function')throw new TypeError('A provider control plane is required');
 return {async discover({query,profile={},activeIntent=null,limit=10}={}){
  const snapshot=await controlPlane.list(),mode=snapshot.mode==='hybrid'?'hybrid':'free';
  const enabledSearch=await controlPlane.getEnabledAdapters('web_search'),enabledAgentic=await controlPlane.getEnabledAdapters('agentic_search');
  const paidSearch=[...enabledSearch,...enabledAgentic].map(item=>({name:item.id,costClass:item.costClass,async search(searchQuery,options={}){
   if(!budgetStore)throw new Error('paid_search_budget_unavailable');
   const reservation=await budgetStore.reserve({userId,operation:`search:${item.id}`,estimatedUnits:1});
   if(!reservation)throw new Error('paid_search_budget_exhausted');
   try{const rows=await item.adapter.search(searchQuery,options);await budgetStore.settle(reservation,{actualUnits:1});return rows;}
   catch(error){try{await budgetStore.release(reservation);}catch{}throw error;}
  }}));
  const registry=createProviderRegistry([...freeProviders,...paidSearch],{mode,paidBudgetRemaining:mode==='hybrid'&&budgetStore?1:0});
  const enabledAi=await controlPlane.getEnabledAdapters('query_understanding_and_reranking'),paidAi=enabledAi.find(item=>item.costClass==='paid')?.adapter??null;
  const intelligence=createResilientIntelligence({free:createFreeIntelligence(),paid:paidAi,mode:mode==='hybrid'&&budgetStore?'hybrid':'free',budgetStore,userId,onError:onProviderError});
  const result=await runNexusSearch({query,profile,activeIntent,intelligence,providers:registry.providers,limit});
  return {...result,diagnostics:{...result.diagnostics,providerMode:mode,enabledProviders:registry.providers.map(p=>p.name),skippedProviders:registry.skipped.map(p=>p.name)}};
 }};
}
