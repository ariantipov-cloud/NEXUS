const tokens=s=>(String(s??'').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[]);
const uniq=a=>[...new Set(a)],overlap=(a,b)=>a.filter(x=>b.has(x)),norm=s=>String(s??'').normalize('NFKC').toLocaleLowerCase().trim();
function candidateText(c){return [c.title,c.body,c.summary,c.category,c.location].filter(Boolean).join(' ');}
function hasAny(text,terms){const t=new Set(tokens(text));return terms.some(x=>tokens(x).some(w=>t.has(w)));}
export function matchCandidate(candidate,profile={},intentions=[]){
 const text=candidateText(candidate),blocked=(profile.exclusions??[]).filter(x=>hasAny(text,[x]));
 if(blocked.length)return {accepted:false,score:0,reason:'excluded_by_user',explanations:blocked.map(x=>`Исключено настройкой пользователя: ${x}`),matchedInterests:[],matchedIntentions:[]};
 const interests=uniq((profile.interests??[]).flatMap(tokens)),textTokens=new Set(tokens(text)),matchedInterests=overlap(interests,textTokens);
 const active=(intentions??[]).filter(i=>(i.status??'active')==='active'),matchedIntentions=[];let intentionScore=0;
 for(const i of active){const terms=uniq([...(i.keywords??[]),i.title].flatMap(tokens)),hits=overlap(terms,textTokens),loc=i.location&&candidate.location&&norm(i.location)===norm(candidate.location);
  if(hits.length||loc){matchedIntentions.push({id:i.id??null,title:i.title,matchedTerms:hits,locationMatch:!!loc,priority:i.priority??3});intentionScore=Math.max(intentionScore,(hits.length/Math.max(1,terms.length))*((i.priority??3)/5));}}
 const interestScore=matchedInterests.length/Math.max(1,interests.length),freshness=Number.isFinite(candidate.freshnessScore)?Math.max(0,Math.min(1,candidate.freshnessScore)):0.35,quality=Number.isFinite(candidate.qualityScore)?Math.max(0,Math.min(1,candidate.qualityScore)):0.5;
 const hasPersonalSignal=matchedIntentions.length>0||matchedInterests.length>0;
 const score=hasPersonalSignal?Math.min(1,0.55*intentionScore+0.2*interestScore+0.15*quality+0.1*freshness):0,reasons=[];
 if(matchedIntentions.length)reasons.push(`Совпало с активным намерением: ${matchedIntentions.map(x=>x.title).join(', ')}`);
 if(matchedInterests.length)reasons.push(`Совпали интересы: ${matchedInterests.join(', ')}`);
 if(candidate.location&&profile.location?.city&&norm(candidate.location)===norm(profile.location.city))reasons.push(`Подходит по городу: ${candidate.location}`);
 if(!reasons.length)reasons.push('Нет подтверждённого совпадения с интересами или активными намерениями');
 return {accepted:score>=0.12,score:Number(score.toFixed(4)),reason:score>=0.12?'profile_match':'weak_match',explanations:reasons,matchedInterests,matchedIntentions};
}
export function rankForProfile(candidates,profile={},intentions=[],{limit=20,minimumScore=0.12}={}){
 return candidates.map(candidate=>({candidate,match:matchCandidate(candidate,profile,intentions)})).filter(x=>x.match.accepted&&x.match.score>=minimumScore).sort((a,b)=>b.match.score-a.match.score).slice(0,limit);
}
