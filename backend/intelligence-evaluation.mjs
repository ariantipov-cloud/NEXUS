import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join,resolve} from 'node:path';
import {matchDiscoveryCandidate} from './discovery-engine.mjs';

export async function evaluatePersonalRelevance(corpus){
 const cases=Array.isArray(corpus?.cases)?corpus.cases:[];
 let tp=0,fp=0,tn=0,fn=0;const examples=[];
 for(const scenario of cases){
  for(const candidate of scenario.candidates??[]){
   const predicted=matchDiscoveryCandidate(candidate,scenario.profile??{}).accepted===true,actual=candidate.label==='relevant';
   if(actual&&predicted)tp++;else if(!actual&&predicted)fp++;else if(!actual&&!predicted)tn++;else fn++;
   examples.push({scenario:scenario.id,candidate:candidate.id,expected:actual?'relevant':'irrelevant',predicted:predicted?'relevant':'rejected'});
  }
 }
 const precision=tp+fp?tp/(tp+fp):null,recall=tp+fn?tp/(tp+fn):null;
 return{evaluator:'deterministic-personal-match-v1',qualityJudgment:'manual_source_and_label_review_required',scenarioCount:cases.length,candidateCount:examples.length,metrics:{tp,fp,tn,fn,precision,recall,falsePositiveRate:fp+tn?fp/(fp+tn):null},missedRelevant:examples.filter(item=>item.expected==='relevant'&&item.predicted==='rejected'),falsePositives:examples.filter(item=>item.expected==='irrelevant'&&item.predicted==='relevant'),examples};
}

const isMain=Boolean(process.argv[1])&&resolve(process.argv[1])===resolve(fileURLToPath(import.meta.url));
if(isMain){
 const path=process.argv[2]??join(dirname(fileURLToPath(import.meta.url)),'intelligence-evaluation-corpus.json');
 try{const corpus=JSON.parse(await readFile(path,'utf8'));console.log(JSON.stringify(await evaluatePersonalRelevance(corpus),null,2));}
 catch(error){console.error('Intelligence evaluation failed:',error.message);process.exitCode=1;}
}
