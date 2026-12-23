import test from 'node:test';
import assert from 'node:assert/strict';
import { setupConnections } from '../dave/public/connections.js';

async function fixture(t, request, verified=true, prefs={}) {
  t.mock.timers.enable({apis:['setTimeout']});
  const nodes=new Map(), calls=[], sent=[], peers=[], events={};
  let mic=0;
  function el(id) {
    if (!nodes.has(id)) nodes.set(id,{
      closest(){return this;}, setAttribute(){}, addEventListener(){}, replaceChildren(){}, reset(){},
      querySelector(){return {};}, parentElement:{}, play:async()=>{},
      elements:{calls:{},whatsapp:{},reminder_channel:{},email_marketing:{},sms_marketing:{},memory:{checked:true}},
    });
    return nodes.get(id);
  }
  class Peer {
    constructor(){peers.push(this);}
    addTransceiver(kind,options){this.transceiver=[kind,options];}
    createDataChannel(){return this.channel={send:message=>sent.push(JSON.parse(message)),close(){}};}
    createOffer(){return {type:'offer',sdp:'receive only offer'};}
    setLocalDescription(){}
    setRemoteDescription(answer){this.answer=answer;}
    close(){this.closed=true;}
  }
  const globals={
    window:{addEventListener(){},RTCPeerConnection:Peer},RTCPeerConnection:Peer,
    navigator:{mediaDevices:{getUserMedia(){mic++; throw Error('unexpected microphone');}}},
    document:{getElementById:el,addEventListener(name,fn){events[name]=fn;}},
    Option:class {},location:{search:''},localStorage:{setItem(){},getItem(){return null;}},
  };
  for (const [name,value] of Object.entries(globals)) {
    const before=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    t.after(()=>{if(before)Object.defineProperty(globalThis,name,before);else delete globalThis[name];});
  }
  const tools=setupConnections(async(path,method,body,signal)=>{
    if(path==='/integrations/status')return {email_verified:verified,available:{voice:true,ai:true},reception:{}};
    calls.push({path,method,body,signal});
    return request ? request() : {sdp:'answer'};
  },action=>action,()=>{},{get:()=>({speed:90,volume:80,delivery:'soft',...prefs})});
  t.after(()=>{tools.leaveVoiceSettings();assert.equal(mic,0);});
  await tools.load();
  el('dave-voice').value='male';
  el('voice-tone').value='neural-young';
  el('voice-tone').onchange({target:el('voice-tone')});
  const button=el('live-sample');
  const run=async()=>{button.onclick();for(let n=0;n<10;n++)await Promise.resolve();};
  const receive=message=>peers[0].channel.onmessage({data:JSON.stringify(message)});
  return {run,el,button,calls,sent,peers,events,tools,receive};
}

test('browser voice can be selected without opening an OpenAI call and is scoped to one account',async t=>{
  const f=await fixture(t);
  const saved=new Map();
  localStorage.getItem=k=>saved.get(k);
  localStorage.setItem=(k,v)=>saved.set(k,v);
  localStorage.removeItem=k=>saved.delete(k);
  const route=f.el('voice-route');
  let listening=0;
  window.SpeechRecognition=class{start(){listening++;}abort(){}};
  f.el('account').textContent='one';
  route.value='browser';
  route.onchange();
  assert.match(f.el('app-model').textContent,/Browser voice/);
  await f.el('voice-call').onclick();
  assert.equal(listening,1);
  assert.equal(f.peers.length,0);
  assert.equal(f.calls.length,0);
  await f.el('voice-call').onclick();
  f.el('account').textContent='two';
  f.tools.loadVoice();
  assert.equal(route.value,'realtime');
  f.el('account').textContent='one';
  f.tools.loadVoice();
  assert.equal(route.value,'browser');
  f.tools.loadVoice(true);
  assert.equal(route.value,'realtime');
  assert.equal(saved.size,0);
});

test('live playback receives audio with Young Dave settings and no history, tools or microphone', async t=>{
  const f=await fixture(t);
  await f.run();
  const p=f.peers[0];
  assert.deepEqual(p.transceiver,['audio',{direction:'recvonly'}]);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].path,'/voice/session');
  assert.deepEqual(f.calls[0].body,{sdp:'receive only offer',speaker:'young',delivery:'soft',speed:0.9,include_saved_memory:false});
  assert.equal(p.answer.sdp,'answer');
  p.channel.onopen();
  assert.equal(f.sent.length,1);
  assert.equal(f.sent[0].type,'response.create');
  assert.equal(f.sent[0].response.tool_choice,'none');
  assert.match(f.sent[0].response.input[0].content[0].text,/I’m Dave/);
  p.ontrack({streams:[{}]});
  await Promise.resolve();
  assert.equal(f.el('live-audio').volume,.8);
  f.receive({type:'output_audio_buffer.started'});
  f.receive({type:'response.done',response:{status:'completed'}});
  assert.equal(f.button.textContent,'Stop preview');
  f.receive({type:'output_audio_buffer.stopped'});
  t.mock.timers.tick(450);
  assert.equal(p.closed,true);
  assert.equal(f.el('live-audio').srcObject,null);
  assert.match(f.el('live-info').textContent,/finished/);
});
test('live preview is unavailable before verification',async t=>{
  const f=await fixture(t,null,false);
  assert.equal(f.el('live-sample-row').hidden,true);
  await f.run();
  assert.equal(f.calls.length,0);
});
test('leaving voice settings aborts a pending preview and ignores a late answer',async t=>{
  let release;
  const f=await fixture(t,()=>new Promise(resolve=>{release=resolve;}));
  await f.run();
  f.tools.leaveVoiceSettings();
  assert.equal(f.calls[0].signal.aborted,true);
  release({sdp:'late answer'});
  for(let n=0;n<8;n++)await Promise.resolve();
  assert.equal(f.peers[0].answer,undefined);
  assert.equal(f.peers[0].closed,true);
  assert.equal(f.button.textContent,'Preview live');
});
test('an exhausted balance arriving during playback closes the sample',async t=>{
  const f=await fixture(t);
  await f.run();
  f.receive({type:'error',error:{code:'credit_balance_exhausted',message:'private'}});
  assert.match(f.el('live-info').textContent,/credits are exhausted/);
  assert.equal(f.el('live-info').textContent.includes('private'),false);
  assert.equal(f.peers[0].closed,true);
});

test('a failed preview offers a non-metered mode without a retry or a microphone request',async t=>{
  const prefs={toolsOnly:false};
  const f=await fixture(t,async()=>{throw Object.assign(new Error('OpenAI API credits are exhausted.'),{status:502});},true,prefs);
  await f.run();
  assert.equal(f.el('live-recovery').hidden,false);
  const field=f.el('setting-toolsOnly');
  field.dispatchEvent=event=>{
    assert.equal(event.type,'input');
    prefs.toolsOnly=field.checked;
    f.tools.applyMode();
  };
  f.el('live-basic').onclick();
  assert.equal(prefs.toolsOnly,true);
  assert.equal(f.el('live-recovery').hidden,true);
  assert.equal(f.el('live-sample-row').hidden,true);
  assert.match(f.el('app-model').textContent,/AI providers off/);
  await f.run();
  assert.equal(f.calls.length,1);
});
test('a provider quota error is shown without copying provider details',async t=>{
  const f=await fixture(t);
  await f.run();
  f.receive({type:'response.done',response:{status:'failed',status_details:{error:{code:'insufficient_quota',message:'private'}}}});
  assert.match(f.el('live-info').textContent,/quota/);
  assert.equal(f.el('live-info').textContent.includes('private'),false);
  assert.equal(f.peers[0].closed,true);
});
test('a stalled peer closes and the user can stop another preview',async t=>{
  const f=await fixture(t);
  await f.run();
  t.mock.timers.tick(36000);
  assert.match(f.el('live-info').textContent,/timed out/);
  assert.equal(f.peers[0].closed,true);
  await f.run();
  f.button.onclick();
  assert.equal(f.peers[1].closed,true);
  assert.equal(f.calls.length,2);
});
test('the live sample surfaces a safe server access error',async t=>{
  const f=await fixture(t,async()=>{throw Object.assign(new Error('Model unavailable.'),{status:502});});
  await f.run();
  assert.equal(f.el('live-info').textContent,'Model unavailable.');
  assert.equal(f.el('live-recovery').hidden,true);
  assert.equal(f.peers[0].closed,true);
});
