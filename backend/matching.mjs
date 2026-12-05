import {normalizeToken} from './text-normalization.mjs';
import {interestCoverage} from './interest-semantics.mjs';
const tokens=s=>[...new Set((String(s??'').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[]).map(normalizeToken).filter(token=>token.length>=2))];
const uniq=a=>[...new Set(a)],norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase().trim();
function candidateText(c){return [c.title,c.body,c.summary,c.category,c.location].filter(Boolean).join(' ');}
function termHits(text,terms){
 const haystack=new Set(tokens(text));
 const parts=uniq((terms??[]).flatMap(term=>tokens(term)));
 return parts.filter(part=>haystack.has(part));
}
function hasAny(text,terms){return termHits(text,terms).length>0;}
function scoreGroup(text,interest){
 const {matchedTerms,coverage}=interestCoverage(interest,text);
 const parts=uniq(tokens(interest));
 const minimumCoverage=parts.length<=1?1:Math.max(2,Math.ceil(parts.length*0.5))/parts.length;
 return {interest,matchedTerms,matched:coverage>=minimumCoverage,coverage};
}
export function matchCandidate(candidate,profile={},intentions=[]){
 const text=candidateText(candidate),blocked=(profile.exclusions??[]).filter(x=>hasAny(text,[x]));
 if(blocked.length)return {accepted:false,score:0,reason:'excluded_by_user',explanations:blocked.map(x=>`Исключено настройкой пользователя: ${x}`),matchedInterests:[],matchedIntentions:[],synergy:null};
 const interestGroups=uniq(profile.interests??[]).map(interest=>scoreGroup(text,interest));
 const matchedGroups=interestGroups.filter(group=>group.matched);
 const matchedInterests=uniq(matchedGroups.flatMap(group=>group.matchedTerms));
 const active=(intentions??[]).filter(i=>(i.status??'active')==='active'),matchedIntentions=[];
 let intentionScore=0;
 for(const i of active){
  const keywordTerms=uniq(i.keywords??[]),titleTerms=i.title?[i.title]:[];
  const keywordParts=uniq(keywordTerms.flatMap(tokens)),titleParts=uniq(titleTerms.flatMap(tokens));
  const keywordHits=termHits(text,keywordTerms),titleHits=termHits(text,titleTerms);
  const keywordCoverage=keywordParts.length?keywordHits.length/keywordParts.length:0;
  const titleCoverage=titleParts.length?titleHits.length/titleParts.length:0;
  const hits=uniq([...keywordHits,...titleHits]);
  const loc=i.location&&candidate.location&&norm(i.location)===norm(candidate.location);
  const coverage=Math.max(keywordCoverage,titleCoverage);
  if(coverage>=0.5||loc){
   matchedIntentions.push({id:i.id??null,title:i.title,matchedTerms:hits,locationMatch:!!loc,priority:i.priority??3});
   intentionScore=Math.max(intentionScore,coverage*((i.priority??3)/5));
  }
 }
 const interestScore=matchedGroups.length/Math.max(1,interestGroups.length);
 const synergyGroups=matchedGroups.length>=2?matchedGroups.map(({interest,matchedTerms})=>({interest,matchedTerms})): [];
 const synergyScore=synergyGroups.length?Math.min(1,(synergyGroups.length-1)/Math.max(1,interestGroups.length-1)):0;
 const freshness=Number.isFinite(candidate.freshnessScore)?Math.max(0,Math.min(1,candidate.freshnessScore)):0.35;
 const quality=Number.isFinite(candidate.qualityScore)?Math.max(0,Math.min(1,candidate.qualityScore)):0.5;
 const hasPersonalSignal=matchedIntentions.length>0||matchedGroups.length>0;
 const score=hasPersonalSignal?Math.min(1,0.45*intentionScore+0.25*interestScore+0.15*synergyScore+0.10*quality+0.05*freshness):0;
 const reasons=[];
 if(matchedIntentions.length)reasons.push(`Совпало с активным намерением: ${matchedIntentions.map(x=>x.title).join(', ')}`);
 if(matchedGroups.length)reasons.push(`Совпали интересы: ${matchedGroups.map(x=>x.interest).join(' + ')}`);
 if(synergyGroups.length)reasons.push(`Пересечение интересов: ${synergyGroups.map(x=>x.interest).join(' × ')}`);
 if(candidate.location&&profile.location?.city&&norm(candidate.location)===norm(profile.location.city))reasons.push(`Подходит по городу: ${candidate.location}`);
 if(!reasons.length)reasons.push('Нет подтверждённого совпадения с интересами или активными намерениями');
 const synergy=synergyGroups.length?{detected:true,interestCount:synergyGroups.length,interests:synergyGroups,score:Number(synergyScore.toFixed(4)),label:synergyGroups.map(x=>x.interest).join(' × ')}:{detected:false,interestCount:matchedGroups.length,interests:matchedGroups,score:0,label:null};
 return {accepted:score>=0.12,score:Number(score.toFixed(4)),reason:score>=0.12?'profile_match':'weak_match',explanations:reasons,matchedInterests,matchedInterestGroups:matchedGroups,matchedIntentions,synergy};
}
export function rankForProfile(candidates,profile={},intentions=[],{limit=20,minimumScore=0.12}={}){
 return candidates.map(candidate=>({candidate,match:matchCandidate(candidate,profile,intentions)}))
  .filter(x=>x.match.accepted&&x.match.score>=minimumScore)
  .sort((a,b)=>(Number(b.match.synergy?.detected)-Number(a.match.synergy?.detected))||b.match.score-a.match.score)
  .slice(0,limit);
}
