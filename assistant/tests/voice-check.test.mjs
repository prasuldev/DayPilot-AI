import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {devicePreferences} from "../dave/public/preferences.js";
import {voiceLaunch, voiceSupport, showVoiceCheck} from "../dave/public/voice-check.js";

test("only free voice links opt in and other account links keep their normal flows",()=>{
  for (const mode of ["free","check","talk"]) assert.equal(voiceLaunch({search:"?voice="+mode}),mode);
  for (const search of ["","?voice=realtime","?voice=free&unsubscribe=1"]) assert.equal(voiceLaunch({search}),null);
  assert.equal(voiceLaunch({search:"?voice=check",hash:"#reset=sample"}),null);
});

test("free voice survives sign-in and unrelated changes without changing the saved provider or the next account",t=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  const saved=new Map([["dave.device.one",JSON.stringify({provider:"claude",toolsOnly:false})]]);
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    setItem:(key,v)=>saved.set(key,v), getItem:key=>saved.get(key)
  }});
  t.after(()=>{if(previous)Object.defineProperty(globalThis,"localStorage",previous);else delete globalThis.localStorage;});
  const prefs=devicePreferences({freeOnEntry:true});
  prefs.load(null);
  prefs.load("one");
  assert.equal(prefs.get().toolsOnly,true);
  prefs.update({speed:90});
  assert.equal(prefs.get().toolsOnly,true);
  const stored=JSON.parse(saved.get("dave.device.one"));
  assert.equal(stored.provider,"claude");
  assert.equal(stored.toolsOnly,false);
  prefs.load("two");
  assert.equal(prefs.get().toolsOnly,false);
  prefs.useFreeTools();
  prefs.update({toolsOnly:false});
  assert.equal(prefs.get().toolsOnly,false);
  prefs.useFreeTools();
  prefs.load(null);
  prefs.load("one");
  assert.equal(prefs.get().toolsOnly,false);
  assert.equal(prefs.get().provider,"claude");
});

test("the iOS voice check distinguishes raw input from recognition and needs no WebRTC",()=>{
  const browser={navigator:{userAgent:"iPhone",standalone:true,mediaDevices:{getUserMedia(){}}}};
  assert.deepEqual([voiceSupport(browser).capture,voiceSupport(browser).speech],[true,false]);
  assert.match(voiceSupport(browser).guide,/download English/);
  delete browser.navigator.mediaDevices;
  assert.match(voiceSupport(browser).guide,/keyboard mic.*Safari/);
  browser.webkitSpeechRecognition=class {};
  assert.deepEqual([voiceSupport(browser).capture,voiceSupport(browser).speech],[false,true]);
  browser.isSecureContext=false;
  assert.match(voiceSupport(browser).guide,/HTTPS/);
});

test("the diagnostic never auto-starts, releases a late simulated input, and closes before continuing",async()=>{
  let captures=0,stops=0,allow;
  const nodes=new Map();
  const page=Object.assign(new EventTarget(),{getElementById(id){
    if(!nodes.has(id))nodes.set(id,new EventTarget());
    return nodes.get(id);
  }});
  const el=page.getElementById, dialog=el("check-voice");
  dialog.showModal=()=>{dialog.open=true;};
  const browser=Object.assign(new EventTarget(),{
    AudioContext:class {async resume(){} async close(){}},
    navigator:{mediaDevices:{getUserMedia(){
      captures++;
      return new Promise(resolve=>{allow=resolve;});
    }}}
  });
  const pending=showVoiceCheck(browser,page);
  assert.equal(dialog.open,true);
  assert.equal(captures,0);
  const running=el("check-input").onclick();
  assert.equal(captures,1);
  dialog.open=false;
  dialog.dispatchEvent(new Event("close"));
  await pending;
  allow({getTracks:()=>[{stop(){stops++;}}]});
  await running;
  assert.equal(stops,1);
  assert.equal(el("check-input").onclick,null);
});

test("fresh navigation versions the full voice import chain and includes every diagnostic control",()=>{
  const read=file=>readFileSync(new URL("../dave/public/"+file,import.meta.url),"utf8");
  const html=read("index.html"),entry=read("workspace.js"),connections=read("connections.js");
  assert.ok(html.includes("workspace.js?v=voice4"));
  for(const file of ["connections","voice-check"])assert.ok(entry.includes(file+".js?v=voice4"));
  assert.ok(entry.includes("preferences.js?v=voice3"));
  assert.ok(connections.includes("device-voice.js?v=voice4"));
  for(const file of ["sound-check","dictation"])assert.ok(connections.includes(file+".js?v=voice3"));
  for(const id of ["check-voice","check-result","check-meter","check-input","voice-guidance","capture-support","speech-support","enter-free"])
    assert.equal(html.split('id="'+id+'"').length,2);
});
