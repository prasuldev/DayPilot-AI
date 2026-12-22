import test from 'node:test';
import assert from 'node:assert/strict';
import { setupConnections } from '../dave/public/connections.js';
import { relaxedPauses } from '../dave/public/speech-pauses.js';
import { normalize } from '../dave/public/preferences.js';

test('a slower speaking speed persists without changing the other defaults',()=>{
  assert.equal(normalize({speed:70}).speed,70);
  assert.equal(normalize({speed:60}).speed,60);
  assert.equal(normalize({speed:59}).speed,94);
});

test('only a quiet gap between phrases grows, preserving all voiced samples',()=>{
  const samples=new Float32Array(1700);
  samples.fill(0.25,200,800);
  samples.fill(-0.35,950,1500);
  const spaced=relaxedPauses(samples,1000);
  assert.equal(spaced.length,samples.length+200);
  assert.deepEqual(spaced.slice(0,800),samples.slice(0,800));
  assert.deepEqual(spaced.slice(1150),samples.slice(950));
  assert.equal(spaced.slice(800,1150).some(Boolean),false);
  assert.equal(relaxedPauses(new Float32Array(1000).fill(0.1),1000).length,1000);
});

async function fixture(t) {
  const nodes = new Map(), events = {}, played = [], requests = [], filters = [], workers = [], compressors=[];
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, {
      addEventListener(){}, setAttribute(){}, replaceChildren(){}, closest(){return this;}, parentElement:{},
    });
    return nodes.get(id);
  };
  const globals = {
    document: {getElementById:el, addEventListener(name, handler){ events[name]=handler; }},
    location: {search:''},
    window: {
      addEventListener(){},
      SpeechSynthesisUtterance: class {constructor(text){this.text=text;}},
      speechSynthesis: {
        cancel(){}, resume(){}, getVoices:()=>[{name:'Device',lang:'en-US',localService:true}],
        speak(utterance){played.push(utterance);},
      }
    },
    Option:class {},
    localStorage:{setItem(){},getItem(){return null;}},
    Worker:class {
      constructor(){ workers.push(this); }
      postMessage(request){ requests.push(request); }
      terminate(){ this.stopped=true; }
    },
    AudioContext:class {
      currentTime=0;
      async resume(){}
      createBuffer(){return {copyToChannel(){},duration:1};}
      createBufferSource(){return {playbackRate:{value:1},connect:n=>n, start(){played.push(this);},stop(){}};}
      createGain(){return {gain:{setValueAtTime(){},linearRampToValueAtTime(){}},connect:n=>n};}
      createDynamicsCompressor(){
        const node={threshold:{},knee:{},ratio:{},attack:{},release:{},connect:n=>n};
        compressors.push(node);
        return node;
      }
      createBiquadFilter(){
        const node={gain:{},frequency:{},Q:{},connect:n=>n};
        filters.push(node);
        return node;
      }
    },
  };
  for (const [name,value] of Object.entries(globals)) {
    const prev=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
    t.after(()=>{ if(prev)Object.defineProperty(globalThis,name,prev);else delete globalThis[name]; });
  }
  const tools=setupConnections(()=>assert.fail('Unexpected API call'), action=>action, ()=>{});
  t.after(()=>tools.leaveVoiceSettings());
  const tone=el('voice-tone');
  el('dave-voice').value='male';
  tone.value='neural';
  tone.onchange({target:tone});
  const preview=async()=>{el('preview-voice').onclick();await Promise.resolve();};
  const deliver=data=>workers.at(-1).onmessage({data:{id:requests.at(-1).id,...data}});
  const samples=()=>deliver({samples:new Float32Array([0.01,0.1,-0.2]),rate:24000});
  return {el,tools,preview,deliver,samples,workers,played,requests,filters,events,compressors};
}

test('neural preview shows progress, softens high frequencies and finishes only after sound ends',async t=>{
  const f=await fixture(t);
  await f.preview();
  assert.equal(f.requests[0].speed,.94);
  assert.equal(f.requests[0].preview,true);
  f.deliver({percent:52});
  assert.match(f.el('preview-info').textContent,/52%/);
  f.deliver({generating:true});
  assert.equal(f.played.length,0);
  f.samples();
  assert.equal(f.filters[0].type,'highshelf');
  assert.equal(f.requests[0].soft,true);
  assert.equal(f.filters[0].gain.value,-7);
  assert.equal(f.filters[0].frequency.value,2950);
  assert.equal(f.filters[1].type,'peaking');
  assert.equal(f.filters[1].gain.value,-3);
  assert.equal(f.compressors[0].ratio.value,2);
  assert.equal(f.compressors[0].threshold.value,-15);
  assert.equal(f.requests[0].voice,'bm_george');
  assert.equal(f.el('preview-info').textContent,'Playing Neural · George…');
  f.played[0].onended();
  assert.equal(f.el('preview-info').textContent,'Preview finished · Neural · George');
});

test('Young Dave lifts pitch independently of pace with softer treble for preview and chat',async t=>{
  const f=await fixture(t);
  const tone=f.el('voice-tone');
  tone.value='neural-young';
  tone.onchange({target:tone});
  await f.preview();
  f.samples();
  assert.equal(f.requests[0].voice,'am_fenrir');
  assert.ok(Math.abs(f.requests[0].speed*f.played[0].playbackRate.value-.94)<1e-8);
  assert.equal(f.played[0].playbackRate.value,1.21);
  assert.equal(f.filters[0].gain.value,-9);
  f.played[0].onended();
  assert.match(f.el('preview-info').textContent,/Young Dave/);
  f.events['dave-voice']({cancelable:true,preventDefault(){},detail:{text:'A short answer.'}});
  await Promise.resolve();
  f.samples();
  assert.equal(f.played[1].playbackRate.value,1.21);
  f.played[1].onended();
});

test('a failed preview never plays a different voice and can be retried',async t=>{
  const f=await fixture(t);
  await f.preview();
  f.deliver({error:'Model unavailable'});
  assert.equal(f.played.length,0);
  assert.equal(f.el('preview-info').textContent,'Model unavailable');
  assert.equal(f.el('preview-voice').textContent,'Preview voice');
  await f.preview();
  assert.equal(f.workers.length,2);
  f.samples();
  f.played[0].onended();
  assert.equal(f.el('preview-info').textContent,'Preview finished · Neural · George');
});

test('changing neural speaker plays the selected model voice and identifies the result',async t=>{
  const f=await fixture(t);
  for(const [choice,id,name] of [['heart','af_heart','Heart'],['michael','am_michael','Michael'],['fenrir','am_fenrir','Fenrir']]){
    const tone=f.el('voice-tone');
    tone.value='neural-'+choice;
    tone.onchange({target:tone});
    await f.preview();
    assert.equal(f.requests.at(-1).voice,id);
    f.samples();
    f.played.at(-1).onended();
    assert.equal(f.el('preview-info').textContent,'Preview finished · Neural · '+name);
  }
});

test('cancel during loading releases the worker and ignores late neural audio',async t=>{
  const f=await fixture(t);
  await f.preview();
  f.tools.leaveVoiceSettings();
  assert.equal(f.workers[0].stopped,true);
  f.samples();
  assert.equal(f.played.length,0);
  assert.equal(f.el('preview-info').textContent,'Preview stopped.');
});

test('read aloud discloses device fallback and never repeats completed passages',async t=>{
  const f=await fixture(t);
  const text='We can start here. '.repeat(14).trim();
  f.events['dave-voice']({cancelable:true,preventDefault(){},detail:{text}});
  await Promise.resolve();
  assert.equal(f.requests[0].preview,false);
  f.samples();
  f.played[0].onended();
  assert.equal(f.requests.length,2);
  f.deliver({error:'Second chunk failed'});
  assert.match(f.el('call-status').textContent,/installed voice/);
  assert.equal(f.requests[0].text+f.played[1].text,text);
  f.played[1].onend();
  assert.match(f.el('call-status').textContent,/Device .*fallback/);
});
