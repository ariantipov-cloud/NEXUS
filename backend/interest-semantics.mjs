import {normalizeToken} from './text-normalization.mjs';

/**
 * Conservative lexical coverage.
 *
 * This module intentionally contains no domain synonym dictionary. Morphology
 * handles inflection; semantic equivalence must come from extracted,
 * evidence-backed entities/relations or a semantic model, never a hand-written
 * list that silently makes unrelated concepts interchangeable.
 */
const tokens=value=>[...new Set((String(value??'').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[]).map(normalizeToken).filter(token=>token.length>=2))];

export function interestCoverage(interest,text){
 const terms=tokens(interest),found=new Set(tokens(text));
 if(!terms.length)return {matchedTerms:[],coverage:0};
 const matchedTerms=terms.filter(term=>found.has(term));
 return {matchedTerms,coverage:matchedTerms.length/terms.length};
}
