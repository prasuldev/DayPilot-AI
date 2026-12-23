import assert from "node:assert/strict";
import test from "node:test";
import { devicePreferences, normalize, speeds } from "../dave/public/preferences.js";
import { matchesCategory } from "../dave/public/settings.js";
import { speechSegments } from "../dave/public/voice-dialogue.js";

test("soft delivery preserves full volume and invalid settings fall back safely", () => {
  assert.equal(normalize().delivery, "soft");
  assert.equal(normalize().speed, 94);
  assert.equal(normalize().volume, 100);
  assert.deepEqual(normalize({speed:999, volume:-1, delivery:"toString", locale:"xx", accent:null, motion:1}), normalize());
  assert.equal(normalize({delivery:"bright"}).speed, speeds.bright);
  assert.equal(normalize({delivery:"natural", speed:88}).speed, 88);
});

test("browser preferences reload per account and tolerate unavailable storage", () => {
  const store = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    setItem:(k,v)=>store.set(k,v), getItem:k=>store.get(k)
  }});
  try {
    const values = devicePreferences();
    values.load("one");
    assert.ok(values.update({speed:82,volume:75,enter:false,locale:"en-IN",motion:true,accent:"teal",size:"large"}));
    values.load("two");
    assert.deepEqual(values.get(), normalize());
    values.load("one");
    assert.deepEqual(values.get(),{speed:82,volume:75,enter:false,locale:"en-IN",motion:true,accent:"teal",size:"large",delivery:"soft",toolsOnly:false,suggestMemory:false,provider:"openai"});
    values.update({provider:"muse"});
    values.load("two");
    assert.equal(values.get().provider, "openai");
    values.load("one");
    assert.equal(values.get().provider, "muse");
    assert.equal(normalize({provider:"unknown"}).provider, "openai");
    values.update({toolsOnly:true,suggestMemory:true});
    values.load("two");
    assert.equal(values.get().toolsOnly || values.get().suggestMemory, false);
    values.load("one");
    assert.equal(values.get().toolsOnly && values.get().suggestMemory, true);
    values.load(null);
    assert.equal(values.update({speed:76}),false);
    assert.deepEqual(values.get(),normalize());
    Object.defineProperty(globalThis,"localStorage",{configurable:true,get(){throw Error("blocked");}});
    values.load("one");
    assert.equal(values.update({speed:101}),false);
    assert.equal(values.get().speed,101);
  } finally {
    if (previous) Object.defineProperty(globalThis,"localStorage",previous);
    else delete globalThis.localStorage;
  }
});

test("speech groups long passages at natural pauses without losing words",()=>{
  const text="Take your time. We can work through this together, one example at a time.";
  const chunks=speechSegments(text,38);
  assert.deepEqual(chunks,["Take your time. ","We can work through this together, ","one example at a time."]);
  assert.equal(chunks.join(""),text);
  assert.deepEqual(speechSegments("abc😀def",4),["abc😀","def"]);
  assert.deepEqual(speechSegments("    "),[]);
});

test("settings search uses case-insensitive phrases and category synonyms",()=>{
  assert.ok(matchesCategory("voice","Delivery"," MiC volume "));
  assert.ok(matchesCategory("apps","Apps","Gmail"));
  assert.ok(matchesCategory("data","Data controls","privacy"));
  assert.ok(matchesCategory("general","Appearance","Theme"));
  assert.equal(matchesCategory("security","Sessions","microphone"),false);
});
