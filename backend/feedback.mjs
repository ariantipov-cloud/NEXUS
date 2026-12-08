const TYPES=new Set(['useful','not_relevant','already_seen','outdated','opened','hide_source','save','dismiss']);
export function normalizeFeedback(input={}){
 if(!TYPES.has(input.type))throw new TypeError('Unsupported feedback type');
 return {userId:String(input.userId??'').slice(0,120),candidateId:String(input.candidateId??'').slice(0,120),type:input.type,confidence:input.confidence==='strong'?'strong':'normal',note:String(input.note??'').trim().slice(0,500),createdAt:input.createdAt??new Date().toISOString()};
}
export function feedbackAdjustment(events=[]){
 const weights={useful:0.12,save:0.18,not_relevant:-0.2,already_seen:-0.08,dismiss:-0.1,hide_source:-0.15};
 return events.reduce((sum,e)=>sum+(weights[e.type]??0)*(e.confidence==='strong'?1.5:1),0);
}
