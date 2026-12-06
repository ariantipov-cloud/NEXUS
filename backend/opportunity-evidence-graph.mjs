/**
 * Explainable opportunity evidence graph.
 * Edges represent observed provenance, assessed polarity, explicit motifs or
 * heuristic temporal associations. It never upgrades an association to proof.
 */
const unique=values=>[...new Set((values??[]).filter(Boolean))];
const clean=(value,max=500)=>String(value??'').normalize('NFKC').trim().slice(0,max);
const familyOf=row=>{
 const family=[row.publisherFamily,row.publisherGroup,row.publisherOwner,row.parentPublisher,row.sourceFamily,row.sourceNetwork,row.originalPublisher,row.syndicationSource,row.sourceOwner,row.publisherNetworkId,row.provenance?.publisherFamily,row.provenance?.publisherOwner,row.provenance?.originalPublisher,row.provenance?.syndicationSource].find(x=>typeof x==='string'&&x.trim());
 if(family)return 'family:'+family.normalize('NFKC').trim().toLowerCase();
 const raw=row.publisherDomain??row.sourceDomain??row.canonicalUrl??row.url??row.provenance?.url;
 try{if(raw)return 'domain:'+new URL(String(raw).includes('://')?raw:'https://'+raw).hostname.toLowerCase().replace(/^www\./,'');}catch{}
 return 'source:'+clean(row.provider??row.source??row.sourceType??'unknown',120).toLowerCase();
};
export function buildOpportunityEvidenceGraph(opportunity,{signals=[],causalEdges=opportunity.causalHypotheses??opportunity.causalEdges??[]}={}){
 const ids=unique((opportunity.signalIds??[]).map(String)),byId=new Map(signals.map(row=>[String(row.id),row])),rows=ids.map(id=>byId.get(id)).filter(Boolean);
 const nodes=[],edges=[],nodeIds=new Set();
 const addNode=node=>{if(!nodeIds.has(node.id)){nodeIds.add(node.id);nodes.push(node);}};
 const addEdge=edge=>{if(edge.from&&edge.to&&nodeIds.has(edge.from)&&nodeIds.has(edge.to))edges.push(edge);};
 for(const row of rows){
  const id='signal:'+String(row.id),family=familyOf(row),publisherId='publisher:'+family;
  addNode({id,type:'observation',label:clean(row.title??row.id),signalId:String(row.id),url:row.url??row.canonicalUrl??null,publishedAt:row.publishedAt??row.published_at??null});
  addNode({id:publisherId,type:'publisher_family',label:family.replace(/^(family|domain|source):/,'')});
  addEdge({id:'source:'+String(row.id),from:id,to:publisherId,type:'published_by',basis:'source_metadata',confidence:1,evidenceIds:[String(row.id)]});
  for(const domain of unique([...(Array.isArray(row.domains)?row.domains:row.domains?[row.domains]:[]),...(Array.isArray(row.categories)?row.categories:row.categories?[row.categories]:[]),row.domain,row.category].map(x=>clean(x,100).toLowerCase()))){
   if(!domain)continue;
   const domainId='domain:'+domain;addNode({id:domainId,type:'domain',label:domain});
   addEdge({id:'domain:'+String(row.id)+':'+domain,from:id,to:domainId,type:'classified_in',basis:'source_metadata',confidence:1,evidenceIds:[String(row.id)]});
  }
 }
 const assessment=opportunity.evidenceAssessment??{};
 for(const item of [...(assessment.supporting??[]),...(assessment.contradicting??[]),...(assessment.neutral??[])]){
  const from='signal:'+String(item.id),to='opportunity:'+String(opportunity.id??opportunity.candidateKey??'candidate');
  addNode({id:to,type:'opportunity_hypothesis',label:clean(opportunity.title??opportunity.problem??'Opportunity hypothesis')});
  addEdge({id:'polarity:'+String(item.id),from,to,type:item.polarity==='supporting'?'supports':item.polarity==='contradicting'?'contradicts':'neutral_evidence',basis:item.reason??'evidence_assessment',confidence:Number(item.strength??0),evidenceIds:[String(item.id)],independenceKey:item.sourceFamily??null});
 }
 for(const edge of causalEdges??[]){
  const from='signal:'+String(edge.fromId),to='signal:'+String(edge.toId);
  addEdge({id:'causal:'+String(edge.fromId)+'>'+String(edge.toId),from,to,type:'temporal_causal_hypothesis',basis:edge.status??edge.claimType??'temporal_association',confidence:Number(edge.confidence??0),evidenceIds:[String(edge.fromId),String(edge.toId)],contradicted:!!edge.contradicted,causalityProven:false});
 }
 for(const motif of opportunity.weakSignal?.motifs??[]){
  const signalIds=unique((motif.signalIds??[]).map(String));
  const motifId='motif:'+clean(motif.entityKey??motif.term??'unknown',180).toLowerCase();
  addNode({id:motifId,type:'recurring_motif',label:clean(motif.term??motif.entityKey??'Recurring motif')});
  for(const signalId of signalIds)addEdge({id:'motif-link:'+motifId+':'+signalId,from:'signal:'+signalId,to:motifId,type:'shares_recurring_motif',basis:'multi_source_motif_detection',confidence:Number(motif.sourceCount?Math.min(1,motif.sourceCount/3):0),evidenceIds:[signalId],causalityProven:false});
 }
 const edgeTypes=unique(edges.map(edge=>edge.type));
 const independentPublishers=unique(rows.map(familyOf).filter(x=>!x.endsWith(':unknown')));
 const summary={
  observationCount:rows.length,publisherFamilyCount:independentPublishers.length,
  supportingEdges:edges.filter(x=>x.type==='supports').length,
  contradictingEdges:edges.filter(x=>x.type==='contradicts').length,
  causalHypothesisEdges:edges.filter(x=>x.type==='temporal_causal_hypothesis').length,
  motifEdges:edges.filter(x=>x.type==='shares_recurring_motif').length,
  edgeTypes,causalityProven:false
 };
 return {version:'opportunity-evidence-graph-v1',nodes,edges,summary,limitations:[
  'Graph edges preserve observed provenance and heuristic assessments; they do not establish causation.',
  'Publisher-family independence depends on explicit ownership/syndication metadata; otherwise domains are provisional identities.',
  'A shared domain or motif is not, by itself, proof of commercial demand or a causal mechanism.'
 ]};
}
