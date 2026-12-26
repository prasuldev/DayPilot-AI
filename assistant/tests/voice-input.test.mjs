import test from "node:test";
import assert from "node:assert/strict";
import {setupDeviceVoice,decodeQuestion} from "../dave/public/device-voice.js";
import {readFileSync} from "node:fs";
import vm from "node:vm";

function fixture(t, capture=true) {
  t.mock.timers.enable({apis:['setTimeout']});
  const state={workers:[],sends:[],stops:0,requests:0,recordings:0};
  const nodes=new Map();
  const el=id=>{
    if(!nodes.has(id))nodes.set(id,{value:'',focus(){this.focused=true;},blur(){this.focused=false;}});
    return nodes.get(id);
  };
  const track={stop(){state.stops++;}};
  const input={getTracks:()=>[track]};
  const browser={
    navigator:{mediaDevices:capture?{getUserMedia:async config=>{
      state.requests++;
      assert.deepEqual(config,{audio:true});
      return input;
    }}:undefined},
    Worker:class {
      constructor(url){this.file=url.pathname.split('/').at(-1);state.workers.push(this);}
      postMessage(data){this.message=data;}
      terminate(){this.closed=true;}
    },
    crypto:{subtle:{}},WebAssembly:{},
    OfflineAudioContext:class {
      async decodeAudioData() {return {getChannelData:()=>new Float32Array(9000).fill(.2),duration:.55,length:9000};}
    },
    MediaRecorder:class {
      start(){state.recordings++;this.state='recording';}
      stop(){
        this.state='inactive';
        const done=this.onstop;
        this.ondataavailable?.({data:new Blob(['simulated'])});
        if(done)queueMicrotask(done);
      }
    }
  };
  const control=new AbortController();
  const panel=setupDeviceVoice({el,signal:control.signal,browser,onAsk:text=>state.sends.push(text)});
  t.after(()=>control.abort());
  const load=()=>{
    el('speech-pack').onclick();
    const loader=state.workers.at(-1);
    assert.equal(loader.message,'download');
    loader.onmessage({data:{parts:{}}});
    assert.equal(loader.closed,true);
    const engine=state.workers.at(-1);
    engine.onmessage({data:{ready:true}});
    return engine;
  };
  return {el,control,browser,input,state,load,panel};
}
async function settle(){for(let i=0;i<10;i++)await Promise.resolve();}

test('keyboard dictation works without browser speech, permissions or a download and waits for Ask',t=>{
  const {el,state,control,panel}=fixture(t,false);
  const words=el('voice-words');
  assert.equal(words.focused,true);
  words.value='What time is it?';words.oninput();
  assert.deepEqual(state.workers,[]);
  assert.deepEqual(state.sends,[]);
  el('ask-voice').onclick();
  el('ask-voice').onclick();
  assert.deepEqual(state.sends,['What time is it?']);
  assert.equal(state.requests,0);
  panel.ready();
  assert.equal(words.disabled,false);
  words.value='private draft';
  control.abort();
  assert.equal(words.value,'');
  assert.equal(el('device-voice').hidden,true);
});

test('a saved clip uses only the isolated recognizer and never submits automatically',async t=>{
  const {el,state,load,control}=fixture(t,false);
  const engine=load();
  assert.deepEqual(state.workers.map(w=>w.file),['voice-pack.js','local-asr.js']);
  assert.equal(el('speech-record').hidden,true);
  el('speech-file').files=[new Blob(['sample'])];
  await el('speech-file').onchange();
  const {id,samples}=engine.message;
  assert.ok(samples instanceof Float32Array);
  assert.equal(state.workers[0].message,'download');
  engine.onmessage({data:{id,text:'What type is it?'}});
  assert.equal(el('voice-words').value,'What type is it?');
  assert.deepEqual(state.sends,[]);
  el('voice-words').value='What time is it?';
  el('ask-voice').onclick();
  assert.deepEqual(state.sends,['What time is it?']);
  control.abort();
  assert.ok(engine.closed);
  engine.onmessage({data:{id,text:'stale input'}});
  assert.equal(el('voice-words').value,'');
});

test('download is opt-in, cancellable and cannot start recording',t=>{
  const {el,state}=fixture(t);
  assert.equal(state.workers.length,0);
  el('speech-pack').onclick();
  el('speech-pack').onclick();
  state.workers[0].onmessage({data:{parts:{}}});
  assert.ok(state.workers[0].closed);
  assert.equal(state.workers.length,1);
  assert.equal(state.requests,0);
  assert.equal(el('voice-words').disabled,false);
});

test('recording has its own gesture and a hard stop before recognition',async t=>{
  const {el,state,load,panel}=fixture(t);
  const engine=load();
  assert.equal(state.requests,0);
  await el('speech-record').onclick();
  assert.equal(state.requests,1);
  assert.equal(state.recordings,1);
  assert.equal(panel.replay(),false);
  t.mock.timers.tick(18000);await settle();
  assert.equal(state.stops,1);
  assert.ok(engine.message.samples);
  engine.onmessage({data:{id:engine.message.id,text:'Hello Dave'}});
  assert.equal(el('voice-words').value,'Hello Dave');
  assert.equal(state.sends.length,0);
});

test('a late permission result and an interrupted recording release their tracks',async t=>{
  const f=fixture(t);
  f.load();
  let grant;
  f.browser.navigator.mediaDevices.getUserMedia=()=>new Promise(done=>{grant=done;});
  const pending=f.el('speech-record').onclick();
  f.control.abort();
  grant(f.input);
  await pending;
  assert.equal(f.state.recordings,0);
  assert.equal(f.state.stops,1);
});

test('leaving the panel during capture discards the clip',async t=>{
  const f=fixture(t);
  const engine=f.load();
  await f.el('speech-record').onclick();
  f.control.abort();
  t.mock.timers.tick(30000);
  await settle();
  assert.equal(f.state.stops,1);
  assert.equal(engine.message.samples,undefined);
  assert.equal(f.state.sends.length,0);
});

test('silence, oversize files and recordings longer than 20s do not reach inference',async()=>{
  const file=new Blob(['clip']);
  const decoder=duration=>class{async decodeAudioData(){
    return {getChannelData:()=>new Float32Array(8000),duration,length:8000};
  }};
  await assert.rejects(decodeQuestion({size:2000001},decoder(0)),/2 MB/);
  await assert.rejects(decodeQuestion(file,decoder(21)),/20 seconds/);
  await assert.rejects(decodeQuestion(file,decoder(1)),/No clear speech/);
});

test('the public resource worker rejects corrupt bytes and never handles speech messages',async()=>{
  const script=readFileSync(new URL('../dave/public/voice-pack.js',import.meta.url),'utf8');
  const messages=[],urls=[];
  const self={postMessage:data=>messages.push(data)};
  vm.runInNewContext(script,{self,fetch:async(url,opts)=>{
    urls.push(url);assert.equal(opts.credentials,'omit');
    return {ok:true,arrayBuffer:()=>new ArrayBuffer(1)};
  }});
  await self.onmessage({data:{samples:[1,2]}});
  assert.equal(urls.length,0);
  await self.onmessage({data:'download'});
  assert.ok(urls.every(url=>url.startsWith('https://huggingface.co/')));
  assert.match(messages[0].error,/download failed/);
});
