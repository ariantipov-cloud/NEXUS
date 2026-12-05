/**
 * Zero-paid-API baseline. Deterministic and intentionally conservative.
 * This is a baseline, not a replacement for a capable reasoning model.
 */
import {buildQueryPlan,rankCandidates} from './query-planner.mjs';

const STOP=new Set('найди найти покажи мне пожалуйста хочу ищу нужен нужна нужно для в на по с со и или the a an find search please want need looking for'.split(' '));
const asText=value=>{
 if(typeof value==='string'||typeof value==='number')return String(value);
 if(value&&typeof value==='object')return String(value.title??value.name??value.label??value.value??'');
 return '';
};
const words=value=>(String(value??'').toLowerCase().match(/[\\p{L}\\p{N}]+/gu)??[]).filter(x=>x.length>2&&!STOP.has(x));
const overlap=(a,b)=>{const set=new Set(b);return a.filter(x=>set.has(x)).length;};
const activeIntentionTerms=profile=>{
 const intentions=[...(Array.isArray(profile.activeIntentions)?profile.activeIntentions:[]),...(Array.isArray(profile.intentions)?profile.intentions:[])];
 // activeGoals is accepted as a legacy input, but activeIntentions is the canonical profile contract.
 const legacy=Array.isArray(profile.activeGoals)?profile.activeGoals:[];
 return [...intentions,...legacy].filter(x=>typeof x==='string'||!x?.status||x.status==='active')
  .flatMap(x=>[asText(x),...(Array.isArray(x?.keywords)?x.keywords.map(asText):[]),asText(x?.description)])
  .filter(Boolean);
};
export function understandQueryFree(query,profile={}){
 const plan=buildQueryPlan(query),anchors=plan.anchors;
 const interests=(profile.interests??[]).map(asText).filter(Boolean);
 const intentionTerms=activeIntentionTerms(profile);
 const profileTerms=words([...interests,...intentionTerms].join(' '));
 const discoveryAngles=[];
 for(const interest of interests.slice(0,8)){
  const terms=words(interest);
  if(terms.some(t=>anchors.some(a=>a.includes(t)||t.includes(a))))continue;
  discoveryAngles.push({topic:interest,reason:'profile_interest',confidence:'low'});
 }
 return {goal:query,category:plan.intent.category,sourceScope:plan.intent.sourceScope,location:plan.intent.locations[0]??(profile.privacy?.useLocation?profile.location?.city:null)??null,dateFilter:plan.intent.dateFilter,topicAnchors:anchors,mustHave:[],mustNotHave:[],discoveryAngles,confidence:anchors.length?0.55:0.2,profileOverlap:overlap(anchors,profileTerms)};
}
export function rankCandidatesFree(query,intent,candidates,profile={}){
 const plan=buildQueryPlan(query,{intent,requiredLocation:intent?.location??null});
 const baseline=rankCandidates(plan,candidates,{limit:100});
 const interests=words((profile.interests??[]).map(asText).join(' '));
 return baseline.map(c=>{
  const text=words(`${c.title} ${c.body}`);
  const interestOverlap=interests.length?overlap(interests,text)/interests.length:0;
  const score=Math.min(1,c.match.score*.85+interestOverlap*.15);
  return {...c,freeRelevance:score,rankingMode:'free'};
 }).sort((a,b)=>b.freeRelevance-a.freeRelevance);
}
