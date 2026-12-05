import test from 'node:test';
import assert from 'node:assert/strict';
import {mapLegacySearchResults,createNexusHttpServer} from './server.mjs';

test('maps core results to the legacy worker response contract',()=>{
 const rows=mapLegacySearchResults({results:[
  {url:'https://example.test/a',title:'A',body:'Evidence',provider:'gdelt',publishedAt:'2026-01-01',discoveryScore:.8},
  {url:'javascript:alert(1)',title:'Unsafe'}
 ]});
 assert.equal(rows.length,1);
 assert.deepEqual(rows[0],{url:'https://example.test/a',title:'A',snippet:'Evidence',provider:'gdelt',publishedAt:'2026-01-01',relevance:.8});
});
test('requires a verified internal token for legacy search route',async()=>{
 const server=createNexusHttpServer({api:{handle:async()=>new Response('api')},providerRuntime:{discover:async()=>({results:[]})},internalToken:'secret',logger:{error(){}}});
 const address=await new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address())));
 try{
  const response=await fetch('http://127.0.0.1:'+address.port+'/api/search?q=cycling');
  assert.equal(response.status,401);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
