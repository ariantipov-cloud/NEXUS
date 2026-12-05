import {normalizeToken} from './text-normalization.mjs';
const tokens=value=>[...new Set((String(value??'').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[]).map(normalizeToken).filter(token=>token.length>=2))];

const ALIASES=new Map([
 ['велосипед',['велосипед','велотур','веломаршрут','велоклуб','байк','bike','bicycle','cycling']],
 ['экскурс',['экскурсия','тур','гид','велотур','утренний тур','горная экскурсия','tour','guide','sightseeing','itinerary']],
 ['гор',['гор','горн','горный','горная','горные','поход','треккинг','mountain','hiking','trail','trek']],
 ['рассвет',['рассвет','рассветный','восход','sunrise','dawn','golden hour']],
 ['фот',['фото','фотограф','фотосъёмка','photography','photographer','photo']],
 ['фотограф',['фото','фотограф','фотосъёмка','photography','photographer','photo']],
 ['виде',['видео','монтаж','видеоконтент','video','editing','creator']],
 ['монтаж',['видео','видеомонтаж','видеоконтент','video','editing','creator']],
 ['cycl',['cycling','bike','bicycle','велосипед','велотур','веломаршрут']],
 ['mountain',['mountain','hiking','trail','trek','горный','поход','треккинг']],
 ['photography',['photo','photographer','фотограф','фотосъёмка']],
 ['video',['video','editing','creator','видеомонтаж','видеоконтент']]
]);

/** Coverage is measured per original interest token; known domain aliases can satisfy a token. */
export function interestCoverage(interest,text){
 const terms=tokens(interest),found=new Set(tokens(text));
 if(!terms.length)return {matchedTerms:[],coverage:0};
 const matchedTerms=terms.filter(term=>{
  const aliases=[term,...(ALIASES.get(term)??[])];
  return aliases.flatMap(tokens).some(alias=>found.has(alias));
 });
 return {matchedTerms,coverage:matchedTerms.length/terms.length};
}
