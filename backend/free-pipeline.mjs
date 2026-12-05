import {buildQueryPlan} from './query-planner.mjs';
import {searchProviders} from './providers.mjs';
import {understandQueryFree,rankCandidatesFree} from './free-intelligence.mjs';
import {createProviderRegistry,resolveMode} from './provider-registry.mjs';

/**
 * MVP path: free sources only, no paid AI calls.
 * Providers must explicitly declare costClass:'free' after their terms/plan are verified.
 */
export async function runFreeFirstSearch({query,profile={},providers=[],limit=10}){
 const registry=createProviderRegistry(providers,{mode:'free'});
 const intent=understandQueryFree(query,profile);
 const plan=buildQueryPlan(query,{intent,requiredLocation:intent.location??null});
 const retrieval=await searchProviders({plan,providers:registry.providers,limitPerVariant:10});
 const results=rankCandidatesFree(query,intent,retrieval.results,profile).slice(0,limit);
 return {mode:'free',query,intent,results,diagnostics:{providerRuns:retrieval.providerRuns,skippedProviders:registry.skipped,paidApiCalls:0}};
}
export {resolveMode};
