import test from 'node:test';
import assert from 'node:assert/strict';
import { validateKnowledgeExtraction, extractVerifiedKnowledge, createOpenAICompatibleKnowledgeExtractor } from './knowledge-extraction.mjs';
import { normalizeObservation } from './information-model.mjs';
const observation=normalizeObservation({provider:'gdelt',url:'https://example.org/story',title:'Acme partners with Beta Systems',body:'Acme partners with Beta Systems to build robotics tools.'});
const valid={extractedBy:'test',entities:[{type:'company',name:'Acme',observationId:observation.id,quote:'Acme partners with Beta Systems'},{type:'company',name:'Beta Systems',observationId:observation.id,quote:'Acme partners with Beta Systems'}],relationships:[{from:{type:'company',name:'Acme'},to:{type:'company',name:'Beta Systems'},type:'partners_with',observationId:observation.id,quote:'Acme partners with Beta Systems',confidence:.9}]};
test('accepts evidence-backed relationship with exact source quote',()=>{const graph=validateKnowledgeExtraction([observation],valid);assert.equal(graph.entities.length,2);assert.equal(graph.relationships.length,1);assert.deepEqual(graph.relationships[0].evidenceObservationIds,[observation.id]);assert.ok(graph.entities.every(x=>x.evidenceObservationIds.includes(observation.id)));});
test('rejects fabricated observation IDs',()=>assert.throws(()=>validateKnowledgeExtraction([observation],{...valid,relationships:[{...valid.relationships[0],observationId:'f'.repeat(64)}]}),/unknown observation/));
test('rejects quotes absent from source text',()=>assert.throws(()=>validateKnowledgeExtraction([observation],{...valid,relationships:[{...valid.relationships[0],quote:'Acme secretly acquired Beta yesterday'}]}),/not present/));
test('rejects entity names not present in their cited quote',()=>assert.throws(()=>validateKnowledgeExtraction([observation],{entities:[{type:'company',name:'Imaginary Corp',observationId:observation.id,quote:'Acme partners with Beta Systems'}],relationships:[]}),/does not contain/));
test('rejects weak confidence but accepts open-vocabulary relationship predicates',()=>{assert.throws(()=>validateKnowledgeExtraction([observation],{...valid,relationships:[{...valid.relationships[0],confidence:.3}]}),/confidence/);assert.doesNotThrow(()=>validateKnowledgeExtraction([observation],{...valid,relationships:[{...valid.relationships[0],type:'invented_relation'}]}));});
test('accepts open-vocabulary entity types but rejects self relationships',()=>{assert.doesNotThrow(()=>validateKnowledgeExtraction([observation],{entities:[{type:'secret_trait',name:'Acme',observationId:observation.id,quote:'Acme partners with Beta Systems'}],relationships:[]}));assert.throws(()=>validateKnowledgeExtraction([observation],{entities:[{type:'company',name:'Acme',observationId:observation.id,quote:'Acme partners with Beta Systems'}],relationships:[{from:{type:'company',name:'Acme'},to:{type:'company',name:'Acme'},type:'partners_with',observationId:observation.id,quote:'Acme partners with Beta Systems',confidence:.9}]}),/distinct endpoints/);});
test('rejects malformed and oversized extraction batches',async()=>{assert.throws(()=>validateKnowledgeExtraction([observation],null),/Invalid/);await assert.rejects(()=>extractVerifiedKnowledge({extractor:{extract:async()=>valid},observations:Array(41).fill(observation)}),/at most 40/);});
test('extractor receives only compact evidence records and its output is validated',async()=>{let input;const graph=await extractVerifiedKnowledge({extractor:{extract:async x=>(input=x,valid)},observations:[observation]});assert.equal(input.observations[0].id,observation.id);assert.equal(graph.relationships.length,1);});

test('OpenAI-compatible extractor is server-side, structured and unknown-cost by default',async()=>{let request;const adapter=createOpenAICompatibleKnowledgeExtractor({model:'test-model',apiKey:'server-secret',fetchImpl:async(url,options)=>(request={url,options},{ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(valid)}}]})})});const result=await adapter.extract({observations:[{id:observation.id,title:observation.content.title}]});assert.equal(adapter.costClass,'unknown');assert.equal(request.options.headers.Authorization,'Bearer server-secret');assert.equal(request.url,'https://api.openai.com/v1/chat/completions');assert.deepEqual(result,{...valid,__usage:null,__responseId:null});});
test('OpenAI-compatible extractor rejects HTTP and malformed JSON responses',async()=>{const http=createOpenAICompatibleKnowledgeExtractor({model:'x',fetchImpl:async()=>({ok:false,status:429})});await assert.rejects(()=>http.extract({observations:[]}),/HTTP 429/);const malformed=createOpenAICompatibleKnowledgeExtractor({model:'x',fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{content:'not json'}}]})})});await assert.rejects(()=>malformed.extract({observations:[]}),SyntaxError);});

test('accepts open-vocabulary entity types and relationship predicates across unfamiliar domains',()=>{
 const graph=validateKnowledgeExtraction([observation],{
  entities:[
   {type:'research_instrument',name:'Acme',observationId:observation.id,quote:'Acme partners with Beta Systems'},
   {type:'robotics_subsystem',name:'Beta Systems',observationId:observation.id,quote:'Acme partners with Beta Systems'}
  ],
  relationships:[{from:{type:'research_instrument',name:'Acme'},to:{type:'robotics_subsystem',name:'Beta Systems'},type:'co_develops_with',observationId:observation.id,quote:'Acme partners with Beta Systems',confidence:.9}]
 });
 assert.equal(graph.entities.length,2);
 assert.equal(graph.relationships[0].type,'co_develops_with');
});
test('rejects malformed open-vocabulary labels instead of accepting arbitrary payloads',()=>{
 assert.throws(()=>validateKnowledgeExtraction([observation],{entities:[{type:'bad type!',name:'Acme',observationId:observation.id,quote:'Acme partners with Beta Systems'}],relationships:[]}),/Invalid open-vocabulary/);
});

test('extractor usage metadata survives validation for budget settlement',async()=>{
 const adapter=createOpenAICompatibleKnowledgeExtractor({
  model:'test-model',
  fetchImpl:async()=>({ok:true,json:async()=>({id:'response-1',usage:{prompt_tokens:120,completion_tokens:45},choices:[{message:{content:JSON.stringify(valid)}}]})})
 });
 const graph=await extractVerifiedKnowledge({extractor:adapter,observations:[observation]});
 assert.deepEqual(graph.usage,{prompt_tokens:120,completion_tokens:45});
 assert.equal(graph.responseId,'response-1');
});

test('unverified model-supplied aliases are never promoted into canonical graph entities',()=>{
 const graph=validateKnowledgeExtraction([observation],{
  entities:[{type:'company',name:'Acme',aliases:['Acme Corporation','Completely Different Entity'],observationId:observation.id,quote:'Acme partners with Beta Systems'}],
  relationships:[]
 });
 assert.deepEqual(graph.entities[0].aliases,[]);
});
