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
   id:'match-1',verifiedPair:true,title:'Battery storage pilot for grid balancing',url:'https://news.ycombinator.com/item?id=123',source:'Hacker News',summary:'A project tests batteries for balancing the electric grid.',score:0,
   evidence:[{title:'Battery storage pilot for grid balancing',url:'https://news.ycombinator.com/item?id=123',source:'Hacker News',publishedAt:'2026-12-08T08:00:00Z'}],
   match:{explanations:[{code:'openai_bridge_evaluation',evaluator:'openai',text:'OpenAI independently assessed this source.',quote:'The pilot\'s source uses battery storage to balance the local grid.',sourceUrl:'https://news.ycombinator.com/item?id=123',score:.91},{code:'active_intention',text:'Matches the active intention.'}]}
  },{
   id:'match-2',title:'New grid storage measurements',url:'https://news.ycombinator.com/item?id=124',source:'Hacker News',summary:'A source reports grid storage measurements.',score:.87,
   feedback:{type:'save'},
   evidence:[{title:'New grid storage measurements',url:'https://news.ycombinator.com/item?id=124',source:'Hacker News',publishedAt:'2026-12-08T09:00:00Z'}],
   match:{explanations:[{code:'openai_search_evaluation',evaluator:'openai',text:'OpenAI independently checked the search result.',quote:'The source reports a new measurement of grid storage.',sourceUrl:'https://news.ycombinator.com/item?id=124',score:.87}]}
  }],opportunities:[{id:'opportunity-1',title:'Grid flexibility',feedback:{type:'useful'}}],diagnostics:{}}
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
 const opportunity=element('#opportunities-list').innerHTML;
 assert.match(opportunity,/data-feedback="useful" data-id="opportunity-1" disabled aria-pressed="true">Отмечено полезным ✓<\/button>/);
 assert.match(opportunity,/data-feedback="not_relevant" data-id="opportunity-1" aria-pressed="false"/);
 const rendered=element('#discoveries-list').innerHTML;
 assert.match(rendered,/Проверенная связь двух интересов/);
 assert.doesNotMatch(rendered,/>0% match/);
 assert.match(rendered,/class="source-quote"/);
 assert.match(rendered,/The pilot&#39;s source uses battery storage to balance the local grid\./);
 assert.match(rendered,/The source reports a new measurement of grid storage\./);
 assert.match(rendered,/href="https:\/\/news\.ycombinator\.com\/item\?id=123"/);
 assert.match(rendered,/OpenAI checked this quote against the retrieved source text\./);
 assert.match(rendered,/data-discovery-feedback="save" data-id="match-2" disabled aria-pressed="true">Сохранено ✓<\/button>/);
 assert.match(rendered,/data-discovery-feedback="useful" data-id="match-2" aria-pressed="false">Полезно<\/button>/,'other feedback remains available so the user can change their response');
 assert.doesNotMatch(rendered,/&amp;#x27;/,'a double-encoded entity must not be displayed literally');
});

test('PWA saves profile and intention, then restores both from its authenticated session after reload',async()=>{
 const source=await readFile(new URL('./public/app.js',import.meta.url),'utf8');
 const vmSource=source.replace(/^import \{formatFeedStatus\} from '\.\/feed-status\.mjs';\s*/,'');
 const persisted={token:'',context:{interests:[],exclusions:[],language:'en',timezone:'UTC',preferredSources:[],privacy:{allowProfileLearning:true}},intentions:[]};
 let restoring=false,reloadResolve,reloadJsonCount=0;
 const reloadLoaded=new Promise(resolve=>{reloadResolve=resolve;});
 const reloadPaths=new Set();
 const makePage=()=>{
  const elements=new Map(),listeners=new Map(),requests=[];
  const element=selector=>{
   if(!elements.has(selector))elements.set(selector,{value:'',textContent:'',innerHTML:'',checked:false,disabled:false,hidden:false,dataset:{},classList:{toggle(){}},addEventListener(type,handler){listeners.set(selector+':'+type,handler);},reset(){this.value='';}});
   return elements.get(selector);
  };
  const document={querySelector:element,querySelectorAll:()=>[],addEventListener(){}};
  const sessionStorage={getItem:()=>persisted.token,setItem:(_key,value)=>{persisted.token=value;}};
  const fetch=async(input,options={})=>{
   const url=new URL(String(input)),path=url.pathname+url.search,method=options.method||'GET';
   requests.push({path,method});
   let payload;
   if(path==='/api/v1/auth/session'&&method==='POST')payload={accessToken:'persisted-session-token'};
   else if(path==='/api/v1/me/context'&&method==='GET')payload=persisted.context;
   else if(path==='/api/v1/me/intentions'&&method==='GET')payload={items:persisted.intentions};
   else if(path==='/api/v1/me/intentions'&&method==='POST'){
    const inputBody=JSON.parse(options.body);payload={id:'intent-saved',status:'active',...inputBody};persisted.intentions.push(payload);
   }
   else if(path==='/api/v1/me/profile'&&method==='PUT'){
    persisted.context={...persisted.context,...JSON.parse(options.body)};payload=persisted.context;
   }
   else if(path==='/api/v1/discover?limit=30&opportunityLimit=20'&&method==='GET')payload={items:[],opportunities:[],diagnostics:{}};
   else assert.fail('unexpected PWA request '+method+' '+path);
   return{ok:true,status:method==='POST'&&path==='/api/v1/me/intentions'?201:200,json:async()=>{
    if(restoring&&method==='GET'&&['/api/v1/me/context','/api/v1/me/intentions','/api/v1/discover?limit=30&opportunityLimit=20'].includes(path)){
     reloadPaths.add(path);reloadJsonCount++;
     if(reloadJsonCount===3)reloadResolve();
    }
    return JSON.parse(JSON.stringify(payload));
   }};
  };
  runInNewContext(vmSource,{document,location:{origin:'http://nexus.test',protocol:'http:'},sessionStorage,navigator:{},fetch,URL,Date,Math,Number,String,Array,Object,JSON,Promise,console,formatFeedStatus});
  return{element,listeners,requests};
 };

 const first=makePage();
 first.element('#api-credential').value='local-test-login-secret';
 await first.listeners.get('#connection-form:submit')({preventDefault(){}});
 first.element('#interests').value='cycling technology';
 await first.listeners.get('#profile-form:submit')({preventDefault(){}});
 first.element('#intention-title').value='Track cycling technology';
 first.element('#intention-description').value='Follow practical changes in cycling tools.';
 first.element('#intention-keywords').value='cycling\ntechnology';
 first.element('#intention-category').value='general';
 first.element('#intention-priority').value='4';
 await first.listeners.get('#intention-form:submit')({preventDefault(){}});
 assert.deepEqual(persisted.context.interests,['cycling technology']);
 assert.equal(persisted.intentions[0].title,'Track cycling technology');
 assert.equal(persisted.intentions[0].status,'active');
 assert.equal(persisted.token,'persisted-session-token');

 restoring=true;
 const restored=makePage();
 await reloadLoaded;
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual([...reloadPaths].sort(),['/api/v1/discover?limit=30&opportunityLimit=20','/api/v1/me/context','/api/v1/me/intentions'].sort());
 assert.equal(restored.element('#interests').value,'cycling technology');
 assert.match(restored.element('#intentions-list').innerHTML,/Track cycling technology/);
 assert.ok(!restored.requests.some(request=>request.method==='POST'),'a saved session must restore without re-entering a credential');
});
