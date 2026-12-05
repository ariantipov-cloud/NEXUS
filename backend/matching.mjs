const tokens=s=>(String(s??'').normalize('NFKC').toLocaleLowerCase().match(/[\\p{L}\\p{N}]{2,}/gu)??[]);
const uniq=a=>[...new Set(a)],overlap=(a,b)=>a.filter(x=>b.has(x)),norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase().trim();
function candidateText(c){return [c.title,c.body,c.summary,c.category,c.location].filter(Boolean).join(' ');}
function hasAny(text,terms){const t=new Set(tokens(text));return terms.some(x=>tokens(x).some(w=>t.has(w)));}
function matchInterestGroups(interests,textTokens){return interests.map(interest=>{const terms=uniq(tokens(interest));const hits=overlap(terms,textTokens);const threshold=terms.length<=1?1:Math.max(2,Math.ceil(terms.length*.6));return{interest,matchedTerms:hits,matched:hits.length>=threshold};});}
export function matchCandidate(candidate,profile={},intentions=[]){
 const text=candidateText(candidate),blocked=(profile.exclusions??[]).filter(x=>hasAny(text,[x]));
 if(blocked.length)return{accepted:false,score:0,reason:'excluded_by_user',explanations:blocked.map(x=>`Исключено настройкой пользователя: ${x}`),matchedInterests:[],matchedInterestGroups:[],crossInterestCount:0,matchedIntentions:[]};
 const textTokens=new Set(tokens(text)),groups=matchInterestGroups(profile.interests??[],textTokens),matchedInterestGroups=groups.filter(x=>x.matched),matchedInterests=matchedInterestGroups.map(x=>x.interest),active=(intentions??[]).filter(i=>(i.status??'active')==='active'),matchedIntentions=[];let intentionScore=0;
 for(const i of active){const terms=uniq([...(i.keywords??[]),i.title].flatMap(tokens)),hits=overlap(terms,textTokens),loc=i.location&&candidate.location&&norm(i.location)===norm(candidate.location);if(hits.length||loc){matchedIntentions.push({id:i.id??null,title:i.title,matchedTerms:hits,locationMatch:!!loc,priority:i.priority??3});intentionScore=Math.max(intentionScore,(hits.length/Math.max(1,terms.length))*((i.priority??3)/5));}}
 const interestScore=matchedInterestGroups.length/Math.max(1,groups.length),crossInterestCount=matchedInterestGroups.length,crossInterestBonus=crossInterestCount>=2?Math.min(.12,(crossInterestCount-1)*.06):0,freshness=Number.isFinite(candidate.freshnessScore)?Math.max(0,Math.min(1,candidate.freshnessScore)):.35,quality=Number.isFinite(candidate.qualityScore)?Math.max(0,Math.min(1,candidate.qualityScore)):.5,hasPersonalSignal=matchedIntentions.length>0||matchedInterestGroups.length>0;
 const score=hasPersonalSignal?Math.min(1,.55*intentionScore+.2*interestScore+.15*quality+.1*freshness+crossInterestBonus):0,reasons=[];
 if(matchedIntentions.length)reasons.push(`Совпало с активным намерением: ${matchedIntentions.map(x=>x.title).join(', ')}`);
 if(matchedInterests.length)reasons.push(`Совпали интересы: ${matchedInterests.join(', ')}`);
 if(crossInterestCount>=2)reasons.push(`Пересечение ${crossInterestCount} интересов пользователя`);
 if(candidate.location&&profile.location?.city&&norm(candidate.location)===norm(profile.location.city))reasons.push(`Подходит по городу: ${candidate.location}`);
 if(!reasons.length)reasons.push('Нет подтверждённого совпадения с интересами или активными намерениями');
 return{accepted:score>=.12,score:Number(score.toFixed(4)),reason:score>=.12?'profile_match':'weak_match',explanations:reasons,matchedInterests,matchedInterestGroups,crossInterestCount,matchedIntentions};
}
export function rankForProfile(candidates,profile={},intentions=[],{limit=20,minimumScore=.12}={}){return candidates.map(candidate=>({candidate,match:matchCandidate(candidate,profile,intentions)})).filter(x=>x.match.accepted&&x.match.score>=minimumScore).sort((a,b)=>b.match.score-a.match.score).slice(0,limit);}
