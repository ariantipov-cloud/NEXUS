/**
 * NEXUS retrieval core v4: query constraints, conservative matching, explainable ranking.
 * Dependency-free reference implementation. Not deployed.
 */
const STOP = new Set((
 'в во на по для с со из к ко у о об от до при и или а но за под над между около '+
 'the a an in on at near around for to of with from by and or is are was were be this that '+
 'найди найти покажи поиск ищу мне пожалуйста канал каналы телеграм telegram latest recent'
).split(/\s+/));
const TEMPORAL = new Set(('сегодня завтра вчера сейчас сегодня вечером сегодня утром на выходных выходные этой неделе на этой неделе в этом месяце за месяц последние 30 дней today tomorrow yesterday tonight this weekend this week this month last month past 30 days').split(/\s+/));
const RU_SUFFIXES = ['иями','ями','ами','ного','ному','ная','ное','ных','ным','ный','ной','его','ого','ему','ому','иях','ах','ях','иям','ием','ией','ыми','ими','ать','ять','ить','еть','ться','ов','ев','ей','ам','ям','ом','ем','ой','ый','ий','ая','яя','ое','ее','ые','ие','ую','юю','а','я','ы','и','у','ю','е','о'];
const EN_SUFFIXES = ['ingly','edly','ation','ments','ment','ness','ing','ers','ies','ied','ed','es','s'];
const LOCATION_ALIASES = [
 {key:'nha_trang',re:/нячанг|нячанга|нячанге|nha\s*trang/i},
 {key:'hanoi',re:/ханой|ханое|ханоя|hanoi/i},
 {key:'ho_chi_minh',re:/хошимин|сайгон|ho\s*chi\s*minh|saigon/i},
 {key:'vietnam',re:/вьетнам|вьетнаме|vietnam/i},
 {key:'moscow',re:/москв[аыеу]|moscow/i},
 {key:'saint_petersburg',re:/санкт.?петербург|питер|st\.?\s*petersburg/i},
 {key:'da_lat',re:/далат|да\s*лат|da\s*lat/i},
 {key:'seoul',re:/сеул[ае]|seoul/i},
 {key:'south_korea',re:/южн[аяе]\s*коре[еяе]|south\s*korea/i}
];
const tokenize = v => String(v??'').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
const stem = t => {
 if (/^[а-яё]+$/i.test(t)) { for (const s of RU_SUFFIXES) if(t.length-s.length>=3&&t.endsWith(s)) return t.slice(0,-s.length); }
 if (/^[a-z]+$/i.test(t)) { for (const s of EN_SUFFIXES) if(t.length-s.length>=4&&t.endsWith(s)) return t.slice(0,-s.length); }
 return t;
};
const unique = xs => [...new Set(xs)];
const meaningful = v => tokenize(v).filter(t=>!STOP.has(t)&&!TEMPORAL.has(t)&&t.length>1);
const sameTerm = (a,b) => {
 const x=stem(a),y=stem(b);
 if(x===y) return true;
 const min=Math.min(x.length,y.length);
 let n=0; while(n<min&&x[n]===y[n]) n++;
 return min>=8&&n>=7&&n/Math.max(x.length,y.length)>=.8;
};
const hasTerm = (tokens,term)=>tokens.some(t=>sameTerm(t,term));
function detectLanguage(raw){
 const text=String(raw??'').normalize('NFKC');
 const letters=text.match(/\p{L}/gu)??[];
 if(!letters.length)return 'und';
 const count=re=>[...text.matchAll(re)].length;
 const scripts=[
  ['ja',/[ぁ-ゟ゠-ヿ]/gu],
  ['ko',/[가-힯㄰-㆏]/gu],
  ['ar',/[\u0600-\u06ff\u0750-\u077f]/gu],
  ['hi',/[\u0900-\u097f]/gu],
  ['th',/[\u0e00-\u0e7f]/gu],
  ['he',/[\u0590-\u05ff]/gu],
  ['el',/[\u0370-\u03ff]/gu]
 ];
 let winner='und',winnerCount=0;
 for(const [language,pattern] of scripts){const n=count(pattern);if(n>winnerCount){winner=language;winnerCount=n;}}
 if(winnerCount>=Math.max(2,letters.length*.2))return winner;
 const hanCount=count(/[\\u4e00-\\u9fff]/gu);
 if(hanCount>=Math.max(2,letters.length*.5))return 'zh';
 const cyrillic=letters.filter(x=>/[\u0400-\u052f]/u.test(x)).length;
 const latin=letters.filter(x=>/[a-z]/iu.test(x)).length;
 if(cyrillic>latin){
  const lower=text.toLocaleLowerCase();
  if(/[іїєґ]/u.test(lower))return 'uk';
  if(/[ъщьюя]/u.test(lower))return 'ru';
  if(/[ђјљњћџ]/u.test(lower))return 'sr';
  if(/[ъщ]/u.test(lower)&&/ Българ|българ|ъщ/u.test(lower))return 'bg';
  return 'ru';
 }
 if(latin>cyrillic)return 'en';
 return 'und';
}
const GENERIC_LOCATION_STOP=new Set('the this next last today tomorrow tonight weekend week month year events event meetup meetups concerts concert news latest recent buy buying sell sale rent rental lease for to with and or near me internet online world network интернете онлайн мире сети мероприятие мероприятия концерт концерты афиша сегодня завтра выходные неделе месяц купить куплю продать продажа аренда снять ищу найди найти'.split(' '));
function extractLocations(raw){
 const source=String(raw??'');
 const known=LOCATION_ALIASES.filter(x=>x.re.test(source)).map(x=>x.key);
 const found=[...known];
 const addPhrase=value=>{
  const parts=String(value??'').split(/\s+(?:and|or|и|или)\s+|[,;]\s*/iu);
  for(const part of parts){
   if(LOCATION_ALIASES.some(alias=>alias.re.test(part)))continue;
   const words=part.trim().split(/\s+/u),location=[];
   for(const word of words){const token=word.toLocaleLowerCase().replace(/[.!?]+$/u,'');if(GENERIC_LOCATION_STOP.has(token))break;location.push(word.replace(/[.!?]+$/u,''));}
   if(location.length&&location.length<=3){
    const value=location.join(' ').trim();
    if(value&&!found.some(x=>x.toLocaleLowerCase()===value.toLocaleLowerCase()))found.push(value);
   }
  }
 };
 // Explicit comparisons are important: a query can intentionally span several countries.
 const between=source.match(/\bbetween\s+([\p{L}][\p{L}'-]*(?:\s+[\p{L}][\p{L}'-]*){0,2})\s+and\s+([\p{L}][\p{L}'-]*(?:\s+[\p{L}][\p{L}'-]*){0,2})/iu);
 if(between){addPhrase(between[1]);addPhrase(between[2]);}
 const patterns=[
  /(?:\b(?:in|near|around|at|across)\s+)([\p{L}][\p{L}'-]*(?:\s+[\p{L}][\p{L}'-]*){0,3})/giu,
  /(?:^|\s)(?:в|во|около|возле|рядом\s+с|недалеко\s+от)\s+([\p{L}][\p{L}'-]*(?:\s+[\p{L}][\p{L}'-]*){0,3})/giu
 ];
 for(const pattern of patterns){for(const match of source.matchAll(pattern))addPhrase(match[1]);}
 return unique(found).slice(0,5);
}
function extractDate(raw){
 const q=raw.toLocaleLowerCase();
 if(/завтра|tomorrow/.test(q)) return 'future_48h';
 if(/сегодня|вчера|today|yesterday|tonight/.test(q)) return '48h';
 if(/на выходных|выходные|this weekend/.test(q)) return '7d';
 if(/на этой неделе|этой неделе|this week/.test(q)) return '7d';
 if(/за месяц|последние 30 дней|last month|past 30 days/.test(q)) return '30d';
 return 'none';
}
function detectIntent(raw){
 const q=raw.toLocaleLowerCase();
 const transaction=/купить|продать|продаю|аренд|снять|куплю|ищу.*(?:купить|аренд)|for sale|buy|sell|rent|lease|looking to buy/.test(q);
 const event=/афиша|мероприят|концерт|выставк|мастер.?класс|куда сходить|things to do|events|meetup|встречи/.test(q);
 const telegram=/telegram|телеграм|телеграме|канал|каналы|группа в тг/.test(q);
 const locations=extractLocations(raw);
 const localScope=/(?:\bnear me\b|\bnearby\b|\baround me\b|\bclose to me\b|рядом со мной|поблизости|рядом со мной|рядом$)/iu.test(q);
 return {category:transaction?'classifieds':event?'local_events':'general',sourceScope:telegram?'telegram':'all',dateFilter:extractDate(raw),scope:localScope?'local':'global',locations,requiresLocation:locations.length>0||localScope};
}
export function buildQueryPlan(raw,{maxVariants=3,semanticVariants=[],intent:upstreamIntent=null,requiredLocation=null}={}){
 const original=String(raw??'').trim().replace(/\s+/g,' ');
 if(!original)return {original,language:'und',anchors:[],variants:[],execution:[],intent:detectIntent('')};
 const language=detectLanguage(original);
 const inferred=detectIntent(original);
 // An explicit place in the user's query outranks any inferred profile/default location.
 const explicitLocalScope=inferred.scope==='local'||upstreamIntent?.useUserLocation===true||upstreamIntent?.scope==='local';
 // A profile/current location is context, never an implicit global-search filter.
 const contextualLocations=explicitLocalScope
   ? (requiredLocation ? [requiredLocation] : upstreamIntent?.location ? [upstreamIntent.location] : Array.isArray(upstreamIntent?.locations) ? upstreamIntent.locations : [])
   : [];
 const suppliedLocations=inferred.locations.length?inferred.locations:contextualLocations;
 const normalizedLocations=suppliedLocations.map(value=>{
  const rawValue=String(value).trim();
  const alias=LOCATION_ALIASES.find(x=>x.key===rawValue || x.re.test(rawValue));
  return alias?.key ?? rawValue;
 }).filter(Boolean);
 const intent={...inferred,...(upstreamIntent??{}),scope:explicitLocalScope?'local':'global',locations:normalizedLocations.length?unique(normalizedLocations):inferred.locations,requiresLocation:normalizedLocations.length>0||inferred.requiresLocation||explicitLocalScope};
 const anchors=unique(meaningful(original));
 const variants=[];
 const add=(query,source)=>{
  const value=String(query??'').trim().replace(/\s+/g,' ');
  const words=meaningful(value);
  if(words.length<1||!anchors.every(a=>words.some(w=>sameTerm(w,a))))return;
  if(!variants.some(v=>v.query.toLocaleLowerCase()===value.toLocaleLowerCase()))variants.push({query:value,source});
 };
 add(original,'exact');
 const compact=anchors.join(' ');
 if(anchors.length>1&&compact.toLocaleLowerCase()!==original.toLocaleLowerCase())add(compact,'stopword_compaction');
 for(const candidate of semanticVariants)add(candidate,'semantic');
 const safe=variants.slice(0,Math.max(1,maxVariants));
 return {original,language,anchors,variants:safe,execution:safe.map((v,index)=>({...v,priority:index+1})),intent};
}
export function scoreCandidate(plan,candidate={}){
 const anchors=plan?.anchors??[];
 if(!anchors.length)return {score:0,accepted:false,reason:'empty_query',matchedAnchors:[],missingAnchors:anchors};
 const title=meaningful(candidate.title),body=meaningful(candidate.body),all=[...title,...body];
 const matched=anchors.filter(a=>hasTerm(all,a));
 const titleMatched=anchors.filter(a=>hasTerm(title,a));
 const bodyMatched=anchors.filter(a=>hasTerm(body,a));
 const anchorCoverage=matched.length/anchors.length,titleCoverage=titleMatched.length/anchors.length,bodyCoverage=bodyMatched.length/anchors.length;
 const locKeys=plan.intent?.locations??[];
 const candidatePlace=String(candidate.location??candidate.city??'');
 const locationText=`${candidate.title??''} ${candidate.body??''} ${candidatePlace}`;
 const locationMatched=locKeys.filter(key=>{
  const rule=LOCATION_ALIASES.find(x=>x.key===key);
  return rule ? rule.re.test(locationText) : tokenize(locationText).some(t=>tokenize(key).some(k=>sameTerm(t,k)));
 });
 const locationCoverage=locKeys.length?locationMatched.length/locKeys.length:null;
 const locationTokens=new Set(locKeys.flatMap(key=>tokenize(String(key).replace(/_/g,' '))));
 const topicAnchors=anchors.filter(a=>!locationTokens.has(a)&&!LOCATION_ALIASES.some(rule=>rule.re.test(a)));
 const topicMatched=topicAnchors.filter(a=>hasTerm(all,a));
 const topicCoverage=topicAnchors.length?topicMatched.length/topicAnchors.length:anchorCoverage;
 const phrase=tokenize(candidate.title).join(' ').includes(tokenize(plan.original).join(' '))?.08:0;
 const score=Math.max(0,Math.min(1,anchorCoverage*.48+titleCoverage*.32+bodyCoverage*.12+phrase+(locationCoverage===null?0:locationCoverage*.08)));
 let reason='strong_topic_match';
 if(locationCoverage===0)reason='required_location_missing';
 else if(topicCoverage<.6)reason='insufficient_topic_evidence';
 else if(anchorCoverage<.55)reason='missing_context_anchors';
 else if(titleCoverage<.2)reason='topic_not_visible_in_title';
 else if(score<.43)reason='weak_overall_match';
 return {score,accepted:reason==='strong_topic_match',reason,anchorCoverage,titleCoverage,bodyCoverage,topicCoverage,locationCoverage,matchedAnchors:matched,missingAnchors:anchors.filter(a=>!hasTerm(all,a)),matchedLocations:locationMatched};
}
export function evaluateCandidateConstraints(plan,candidate={},now=Date.now()){
 const intent=plan?.intent??{},reasons=[];
 const evidence=meaningful([candidate.title,candidate.body,candidate.snippet].filter(Boolean).join(' '));
 const hasConstraint=term=>{const parts=meaningful(term);return parts.length>0&&parts.every(part=>hasTerm(evidence,part)||(part.endsWith('er')&&evidence.some(token=>stem(token)===stem(part.slice(0,-2)))));};
 const missing=intent.mustHave??[];for(const term of missing)if(!hasConstraint(term))reasons.push('must_have_missing:'+String(term).slice(0,80));
 const forbidden=intent.mustNotHave??[];for(const term of forbidden)if(hasConstraint(term))reasons.push('must_not_have_present:'+String(term).slice(0,80));
 let source='unknown',date='unknown',category='unknown';
 if(intent.sourceScope==='telegram'){
  const provider=String(candidate.provider??candidate.source??'').toLowerCase();
  source=/telegram/.test(provider)||String(candidate.url??'').toLowerCase().includes('t.me/')?'pass':provider?'reject':'unknown';
  if(source==='reject')reasons.push('source_scope_mismatch');
 }
 const futureWindow=intent.dateFilter==='future_48h';
 const windowDays=futureWindow?2:intent.dateFilter==='48h'?2:intent.dateFilter==='7d'?7:intent.dateFilter==='30d'?30:null;
 if(windowDays!==null){
  const raw=candidate.eventAt??candidate.event_at??candidate.startDate??candidate.start_date??candidate.publishedAt??candidate.published_at??candidate.timestamp;
  const ts=typeof raw==='number'?(raw<1e12?raw*1000:raw):Date.parse(raw??'');
  if(Number.isFinite(ts)){const delta=ts-now;date=(futureWindow?delta>=0&&delta<=windowDays*86400000:delta<=0&&-delta<=windowDays*86400000)?'pass':'reject';if(date==='reject')reasons.push('date_window_mismatch');}
  else{date='unknown';reasons.push('date_window_unknown');}
 }
 if(intent.category&&intent.category!=='general'){
  const got=String(candidate.category??'').toLowerCase().replace(/[ -]+/g,'_');
  const expected=String(intent.category).toLowerCase().replace(/[ -]+/g,'_');
  const aliases={local_events:new Set(['local_events','local_event','events','event','meetup','meetups','concert','concerts']),classifieds:new Set(['classifieds','classified','marketplace','listing','listings','for_sale','real_estate'])};
  const compatible=aliases[expected]??new Set([expected]);
  category=got?(compatible.has(got)?'pass':'reject'):'unknown';
  if(category==='reject')reasons.push('category_mismatch');
 }
 return {accepted:reasons.length===0,source,date,category,reasons};
}
export function rankCandidates(plan,candidates=[],{limit=30}={}){
 const seen=new Set();
 return candidates.map(candidate=>({...candidate,constraints:evaluateCandidateConstraints(plan,candidate),match:scoreCandidate(plan,candidate)}))
  .filter(x=>x.constraints.accepted&&x.match.accepted).sort((a,b)=>b.match.score-a.match.score)
  .filter(x=>{
   let key=String(x.canonicalUrl??x.url??`${x.title}|${x.body}`);
   try{
    const u=new URL(key);
    if(!['http:','https:'].includes(u.protocol))return false;
    u.hash='';
    u.hostname=u.hostname.toLowerCase();
    if(u.hostname.startsWith('www.'))u.hostname=u.hostname.slice(4);
    if((u.protocol==='https:'&&u.port==='443')||(u.protocol==='http:'&&u.port==='80'))u.port='';
    for(const k of [...u.searchParams.keys()])if(/^(utm_.+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src)$/i.test(k))u.searchParams.delete(k);
    u.searchParams.sort();
    while(u.pathname.length>1&&u.pathname.endsWith('/'))u.pathname=u.pathname.slice(0,-1);
    key=u.toString();
   }catch{}
   key=key.toLowerCase();
   if(seen.has(key))return false;
   seen.add(key);
   return true;
  })
  .slice(0,limit);
}
