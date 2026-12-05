import {normalizedTokens} from './text-normalization.mjs';

const ALIASES=new Map([
 ['велосипед',['велосипед','велотур','веломаршрут','велоклуб','байк','bike','bicycle','cycling']],
 ['экскурсия',['экскурсия','тур','гид','маршрут','велотур','утренний тур','горная экскурсия','tour','guide','sightseeing','itinerary']],
 ['гор',['гор','горный','поход','треккинг','mountain','hiking','trail','trek']],
 ['рассвет',['рассвет','утро','утренний','sunrise','dawn','morning']],
 ['фото',['фото','фотограф','фотосъёмка','photography','photographer','photo']],
 ['видео',['видео','монтаж','видеоконтент','video','editing','creator']]
]);

/** Coverage is measured per original interest token; known domain aliases can satisfy a token. */
export function interestCoverage(interest,text){
 const terms=normalizedTokens(interest),found=new Set(normalizedTokens(text));
 if(!terms.length)return {matchedTerms:[],coverage:0};
 const matchedTerms=terms.filter(term=>{
  const aliases=[term,...(ALIASES.get(term)??[])];
  return aliases.flatMap(normalizedTokens).some(alias=>found.has(alias));
 });
 return {matchedTerms,coverage:matchedTerms.length/terms.length};
}
