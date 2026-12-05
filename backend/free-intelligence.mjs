/**
 * Zero-paid-API baseline. Deterministic and intentionally conservative.
 * This is a baseline, not a replacement for a capable reasoning model.
 */
import {buildQueryPlan,rankCandidates} from './query-planner.mjs';
const STOP=new Set('найди найти покажи мне пожалуйста хочу ищу нужен нужна нужно для в на по с со и или the a an find search please want need looking for'.split(' '));
const words=s=>(String(s??'').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).filter(x=>x.length>2&&!STOP.has(x));
function overlap(a,b){const set=new Set(b);return a.filter(x=>set.has(x)).length;}
export function understandQueryFree(query,profile={}){
 const plan=buildQueryPlan(query),anchors=plan.anchors;
 const profileTerms=words([...(profile.interests??[]),...(profile.activeGoals??[]).map(x=>typeof x==='string'?x:x.title??'')].join(' '));
 const discoveryAngles=[];
 for(const interest of (profile.interests??[]).slice(0,8)){
  const terms=words(interest);
  if(terms.some(t=>anchors.some(a=>a.includes(t)||t.includes(a))))continue;
  discoveryAngles.push({topic:interest,reason:'profile_interest',confidence:'low'});
 }
 return {goal:query,category:plan.intent.category,sourceScope:plan.intent.sourceScope,location:plan.intent.locations[0]??profile.location?.city??null,dateFilter:plan.intent.dateFilter,topicAnchors:anchors,mustHave:[],mustNotHave:[],discoveryAngles,confidence:anchors.length?0.55:0.2,profileOverlap:overlap(anchors,profileTerms)};
}
export function rankCandidatesFree(query,intent,candidates,profile={}){
 const plan=buildQueryPlan(query,{intent,requiredLocation:intent?.location??null});
 const baseline=rankCandidates(plan,candidates,{limit:100});
 const interests=words((profile.interests??[]).join(' '));
 return baseline.map(c=>{
  const text=words(`${c.title} ${c.body}`);
  const interestOverlap=interests.length?overlap(interests,text)/interests.length:0;
  const score=Math.min(1,c.match.score*.85+interestOverlap*.15);
  return {...c,freeRelevance:score,rankingMode:'free'};
 }).sort((a,b)=>b.freeRelevance-a.freeRelevance);
}
