/**
 * Provider registry with explicit billing policy.
 * costClass is configuration, not inferred from provider name.
 */
export function createProviderRegistry(providers=[],{mode='free',paidBudgetRemaining=0}={}) {
 const allowed=providers.filter(p=>{
  const cost=p.costClass??'unknown';
  if(mode==='free') return cost==='free';
  if(cost==='free') return true;
  return mode==='premium'||(mode==='hybrid'&&cost==='paid'&&paidBudgetRemaining>0);
 });
 return {
  mode,
  providers:allowed,
  skipped:providers.filter(p=>!allowed.includes(p)).map(p=>({name:p.name,reason:'paid_provider_disabled_or_unknown_cost'})),
  hasPaid:allowed.some(p=>p.costClass==='paid')
 };
}
export function resolveMode({requestedMode='free',paidCredentialsAvailable=false,paidBudgetRemaining=0}={}) {
 if(requestedMode==='free') return 'free';
 if(!paidCredentialsAvailable||paidBudgetRemaining<=0) return 'free';
 return requestedMode==='premium'?'premium':'hybrid';
}
