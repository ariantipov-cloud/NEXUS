import test from 'node:test';import assert from 'node:assert/strict';import {createRssProvider} from './rss-provider.mjs';
const xml='<?xml version="1.0"?><rss><channel><item><title>Community pottery workshop</title><link>https://example.org/event?utm_source=rss</link><description><![CDATA[<p>Hands-on clay class</p>]]></description><pubDate>Fri, 04 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>';
test('RSS parses and normalizes feed items',async()=>{const p=createRssProvider({feeds:['https://example.org/feed.xml'],fetchImpl:async()=>({ok:true,headers:{get:()=>String(xml.length)},text:async()=>xml})});const r=await p.search('pottery workshop');assert.equal(r.length,1);assert.equal(r[0].body,'Hands-on clay class');assert.equal(r[0].canonicalUrl,'https://example.org/event');});
test('Atom href links are supported',async()=>{const p=createRssProvider({feeds:['https://example.org/a.xml'],fetchImpl:async()=>({ok:true,headers:{get:()=>null},text:async()=>'<feed><entry><title>Cycling meetup</title><link href="https://example.org/ride"/><summary>Group ride</summary></entry></feed>'})});assert.equal((await p.search('cycling')).length,1);});
test('rejects non-HTTPS and unsafe XML',async()=>{assert.throws(()=>createRssProvider({feeds:['http://example.org/a.xml']}),/HTTPS/);const p=createRssProvider({feeds:['https://example.org/a.xml'],fetchImpl:async()=>({ok:true,headers:{get:()=>null},text:async()=>'<!DOCTYPE rss [<!ENTITY x "y">]><rss/>'})});assert.equal((await p.search('x')).length,0);});
test('enforces response size limit',async()=>{const p=createRssProvider({feeds:['https://example.org/a.xml'],maxBytes:10,fetchImpl:async()=>({ok:true,headers:{get:()=>null},text:async()=>xml})});assert.equal((await p.search('pottery')).length,0);});

test('RSS provider forwards cancellation to an in-flight feed request',async()=>{
 const controller=new AbortController();let receivedSignal;
 const p=createRssProvider({feeds:['https://example.org/feed.xml'],fetchImpl:async(url,options)=>{
  receivedSignal=options.signal;
  return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));
 }});
 const pending=p.search('pottery',{signal:controller.signal});
 controller.abort();
 await assert.rejects(()=>pending,/rss_request_aborted/);
 assert.ok(receivedSignal?.aborted);
});
