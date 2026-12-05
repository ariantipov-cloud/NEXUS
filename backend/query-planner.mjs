/**
 * NEXUS retrieval core v5.
 * Deterministic retrieval planning and evidence scoring. No fuzzy prefix guessing:
 * weak lexical similarity must never masquerade as a real opportunity.
 */
const STOP = new Set((
 'в во на по для с со из к ко у о об от до при и или а но за под над между около '+
 'the a an in on at for to of with from by and or is are was were be this that '+
 'найди найти покажи поиск ищу мне пожалуйста хочу нужен нужна нужно канал каналы телеграм telegram latest recent'
).split(/\\s+/));
const TEMPORAL = new Set(('сегодня завтра вчера сейчас вечером утром выходных выходные этой неделе на неделе этом месяце за месяц последние дней today tomorrow yesterday tonight weekend this week this month last month past days').split(' '));
const RU_SUFFIXES = ['иями','ями','ами','его','ого','ему','ому','иях','ах','ях','иям','ием','ией','ыми','ими','ать','ять','ить','еть','ться','ов','ев','ей','ам','ям','ом','ем','ой','ый','ий','ая','яя','ое','ее','ые','ие','ую','юю','а','я','ы','и','у','ю','е','о'];
const EN_SUFFIXES = ['ingly','edly','ation','ments','ment','ness','ing','ers','ies','ied','ed','es','s'];
const LOCATION_ALIASES = [
 {key:'nha_trang',re:/нячанг|нячанга|нячанге|nha\\s*trang/i},
 {key:'hanoi',re:/ханой|ханое|ханоя|hanoi/i},
 {key:'ho_chi_minh',re:/хошимин|сайгон|ho\\s*chi\\s*minh|saigon/i},
 {key:'vietnam',re:/вьетнам|вьетнаме|vietnam/i},
 {key:'moscow',re:/москв[аыеу]|moscow/i},
 {key:'saint_petersburg',re:/санкт.?петербург|питер|st\\.?\\s*petersburg/i},
 {key:'da_lat',re:/далат|да\\s*лат|da\\s*lat/i},
 {key:'seoul',re:/сеул[ае]|seoul/i},
 {key:'south_korea',re:/южн[аяе]\\s*коре[еяе]|south\\s*korea/i}
];
const tokenize = value => String(value??'').normalize('NFKC').toLocaleLowerCase().match(/[\\p{L}\\p{N}]+/gu)??[];
const stem = token => {
 if (/^[а-яё]+$/i.test(token)) { for(const suffix of RU_SUFFIXES) if(token.length-suffix.length>=4&&token.endsWith(suffix)) return token.slice(0,-suffix.length); }
 if (/^[a-z]+$/i.test(token)) { for(const suffix of EN_SUFFIXES) if(token.length-suffix.length>=4&&token.endsWith(suffix)) return token.slice(0,-suffix.length); }
 return token;
};
const unique = values => [...new Set(values)];
const meaningful = value => tokenize(value).filter(t=>!STOP.has(t)&&!TEMPORAL.has(t)&&t.length>1);
const sameTerm = (a,b) => stem(a)===stem(b);
const hasTerm = (tokens,term)=>tokens.some(t=>sameTerm(t,term));
function detectLanguage(raw){const tokens=tokenize(raw),ru=tokens.filter(x=>/[а-яё]/i.test(x)).length,en=tokens.filter(x=>/[a-z]/i.test(x)).length;return ru>en?'ru':en>ru?'en':'und';}
function extractLocations(raw){return LOCATION_ALIASES.filter(x=>x.re.test(raw)).map(x=>x.key);}
function extractDate(raw){
 const q=raw.toLocaleLowerCase();
 if(/сегодня|завтра|вчера|сейчас|today|tomorrow|yesterday|tonight/.test(q))return '48h';
 if(/на выходных|выходные|this weekend/.test(q))return '7d';
 if(/на этой неделе|этой неделе|this week/.test(q))return '7d';
 if(/за месяц|последние 30 дней|last month|past 30 days/.test(q))return '30d';
 return 'none';
}
function detectIntent(raw){
 const q=raw.toLocaleLowerCase();
 const transaction=/купить|продать|продаю|аренд|снять|куплю|ищу.*(?:купить|аренд)|for sale|buy|sell|rent|lease|looking to buy/.test(q);
 const event=/афиша|мероприят|концерт|выставк|мастер.?класс|куда сходить|things to do|events|meetup|встречи/.test(q);
 const telegram=/telegram|телеграм|канал|каналы|группа в тг/.test(q);
 const locations=extractLocations(raw);
 return {category:transaction?'classifieds':event?'local_events':'general',sourceScope:telegram?'telegram':'all',dateFilter:extractDate(raw),locations,requiresLocation:locations.length>0};
}
export function buildQueryPlan(raw,{maxVariants=4,semanticVariants=[],intent:upstreamIntent=null,requiredLocation=null}={}){
 const original=String(raw??'').trim().replace(/\\s+/g,' ');
 if(!original)return {original,language:'und',anchors:[],variants:[],execution:[],intent:detectIntent('')};
 const language=detectLanguage(original),inferred=detectIntent(original);
 const supplied=requiredLocation?[requiredLocation]:(upstreamIntent?.location?[upstreamIntent.location]:(Array.isArray(upstreamIntent?.locations)?upstreamIntent.locations:[]));
 const locations=supplied.map(value=>{const s=String(value).trim(),alias=LOCATION_ALIASES.find(x=>x.key===s||x.re.test(s));return alias?.key??s;}).filter(Boolean);
 const intent={...inferred,...(upstreamIntent??{}),locations:locations.length?unique(locations):inferred.locations,requiresLocation:locations.length>0||inferred.requiresLocation};
 const anchors=unique(meaningful(original));
 const variants=[];
 const add=(query,source)=>{
  const value=String(query??'').trim().replace(/\\s+/g,' ');
  if(!value)return;
  const words=meaningful(value);
  if(!words.length||!anchors.every(a=>words.some(w=>sameTerm(w,a))))return;
  if(!variants.some(v=>v.query.toLocaleLowerCase()===value.toLocaleLowerCase()))variants.push({query:value,source});
 };
 add(original,'exact');
 if(anchors.length>1)add(anchors.join(' '),'anchor_compaction');
 for(const candidate of semanticVariants){
  const value=typeof candidate==='string'?candidate:(candidate&&typeof candidate.topic==='string'?candidate.topic:'');
  if(value)add(value,'semantic');
 }
 return {original,language,anchors,variants:variants.slice(0,Math.max(1,maxVariants)),execution:variants.slice(0,Math.max(1,maxVariants)).map((v,index)=>({...v,priority:index+1})),intent};
}
export function scoreCandidate(plan,candidate={}){
 const anchors=plan?.anchors??[];
 if(!anchors.length)return {score:0,accepted:false,reason:'empty_query',matchedAnchors:[],missingAnchors:[]};
 const title=meaningful(candidate.title),body=meaningful(candidate.body),all=[...title,...body];
 const matched=anchors.filter(a=>hasTerm(all,a)),titleMatched=anchors.filter(a=>hasTerm(title,a)),bodyMatched=anchors.filter(a=>hasTerm(body,a));
 const anchorCoverage=matched.length/anchors.length,titleCoverage=titleMatched.length/anchors.length,bodyCoverage=bodyMatched.length/anchors.length;
 const locKeys=plan.intent?.locations??[];
 const locationText=[candidate.title,candidate.body,candidate.location,candidate.city].filter(Boolean).join(' ');
 const locationMatched=locKeys.filter(key=>{const rule=LOCATION_ALIASES.find(x=>x.key===key);return rule?rule.re.test(locationText):meaningful(locationText).some(t=>meaningful(key.replace(/_/g,' ')).some(k=>sameTerm(t,k)));});
 const locationCoverage=locKeys.length?locationMatched.length/locKeys.length:null;
 const locationTerms=new Set(locKeys.flatMap(key=>meaningful(key.replace(/_/g,' '))));
 const topicAnchors=anchors.filter(a=>!locationTerms.has(a)&&!LOCATION_ALIASES.some(rule=>rule.re.test(a)));
 const topicMatched=topicAnchors.filter(a=>hasTerm(all,a));
 const topicCoverage=topicAnchors.length?topicMatched.length/topicAnchors.length:anchorCoverage;
 const phraseTokens=tokenize(plan.original),titleTokens=tokenize(candidate.title);
 const phrase=phraseTokens.length>1&&titleTokens.join(' ').includes(phraseTokens.join(' '))?.10:0;
 const titleBoost=titleCoverage>=.75?.08:titleCoverage>=.5?.04:0;
 const score=Math.max(0,Math.min(1,anchorCoverage*.42+titleCoverage*.30+bodyCoverage*.14+topicCoverage*.08+titleBoost+phrase+(locationCoverage===null?0:locationCoverage*.08)));
 let reason='strong_topic_match';
 if(locationCoverage===0)reason='required_location_missing';
 else if(topicCoverage<.6)reason='insufficient_topic_evidence';
 else if(anchorCoverage<.55)reason='missing_context_anchors';
 else if(titleCoverage<.2)reason='topic_not_visible_in_title';
 else if(score<.43)reason='weak_overall_match';
 return {score:Number(score.toFixed(4)),accepted:reason==='strong_topic_match',reason,anchorCoverage,titleCoverage,bodyCoverage,topicCoverage,locationCoverage,matchedAnchors:matched,missingAnchors:anchors.filter(a=>!hasTerm(all,a)),matchedLocations:locationMatched};
}
export function evaluateCandidateConstraints(plan,candidate={},now=Date.now()){
 const intent=plan?.intent??{},reasons=[];let source='unknown',date='unknown',category='unknown';
 if(intent.sourceScope==='telegram'){
  const provider=String(candidate.provider??candidate.source??'').toLowerCase();
  source=/telegram/.test(provider)||String(candidate.url??'').toLowerCase().includes('t.me/')?'pass':provider?'reject':'unknown';
  if(source==='reject')reasons.push('source_scope_mismatch');
 }
 const windowDays=intent.dateFilter==='48h'?2:intent.dateFilter==='7d'?7:intent.dateFilter==='30d'?30:null;
 if(windowDays!==null){
  const raw=candidate.publishedAt??candidate.published_at??candidate.timestamp,ts=typeof raw==='number'?(raw<1e12?raw*1000:raw):Date.parse(raw??'');
  if(Number.isFinite(ts)){date=ts<=now&&now-ts<=windowDays*86400000?'pass':'reject';if(date==='reject')reasons.push('date_window_mismatch');}
 }
 if(intent.category&&intent.category!=='general'){
  const got=String(candidate.category??'').toLowerCase();
  category=got?(got===String(intent.category).toLowerCase()?'pass':'reject'):'unknown';
  if(category==='reject')reasons.push('category_mismatch');
 }
 return {accepted:reasons.length===0,source,date,category,reasons};
}
export function rankCandidates(plan,candidates=[],{limit=30}={}){
 const seen=new Set();
 return candidates.map(candidate=>({...candidate,constraints:evaluateCandidateConstraints(plan,candidate),match:scoreCandidate(plan,candidate)}))
  .filter(x=>x.constraints.accepted&&x.match.accepted)
  .sort((a,b)=>b.match.score-a.match.score)
  .filter(x=>{const key=String(x.canonicalUrl??x.url??`${x.title}|${x.body}`).split('#')[0].replace(/[?&](utm_[^=]+|ref|fbclid|gclid)=[^&]*/gi,'').toLowerCase();if(seen.has(key))return false;seen.add(key);return true;})
  .slice(0,limit);
}
