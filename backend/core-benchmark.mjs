/**
 * NEXUS core regression benchmark.
 * This is a deterministic synthetic fixture set, NOT a claim about live-web quality.
 * Replace/augment it with manually labelled live provider results before vendor decisions.
 */
import { buildQueryPlan, rankCandidates } from './query-planner.mjs';

const cases = [
 { id:'ru-local-event', query:'Мероприятия для велосипедистов в Нячанге', relevant:['https://good.test/cycling-nha-trang'], rows:[
  {title:'Мероприятия для велосипедистов в Нячанге',body:'Встреча и групповой велозаезд',url:'https://good.test/cycling-nha-trang'},
  {title:'Клуб настольных игр',body:'Встречи в Ханое',url:'https://bad.test/news'},
  {title:'Рестораны Нячанга',body:'Гастрономический гид',url:'https://bad.test/hanoi'}
 ]},
 { id:'en-local-community', query:'cycling club Da Lat', relevant:['https://good.test/cycling'], rows:[
  {title:'Cycling club in Da Lat',body:'Weekly beginner group rides',url:'https://good.test/cycling',location:'Da Lat'},
  {title:'Cycling routes in Hanoi',body:'Tourism guide',url:'https://bad.test/hanoi'},
  {title:'Da Lat food club',body:'Restaurant community',url:'https://bad.test/food'}
 ]},
 { id:'telegram-source', query:'Telegram аренда квартир Нячанг', relevant:['https://t.me/rentals/1'], rows:[
  {title:'Аренда квартир Нячанг',body:'Квартиры и долгосрочная аренда',url:'https://t.me/rentals/1',provider:'telegram'},
  {title:'Аренда квартир Нячанг',body:'Сайт недвижимости',url:'https://rent.test',provider:'web'}
 ]},
 { id:'single-term', query:'Tesla', relevant:['https://good.test/tesla'], rows:[
  {title:'Tesla official updates',body:'Company news and product announcements',url:'https://good.test/tesla'},
  {title:'Best electric bicycles',body:'Buying guide',url:'https://bad.test/bikes'}
 ]}
];
let totalRelevant=0,totalRetrievedRelevant=0,totalReturned=0,totalQueries=0;
const details=[];
for(const item of cases){
 const plan=buildQueryPlan(item.query);
 if(item.id==='telegram-source')plan.intent.sourceScope='telegram';
 const ranked=rankCandidates(plan,item.rows,{limit:5});
 const relevant=new Set(item.relevant),hits=ranked.filter(row=>relevant.has(row.url)).length;
 totalRelevant+=relevant.size;totalRetrievedRelevant+=hits;totalReturned+=ranked.length;totalQueries++;
 details.push({id:item.id,anchors:plan.anchors.length,retrieved:ranked.length,relevantHits:hits,precisionAt5:ranked.length?hits/ranked.length:0,recall:hits/relevant.size});
}
console.log(JSON.stringify({benchmark:'nexus-core-regression-v1',type:'synthetic-regression-not-live-quality',queries:totalQueries,relevantLabels:totalRelevant,retrieved:totalReturned,relevantRetrieved:totalRetrievedRelevant,precision:totalReturned?totalRetrievedRelevant/totalReturned:0,recall:totalRelevant?totalRetrievedRelevant/totalRelevant:0,details},null,2));
