import test from 'node:test';
import assert from 'node:assert/strict';
import {setupChat} from '../dave/public/chat.js';
import {memoryIntent} from '../dave/public/memory.js';
import {readFileSync} from 'node:fs';

test('typed questions use only the provider chosen for this account', async t=>{
  const {send,calls}=fixture(t,{provider:"muse"});
  await send('Explain tides.');
  assert.deepEqual(calls.map(([path])=>path),['/conversations','/conversations/1/turns']);
  assert.equal(calls[1][2].provider,"muse");
});

function fixture(t, options = {}) {
  const nodes=new Map();
  const calls=[];
  const reviews=[];
  function node(){
    return {children:[], dataset:{}, value:'', isConnected:true, classList:{toggle(){}},
      setAttribute(key,value){this[key]=value;}, querySelectorAll:()=>[], querySelector:()=>null, focus(){this.focused=true;},
      addEventListener(name,fn){this[name]=fn;}, append(...children){this.children.push(...children);},
      replaceChildren(...children){this.children=children;}};
  }
  function el(id){
    if(!nodes.has(id))nodes.set(id,node());
    return nodes.get(id);
  }
  const viewport=node();
  viewport.matches=options.mobile===true;
  el('chat-search').hidden=true;
  const globals={document:{...node(),getElementById:el,createElement:node,dispatchEvent(){}},
    window:{},matchMedia:()=>viewport,FormData:class {
      get(){return el('prompt').value;}
      has(){return false;}
    }};
  for(const [key,value] of Object.entries(globals)){
    const before=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(before)Object.defineProperty(globalThis,key,before);else delete globalThis[key];});
  }
  setupChat(async (path,method,data)=>{
    calls.push([path,method,data]);
    if(path==='/workspace')return {tasks:[{status:'pending',title:'Sensitive task'}]};
    if(path==='/memories/recall')return [{text:'I prefer quiet mornings'}];
    if(path==='/intelligence/ask')return {answer:'42',sources:[]};
    if(path==='/tasks'||path==='/reminders')return {id:5};
    if(path==='/conversations')return {id:1,title:'New chat'};
    assert.equal(path,'/conversations/1/turns');
    return {id:3,prompt:data.message,error:'OpenAI API credits are exhausted.'};
  },fn=>fn,{get:()=>options},{review:(...args)=>reviews.push(args)});
  return {el,calls,reviews,viewport,send:async text=>{
    el('prompt').value=text;
    await el('question').submit();
    return el('chat-messages').children.at(-1);
  }};
}

test('sidebar puts navigation at the brand, without a badge or dashboard breadcrumb',()=>{
  const html=readFileSync(new URL('../dave/public/index.html',import.meta.url),'utf8');
  const sidebar=html.split('<aside id="chat-sidebar"')[1].split('</aside>')[0];
  assert.doesNotMatch(sidebar,/<kbd|Alt N|<h2>Workspace/);
  const ids=['wordmark','toggle-sidebar','new-chat','search-toggle','overview','tools-nav','chat-list','settings-open'];
  const positions=ids.map(id=>sidebar.indexOf(id));
  assert.ok(positions.every((pos,index)=>pos>=0 && (!index || pos>positions[index-1])));
  assert.doesNotMatch(html.split('<header class="chat-header">')[1].split('</header>')[0],/Workspace|Overview|crumb|toggle-sidebar/);
});

test('the desktop rail retains actions and restores expanded search with keyboard dismissal',async t=>{
  const {el,viewport,calls}=fixture(t);
  const toggle=el('toggle-sidebar');
  assert.equal(toggle['aria-expanded'],'true');
  toggle.onclick();
  assert.equal(toggle['aria-expanded'],'false');
  assert.equal(el('chat-sidebar').inert,false);
  el('search-toggle').onclick();
  assert.equal(toggle['aria-expanded'],'true');
  assert.equal(el('chat-search').focused,true);
  el('chat-search').value='test';
  document.keydown({key:'Escape'});
  assert.equal(el('chat-search').value,'');
  assert.equal(el('chat-search').hidden,true);
  assert.equal(el('search-toggle').focused,true);
  toggle.onclick();
  viewport.matches=true;viewport.change();
  assert.equal(el('chat-sidebar').inert,true);
  viewport.matches=false;viewport.change();
  assert.equal(el('workspace').dataset.sidebar,'closed');
  assert.equal(el('chat-sidebar').inert,false);
  await el('new-chat').click();
  assert.equal(el('chat-title').hidden,true);
  assert.equal(el('prompt').focused,true);
  assert.deepEqual(calls,[]);
});

test('the mobile drawer isolates the page and restores focus on dismissal',async t=>{
  const {el}=fixture(t,{mobile:true});
  const trigger=el('open-sidebar');
  assert.equal(el('chat-sidebar').inert,true);
  trigger.onclick();
  assert.equal(trigger['aria-expanded'],'true');
  assert.equal(el('chat-main').inert,true);
  assert.equal(el('toggle-sidebar').focused,true);
  el('sidebar-scrim').onclick();
  assert.equal(trigger.focused,true);
  assert.equal(el('chat-main').inert,false);
  trigger.onclick();
  document.keydown({key:'Escape'});
  assert.equal(trigger['aria-expanded'],'false');
  trigger.onclick();
  await el('new-chat').click();
  assert.equal(el('chat-main').inert,false);
  assert.equal(el('chat-sidebar').inert,true);
  assert.equal(el('prompt').focused,true);
});

test('restoring a failed question protects drafts and does not resend or retry automatically',async t=>{
  const {el,send,calls}=fixture(t);
  const reply=await send('Suggest a greeting');
  const retry=reply.children.find(child=>child.textContent==='Edit and retry');
  const input=el('prompt');
  input.value='Unsent draft';
  retry.onclick();
  assert.equal(input.value,'Unsent draft');
  input.value='';
  retry.onclick();
  assert.equal(input.value,'Suggest a greeting');
  assert.equal(input.focused,true);
  assert.equal(calls.length,2);
});

test('private notes are explicit, short preferences require opt-in and secrets stay out',()=>{
  assert.equal(memoryIntent('I prefer quiet mornings'),null);
  assert.equal(memoryIntent('I prefer quiet mornings',true).suggestion,true);
  assert.equal(memoryIntent('My goal is to learn piano',true).body.text,'My goal is to learn piano');
  assert.equal(memoryIntent('remember that I like chess').body.text,'I like chess');
  assert.equal(memoryIntent('What do you remember about chess').topic,'chess');
  assert.equal(memoryIntent('What do you remember about me').topic,'');
  for(const query of ['remember my password is 444','remember my API key','remember name@example.org',
                      'remember this 555-123-1234','remember '+ 'a'.repeat(2001)])
    assert.ok(memoryIntent(query).prompt);
  for(const query of ['Dave says I prefer teal','I prefer tea. Send a message','I prefer tea but do not remember it'])
    assert.equal(memoryIntent(query,true),null);
});

test('typed task and reminder commands require review and never go to the model',async t=>{
  const {send,calls,reviews}=fixture(t);
  await send('Add a task called Read');
  assert.deepEqual(calls,[]);
  reviews[0][3]();
  assert.deepEqual(calls,[]);
  await send('Add a task called Walk');
  await reviews[1][2]();
  assert.equal(calls[0][0],'/tasks');
  assert.equal(calls[0][2].title,'Walk');
  await send('Remind me to stretch tomorrow at 9');
  await send('AM');
  await send('review');
  assert.equal(calls.length,1);
  await reviews[2][2]();
  assert.equal(calls[1][0],'/reminders');
  assert.equal(calls[1][2].title,'stretch');
});

test('memory lookup and basic mode keep private replies out of saved history and math',async t=>{
  const {send,calls}=fixture(t,{toolsOnly:true});
  const recalled=await send('What do you remember about mornings?');
  assert.match(recalled.children[1].textContent,/quiet mornings/);
  await send('6 times 7');
  await send('double that');
  assert.deepEqual(calls.map(call=>call[0]),['/memories/recall','/intelligence/ask','/intelligence/ask']);
  assert.equal(calls[1][2].tools_only,true);
  assert.deepEqual(calls[1][2].history,[]);
  assert.deepEqual(calls[2][2].history,[['6 times 7','42']]);
});

test('personal lists and local time do not enter saved chats or cloud requests',async t=>{
  const {send,calls}=fixture(t);
  const list=await send('Show my tasks');
  assert.equal(list.children[1].textContent,'Sensitive task');
  await send('What time is it?');
  assert.deepEqual(calls.map(row=>row[0]),['/workspace']);
  await send('What is a business plan?');
  assert.equal(calls.length,3);
  assert.ok(!JSON.stringify(calls).includes('Sensitive task'));
});
