import test from 'node:test';
import assert from 'node:assert/strict';
import {setupChat} from '../dave/public/chat.js';

function fixture(t) {
  const nodes=new Map();
  const calls=[];
  function node(){
    return {children:[], dataset:{}, value:'', isConnected:true, classList:{toggle(){}},
      setAttribute(){}, querySelectorAll:()=>[], focus(){this.focused=true;},
      addEventListener(name,fn){this[name]=fn;}, append(...children){this.children.push(...children);},
      replaceChildren(...children){this.children=children;}};
  }
  function el(id){
    if(!nodes.has(id))nodes.set(id,node());
    return nodes.get(id);
  }
  const globals={document:{...node(),getElementById:el,createElement:node},
    window:{},matchMedia:()=>node(),FormData:class {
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
    if(path==='/conversations')return {id:1,title:'New chat'};
    assert.equal(path,'/conversations/1/turns');
    return {id:3,prompt:data.message,error:'OpenAI API credits are exhausted.'};
  },fn=>fn);
  return {el,calls,send:async text=>{
    el('prompt').value=text;
    await el('question').submit();
    return el('chat-messages').children.at(-1);
  }};
}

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
