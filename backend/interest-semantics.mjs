import {normalizeToken} from './text-normalization.mjs';
import {normalizeInterest} from './profile-model.mjs';

/**
 * Conservative lexical coverage.
 *
 * This module intentionally contains no domain synonym dictionary. Morphology
 * handles inflection; semantic equivalence must come from extracted,
 * evidence-backed entities/relations or a semantic model, never a hand-written
 * list that silently makes unrelated concepts interchangeable.
 */
const tokens=value=>{
 const text=Array.isArray(value)?value.map(item=>normalizeInterest(item)).filter(Boolean).join(' '):normalizeInterest(value);
 return [...new Set((text.normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[]).map(normalizeToken).filter(token=>token.length>=2))];
};

export function interestCoverage(interest,text){
 const terms=tokens(interest),found=new Set(tokens(text));
 if(!terms.length)return {matchedTerms:[],coverage:0};
 const matchedTerms=terms.filter(term=>found.has(term));
 return {matchedTerms,coverage:matchedTerms.length/terms.length};
}

/**
 * Requires both interests to be evidenced in the same sentence/statement.
 * This blocks false synergy assembled from unrelated sections of one page.
 */
export function interestBridgeEvidence(left,right,text){
 const sources=Array.isArray(text)?text:[text];
 const statements=sources.flatMap(value=>String(value??'').normalize('NFKC').split(/[.!?;\n\r。！？]+/u).map(x=>x.trim()).filter(Boolean));
 for(const statement of statements){
  const a=interestCoverage(left,statement),b=interestCoverage(right,statement);
  if(a.coverage===1&&b.coverage===1)return{matched:true,statement,leftTerms:a.matchedTerms,rightTerms:b.matchedTerms};
 }
 return{matched:false,statement:null,leftTerms:[],rightTerms:[]};
}
