/**
 * NEXUS retrieval core v4: query constraints, conservative matching, explainable ranking.
 * Dependency-free reference implementation. Not deployed.
 */
const STOP = new Set((
 'в во на по для с со из к ко у о об от до при и или а но за под над между около '+
 'the a an in on at for to of with from by and or is are was were be this that '+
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
const NEUTRAL_PAIR_FRAMES = [
 {prefix:['what','is','the','relationship','between'],joiner:'and'},
 {prefix:['как','связаны'],joiner:'и'}
];
function neutralPairScoringQuery(raw){
 const original=String(raw??'').trim().replace(/\s+/g,' '),tokens=tokenize(original);
 for(const frame of NEUTRAL_PAIR_FRAMES){
  if(!frame.prefix.every((token,index)=>tokens[index]===token))continue;
  const remainder=tokens.slice(frame.prefix.length),joins=remainder.map((token,index)=>token===frame.joiner?index:-1).filter(index=>index>=0);
  if(joins.length!==1)return original;
  const join=joins[0],left=remainder.slice(0,join),right=remainder.slice(join+1);
  if(!meaningful(left.join(' ')).length||!meaningful(right.join(' ')).length)return original;
  return [...left,...right].join(' ');
 }
 const joins=tokens.map((token,index)=>token==='and'||token==='и'?index:-1).filter(index=>index>=0);
 if(joins.length!==1)return original;
 const join=joins[0],left=tokens.slice(0,join),right=tokens.slice(join+1);
 if(!meaningful(left.join(' ')).length||!meaningful(right.join(' ')).length)return original;
 return [...left,...right].join(' ');
}
const sameTerm = (a,b) => {
 const x=stem(a),y=stem(b);
 if(x===y) return true;
 const min=Math.min(x.length,y.length);
 let n=0; while(n<min&&x[n]===y[n]) n++;
 return min>=8&&n>=7&&n/Math.max(x.length,y.length)>=.8;
};
const hasTerm = (tokens,term)=>tokens.some(t=>sameTerm(t,term));
function detectLanguage(raw){const value=String(raw??'').normalize('NFKC');const ru=(value.match(/[а-яё]/gi)??[]).length,en=(value.match(/[a-z]/gi)??[]).length;return ru>en?'ru':en>ru?'en':'und';}
function extractLocations(raw){return LOCATION_ALIASES.filter(x=>x.re.test(raw)).map(x=>x.key);}
function extractDate(raw){
 const q=raw.toLocaleLowerCase();
 if(/сегодня|завтра|вчера|today|tomorrow|yesterday|tonight/.test(q)) return '48h';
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
 return {category:transaction?'classifieds':event?'local_events':'general',sourceScope:telegram?'telegram':'all',dateFilter:extractDate(raw),locations,requiresLocation:locations.length>0};
}
export function buildQueryPlan(raw,{maxVariants=3,semanticVariants=[],intent:upstreamIntent=null,requiredLocation=null}={}){
 const original=String(raw??'').trim().replace(/\s+/g,' ');
 if(!original)return {original,language:'und',anchors:[],retrievalAnchors:[],scoringAnchors:[],scoringQuery:'',variants:[],execution:[],intent:detectIntent('')};
 const language=detectLanguage(original);
 const inferred=detectIntent(original);
 const suppliedLocations=requiredLocation ? [requiredLocation] :
   (upstreamIntent?.location ? [upstreamIntent.location] :
    (Array.isArray(upstreamIntent?.locations) ? upstreamIntent.locations : []));
 const normalizedLocations=suppliedLocations.map(value=>{
  const rawValue=String(value).trim();
  const alias=LOCATION_ALIASES.find(x=>x.key===rawValue || x.re.test(rawValue));
  return alias?.key ?? rawValue;
 }).filter(Boolean);
 const intent={...inferred,...(upstreamIntent??{}),locations:normalizedLocations.length?unique(normalizedLocations):inferred.locations,requiresLocation:normalizedLocations.length>0||inferred.requiresLocation};
 const retrievalAnchors=unique(meaningful(original));
 const scoringQuery=neutralPairScoringQuery(original);
 const scoringAnchors=unique(meaningful(scoringQuery));
 const variants=[];
 const add=(query,source)=>{
  const value=String(query??'').trim().replace(/\s+/g,' ');
  const words=meaningful(value);
  if(words.length<1)return;
  if(source==='semantic'?words.length<2:!retrievalAnchors.every(a=>words.some(w=>sameTerm(w,a))))return;
  if(!variants.some(v=>v.query.toLocaleLowerCase()===value.toLocaleLowerCase()))variants.push({query:value,source});
 };
 add(original,'exact');
 const compact=retrievalAnchors.join(' ');
 if(retrievalAnchors.length>1&&compact.toLocaleLowerCase()!==original.toLocaleLowerCase())add(compact,'stopword_compaction');
 for(const candidate of semanticVariants)add(candidate,'semantic');
 const safe=variants.slice(0,Math.max(1,maxVariants));
 return {original,language,anchors:retrievalAnchors,retrievalAnchors,scoringAnchors,scoringQuery,variants:safe,execution:safe.map((v,index)=>({...v,priority:index+1})),intent};
}
export function scoreCandidate(plan,candidate={}){
 const anchors=plan?.scoringAnchors??plan?.anchors??[];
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
 const phraseQuery=tokenize(plan.scoringQuery??plan.original).join(' ');
 const phrase=phraseQuery&&tokenize(candidate.title).join(' ').includes(phraseQuery)?.08:0;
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
 if(intent.sourceScope==='telegram'||intent.sourceScope==='web'){
  const provider=String(candidate.provider??candidate.source??'').toLowerCase();
  const isTelegram=/telegram/.test(provider)||String(candidate.url??'').toLowerCase().includes('t.me/');
  const valid=intent.sourceScope==='telegram'?isTelegram:!isTelegram;
  source=valid?'pass':'reject';if(!valid)reasons.push('source_scope_mismatch');
 }else if(intent.sourceScope==='official'){
  let host='';try{host=new URL(String(candidate.url??'')).hostname.toLowerCase().replace(/^www\./,'');}catch{}
  const provider=String(candidate.provider??candidate.source??'').toLowerCase();
  const official=provider==='official'||host==='europa.eu'||host.endsWith('.europa.eu')||/(^|\.)(gov|gouv|go|gob)(\.[a-z]{2,3})*$/i.test(host);
  source=official?'pass':'reject';if(!official)reasons.push('official_source_unverified');
 }
 const requestedLocations=Array.isArray(intent.locations)?intent.locations:(intent.location?[intent.location]:[]);
 if(requestedLocations.length){
  const locationText=`${candidate.location??candidate.city??''} ${candidate.title??''} ${candidate.body??''} ${candidate.snippet??''}`;
  for(const requested of requestedLocations){
   const value=String(requested??'').trim();if(!value)continue;
   const alias=LOCATION_ALIASES.find(rule=>rule.key===value||rule.re.test(value));
   const matched=alias?alias.re.test(locationText):tokenize(value).every(token=>hasTerm(tokenize(locationText),token));
   if(!matched)reasons.push('required_location_missing:'+value.slice(0,80));
  }
 }
 const windowDays=intent.dateFilter==='48h'?2:intent.dateFilter==='7d'?7:intent.dateFilter==='30d'?30:null;
 if(windowDays!==null){
  const raw=candidate.publishedAt??candidate.published_at??candidate.timestamp;
  const ts=typeof raw==='number'?(raw<1e12?raw*1000:raw):Date.parse(raw??'');
  if(Number.isFinite(ts)){date=ts<=now&&now-ts<=windowDays*86400000?'pass':'reject';if(date==='reject')reasons.push('date_window_mismatch');}
  else{date='unverified';reasons.push('date_unverified');}
 }
 if(intent.category&&intent.category!=='general'){
  const got=String(candidate.category??'').toLowerCase();
  category=got?(got===String(intent.category).toLowerCase()?'pass':'reject'):'unknown';
  if(category==='reject')reasons.push('category_mismatch');
 }
 return {accepted:reasons.length===0,source,date,category,reasons};
}
export const RANK_CANDIDATE_REJECTION_CODES=Object.freeze([
 'constraint_must_have_missing','constraint_must_not_have_present','constraint_source_scope_mismatch','constraint_official_source_unverified',
 'constraint_required_location_missing','constraint_date_window_mismatch','constraint_date_unverified','constraint_category_mismatch','constraint_other',
 'score_empty_query','score_required_location_missing','score_insufficient_topic_evidence','score_missing_context_anchors','score_topic_not_visible_in_title','score_weak_overall_match','score_other',
 'duplicate_candidate','rank_limit_exceeded'
]);
const rankCandidateRejectionCodeSet=new Set(RANK_CANDIDATE_REJECTION_CODES);
function constraintRejectionCode(reason){
 const name=String(reason??'').split(':',1)[0],code=`constraint_${name}`;
 return rankCandidateRejectionCodeSet.has(code)?code:'constraint_other';
}
function reportRankRejection(onReject,code,candidate){if(typeof onReject==='function'&&rankCandidateRejectionCodeSet.has(code))onReject(code,candidate);}
export function rankCandidates(plan,candidates=[],{limit=30,onReject=null}={}){
 const seen=new Set();
 const eligible=candidates.map(candidate=>({...candidate,constraints:evaluateCandidateConstraints(plan,candidate),match:scoreCandidate(plan,candidate)}))
  .filter(x=>{
   if(!x.constraints.accepted){reportRankRejection(onReject,constraintRejectionCode(x.constraints.reasons[0]),x);return false;}
   if(!x.match.accepted){const code=`score_${x.match.reason}`;reportRankRejection(onReject,rankCandidateRejectionCodeSet.has(code)?code:'score_other',x);return false;}
   return true;
  }).sort((a,b)=>b.match.score-a.match.score)
  .filter(x=>{const key=String(x.canonicalUrl??x.url??`${x.title}|${x.body}`).split('#')[0].replace(/[?&](utm_[^=]+|ref|fbclid)=[^&]*/gi,'').toLowerCase();if(seen.has(key)){reportRankRejection(onReject,'duplicate_candidate',x);return false;}seen.add(key);return true;});
 const selected=eligible.slice(0,limit);
 for(const candidate of eligible.slice(limit))reportRankRejection(onReject,'rank_limit_exceeded',candidate);
 return selected;
}
