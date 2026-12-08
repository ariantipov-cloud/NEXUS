import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {createOpportunityEngine} from './opportunity-engine.mjs';

const unique=a=>[...new Set((a??[]).map(String))];
function validateDataset(dataset){
 if(!dataset||typeof dataset!=='object'||!Array.isArray(dataset.signals))throw new TypeError('Dataset must contain a signals array');
 if(dataset.signals.length>1000)throw new RangeError('Evaluation dataset is limited to 1000 signals');
 if(dataset.signals.some(x=>!x||x.id===undefined||![x.title,x.summary,x.body].some(v=>typeof v==='string'&&v.trim())))throw new TypeError('Every signal needs an id and title or summary');
 return dataset;
}
function scoreLabels(labels,opportunities){
 if(!Array.isArray(labels)||!labels.length)return null;
 let tp=0,fp=0,tn=0,fn=0;
 const outcomes=labels.map(label=>{
  const ids=new Set(unique(label.signalIds));
  if(!ids.size)throw new TypeError('Every evaluation label needs signalIds');
  const matches=opportunities.map(item=>{const matched=unique(item.signalIds??[]).filter(id=>ids.has(id)).length;return{item,coverage:matched/ids.size};}).filter(x=>x.coverage>=.6);
  const predicted=matches.some(x=>['validated','actionable','developing'].includes(x.item.status));
  const expected=label.expected===true;
  if(predicted&&expected)tp++;else if(predicted&&!expected)fp++;else if(!predicted&&!expected)tn++;else fn++;
  return {label:label.id??null,expected,predicted,matchedOpportunityCount:matches.length,bestSignalCoverage:Number(Math.max(0,...matches.map(x=>x.coverage)).toFixed(3))};
 });
 return {tp,fp,tn,fn,precision:tp+fp?tp/(tp+fp):1,recall:tp+fn?tp/(tp+fn):1,accuracy:(tp+tn)/labels.length,outcomes};
}

/** Evaluates a real exported observation set without changing production state. */
export async function evaluateOpportunityDataset(input,{now=Date.now(),limit=50}={}){
 const dataset=validateDataset(input),started=performance.now();
 const result=await createOpportunityEngine().discover({signals:dataset.signals,profile:{privacy:{allowProfileLearning:false}},knowledgeGraph:dataset.knowledgeGraph??{},now,limit});
 const elapsedMs=Number((performance.now()-started).toFixed(2));
 const labels=scoreLabels(dataset.labels,result.items);
 const publishers=unique(dataset.signals.map(x=>x.publisherDomain??x.sourceDomain??x.domain).filter(Boolean));
 return {
  report:'nexus-opportunity-dataset-evaluation-v1',
  datasetName:typeof dataset.name==='string'?dataset.name:'unnamed-export',
  mode:labels?'labeled':'unlabeled',
  signalCount:dataset.signals.length,
  publisherIdentityCount:publishers.length,
  elapsedMs,
  diagnostics:result.diagnostics,
  metrics:labels,
  opportunities:result.items.slice(0,Math.max(1,Math.min(50,limit))).map(item=>({
   id:item.id,fingerprint:item.fingerprint,kind:item.kind,subtype:item.subtype,status:item.status,
   rankScore:item.rankScore,rankTier:item.rankTier,confidence:item.confidence,risk:item.risk,
   signalIds:item.signalIds,evidence:item.evidence,thesis:item.thesis,
   evidenceAssessment:item.evidenceAssessment,rankBreakdown:item.rankBreakdown,
   explanations:item.explanations
  })),
  limitations:['Unlabeled real-world data can be inspected but cannot produce precision or recall.','Labels must be reviewed by a human; model output is not ground truth.','This evaluator is read-only and does not persist opportunities or feedback.']
 };
}

if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
 const path=process.env.NEXUS_EVAL_DATASET;
 if(!path){console.error('Set NEXUS_EVAL_DATASET to a JSON export containing {name,signals,labels?,knowledgeGraph?}.');process.exitCode=2;}
 else{
  const dataset=JSON.parse(await readFile(path,'utf8'));
  const report=await evaluateOpportunityDataset(dataset);
  console.log(JSON.stringify(report,null,2));
 }
}
