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
const wordTokens=text=>[...new Set((text.normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[]).map(normalizeToken).filter(token=>token.length>=2))];
const tokens=value=>{
 const text=Array.isArray(value)?value.map(item=>normalizeInterest(item)).filter(Boolean).join(' '):normalizeInterest(value);
 return wordTokens(text);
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
export function interestBridgeEvidence(left,right,text,{judgeContext=false}={}){
 const sources=Array.isArray(text)?text:[text];
 const statements=sources.flatMap(value=>String(value??'').normalize('NFKC').split(/[.!?;\n\r。！？]+/u).map(x=>x.trim()).filter(Boolean));
 const leftTerms=tokens(left),rightTerms=tokens(right);
 if(!leftTerms.length||!rightTerms.length)return{matched:false,statement:null,leftTerms:[],rightTerms:[]};
 for(const statement of statements){
  // Only context selection supplies a judge-visible passage. Keep the existing matching and fallback bounds.
  const found=new Set(judgeContext?wordTokens(statement):tokens(statement));
  if(leftTerms.every(term=>found.has(term))&&rightTerms.every(term=>found.has(term)))return{matched:true,statement,leftTerms,rightTerms};
 }
 return{matched:false,statement:null,leftTerms:[],rightTerms:[]};
}
