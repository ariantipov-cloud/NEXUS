import test from 'node:test';
import assert from 'node:assert/strict';
import {createOpenAICompatibleIntelligence,createResilientIntelligence} from './ai-runtime.mjs';

test('compatible AI adapter aborts its HTTP request when the search is cancelled',async()=>{
 const controller=new AbortController();let receivedSignal;
 const ai=createOpenAICompatibleIntelligence({model:'test-model',fetchImpl:async(url,init)=>{receivedSignal=init.signal;return new Promise((resolve,reject)=>{receivedSignal.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'})),{once:true});});}});
 const pending=ai.understandQuery({query:'global technology',signal:controller.signal});
 controller.abort(new Error('client disconnected'));
 await assert.rejects(pending,/aborted|client disconnected/);
 assert.equal(receivedSignal.aborted,true);
});

test('cancelled AI work does not reserve paid budget or fall back to another model',async()=>{
 let reserves=0,paidCalls=0,freeCalls=0;
 const controller=new AbortController();controller.abort(new Error('client disconnected'));
 const ai=createResilientIntelligence({
  free:{understandQuery:async()=>{freeCalls++;return{data:{}};},rerankCandidates:async()=>({ranked:[]})},
  paid:{provider:'paid',understandQuery:async()=>{paidCalls++;return{data:{}};},rerankCandidates:async()=>({ranked:[]})},
  mode:'hybrid',budgetStore:{reserve:async()=>{reserves++;return{id:'r'};},settle:async()=>{},release:async()=>{}}
 });
 await assert.rejects(ai.understandQuery({query:'global technology',signal:controller.signal}),/client disconnected/);
 assert.equal(reserves,0);assert.equal(paidCalls,0);assert.equal(freeCalls,0);
});
