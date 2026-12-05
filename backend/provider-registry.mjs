/** Provider registry with explicit billing policy. Unknown-cost providers stay disabled. */
export function createProviderRegistry(providers=[],{mode='free',paidBudgetRemaining=0}={}){
 const allowed=providers.filter(p=>{const cost=p.costClass??'unknown';if(cost==='free')return true;return mode==='hybrid'&&['paid','paid_or_quota'].includes(cost)&&paidBudgetRemaining>0;});
 return{mode,providers:allowed,skipped:providers.filter(p=>!allowed.includes(p)).map(p=>({name:p.name,reason:'paid_provider_disabled_or_unknown_cost'})),hasPaid:allowed.some(p=>['paid','paid_or_quota'].includes(p.costClass))};
}
export function resolveMode({requestedMode='free',paidCredentialsAvailable=false,paidBudgetRemaining=0}={}){
 if(requestedMode==='free')return'free';if(!paidCredentialsAvailable||paidBudgetRemaining<=0)return'free';return'hybrid';
}
