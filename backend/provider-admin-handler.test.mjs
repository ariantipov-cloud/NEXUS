import test from 'node:test';
import assert from 'node:assert/strict';
import {createProviderAdminHandler} from './provider-admin-handler.mjs';
const request=(path,method='GET',body)=>new Request(`https://nexus.test${path}`,{method,headers:{'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
function fixture({admin=true}={}){let enabled=false;const controlPlane={list:async()=>({mode:'free',providers:[{id:'brave',enabled}]}),setMode:async mode=>({mode}),activate:async(id,value)=>{if(id!=='brave')throw Error('unknown_provider');enabled=value;return{id,enabled};},test:async id=>({provider:id,status:'ok',latencyMs:4})};return{handle:createProviderAdminHandler({controlPlane,authenticateAdmin:async()=>admin?{role:'admin'}:null})};}
test('provider admin routes require admin authentication',async()=>{const{handle}=fixture({admin:false});const res=await handle(request('/api/admin/providers'));assert.equal(res.status,401);});
test('lists providers without requiring a secret in the response',async()=>{const{handle}=fixture();const res=await handle(request('/api/admin/providers'));assert.equal(res.status,200);assert.equal((await res.json()).providers[0].id,'brave');});
test('supports explicit activation and test routes',async()=>{const{handle}=fixture();let res=await handle(request('/api/admin/providers/brave','PATCH',{enabled:true}));assert.equal((await res.json()).enabled,true);res=await handle(request('/api/admin/providers/brave/test','POST'));assert.equal((await res.json()).status,'ok');});
test('rejects unknown provider route',async()=>{const{handle}=fixture();const res=await handle(request('/api/admin/providers/notreal','PATCH',{enabled:true}));assert.equal(res.status,404);});
test('does not intercept unrelated routes',async()=>{const{handle}=fixture();assert.equal(await handle(request('/api/v1/health')),null);});
