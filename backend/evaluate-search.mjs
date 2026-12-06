import {readFile} from 'node:fs/promises';
const canonical=raw=>{try{const u=new URL(String(raw));if(!['http:','https:'].includes(u.protocol))return null;u.hash='';u.hostname=u.hostname.toLowerCase().replace(/^www\./,'');for(const key of [...u.searchParams.keys()])if(/^(utm_|fbclid|gclid|ref$)/i.test(key))u.searchParams.delete(key);u.searchParams.sort();return u.toString().replace(/\/$/,'');}catch{return null;}};
const norm=value=>String(value??'').normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}]+/gu,' ').replace(/\s+/g,' ').trim();
const percentile=(values,p)=>{if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.max(0,Math.ceil(p*sorted.length)-1))];};
export function evaluateSearchRun(corpus,{now=Date.now()}={}){
 const queries=Array.isArray(corpus?.queries)?corpus.queries:[],precision=[],recall=[],ndcg=[],reciprocalRanks=[],latencies=[],providerRelevant={},relevantOwners=new Set(),errors=new Set();
 let total=0,duplicates=0,dated=0,fresh=0,locationChecked=0,locationCorrect=0,attributed=0;
 for(const query of queries){
  const rows=Array.isArray(query.results)?[...query.results].sort((a,b)=>Number(a.rank??999)-Number(b.rank??999)):[],expected=new Set((query.relevantUrls??[]).map(canonical).filter(Boolean)),seen=new Set(),top=[];
  const topSeen=new Set();for(const row of rows){const url=canonical(row.url);if(!url||topSeen.has(url))continue;topSeen.add(url);top.push(row);if(top.length===5)break;}
  const topHits=top.filter(row=>expected.has(canonical(row.url)));
  precision.push(top.length?topHits.length/top.length:0);
  const dcg=top.reduce((sum,row,index)=>sum+(expected.has(canonical(row.url))?1/Math.log2(index+2):0),0),idealLength=Math.min(5,expected.size),idcg=Array.from({length:idealLength},(_,index)=>1/Math.log2(index+2)).reduce((sum,value)=>sum+value,0);
  ndcg.push(idcg?dcg/idcg:0);
  const firstRelevant=top.findIndex(row=>expected.has(canonical(row.url)));reciprocalRanks.push(firstRelevant<0?0:1/(firstRelevant+1));
  const allHits=rows.filter(row=>{const url=canonical(row.url);return url&&expected.has(url);});
  recall.push(expected.size?new Set(allHits.map(row=>canonical(row.url))).size/expected.size:null);
  for(const row of rows){
   total++;const url=canonical(row.url);
   if(url){if(seen.has(url))duplicates++;seen.add(url);const provider=String(row.provider??row.source??'').trim().toLowerCase();const attributedProvider=provider&&!['unknown','none','n/a'].includes(provider)?provider:'';if(attributedProvider)attributed++;const contributionKey=String(query.id??query.query??'')+'|'+url;if(expected.has(url)&&attributedProvider&&!relevantOwners.has(contributionKey)){const list=providerRelevant[attributedProvider]??new Set();list.add(url);providerRelevant[attributedProvider]=list;relevantOwners.add(contributionKey);}}
   if(query.freshnessDays!==undefined&&query.freshnessDays!==null){const ts=Date.parse(row.publishedAt??'');if(Number.isFinite(ts)){dated++;if(ts<=now&&now-ts<=Number(query.freshnessDays)*86400000)fresh++;}}
   if(query.location){locationChecked++;if(norm(row.location)===norm(query.location))locationCorrect++;}
  }
  if(Number.isFinite(Number(query.latencyMs)))latencies.push(Number(query.latencyMs));
  if(query.error||query.status==='error')errors.add(query.id??query.query??String(errors.size));
 }
 const recallValues=recall.filter(Number.isFinite);
 return {queriesEvaluated:queries.length,metrics:{precisionAt5:precision.length?precision.reduce((a,b)=>a+b,0)/precision.length:null,ndcgAt5:ndcg.length?ndcg.reduce((a,b)=>a+b,0)/ndcg.length:null,meanReciprocalRank:reciprocalRanks.length?reciprocalRanks.reduce((a,b)=>a+b,0)/reciprocalRanks.length:null,recallAtK:recallValues.length?recallValues.reduce((a,b)=>a+b,0)/recallValues.length:null,duplicateRate:total?duplicates/total:0,freshnessCoverage:dated?fresh/dated:null,locationCorrectness:locationChecked?locationCorrect/locationChecked:null,sourceAttributionCoverage:total?attributed/total:0,p50LatencyMs:percentile(latencies,.5),p95LatencyMs:percentile(latencies,.95),errorRate:queries.length?errors.size/queries.length:0},providerUniqueRelevant:Object.fromEntries(Object.entries(providerRelevant).map(([name,urls])=>[name,urls.size])),counts:{results:total,duplicates,datedResults:dated,freshResults:fresh,locationChecked,locationCorrect,errors:errors.size}};
}
if(process.argv[1] && new URL(import.meta.url).pathname===process.argv[1]){
 const path=process.argv[2];if(!path){console.error('Usage: npm run evaluate:search -- ./evaluation-corpus.json');process.exit(2);}
 try{const corpus=JSON.parse(await readFile(path,'utf8'));console.log(JSON.stringify(evaluateSearchRun(corpus),null,2));}
 catch(error){console.error('Evaluation failed:',error.message);process.exit(1);}
}