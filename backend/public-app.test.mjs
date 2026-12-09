import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {formatFeedStatus} from './public/feed-status.mjs';

test('PWA discovery cards render exact quotes from both OpenAI evaluation paths',async()=>{
 const source=await readFile(new URL('./public/app.js',import.meta.url),'utf8');
 const elements=new Map(),listeners=new Map();
 const element=selector=>{
  if(!elements.has(selector))elements.set(selector,{value:'',textContent:'',innerHTML:'',checked:false,disabled:false,hidden:false,dataset:{},classList:{toggle(){}},addEventListener(type,handler){listeners.set(selector+':'+type,handler);}});
  return elements.get(selector);
 };
 const document={querySelector:element,querySelectorAll:()=>[],addEventListener(){}};
 const sessionStorage={getItem:()=>null,setItem(){}};
 const fixture={
  '/api/v1/auth/session':{accessToken:'local-test-session'},
  '/api/v1/me/context':{interests:['battery storage'],exclusions:[],language:'en',privacy:{allowProfileLearning:true}},
  '/api/v1/me/intentions':{items:[{id:'intention-1',title:'Grid battery opportunities',status:'active',keywords:['storage']}]},
  '/api/v1/discover?limit=30&opportunityLimit=20':{items:[{
   id:'match-1',title:'Battery storage pilot for grid balancing',url:'https://news.ycombinator.com/item?id=123',source:'Hacker News',summary:'A project tests batteries for balancing the electric grid.',score:.91,
   evidence:[{title:'Battery storage pilot for grid balancing',url:'https://news.ycombinator.com/item?id=123',source:'Hacker News',publishedAt:'2026-12-08T08:00:00Z'}],
   match:{explanations:[{code:'openai_bridge_evaluation',evaluator:'openai',text:'OpenAI independently assessed this source.',quote:'The pilot\'s source uses battery storage to balance the local grid.',sourceUrl:'https://news.ycombinator.com/item?id=123',score:.91},{code:'active_intention',text:'Matches the active intention.'}]}
  },{
   id:'match-2',title:'New grid storage measurements',url:'https://news.ycombinator.com/item?id=124',source:'Hacker News',summary:'A source reports grid storage measurements.',score:.87,
   evidence:[{title:'New grid storage measurements',url:'https://news.ycombinator.com/item?id=124',source:'Hacker News',publishedAt:'2026-12-08T09:00:00Z'}],
   match:{explanations:[{code:'openai_search_evaluation',evaluator:'openai',text:'OpenAI independently checked the search result.',quote:'The source reports a new measurement of grid storage.',sourceUrl:'https://news.ycombinator.com/item?id=124',score:.87}]}
  }],opportunities:[],diagnostics:{}}
 };
 const fetch=async(input)=>{
  const url=new URL(String(input));
  const key=url.pathname+url.search;
  const payload=fixture[key];
  assert.ok(payload,'unexpected PWA request '+key);
  return{ok:true,status:200,json:async()=>payload};
 };
 const vmSource=source.replace(/^import \{formatFeedStatus\} from '\.\/feed-status\.mjs';\s*/,'');
 runInNewContext(vmSource,{document,location:{origin:'http://nexus.test',protocol:'http:'},sessionStorage,navigator:{},fetch,URL,Date,Math,Number,String,Array,Object,JSON,Promise,console,formatFeedStatus});
 element('#api-credential').value='local-test-login-secret';
 await listeners.get('#connection-form:submit')({preventDefault(){}});
 const rendered=element('#discoveries-list').innerHTML;
 assert.match(rendered,/class="source-quote"/);
 assert.match(rendered,/The pilot&#39;s source uses battery storage to balance the local grid\./);
 assert.match(rendered,/The source reports a new measurement of grid storage\./);
 assert.match(rendered,/href="https:\/\/news\.ycombinator\.com\/item\?id=123"/);
 assert.match(rendered,/OpenAI checked this quote against the retrieved source text\./);
 assert.doesNotMatch(rendered,/&amp;#x27;/,'a double-encoded entity must not be displayed literally');
});
