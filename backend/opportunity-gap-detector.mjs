import {linkObservationEvidence} from './evidence-links.mjs';
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const list=v=>Array.isArray(v)?v:[];
const unique=v=>[...new Set(v)];
const DEMAND=[
 ['unmet_need',/(need|needs|demand|looking for|seeking|shortage|lack of|pain point|problem|complaint|нужн\w*|ищ\w*|спрос\w*|не хватает|неудоб\w*|проблем\w*|жалоб\w*|дефицит\w*)/iu],
 ['cost_pressure',/(expensive|too costly|high cost|overpriced|дорого|дорогой|высокая стоимость|затратн)/iu],
 ['access_barrier',/(unavailable|inaccessible|hard to access|not available|недоступ|нет доступа|не работает в|сложно получить)/iu],
 ['manual_work',/(manual|repetitive|time-consuming|labor intensive|ручн\w*|повторяющ\w*|тратят время|много времени)/iu]
];
const SUPPLY=[
 ['technology',/(api|sdk|platform|software|tool|model|automation|technology|технолог|платформ|сервис|программ|автоматизац|модель|инструмент)/iu],
 ['capability',/(can now|enables|capable of|supports|launches|released|умеет|позволя\w*|запуска\w*|выпуска\w*|доступна технология|поддержива\w*)/iu],
 ['resource',/(capacity|infrastructure|facility|funding|team|supplier|ресурс|мощност|инфраструктур|финансирован|команд|поставщик)/iu]
];
/**
 * Domains are open-vocabulary metadata supplied by sources or entity extraction.
 * Never infer a fixed industry taxonomy from a few keywords in the body.
 */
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
 const domains=unique(domainValues.map(x=>x.toLowerCase().trim()).filter(Boolean));
 return {id:String(signal.id??''),title:String(signal.title??''),text,source:String(signal.source??signal.provider??signal.sourceType??'unknown').toLowerCase(),url:signal.url??null,publishedAt:signal.publishedAt??signal.published_at??null,demand,supply,domains,entities:list(signal.entities).map(x=>typeof x==='string'?x:x?.name).filter(Boolean),explicitDemand:list(signal.demandSignals).length+list(signal.needs).length+list(signal.problems).length>0,explicitSupply:list(signal.supplySignals).length+list(signal.capabilities).length+list(signal.solutions).length>0,raw:signal};
}
export function detectOpportunityGaps(signals=[],knowledgeGraph={}){
 const extracted=signals.map(extractOpportunitySignals),out=[];
 for(const row of extracted){
  if(!row.demand.length)continue;
  const linked=extracted.filter(other=>other.id!==row.id&&other.supply.length&&linkObservationEvidence(row.raw,other.raw,knowledgeGraph).linked);
  const partners=linked.length?linked:(row.supply.length?[row]:[]);
  if(!partners.length)continue;
  const links=partners.filter(x=>x.id!==row.id).map(x=>({observationId:x.id,...linkObservationEvidence(row.raw,x.raw,knowledgeGraph)}));
  const supplyTypes=unique(partners.flatMap(x=>x.supply.map(y=>y.type))),demandTypes=row.demand.map(x=>x.type);
  const evidenceRows=[row,...partners].filter((x,i,a)=>a.findIndex(y=>y.id===x.id)===i);
  const corroboration=links.length?Math.max(...links.map(x=>x.score)):1;
  const overlapScore=clamp(.3+.35*corroboration+.15*(supplyTypes.length>0?1:0)+.1*(row.explicitDemand?1:0)+.1*(partners.some(x=>x.explicitSupply)?1:0));
  out.push({kind:'demand_supply_gap',gapType:row.demand.some(x=>x.type==='integration_barrier')?'integration_gap':row.demand.some(x=>x.type==='access_barrier')?'access_gap':row.demand.some(x=>x.type==='cost_pressure')?'cost_gap':row.demand.some(x=>x.type==='manual_work')?'capability_gap':'demand_gap',demandSignalIds:[row.id],supplySignalIds:partners.map(x=>x.id),demandTypes,supplyTypes,domains:unique([...row.domains,...partners.flatMap(x=>x.domains)]),evidence:evidenceRows.map(x=>({id:x.id,source:x.source,url:x.url,title:x.title,publishedAt:x.publishedAt})),compatibility:overlapScore,structured:row.explicitDemand&&partners.some(x=>x.explicitSupply),problem:demandTypes.join(', '),solution:supplyTypes.join(', '),evidenceLinks:links});
 }
 return out;
}

