import test from 'node:test';
import assert from 'node:assert/strict';
import {setupConnections} from '../dave/public/connections.js';

function fixture() {
  const nodes = new Map();
  function getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, {
      closest() {return this}, addEventListener() {}, setAttribute(k,v) {this[k]=v}, getAttribute(k) {return this[k]}
    });
    return nodes.get(id);
  }
  globalThis.document = { getElementById };
  globalThis.location = {search:''};
  globalThis.window = {addEventListener(){}, RTCPeerConnection:class {}};
  return getElementById;
}

test('cancel while waiting for microphone releases late tracks and never starts a call', async () => {
  const getElementById=fixture();
  let allow;
  const permission = new Promise(resolve => {allow=resolve});
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia:()=>permission}}});
  const calls=[];
  setupConnections(async path=>{
    calls.push(path);
    return {available:{voice:true},email_verified:true};
  }, action=>action, ()=>{});
  const button=getElementById('voice-call');
  const starting=button.onclick();
  await Promise.resolve();
  assert.equal(button.textContent,'Cancel call');
  await button.onclick();
  let stopped=false;
  allow({getTracks:()=>[{stop(){stopped=true}}]});
  await starting;
  assert.equal(stopped,true);
  assert.equal(button.textContent,'Talk to Dave');
  assert.deepEqual(calls,['/integrations/status']);
});

test('silent endings retry until cancelled, with no restarts after cancellation',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const el=fixture();
  let mic,starts=0;
  window.SpeechRecognition=class {
    constructor(){mic=this}
    start(){starts++}
    abort(){}
  };
  setupConnections(async()=>({available:{voice:false}}),fn=>fn,()=>{});
  const button=el('voice-call');
  await button.onclick();
  for(let i=1;i<=3;i++){
    mic.onend();
    t.mock.timers.tick(500*i);
  }
  assert.equal(starts,4);
  mic.onend();
  await button.onclick();
  t.mock.timers.tick(30000);
  assert.equal(starts,4);
  assert.equal(button['aria-pressed'],'false');
});

async function browserFixture(t, request) {
  t.mock.timers.enable({apis:['setTimeout']});
  const el=fixture(), inputs=[], replies=[], events={};
  el('dictate').hidden=false;
  document.addEventListener=(name,fn)=>{events[name]=fn;};
  el('question').elements={memory:{checked:false},search:{checked:false}};
  el('action-review').showModal=()=>{el('action-review').open=true;};
  window.webkitSpeechRecognition=class {
    processLocally=false;
    start(){ inputs.push(this); this.onstart(); }
    abort(){ this.stopped=true; }
    hear(transcript,isFinal=true){
      this.onresult({results:[{0:{transcript},isFinal}]});
    }
  };
  window.SpeechSynthesisUtterance=class {
    constructor(text){this.text=text;}
  };
  window.speechSynthesis={
    cancel(){},resume(){},
    getVoices:()=>[{name:'David online',lang:'en-US',localService:false},
      {name:'System English',lang:'en-GB',localService:true,default:true}],
    speak(reply){
      assert.equal(inputs.at(-1).stopped,true);
      replies.push(reply);
    }
  };
  setupConnections(async path=>{
    if(path==='/integrations/status')return {available:{voice:false}};
    if(request)return request(path);
    throw new Error('Unexpected request '+path);
  },fn=>fn,()=>{});
  const button=el('voice-call');
  await button.onclick();
  return {el,inputs,replies,events,button,mute:el('voice-mute'),status:el('call-status')};
}

test('a reply releases input, uses local English, then listens for another turn',async t=>{
  const {inputs,replies,button,el}=await browserFixture(t);
  assert.equal(el('dictate').hidden,true);
  const staleEnd=inputs[0].onend;
  inputs[0].hear('Hello',false);
  inputs[0].hear('');
  assert.equal(replies.length,0);
  inputs[0].hear('Hello Dave');
  staleEnd();
  t.mock.timers.tick(31000);
  assert.equal(inputs.length,1);
  assert.equal(replies[0].voice.name,'System English');
  assert.match(replies[0].text,/hear you/);
  replies[0].onend();
  t.mock.timers.tick(350);
  inputs[1].hear('What time is it?');
  assert.equal(replies.length,2);
  assert.equal(button['aria-pressed'],'true');
  replies[1].onend();
  t.mock.timers.tick(350);
  inputs[2].hear('Stop listening.');
  assert.equal(button['aria-pressed'],'false');
  assert.equal(el('dictate').disabled,false);
  assert.equal(el('dictate').hidden,false);
  assert.equal(inputs[2].stopped,true);
});

test('mute blocks late recognition results and stays muted across a reply',async t=>{
  const {inputs,replies,mute,button}=await browserFixture(t);
  const staleResult=inputs[0].onresult;
  mute.onclick();
  staleResult({results:[{0:{transcript:'Hello'},isFinal:true}]});
  assert.equal(replies.length,0);
  assert.equal(inputs[0].stopped,true);
  t.mock.timers.tick(31000);
  assert.equal(inputs.length,1);
  mute.onclick();
  inputs[1].hear('Hello');
  mute.onclick();
  replies[0].onend();
  t.mock.timers.tick(500);
  assert.equal(inputs.length,2);
  mute.onclick();
  assert.equal(inputs.length,3);
  await button.onclick();
  assert.equal(mute.hidden,true);
});

test('a transient abort retries once even with both error and end events',async t=>{
  const {inputs,status}=await browserFixture(t);
  const end=inputs[0].onend;
  inputs[0].onerror({error:'aborted'});
  end();
  t.mock.timers.tick(500);
  assert.equal(inputs.length,2);
  inputs[1].onerror({error:'no-speech'});
  t.mock.timers.tick(1000);
  assert.equal(inputs.length,3);
  t.mock.timers.tick(28500);
  assert.equal(inputs[2].stopped,true);
  assert.match(status.textContent,/30 seconds/);
});

test('a busy speech service at startup gets another attempt',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const el=fixture();
  let starts=0;
  window.SpeechRecognition=class {
    start(){
      if(++starts===1)throw new DOMException('Busy','InvalidStateError');
      this.onstart();
    }
    abort(){}
  };
  setupConnections(async()=>({available:{voice:false}}),fn=>fn,()=>{});
  await el('voice-call').onclick();
  t.mock.timers.tick(500);
  assert.equal(starts,2);
  assert.match(el('call-status').textContent,/Listening/);
  await el('voice-call').onclick();
});

test('a muted session still enforces the ten-minute session limit',async t=>{
  const {mute,inputs,button,status}=await browserFixture(t);
  mute.onclick();
  t.mock.timers.tick(600000);
  assert.equal(inputs.length,1);
  assert.equal(button['aria-pressed'],'false');
  assert.match(status.textContent,/10 minutes/);
});

test('a canceled workspace read cannot speak later or restart the mic',async t=>{
  let release;
  const read=new Promise(resolve=>{release=resolve;});
  const {inputs,replies,button}=await browserFixture(t,()=>read);
  inputs[0].hear('Read my tasks');
  await button.onclick();
  release({tasks:[{title:'Task',status:'pending'}]});
  await new Promise(resolve=>setImmediate(resolve));
  t.mock.timers.tick(600000);
  assert.equal(replies.length,0);
  assert.equal(inputs.length,1);
});

test('network failures try an installed local language pack without downloading',async t=>{
  const {inputs,button}=await browserFixture(t);
  window.webkitSpeechRecognition.available=async options=>options.processLocally?'available':'unavailable';
  await inputs[0].onerror({error:'network'});
  t.mock.timers.tick(500);
  assert.equal(inputs[1].processLocally,true);
  await button.onclick();
});

test('a persistent network error gives a reason and releases all controls',async t=>{
  const {inputs,status,button,mute,el}=await browserFixture(t);
  for(let i=0;i<3;i++){
    await inputs[i].onerror({error:'network'});
    t.mock.timers.tick(1500);
  }
  assert.equal(inputs.length,3);
  assert.match(status.textContent,/connection/);
  assert.equal(button['aria-pressed'],'false');
  assert.equal(el('dictate').disabled,false);
  assert.equal(mute.hidden,true);
});

test('permission denial and tab hiding release the mic without retrying',async t=>{
  const {inputs,button,events,status}=await browserFixture(t);
  inputs[0].onerror({error:'not-allowed'});
  t.mock.timers.tick(30000);
  assert.equal(inputs.length,1);
  assert.match(status.textContent,/blocked/);
  await button.onclick();
  document.hidden=true;
  events.visibilitychange();
  assert.equal(inputs[1].stopped,true);
  t.mock.timers.tick(30000);
  assert.equal(inputs.length,2);
});

test('stopping during playback prevents a late reply from reopening the mic',async t=>{
  const {inputs,replies,button}=await browserFixture(t);
  inputs[0].hear('Hi');
  await button.onclick();
  replies[0].onend();
  t.mock.timers.tick(600000);
  assert.equal(inputs.length,1);
  assert.equal(button['aria-pressed'],'false');
});

test('a spoken task still requires review with the microphone off',async t=>{
  const requests=[];
  const {inputs,el,button}=await browserFixture(t,path=>requests.push(path));
  inputs[0].hear('Add task test this feature');
  assert.equal(el('action-review').open,true);
  assert.equal(button['aria-pressed'],'false');
  assert.equal(inputs[0].stopped,true);
  assert.deepEqual(requests,[]);
});

test('a brief WebRTC disconnect recovers, a prolonged one releases the mic',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const el=fixture();
  let peer,stopped=false;
  globalThis.RTCPeerConnection=class {
    constructor(){peer=this}
    addTrack(){}
    createDataChannel(){return {}}
    createOffer(){return {sdp:'offer'}}
    setLocalDescription(){}
    setRemoteDescription(){}
    close(){}
    state(value){this.connectionState=value;this.onconnectionstatechange()}
  };
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
    getUserMedia:async()=>({getTracks:()=>[{stop(){stopped=true}}]})
  }}});
  el('question').elements={memory:{checked:false}};
  setupConnections(async()=>({available:{voice:true},email_verified:true,sdp:'answer'}),fn=>fn,()=>{});
  await el('voice-call').onclick();
  peer.state('disconnected');
  t.mock.timers.tick(1000);
  peer.state('connected');
  t.mock.timers.tick(10000);
  assert.equal(stopped,false);
  peer.state('disconnected');
  t.mock.timers.tick(10000);
  assert.equal(stopped,true);
  assert.match(el('call-status').textContent,/lost/);
  delete globalThis.RTCPeerConnection;
});
