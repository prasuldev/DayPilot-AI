import test from 'node:test';
import assert from 'node:assert/strict';
import {setupConnections} from '../dave/public/connections.js';
import {devicePreferences} from '../dave/public/preferences.js';
import {clockReply, command, listReply, normalizeSpeech, reminderDialogue, spokenText, voiceContext} from '../dave/public/voice-dialogue.js';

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

test('mobile verification closes after success and blocks duplicate submissions', async () => {
  const el = fixture();
  el('answering').elements = {calls:{},whatsapp:{}};
  el('answering').querySelector = () => ({});
  el('preferences').elements = {reminder_channel:{},email_marketing:{},sms_marketing:{}};
  for (const id of ['phone-start','phone-verify']) {
    el(id).reset = () => {};
    el(id).elements = {code:{focus(){}},phone:{focus(){}}};
  }
  const status = {email_verified:true,phone_verified:false,available:{otp:true},reception:{}};
  const handlers = {};
  let checks = 0;
  const api = async path => {
    if (path === '/integrations/status') return status;
    if (path === '/verify/phone/start') status.phone_verification_pending = true;
    if (path === '/verify/phone/check') {
      checks++;
      status.phone_verified = true;
      status.phone_verification_pending = false;
      status.phone = '+12025550123';
    }
  };
  const tools = setupConnections(api, fn=>fn, (id,fn)=>{handlers[id]=fn});
  await tools.load();
  assert.equal(el('phone-verify').hidden, true);
  await handlers['phone-start']([['phone','+12025550123']]);
  assert.equal(el('phone-verify').hidden, false);
  const submit = () => handlers['phone-verify']([['code','123456']]);
  await Promise.all([submit(),submit()]);
  await submit();
  assert.equal(checks, 1);
  assert.equal(el('notice').textContent, 'Mobile number verified.');
  assert.equal(el('phone-verify').hidden, true);
  assert.equal(el('phone-start').hidden, true);
  assert.equal(el('change-phone').hidden, false);
  el('change-phone').onclick();
  assert.equal(el('phone-start').hidden, false);
  assert.equal(el('phone-verify').hidden, true);
  await handlers['phone-start']([['phone','+12025550124']]);
  await tools.load();
  assert.equal(el('phone-verify').hidden, false);
});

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

async function browserFixture(t, request, ai=false, preferences, free=false) {
  t.mock.timers.enable({apis:['setTimeout']});
  const el=fixture(), inputs=[], replies=[], events={};
  el('dictate').hidden=false;
  document.addEventListener=(name,fn)=>{events[name]=fn;};
  el('question').elements={memory:{checked:false},search:{checked:false}};
  el('action-review').showModal=()=>{el('action-review').open=true;};
  el('action-review').close=()=>{el('action-review').open=false;};
  el('prompt').focus=()=>{el('prompt').focused=true;};
  document.dispatchEvent=()=>{};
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
  const connections=setupConnections(async (path,...args)=>{
    if(path==='/integrations/status')return {free_account:free,available:{voice:false,ai}};
    if(request)return request(path,...args);
    throw new Error('Unexpected request '+path);
  },fn=>fn,()=>{},preferences);
  if(preferences?.get().provider==='claude'){
    connections.providers().push({id:'claude',label:'Claude',configured:true});
    connections.applyMode(false);
  }
  const button=el('voice-call');
  await button.onclick();
  return {el,inputs,replies,events,button,mute:el('voice-mute'),status:el('call-status')};
}

test('a Claude voice question uses the selected provider without starting OpenAI Realtime',async t=>{
  const sent=[];
  const f=await browserFixture(t,async (path,method,data)=>{
    sent.push({path,data});return {answer:'A sample answer.'};
  },true,{get:()=>({provider:'claude',locale:'en-US',speed:95,volume:90})});
  f.inputs[0].hear('What makes the sky blue?');
  for(let i=0;i<8;i++)await Promise.resolve();
  assert.equal(sent.length,1);
  assert.equal(sent[0].path,'/intelligence/ask');
  assert.equal(sent[0].data.provider,'claude');
  assert.equal(sent[0].data.search_web,false);
  assert.equal(f.el('ai-picker').textContent,'Claude');
  await f.button.onclick();
});

test('browser voice memory waits for confirmation and cancels cleanly', async t=>{
  const sent=[];
  const f=await browserFixture(t, async (...args)=>{sent.push(args);},true);
  f.inputs[0].hear('Remember that I like green tea');
  assert.equal(f.el('action-review').open,true);
  assert.equal(f.el('action-confirm').textContent,'Save memory');
  assert.deepEqual(sent,[]);
  f.el('action-cancel').onclick();
  assert.deepEqual(sent,[]);
  await f.button.onclick();
  f.inputs.at(-1).hear('Remember that I like red tea');
  await f.el('action-confirm').onclick();
  assert.deepEqual(sent,[['/memories','POST',{text:'I like red tea'}]]);
});

test('public voice asks for built-in tools and listens again without a provider',async t=>{
  const sent=[];
  const f=await browserFixture(t, async (...args)=>{
    sent.push(args);
    return {answer:'Twelve.'};
  },false,undefined,true);
  f.inputs[0].hear('What is five plus seven?');
  for(let n=0;n<8;n++)await Promise.resolve();
  assert.equal(sent.length,1);
  assert.equal(sent[0][0],'/intelligence/ask');
  assert.equal(sent[0][2].tools_only,true);
  assert.equal(sent[0][2].provider,undefined);
  assert.equal(f.replies.at(-1).text,'Twelve.');
  f.replies.at(-1).onend();
  t.mock.timers.tick(1000);
  assert.equal(f.inputs.length,2);
  await f.button.onclick();
});

test('basic browser voice skips cloud AI even with a configured provider', async t=>{
  const sent=[];
  const settings={get:()=>({toolsOnly:true,locale:'en-US',speed:94,volume:100,delivery:'soft'})};
  const f=await browserFixture(t,async (...args)=>{sent.push(args);return {answer:'Forty two.'};},true,settings);
  f.inputs[0].hear('six times seven');
  for(let n=0;n<8;n++)await Promise.resolve();
  assert.equal(sent.length,1);
  assert.equal(sent[0][0],'/intelligence/ask');
  assert.equal(sent[0][2].tools_only,true);
  assert.equal(sent[0][2].include_saved_memory,undefined);
  assert.equal(f.replies.at(-1).text,'Forty two.');
});

test('browser speech applies the chosen language, speed, volume and soft speaker priority',async t=>{
  const settings={get:()=>({locale:'en-IN',speed:89,volume:75,delivery:'soft'})};
  const f=await browserFixture(t,null,false,settings);
  assert.equal(f.inputs[0].lang,'en-IN');
  window.speechSynthesis.getVoices=()=>['David','Mark'].map(name=>({name,lang:'en-US',localService:true}));
  f.inputs[0].hear('Hello Dave');
  const reply=f.replies[0];
  assert.equal(reply.voice.name,'Mark');
  assert.equal(reply.rate,.89);
  assert.equal(reply.volume,.75);
  assert.equal(reply.pitch,1);
  await f.button.onclick();
});

test('leaving voice settings cancels the sample and ignores a late callback',()=>{
  const el=fixture();
  let utterance,stops=0;
  window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
  window.speechSynthesis={
    getVoices:()=>[{name:'System English',lang:'en-US'}],
    cancel(){stops++;}, resume(){}, speak(value){utterance=value;}
  };
  const connections=setupConnections(()=>assert.fail(),fn=>fn,()=>{});
  el('preview-voice').onclick();
  assert.equal(utterance.rate,.94);
  assert.equal(el('preview-voice').textContent,'Stop preview');
  const before=stops;
  connections.leaveVoiceSettings();
  assert.equal(stops,before+1);
  utterance.onend();
  assert.equal(el('preview-info').textContent,'Preview stopped.');
  assert.equal(el('preview-voice').textContent,'Preview voice');
});

const settled = () => new Promise(resolve=>setImmediate(resolve));

function advance(t, fixture, words) {
  fixture.inputs.at(-1).hear(words);
  fixture.replies.at(-1).onend();
  t.mock.timers.tick(350);
}

test('a spoken correction replaces the reminder time and only review can lead to a single save',async t=>{
  const writes=[];
  const f=await browserFixture(t,(...args)=>writes.push(args));
  advance(t,f,'Remind me to call the team tomorrow at nine.');
  assert.match(f.replies.at(-1).text,/AM or PM/);
  advance(t,f,'Actually, make it ten.');
  assert.match(f.replies.at(-1).text,/10 AM or PM/);
  advance(t,f,'P.M.');
  assert.match(f.replies.at(-1).text,/call the team/);
  f.inputs.at(-1).hear('Review it');
  assert.ok(f.el('action-review').open);
  assert.equal(f.el('action-confirm').textContent,'Save reminder');
  assert.equal(f.button['aria-pressed'],'false');
  assert.deepEqual(writes,[]);
  await Promise.all([f.el('action-confirm').onclick(),f.el('action-confirm').onclick()]);
  assert.equal(writes.length,1);
  const [path,method,data]=writes[0];
  assert.equal(path,'/reminders');
  assert.equal(method,'POST');
  assert.equal(data.title,'call the team');
  assert.equal(new Date(data.due_at).getHours(),22);
});

test('cancelled reminder drafts and cancelled reviews never write',async t=>{
  const writes=[];
  const f=await browserFixture(t,path=>writes.push(path));
  advance(t,f,'Remind me tomorrow at nine');
  advance(t,f,'Cancel');
  assert.match(f.replies.at(-1).text,/Cancelled/);
  f.inputs.at(-1).hear('Remind me to eat in 15 minutes');
  f.el('action-cancel').onclick();
  await f.el('action-confirm').onclick();
  assert.deepEqual(writes,[]);
});

test('correction keeps AM, handles tomorrow over year end and rejects impossible times',()=>{
  const update=reminderDialogue(), today=new Date(2026,11,31,15);
  update('remind me tomorrow at nine am',today);
  update('actually make it ten',today);
  const proposal=update('review',today);
  assert.equal(proposal.body.due_at,new Date(2027,0,1,10).toISOString());
  assert.ok(update('remind me tomorrow at 29:70',today).prompt);
  assert.equal(update('review',today).path,undefined);
  assert.equal(update('cancel',today).path,undefined);
  assert.equal(update('review',today),null);
});

test('general questions do not read personal lists or recite links',()=>{
  for(const query of ['What is task management?', 'Tell me about the schedule in a contract','What is a meal plan?']){
    assert.equal(command(normalizeSpeech(query)),null);
  }
  assert.equal(command(normalizeSpeech('Hey Dave, can you read my tasks?')).list,'tasks');
  assert.equal(command(normalizeSpeech("What's on my schedule?")).list,'plan');
  assert.equal(command('Remind me in 12 minutes to call back').body.title,'call back');
  assert.equal(spokenText('**Try** [this](https://example.org) now.'),'Try this now.');
});

test('multi-part recognition and long answers keep their words without restarting the microphone',async t=>{
  const answer='This is a short sentence. '.repeat(22).trim();
  let query;
  const f=await browserFixture(t,async(path,method,data)=>{query=data.message;return {answer};},true);
  f.inputs[0].onresult({resultIndex:0,results:[
    {0:{transcript:'How do'},isFinal:true}, {0:{transcript:'eclipses'},isFinal:false}
  ]});
  assert.equal(query,undefined);
  f.inputs[0].onresult({resultIndex:1,results:[
    {0:{transcript:'How do'},isFinal:true}, {0:{transcript:'eclipses work?'},isFinal:true}
  ]});
  await settled();
  assert.equal(query,'How do eclipses work?');
  for(let i=0;i<f.replies.length && i<10;i++){
    assert.equal(f.inputs.length,1);
    f.replies[i].onend();
  }
  assert.ok(f.replies.length>1);
  assert.equal(f.replies.map(s=>s.text).join(''),answer);
  t.mock.timers.tick(350);
  assert.equal(f.inputs.length,2);
  await f.button.onclick();
});

test('temporary context is bounded and cleared when permissions change',()=>{
  const memory=voiceContext();
  memory.read(false,true);
  for(let i=0;i<12;i++)memory.remember(String(i),'answer');
  assert.equal(memory.read(false,true).length,6);
  memory.remember('a'.repeat(3000),'b'.repeat(3000));
  memory.remember('c'.repeat(3000),'d'.repeat(3000));
  assert.equal(memory.read(false,true).length,2);
  assert.deepEqual(memory.read(false,false),[]);
  memory.remember('hello','there');
  assert.deepEqual(memory.read(true,false),[]);
});

test('interrupting a slow query aborts it and drops its late result without stopping the call',async t=>{
  let resolve,signal;
  const f=await browserFixture(t,(path,method,data,request)=>{
    signal=request;
    return new Promise(done=>{resolve=done;});
  },true);
  f.inputs[0].hear('Explain why rainbows form');
  assert.equal(f.el('voice-state').textContent,'Thinking');
  f.el('voice-interrupt').onclick();
  assert.ok(signal.aborted);
  resolve({answer:'Too late'});
  await settled();
  assert.equal(f.replies.length,0);
  assert.equal(f.inputs.length,2);
  f.inputs[1].hear('Hello');
  assert.equal(f.el('voice-state').textContent,'Speaking');
  const late=f.replies[0].onend;
  f.el('voice-interrupt').onclick();
  late();
  t.mock.timers.tick(500);
  assert.equal(f.inputs.length,3);
  f.el('voice-type').onclick();
  assert.ok(f.inputs.at(-1).stopped);
  assert.ok(f.el('prompt').focused);
  assert.ok(f.el('voice-panel').hidden);
  assert.equal(f.el('voice-reply').textContent,'');
});

test('repeat avoids a second provider request, workspace content and past calls stay private',async t=>{
  const calls=[];
  const f=await browserFixture(t,async(path,method,body)=>{
    if(path==='/workspace')return {tasks:[{title:'private fixture',status:'pending'}]};
    calls.push(body);
    return {answer:'An example.'};
  },true);
  f.inputs.at(-1).hear('Read my tasks');
  await settled();
  f.replies.at(-1).onend();
  t.mock.timers.tick(350);
  f.inputs.at(-1).hear('What is a solar eclipse?');
  await settled();
  assert.deepEqual(calls[0].history,[]);
  f.replies.at(-1).onend();
  t.mock.timers.tick(350);
  advance(t,f,'Repeat that');
  assert.equal(calls.length,1);
  await f.button.onclick();
  await f.button.onclick();
  f.inputs.at(-1).hear('Can you give an example?');
  await settled();
  assert.deepEqual(calls[1].history,[]);
  await f.button.onclick();
});

test('no speech support offers typing without opening the microphone', async()=>{
  const el=fixture();
  el('prompt').focus=()=>{el('prompt').focused=true;};
  setupConnections(async()=>({available:{voice:false}}),fn=>fn,()=>{});
  await el('voice-call').onclick();
  assert.ok(el('prompt').focused);
  assert.match(el('call-status').textContent,/Type your question/);
  assert.equal(el('voice-call')['aria-pressed'],'false');
});

async function homeScreen(t, {ipad=false, capture, peer=true, live=true, secure=true}={}) {
  t.mock.timers.enable({apis:['setTimeout']});
  const el=fixture(), calls=[], events={};
  const nav=ipad ? {platform:'MacIntel',maxTouchPoints:5}
    : {platform:'iPhone',standalone:true,userAgentData:{platform:'Windows'}};
  if(capture)nav.mediaDevices={getUserMedia:capture};
  const previous=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:nav});
  t.after(()=>{
    if(previous)Object.defineProperty(globalThis,'navigator',previous);
    else delete globalThis.navigator;
  });
  window.navigator=nav;
  window.matchMedia=query=>({matches:ipad && query==='(display-mode: standalone)'});
  window.isSecureContext=secure;
  if(!peer)delete window.RTCPeerConnection;
  document.addEventListener=(type,fn)=>{events[type]=fn;};
  const prompt=el('prompt');
  prompt.focus=()=>{prompt.focused=true;};
  prompt.value='Keep my draft';
  el('phone-verify').reset=()=>{};
  el('voice-route').value='realtime';
  el('answering').elements={calls:{},whatsapp:{}};
  el('answering').querySelector=()=>({});
  el('preferences').elements={reminder_channel:{},email_marketing:{},sms_marketing:{}};
  el('question').elements={search:{checked:false},memory:{checked:false}};
  const connections=setupConnections(async path=>{
    calls.push(path);
    assert.equal(path,'/integrations/status');
    return {email_verified:true,available:{voice:live},reception:{},free_account:!live};
  },fn=>fn,()=>{});
  await connections.load();
  return {el,events,prompt,calls,tap:()=>el('voice-call').onclick()};
}

test('iPhone with neither input API can ask a dictated question, hear the answer and replay it',async t=>{
  const {el,tap,prompt,calls,events}=await homeScreen(t,{live:false});
  const spoken=[];
  window.speechSynthesis={cancel(){},resume(){},getVoices:()=>[{name:'Test',localService:true,lang:'en-US'}],
    speak:u=>{spoken.push(u.text);u.onend();}};
  window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
  const field=el('voice-words');
  field.focus=()=>{field.focused=true;};
  field.blur=()=>{};
  const started=tap();
  assert.equal(field.focused,true);
  await started;
  assert.equal(el('voice-state').textContent,'Your turn');
  assert.equal(el('device-voice').hidden,false);
  field.value='What time is it?';field.oninput();
  assert.equal(spoken.length,0);
  el('ask-voice').onclick();
  await settled();
  assert.equal(spoken.length,1);
  assert.match(el('voice-reply').textContent,/\d+:\d+/);
  assert.equal(el('voice-repeat').hidden,false);
  el('voice-repeat').onclick();
  assert.equal(spoken.length,2);
  assert.equal(spoken[0],spoken[1]);
  assert.equal(prompt.value,'Keep my draft');
  assert.deepEqual(calls,['/integrations/status']);
  document.hidden=true;
  events.visibilitychange();
  assert.equal(el('device-voice').hidden,true);
  assert.equal(el('voice-repeat').onclick,null);
  assert.equal(el('voice-reply').textContent,'');
});

test('iPhone without audio capture opens an editable draft in the original tap, never starts a paid call',async t=>{
  const {el,prompt,calls,tap}=await homeScreen(t);
  const start=tap();
  assert.equal(prompt.focused,true);
  await start;
  assert.match(el('voice-note').textContent,/keyboard mic.*Safari/);
  assert.doesNotMatch(el('voice-note').textContent,/HTTPS|Windows/);
  assert.equal(el('voice-options').hidden,false);
  assert.equal(el('browser-once').hidden,true);
  assert.equal(el('voice-call')['aria-pressed'],'false');
  assert.equal(el('voice-panel').hidden,true);
  assert.equal(prompt.value,'Keep my draft');
  assert.deepEqual(calls,['/integrations/status']);
});

test('iPad without WebRTC starts speech only on a new tap and keeps the selected route',async t=>{
  let captures=0, input;
  const {el,prompt,calls,tap}=await homeScreen(t,{ipad:true,peer:false,capture(){captures++;}});
  window.webkitSpeechRecognition=class {
    start(){input=this;this.onstart();}
    abort(){this.stopped=true;}
  };
  await tap();
  assert.equal(input,undefined);
  assert.equal(el('browser-once').hidden,false);
  assert.match(el('voice-note').textContent,/browser may process/);
  await el('browser-once').onclick();
  assert.equal(el('voice-options').hidden,true);
  assert.equal(el('voice-state').textContent,'Listening');
  assert.equal(el('voice-route').value,'realtime');
  input.onerror({error:'service-not-allowed'});
  assert.equal(input.stopped,true);
  assert.equal(el('browser-once').hidden,true);
  assert.match(el('voice-note').textContent,/keyboard mic.*Safari/);
  assert.equal(el('dictate').disabled,false);
  prompt.focused=false;
  el('voice-keyboard').onclick();
  assert.equal(prompt.focused,true);
  assert.equal(prompt.value,'Keep my draft');
  assert.equal(captures,0);
  assert.deepEqual(calls,['/integrations/status']);
});

test('iOS free browser voice exits on a silent launch and clears fallback controls when hidden',async t=>{
  const {el,tap,events,calls}=await homeScreen(t,{live:false});
  let starts=0;
  window.webkitSpeechRecognition=class {
    start(){starts++;this.onend();}
    abort(){}
  };
  await tap();
  t.mock.timers.tick(30000);
  assert.equal(starts,1);
  assert.equal(el('voice-options').hidden,false);
  assert.equal(el('dictate').disabled,false);
  document.hidden=true;
  events.visibilitychange();
  assert.equal(el('voice-options').hidden,true);
  assert.equal(el('voice-keyboard').onclick,null);
  assert.equal(el('browser-once').onclick,null);
  assert.deepEqual(calls,['/integrations/status']);
});

test('iOS capture denial does not start recognition through a different permission',async t=>{
  let starts=0;
  const {el,calls,tap}=await homeScreen(t,{capture:async()=>{throw new DOMException('No','NotAllowedError');}});
  window.webkitSpeechRecognition=class {start(){starts++;}};
  await tap();
  t.mock.timers.tick(30000);
  assert.equal(starts,0);
  assert.equal(el('browser-once').hidden,true);
  assert.match(el('voice-note').textContent,/microphone access/);
  assert.equal(el('voice-call')['aria-pressed'],'false');
  assert.deepEqual(calls,['/integrations/status','/integrations/status']);
});

test('insecure pages still require HTTPS and never start speech',async t=>{
  const {el,tap,prompt}=await homeScreen(t,{secure:false});
  await tap();
  assert.match(el('call-status').textContent,/HTTPS/);
  assert.equal(el('voice-options').hidden,true);
  assert.ok(!prompt.focused);
});

test('realtime interruption, approval, replay and disconnect respect call boundaries',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const el=fixture(), sent=[], writes=[];
  let peer,track={enabled:true,stop(){this.stopped=true;}};
  const channel={readyState:'open',send(value){sent.push(JSON.parse(value));}};
  const emit=event=>channel.onmessage({data:JSON.stringify(event)});
  globalThis.RTCPeerConnection=class {
    constructor(){peer=this;}
    addTrack(){}
    createDataChannel(){return channel;}
    createOffer(){return {sdp:'offer'};}
    setLocalDescription(){}
    setRemoteDescription(){}
    close(){}
    state(value){this.connectionState=value;this.onconnectionstatechange();}
  };
  t.after(()=>{delete globalThis.RTCPeerConnection;});
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
    getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})
  }}});
  document.dispatchEvent=()=>{};
  el('question').elements={memory:{checked:false}};
  el('action-review').showModal=()=>{el('action-review').open=true;};
  el('action-review').close=()=>{el('action-review').open=false;};
  setupConnections(async (path,method,body)=>{
    if(path==='/integrations/status')return {available:{voice:true},email_verified:true};
    if(path==='/voice/session')return {sdp:'test answer'};
    writes.push([path,body]);
  },fn=>fn,()=>{});
  await el('voice-call').onclick();
  peer.state('connected');
  const audio=el('voice-audio'), resume=el('voice-resume');
  audio.play=async()=>{throw Error('Playback blocked');};
  const stream={};
  peer.ontrack({streams:[stream]});
  await settled();
  assert.equal(audio.srcObject,stream);
  assert.equal(resume.hidden,false);
  audio.play=async()=>{};
  await resume.onclick();
  assert.equal(resume.hidden,true);
  emit({type:'input_audio_buffer.speech_started'});
  assert.equal(el('voice-state').textContent,'Hearing you');
  emit({type:'input_audio_buffer.speech_stopped'});
  assert.equal(el('voice-state').textContent,'Thinking');
  emit({type:'response.created',response:{id:'a'}});
  emit({type:'output_audio_buffer.started',response_id:'a'});
  emit({type:'response.output_audio_transcript.delta',response_id:'a',delta:'Hello'});
  assert.equal(el('voice-reply').textContent,'Hello');
  el('voice-interrupt').onclick();
  assert.deepEqual(sent.map(item=>item.type),['response.cancel','output_audio_buffer.clear']);
  const proposal={type:'response.function_call_arguments.done',call_id:'call1',name:'create_task',
    arguments:JSON.stringify({title:'Example',minutes:30,priority:'medium'})};
  emit({...proposal,response_id:'a'});
  assert.ok(!el('action-review').open);
  emit({...proposal,response_id:'b'});
  assert.ok(el('action-review').open);
  assert.equal(track.enabled,false);
  assert.deepEqual(writes,[]);
  await el('action-confirm').onclick();
  emit({...proposal,response_id:'b'});
  assert.equal(writes.length,1);
  assert.equal(track.enabled,true);
  assert.equal(el('action-review').open,false);
  emit({...proposal,call_id:'call2',response_id:'c'});
  peer.state('disconnected');
  assert.equal(el('action-review').open,false);
  await el('action-confirm').onclick();
  assert.equal(writes.length,1);
  t.mock.timers.tick(10000);
  assert.ok(track.stopped);
  assert.equal(resume.onclick,null);
  assert.equal(audio.srcObject,null);
});

test('browser voice answers calculations without cloud AI and follows up',async t=>{
  const calls=[];
  const f=await browserFixture(t,async(path,method,data)=>{
    calls.push({path,data});
    return {answer:calls.length===1?'5 + 3 = 8.':'8 * 2 = 16.',sources:[]};
  });
  f.inputs[0].hear('What is five plus three?');
  await settled();
  assert.equal(calls[0].path,'/intelligence/ask');
  assert.equal(calls[0].data.spoken,true);
  assert.ok(!calls[0].data.lookup_wikipedia);
  f.replies.at(-1).onend();
  t.mock.timers.tick(350);
  f.inputs[1].hear('Double that');
  await settled();
  assert.equal(calls[1].data.history[0][1],'5 + 3 = 8.');
  await f.button.onclick();
});

test('voice Wikipedia switch authorizes just one topic and excludes memory',async t=>{
  const calls=[];
  const f=await browserFixture(t,async(path,method,data)=>{
    calls.push(data);
    return {answer:'An example.',sources:[]};
  });
  const fields=f.el('question').elements;
  fields.memory.checked=fields.search.checked=true;
  f.inputs[0].hear('What is photosynthesis?');
  await settled();
  assert.equal(calls[0].lookup_wikipedia,true);
  assert.equal(calls[0].include_saved_memory,false);
  assert.equal(fields.search.checked,false);
  f.replies.at(-1).onend();
  t.mock.timers.tick(350);
  f.inputs[1].hear('What is light?');
  await settled();
  assert.ok(!calls[1].lookup_wikipedia);
  assert.deepEqual(calls[1].history,[]);
  await f.button.onclick();
});

test('general topics stay out of workspace commands and spoken follow-ups carry context',async t=>{
  const calls=[];
  const {inputs,replies,button}=await browserFixture(t,async(path,method,data)=>{
    calls.push({path,data});
    return {answer:'A business plan describes your goals.'};
  },true);
  inputs[0].hear('What is a business plan?');
  await settled();
  assert.equal(calls[0].path,'/intelligence/ask');
  replies.at(-1).onend();
  t.mock.timers.tick(350);
  inputs[1].hear('Give me an example.');
  await settled();
  assert.deepEqual(calls[1].data.history,[['What is a business plan?','A business plan describes your goals.']]);
  await button.onclick();
});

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
  assert.equal(replies[0].volume,1);
  assert.equal(replies[0].pitch,1);
  assert.equal(replies[0].rate,0.94);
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

test('the microphone is only shown as listening after recognition starts', async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const el=fixture();
  let input;
  window.SpeechRecognition=class {
    start(){input=this;}
    abort(){}
  };
  setupConnections(async()=>({available:{voice:false}}),fn=>fn,()=>{});
  await el('voice-call').onclick();
  assert.equal(el('voice-state').textContent,'Starting');
  input.onstart();
  assert.equal(el('voice-state').textContent,'Listening');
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

for(const failure of ['free link','session','live channel']){
  test('voice uses only free tools after '+failure+' and never replays speech',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const el=fixture(), requests=[], inputs=[], replies=[];
    let channel,stops=0,captures=0;
    class Peer {
      addTrack(){}
      createDataChannel(){return channel={};}
      createOffer(){return {sdp:'offer'};}
      setLocalDescription(){}
      setRemoteDescription(){}
      close(){}
    }
    const previous=Object.getOwnPropertyDescriptor(globalThis,'navigator');
    const rtc=Object.getOwnPropertyDescriptor(globalThis,'RTCPeerConnection');
    t.after(()=>{
      if(previous)Object.defineProperty(globalThis,'navigator',previous);else delete globalThis.navigator;
      if(rtc)Object.defineProperty(globalThis,'RTCPeerConnection',rtc);else delete globalThis.RTCPeerConnection;
    });
    globalThis.RTCPeerConnection=window.RTCPeerConnection=Peer;
    window.navigator={platform:'iPhone',mediaDevices:{getUserMedia:async()=>{
      captures++;
      return {getTracks:()=>[{stop(){stops++;}}]};
    }}};
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:window.navigator});
    window.webkitSpeechRecognition=class {
      start(){inputs.push(this);this.onstart();}
      abort(){}
      say(transcript){this.onresult({results:[{0:{transcript},isFinal:true}]});}
    };
    window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
    window.speechSynthesis={cancel(){},resume(){},getVoices:()=>[{name:'Test',lang:'en-US',localService:true}],speak:u=>replies.push(u)};
    const prefs=devicePreferences({freeOnEntry:failure==='free link'});
    prefs.load('voice-test');
    const fields=el('question').elements={memory:{checked:false},search:{checked:false}};
    const tools=setupConnections(async(path,method,body)=>{
      requests.push({path,body});
      if(path==='/integrations/status')return {available:{voice:true,ai:true},email_verified:true};
      if(path==='/voice/session'){
        if(failure==='session')throw Object.assign(new Error('OpenAI API credits are exhausted. Check the organization’s billing balance.'),{status:502});
        return {sdp:'answer'};
      }
      if(path==='/intelligence/ask')return {answer:'Forty two.'};
      throw Error('Unexpected request');
    },fn=>fn,()=>{},prefs);
    const tap=()=>el('voice-call').onclick();
    if(failure!=='free link'){
      fields.search.checked=true;
      await tap();
      if(failure==='live channel')channel.onmessage({data:JSON.stringify({type:'error',error:{code:'credit_balance_exhausted'}})});
      assert.equal(captures,1);
      assert.equal(stops,1);
      assert.equal(inputs.length,0);
      assert.equal(fields.search.checked,false);
      assert.equal(el('voice-call').textContent,'Talk to Dave');
      assert.match(el('call-status').textContent,/free tools/);
    }else tools.applyMode(false);
    assert.equal(prefs.get().toolsOnly,true);
    const before=requests.length;
    await tap();
    assert.equal(inputs.length,1);
    inputs[0].say('What time is it?');
    await settled();
    assert.equal(replies.length,1);
    assert.equal(requests.length,before);
    replies[0].onend();
    t.mock.timers.tick(350);
    inputs[1].say('six times seven');
    await settled();
    assert.equal(requests.length,before+1);
    assert.equal(requests.at(-1).path,'/intelligence/ask');
    const data=requests.at(-1).body;
    assert.equal(data.tools_only,true);
    assert.equal(data.lookup_wikipedia,false);
    assert.equal(data.provider,undefined);
    assert.equal(data.include_saved_memory,undefined);
    assert.equal(captures,failure==='free link'?0:1);
    await tap();
  });
}

test('browser speech keeps the transcript and recovers after exhausted credits', async t=>{
  const f=await browserFixture(t,async()=>{
    throw Object.assign(new Error('OpenAI API credits are exhausted.'),{status:502});
  },true);
  f.inputs[0].hear('Tell me a story');
  await settled();
  assert.equal(f.el('voice-heard').textContent,'You · Tell me a story');
  assert.match(f.replies[0].text,/credits/);
  assert.equal(f.button['aria-pressed'],'true');
  f.replies[0].onend();
  t.mock.timers.tick(350);
  f.inputs[1].hear('Hai Dave');
  assert.match(f.replies[1].text,/hear you/);
  await f.button.onclick();
});

test('typed and spoken time and list queries only read the requested items',()=>{
  const now=new Date(2026,11,22,15,3);
  assert.match(clockReply(normalizeSpeech('Dave, what time is it?'),now),/3:03/);
  assert.match(clockReply('What’s today’s date',now),/December 22/);
  assert.equal(clockReply('What time is it in Paris',now),null);
  const data={tasks:[{title:'Visible',status:'pending'},{title:'Hidden',status:'completed'}]};
  assert.equal(listReply(command(normalizeSpeech('Show my tasks')).list,data),'Visible');
  assert.match(listReply('reminders',{reminders:[]}),/no pending reminders/);
});

test('a failed Realtime session offers a separate choice without restarting the mic',async()=>{
  const el=fixture();
  window.SpeechRecognition=class {};
  let opened=0;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
    getUserMedia:async()=>{opened++;throw Object.assign(new Error('AI unavailable.'),{status:502});}
  }}});
  setupConnections(async()=>({available:{voice:true},email_verified:true}),fn=>fn,()=>{});
  await el('voice-call').onclick();
  assert.equal(el('switch-browser').hidden,false);
  el('switch-browser').onclick();
  assert.equal(el('voice-route').value,'browser');
  assert.equal(el('switch-browser').hidden,true);
  assert.equal(el('voice-call')['aria-pressed'],'false');
  assert.equal(opened,1);
});
