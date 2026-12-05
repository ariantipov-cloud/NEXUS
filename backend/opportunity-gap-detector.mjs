const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const list=v=>Array.isArray(v)?v:[];
const words=v=>String(v??'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[];
const unique=v=>[...new Set(v)];
const DEMAND=[
 ['unmet_need',/\b(need|needs|demand|looking for|seeking|shortage|lack of|pain point|problem|complaint|нужен|нужна|нужно|ищут|спрос|не хватает|неудобно|проблема|жалоб|дефицит)\b/iu],
 ['cost_pressure',/\b(expensive|too costly|high cost|overpriced|дорого|дорогой|высокая стоимость|затратн)\b/iu],
 ['access_barrier',/\b(unavailable|inaccessible|hard to access|not available|недоступ|нет доступа|не работает в|сложно получить)\b/iu],
 ['manual_work',/\b(manual|repetitive|time-consuming|labor intensive|ручн\w*|повторяющ\w*|тратят время|много времени)\b/iu]
];
const SUPPLY=[
 ['technology',/\b(api|sdk|platform|software|tool|model|automation|technology|технолог|платформ|сервис|программ|автоматизац|модель|инструмент)\b/iu],
 ['capability',/\b(can now|enables|capable of|supports|launches|released|умеет|позволяет|запустил|выпустил|доступна технология|поддерживает)\b/iu],
 ['resource',/\b(capacity|infrastructure|facility|funding|team|supplier|ресурс|мощност|инфраструктур|финансирован|команд|поставщик)\b/iu]
];
const domainPatterns={
 tourism:/touris|travel|hotel|booking|excursion|туризм|турист|отел|экскурс|путешеств/i,
 software:/software|saas|api|developer|automation|ai |artificial intelligence|программ|разработ|автоматизац|ии\b/i,
 finance:/bank|payment|fintech|credit|insurance|банк|платеж|финанс|кредит|страхован/i,
 healthcare:/health|medical|clinic|patient|medicine|здрав|медицин|клиник|пациент|лечени/i,
 energy:/energy|solar|battery|grid|power|энерг|солнеч|аккумулятор|электросет/i,
 logistics:/logistic|shipping|delivery|warehouse|supply chain|логист|достав|склад|цепочк постав/i,
 education:/education|learning|school|course|student|образован|обучен|школ|курс|студент/i,
 agriculture:/agri|farm|crop|food production|сельск|ферм|урожай|аграр|пищев/i,
 media:/media|creator|video|content|stream|медиа|автор|видео|контент|стрим/i,
 manufacturing:/manufactur|factory|industrial|production|производств|завод|промышлен/i
};
function classify(text,explicit,patterns){
 const found=[];
 for(const [type,pattern] of patterns)if(pattern.test(text))found.push({type,confidence:.62,source:'text_pattern'});
 for(const item of list(explicit)){const value=typeof item==='string'?item:item?.type??item?.label??item?.name;if(value)found.push({type:String(value).toLowerCase(),confidence:clamp(Number(item?.confidence??.9)),source:'structured_metadata'});}
 return unique(found.map(x=>x.type)).map(type=>found.find(x=>x.type===type));
}
export function extractOpportunitySignals(signal={}){
 const text=[signal.title,signal.summary,signal.description,signal.body,signal.content?.title,signal.content?.summary,signal.content?.body].filter(Boolean).join(' ');
 const demand=classify(text,[...list(signal.demandSignals),...list(signal.needs),...list(signal.problems)],DEMAND);
 const supply=classify(text,[...list(signal.supplySignals),...list(signal.capabilities),...list(signal.solutions)],SUPPLY);
 const domainValues=[signal.domain,signal.industry,signal.category,...list(signal.domains),...list(signal.tags),...list(signal.topics)].filter(Boolean).map(String);
 const domains=unique([...domainValues.map(x=>x.toLowerCase()),...Object.entries(domainPatterns).filter(([,p])=>p.test(text)).map(([k])=>k)]);
 return {id:String(signal.id??''),title:String(signal.title??''),text,source:String(signal.source??signal.provider??signal.sourceType??'unknown').toLowerCase(),url:signal.url??null,publishedAt:signal.publishedAt??signal.published_at??null,demand,supply,domains,entities:list(signal.entities).map(x=>typeof x==='string'?x:x?.name).filter(Boolean),explicitDemand:list(signal.demandSignals).length+list(signal.needs).length+list(signal.problems).length>0,explicitSupply:list(signal.supplySignals).length+list(signal.capabilities).length+list(signal.solutions).length>0,raw:signal};
}
export function detectOpportunityGaps(signals=[]){
 const extracted=signals.map(extractOpportunitySignals),out=[];
 for(const row of extracted){
  if(!row.demand.length)continue;
  const linked=extracted.filter(other=>other.id!==row.id&&other.supply.length);
  if(!linked.length&& !row.supply.length)continue;
  const partners=linked.length?linked:[row];
  const supplyTypes=unique(partners.flatMap(x=>x.supply.map(y=>y.type)));
  const demandTypes=row.demand.map(x=>x.type);
  const overlapScore=supplyTypes.length?clamp(.35+Math.min(.4,supplyTypes.length*.12)+Math.min(.25,partners.length*.08)):.3;
  out.push({kind:'demand_supply_gap',gapType:row.demand.some(x=>x.type==='access_barrier')?'access_gap':row.demand.some(x=>x.type==='cost_pressure')?'cost_gap':row.demand.some(x=>x.type==='manual_work')?'capability_gap':'demand_gap',demandSignalIds:[row.id],supplySignalIds:partners.map(x=>x.id),demandTypes,supplyTypes,domains:unique([...row.domains,...partners.flatMap(x=>x.domains)]),evidence:[row,...partners].filter((x,i,a)=>a.findIndex(y=>y.id===x.id)===i).map(x=>({id:x.id,source:x.source,url:x.url,title:x.title,publishedAt:x.publishedAt})),compatibility:overlapScore,structured:row.explicitDemand||partners.some(x=>x.explicitSupply),problem:row.demand.map(x=>x.type).join(', '),solution:partners.flatMap(x=>x.supply.map(y=>y.type)).join(', ')});
 }
 return out;
}
export {domainPatterns};
