import {createHash} from 'node:crypto';
const unique=values=>[...new Set((values??[]).filter(Boolean))];
const clamp=n=>Math.max(0,Math.min(1,Number.isFinite(Number(n))?Number(n):0));
const text=row=>[row.title,row.summary,row.body,row.description,row.content].filter(x=>typeof x==='string').join(' ');
const sourceOf=row=>{const raw=row.publisherDomain??row.sourceDomain??row.canonicalUrl??row.url??row.provenance?.url;try{if(raw)return new URL(String(raw).includes('://')?raw:'https://'+raw).hostname.toLowerCase().replace(/^www\./,'');}catch{}return String(row.provider??row.source??row.sourceType??'unknown').toLowerCase();};
const sourceFamilyOf=row=>{
 const explicit=[row.publisherFamily,row.publisherGroup,row.publisherOwner,row.parentPublisher,row.sourceFamily,row.sourceNetwork,row.originalPublisher,row.syndicationSource,row.sourceOwner,row.publisherNetworkId,row.provenance?.publisherFamily,row.provenance?.publisherOwner,row.provenance?.originalPublisher,row.provenance?.syndicationSource].find(x=>typeof x==='string'&&x.trim());
 const source=sourceOf(row);return explicit?'family:'+explicit.normalize('NFKC').trim().toLowerCase():(source&&source!=='unknown'?'domain:'+source:null);
};
const contentFingerprint=row=>{
 const title=String(row.title??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const body=String(row.body??row.description??row.content??row.summary??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 if(title.length<18||body.length<120)return null;
 return createHash('sha256').update(body.length>=240?body:title+'|'+body).digest('hex');

};
const buildIndependentKeys=items=>{
 const parent=new Map(),find=x=>{if(!parent.has(x))parent.set(x,x);const p=parent.get(x);if(p!==x)parent.set(x,find(p));return parent.get(x);};
 const join=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent.set(b,a);};
 const keys=items.map(item=>[item.sourceFamily,item.contentFingerprint?'content:'+item.contentFingerprint:null].filter(Boolean));
 for(const list of keys){for(const key of list)find(key);for(let i=1;i<list.length;i++)join(list[0],list[i]);}
 return keys.map(list=>list.length?find(list[0]):null);
};
const POSITIVE=/(growth|demand|shortage|waitlist|revenue|funding|launch|adoption|need|purchase|paid pilot|signed contract|booked|customers? pay|спрос|рост|дефицит|выручк|инвестиц|запуск|внедрен|нужд|покуп|оплат|контракт)/iu;
const NEGATIVE=/(failed|shut down|closed|cancelled|no demand|no need|no customers?|no buyers?|not needed|not interested|not willing to pay|unwilling to pay|no willingness to pay|no budget|demand (?:fell|declined)|unnecessary|unprofitable|discontinued|rejected|low adoption|опроверг|закрыл|закрыт|отмен|не востреб|не готов[а-яё]* платить|не хочет платить|не согласен платить|нет бюджета|нет готовности платить|убыт|провал|нет спроса|нет необходимости|не нужно|не требуется|нет клиентов|нет покупателей|спрос снизил)/iu;
const BARRIERS=/(regulatory|regulation|compliance|licen[cs]e|integration barrier|security risk|privacy risk|capital intensive|high cost|procurement barrier|distribution barrier|shortage of skills|законодательн|регулятор|лиценз|интеграц.*барьер|риск безопасност|конфиденциаль|дорогостоящ|высок.*затрат|закупочн.*барьер|нехватк.*специалист)/iu;
function explicitPolarity(row){
 const value=String(row.evidencePolarity??row.polarity??row.stance??row.evidenceRole??'').toLowerCase();
 if(['contradicting','contradiction','negative','against','refute','refuting'].includes(value))return 'contradicting';
 if(['supporting','support','positive','for','confirm','confirming'].includes(value))return 'supporting';
 return null;
}
const positiveNumber=value=>typeof value==='number'&&Number.isFinite(value)&&value>0;
const meaningfulText=value=>typeof value==='string'&&value.trim().length>=8&&!/^(planned|proposed|idea|unknown|n\/a|none|false|pending)$/iu.test(value.trim());
function interviewEvidence(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const participants=Number(value.participants??value.interviewCount??0);
 return Number.isFinite(participants)&&participants>0&&(value.repeatedProblem===true||meaningfulText(value.problemStatement)||meaningfulText(value.validatedProblem)||meaningfulText(value.customerQuote));
}
function commitmentEvidence(value){
 if(value===true||positiveNumber(value))return true;
 if(typeof value==='string'){const normalized=value.normalize('NFKC').trim();if(/\b(not willing to pay|unwilling to pay|no willingness to pay|no budget|not ready to pay|not paid|not signed|no purchase|no commitment|no customers? willing to pay|customers? (?:will not|won't|would not|wouldn't) pay|buyers? (?:will not|won't|would not|wouldn't) pay)\b|\b(?:no|not|never|without)\b.{0,30}\b(?:willing|ready|paid|signed|purchase|commit)\b|не готов[а-яё]* платить|не хочет платить|не согласен платить|нет бюджета|нет готовности платить|не оплачен|не подписан|покупк[аи] не было/iu.test(normalized))return false;return /\b(willing to pay|ready to pay|paid|signed|purchase[sd]?|committed|converted|retained|repeat usage)\b|готов.{0,20}плат|оплат|подписан.*контракт|совершен.*покуп/iu.test(normalized);}
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const status=String(value.status??'').normalize('NFKC').trim().toLowerCase();
 if(['paid','signed','completed','converted','retained','repeat_usage'].includes(status))return true;
 if(value.confirmed!==true)return false;
 return positiveNumber(value.amount)||positiveNumber(value.count)||meaningfulText(value.evidence)||meaningfulText(value.description)||meaningfulText(value.statement);
}
function prototypeEvidence(value){
 if(value===true)return true;
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 return ['working','tested','deployed','operational','live','production'].includes(String(value.status??'').toLowerCase())&&(meaningfulText(value.name)||meaningfulText(value.result)||value.verified===true);
}
function pilotResultEvidence(value){
 if(value===true||meaningfulText(value))return true;
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 return meaningfulText(value.outcome)||meaningfulText(value.result)||positiveNumber(value.successfulRuns)||positiveNumber(value.completedUsers);
}
function directDemand(row){
 return interviewEvidence(row.customerInterview??row.customer_interview)||
  positiveNumber(row.waitlistCount)||positiveNumber(row.purchaseCount)||
  commitmentEvidence(row.paidPilot)||commitmentEvidence(row.signedContract)||
  positiveNumber(row.revenue)||commitmentEvidence(row.willingnessToPay)||
  positiveNumber(row.conversionRate)||positiveNumber(row.retentionRate)||commitmentEvidence(row.repeatUsage);
}
function directFeasibility(row){
 return prototypeEvidence(row.workingPrototype)||pilotResultEvidence(row.pilotResult)||
  positiveNumber(row.deploymentCount)||positiveNumber(row.activeUsers)||row.integrationComplete===true;
}
function directCommercial(row){
 return positiveNumber(row.purchaseCount)||commitmentEvidence(row.paidPilot)||
  commitmentEvidence(row.signedContract)||positiveNumber(row.revenue)||
  commitmentEvidence(row.willingnessToPay)||positiveNumber(row.conversionRate)||
  positiveNumber(row.retentionRate)||commitmentEvidence(row.repeatUsage);
}
export function assessOpportunityEvidence(candidate,signals=[]){
 const byId=new Map(signals.map(x=>[String(x.id),x]));
 const rows=unique((candidate.signalIds??[]).map(String)).map(id=>byId.get(id)).filter(Boolean);
 const items=rows.map(row=>{
  const content=text(row),explicit=explicitPolarity(row),negative=explicit==='contradicting'||(!explicit&&NEGATIVE.test(content)),positive=explicit==='supporting'||(!explicit&&(POSITIVE.test(content)||directDemand(row)||directFeasibility(row)||(row.demandSignals??[]).length>0||(row.supplySignals??[]).length>0));
  const polarity=negative?'contradicting':positive?'supporting':'neutral';
  const directDemandProof=directDemand(row),directFeasibilityProof=directFeasibility(row),commercialProof=directCommercial(row);
  const demandProof=directDemandProof||(row.demandSignals??[]).length>0||/(customer interview|waitlist|paid pilot|signed contract|purchase|paying customer|willingness to pay|плат.*клиент|лист ожидания|интервью.*клиент|оплат.*пилот)/iu.test(content);
  const feasibilityProof=directFeasibilityProof||commercialProof||(row.supplySignals??[]).length>0;
  const barriers=unique([...(Array.isArray(row.barriers)?row.barriers:[]),...(Array.isArray(row.risks)?row.risks:[]),...(Array.isArray(row.constraints)?row.constraints:[]),...(BARRIERS.test(content)?[content.slice(0,240)]:[])]);
  const direct=demandProof||feasibilityProof;
  const strength=polarity==='neutral'?.15:clamp((explicit?.95:direct?.95:.55)+(row.sourceQuality?clamp(row.sourceQuality)*.05:0));
  return {id:String(row.id),source:sourceOf(row),sourceFamily:sourceFamilyOf(row),contentFingerprint:contentFingerprint(row),polarity,strength:Number(strength.toFixed(3)),directEvidence:direct,demandProof,directDemandProof,directFeasibilityProof,commercialProof,feasibilityProof,barriers,reason:explicit??(negative?'negative_language':direct?'structured_business_evidence':positive?'positive_language':'no_clear_polarity'),url:row.url??row.canonicalUrl??null,publishedAt:row.publishedAt??row.published_at??null};
 });
 const supporting=items.filter(x=>x.polarity==='supporting'),contradicting=items.filter(x=>x.polarity==='contradicting'),neutral=items.filter(x=>x.polarity==='neutral');
 const sources=rows.map(sourceOf).filter(x=>x&&x!=='unknown');
 const independentKeys=buildIndependentKeys(items);
 const independentById=new Map(items.map((item,index)=>[item.id,independentKeys[index]]));
 const independentCount=unique(independentKeys).length;
 const supportingSources=unique(supporting.map(x=>independentById.get(x.id)??x.sourceFamily??x.source).filter(Boolean)),contradictingSources=unique(contradicting.map(x=>independentById.get(x.id)??x.sourceFamily??x.source).filter(Boolean));
 const domainSupportingSources=unique(supporting.map(x=>x.source).filter(x=>x&&x!=='unknown')),domainContradictingSources=unique(contradicting.map(x=>x.source).filter(x=>x&&x!=='unknown'));
 const mean=items.length?items.reduce((n,x)=>n+x.strength,0)/items.length:0;
 const supportScore=supporting.length?clamp(supporting.reduce((n,x)=>n+x.strength,0)/supporting.length*Math.min(1,supportingSources.length/2)):0;
 const contradictionScore=contradicting.length?clamp(contradicting.reduce((n,x)=>n+x.strength,0)/contradicting.length*Math.min(1,contradictingSources.length/2)):0;
 const demandProofs=supporting.filter(x=>x.demandProof),feasibilityProofs=supporting.filter(x=>x.feasibilityProof),directDemandProofs=supporting.filter(x=>x.directDemandProof),directFeasibilityProofs=supporting.filter(x=>x.directFeasibilityProof),commercialProofs=supporting.filter(x=>x.commercialProof);
 const barriers=unique(items.flatMap(x=>x.barriers));
 const directProofs=supporting.filter(x=>x.directEvidence);
 const quality=clamp(.35*mean+.25*clamp(supportingSources.length/3)+.2*clamp(directProofs.length/2)+.2*(items.length?1:0));
 return {model:'opportunity-evidence-assessment-v2',observationCount:items.length,sourceDomainCount:unique(sources).length,independentSourceCount:independentCount,supportingSourceCount:supportingSources.length,contradictingSourceCount:contradictingSources.length,supportingDomainCount:domainSupportingSources.length,contradictingDomainCount:domainContradictingSources.length,supporting,contradicting,neutral,supportScore:Number(supportScore.toFixed(4)),contradictionScore:Number(contradictionScore.toFixed(4)),quality:Number(quality.toFixed(4)),demand:{proofCount:demandProofs.length,sourceCount:unique(demandProofs.map(x=>independentById.get(x.id)).filter(Boolean)).length,directProofCount:directDemandProofs.length,directSourceCount:unique(directDemandProofs.map(x=>independentById.get(x.id)).filter(Boolean)).length,signalIds:demandProofs.map(x=>x.id)},feasibility:{proofCount:feasibilityProofs.length,sourceCount:unique(feasibilityProofs.map(x=>independentById.get(x.id)).filter(Boolean)).length,directProofCount:directFeasibilityProofs.length,directSourceCount:unique(directFeasibilityProofs.map(x=>independentById.get(x.id)).filter(Boolean)).length,signalIds:feasibilityProofs.map(x=>x.id)},commercial:{proofCount:commercialProofs.length,sourceCount:unique(commercialProofs.map(x=>independentById.get(x.id)).filter(Boolean)).length,signalIds:commercialProofs.map(x=>x.id)},barriers,limitations:['Polarity uses explicit metadata and conservative heuristics; it is not a human fact-check.','Domain diversity is not ownership independence; only explicit publisher-family metadata can consolidate known related outlets.']};
}
