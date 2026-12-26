import {test} from "node:test";
import assert from "node:assert/strict";
import {setupDictation} from "../dave/public/dictation.js";

function fixture(t, platform = "Win32") {
  t.mock.timers.enable({apis:["setTimeout"]});
  const instances = [];
  class Speech {
    constructor() { instances.push(this); this.processLocally = false; }
    start() { this.started = true; }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; }
  }
  const browser = {webkitSpeechRecognition:Speech, isSecureContext:true, navigator:{platform}};
  const button = {setAttribute(k,v){ this[k]=v; }};
  const status = {};
  const prompt = Object.assign(new EventTarget(), {
    value:"", maxLength:4000, focus(){ this.focused=true; }, setSelectionRange(a,b){this.selection=[a,b];},
  });
  let allowed = true;
  const state = setupDictation({button,prompt,status,browser,locale:()=>"en-IN",
    beforeStart(){},canWrite:()=>allowed});
  return {browser,button,prompt,status,Speech,instances,state,mic:()=>instances.at(-1),
    click:()=>button.onclick(), tick:ms=>t.mock.timers.tick(ms),hide:()=>{allowed=false;}};
}

const part = (transcript,isFinal=true) => ({0:{transcript},isFinal});
test("one click starts dictation and a final result appends to an editable draft", t=>{
  const f=fixture(t);
  f.prompt.value="Keep this";
  let events=0;
  f.prompt.addEventListener("input",()=>events++);
  f.click();
  const input=f.mic();
  assert.equal(input.lang,"en-IN");
  assert.equal(input.interimResults,true);
  assert.equal(f.button["aria-pressed"],"true");
  input.onstart();
  assert.match(f.status.textContent,/Listening/);
  input.onresult({results:[part("and"),part("that",false)]});
  assert.equal(f.prompt.value,"Keep this");
  assert.match(f.status.textContent,/and that/);
  input.onresult({results:[part("and"),part("this too")]});
  assert.equal(f.prompt.value,"Keep this and this too");
  assert.equal(events,1);
  assert.equal(f.prompt.focused,true);
  assert.equal(input.aborted,true);
  assert.equal(f.button["aria-pressed"],"false");
  assert.equal(f.status.hidden,true);
});

test("a second click stops listening and accepts the browser’s last final phrase",t=>{
  const f=fixture(t);
  f.click(); f.mic().onaudiostart();
  f.mic().onresult({results:[part("interim",false)]});
  f.click();
  assert.ok(f.mic().stopped);
  f.mic().onresult({results:[part("final")]});
  f.tick(3000);
  assert.equal(f.prompt.value,"final");
  assert.equal(f.state.active(),false);
});

test("missing end callbacks never lock the button, and partial text is marked for review",t=>{
  const f=fixture(t);
  f.click();f.tick(15000);
  assert.match(f.status.textContent,/timed out/);
  assert.equal(f.state.active(),false);
  f.click();f.mic().onstart();f.mic().onresult({results:[part("partial",false)]});
  f.click();f.tick(1500);
  assert.equal(f.prompt.value,"partial");
  assert.match(f.status.textContent,/partial/);
  f.click();f.mic().onstart();f.tick(60000);
  assert.equal(f.state.active(),false);
  assert.equal(f.instances.length,3);
});

for(const [error,message] of [["not-allowed",/Microphone blocked/],["service-not-allowed",/blocked speech/],
  ["audio-capture",/selected input/],["no-speech",/No speech/],["language-not-supported",/language/]]){
  test(error+" releases the mic immediately and never retries without user action", t=>{
    const f=fixture(t);
    f.click();const first=f.mic();
    const late=first.onend;
    first.onerror({error});
    f.tick(30000);late();
    assert.equal(f.instances.length,1);
    assert.ok(first.aborted);
    assert.match(f.status.textContent,message);
    assert.ok(!f.button.disabled);
    f.click();assert.notEqual(f.mic(),first);
    f.state.cancel();
  });
}

test("speech failures try an installed language pack without installing anything",async t=>{
  const f=fixture(t);
  let lookup;
  f.Speech.available=async opts=>{lookup=opts;return "available";};
  f.click();const stale=f.mic().onend;
  f.mic().onerror({error:"network"});
  await Promise.resolve();f.tick(1);
  stale();
  assert.deepEqual(lookup,{langs:["en-IN"],processLocally:true});
  assert.equal(f.instances.length,2);
  assert.equal(f.mic().processLocally,true);
  f.mic().onresult({results:[part("local speech")]});
  assert.equal(f.prompt.value,"local speech");
});

test("a persistent network problem gives a Windows keyboard fallback after one retry",t=>{
  const f=fixture(t);
  f.click();f.mic().onerror({error:"network"});f.tick(500);
  f.mic().onerror({error:"network"});f.tick(30000);
  assert.equal(f.instances.length,2);
  assert.equal(f.state.active(),false);
  assert.match(f.status.textContent,/Win \+ H/);
  assert.equal(f.prompt.focused,true);
});

test("a late language result cannot restart the microphone after stopping",async t=>{
  const f=fixture(t);
  let answer;
  f.Speech.available=()=>new Promise(resolve=>{answer=resolve});
  f.click();f.mic().onerror({error:"network"});f.click();
  answer("available");await Promise.resolve();f.tick(60000);
  assert.equal(f.instances.length,1);
  assert.equal(f.state.active(),false);
});

test("cancel, account change and manual edits protect drafts from stale recognizer events",t=>{
  const f=fixture(t);
  f.click();const late=f.mic().onresult;
  f.state.cancel();f.click();late({results:[part("old account")]});
  assert.equal(f.prompt.value,"");
  assert.equal(f.state.active(),true);
  const result=f.mic().onresult;
  f.prompt.value="new draft";f.prompt.dispatchEvent(new Event("input"));
  result({results:[part("overwritten")]});
  assert.equal(f.prompt.value,"new draft");
  f.click();f.hide();f.mic().onresult({results:[part("private")]});
  assert.equal(f.prompt.value,"new draft");
  assert.equal(f.state.active(),false);
});

test("unsupported browsers still show an actionable dictation button",t=>{
  const f=fixture(t);
  f.state.cancel();delete f.browser.webkitSpeechRecognition;
  f.click();
  assert.equal(f.button.hidden,false);
  assert.match(f.status.textContent,/Win \+ H/);
  assert.equal(f.instances.length,0);
});

test("unsupported phone browsers point to keyboard dictation",t=>{
  const f=fixture(t,"iPhone");
  delete f.browser.webkitSpeechRecognition;
  f.prompt.value="Existing text";
  f.click();
  assert.match(f.status.textContent,/keyboard/);
  assert.equal(f.prompt.focused,true);
  assert.equal(f.prompt.value,"Existing text");
  f.prompt.dispatchEvent(new Event("input"));
  assert.equal(f.status.hidden,true);
  assert.equal(f.instances.length,0);
});

test("iPhone dictation handles a recognizer that ends immediately without hearing speech",t=>{
  const f=fixture(t,"iPhone");
  f.click();
  const late=f.mic().onresult;
  f.mic().onend();
  late({results:[part("late words")]});
  assert.equal(f.state.active(),false);
  assert.equal(f.prompt.value,"");
  assert.match(f.status.textContent,/keyboard mic/);
  assert.equal(f.instances.length,1);
});

test("start exceptions, secure contexts, and full drafts are handled without losing text",t=>{
  const f=fixture(t);
  f.browser.SpeechRecognition=class { start(){throw new DOMException("blocked","NotAllowedError");} };
  f.click();assert.match(f.status.textContent,/Microphone blocked/);
  delete f.browser.SpeechRecognition;
  f.browser.isSecureContext=false;f.click();assert.match(f.status.textContent,/HTTPS/);
  f.browser.isSecureContext=true;
  f.prompt.value="a".repeat(3999);
  f.click();f.mic().onresult({results:[part("too long")]});
  assert.equal(f.prompt.value.length,3999);
  assert.match(f.status.textContent,/full/);
});
