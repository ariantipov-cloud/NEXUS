/** Small deterministic morphology layer for Russian and English retrieval terms. */
const RU_SUFFIXES=['иями','ями','ами','ными','ные','ного','ному','ная','ное','ных','ным','ный','ной','ией','иям','иях','его','ого','ему','ому','ыми','ими','ее','ие','ые','ое','ая','яя','ую','юю','ых','их','ым','им','ом','ем','ий','ый','ой','ей','ия','ию','ии','ев','ов','ам','ям','ах','ях','а','я','ы','и','е','о','у','ю','ь'];
const EN_SUFFIXES=['ingly','edly','ments','ment','ities','ity','ness','less','ful','ies','ing','ed','es','s'];
function stemRussian(token){
 const word=token.replace(/ё/g,'е');
 for(const suffix of RU_SUFFIXES)if(word.endsWith(suffix)&&word.length-suffix.length>=3)return word.slice(0,-suffix.length);
 return word;
}
function stemEnglish(token){
 let word=token;
 if(word.length>6&&word.endsWith('ies'))return word.slice(0,-3)+'y';
 for(const suffix of EN_SUFFIXES)if(word.endsWith(suffix)&&word.length-suffix.length>=3){word=word.slice(0,-suffix.length);break;}
 if(word.length>4&&/(.)\1$/u.test(word))word=word.slice(0,-1);
 return word;
}
export function normalizeToken(value){
 const token=String(value??'').normalize('NFKC').toLocaleLowerCase().replace(/ё/g,'е');
 if(!token)return '';
 return /[а-я]/u.test(token)?stemRussian(token):stemEnglish(token);
}
export function normalizedTokens(value){
 return [...new Set((String(value??'').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[]).map(normalizeToken).filter(token=>token.length>=3))];
}
