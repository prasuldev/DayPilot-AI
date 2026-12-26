import test from "node:test";
import assert from "node:assert/strict";
import {microphoneCheck} from "../dave/public/sound-check.js";

function fixture(t, amplitude, capture) {
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  const track={stops:0,stop(){this.stops++;}};
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
  const states=[], levels=[];
  const analyser={getFloatTimeDomainData(samples){samples.fill(amplitude);}};
  let closed=0;
  class Audio {
    async resume(){}
    async close(){closed++;}
    createAnalyser(){return analyser;}
    createMediaStreamSource(input){
      assert.equal(input,stream);
      return {connect(target){assert.equal(target,analyser);},disconnect(){}};
    }
  }
  const check=microphoneCheck({devices:{getUserMedia: capture || (async config=>{
    assert.deepEqual(config,{audio:true});return stream;
  })},Audio,onLevel:v=>levels.push(v),onStatus:(text,active)=>states.push([text,active])});
  return {check,states,levels,track,stream,closed:()=>closed};
}

for(const [amplitude,expected] of [[0,/No sound/],[0.002,/low input/],[0.1,/detected sound/],[1,/peaked/]]) {
  test("input level "+amplitude+" is reported and released after six seconds",async t=>{
    const f=fixture(t,amplitude);
    await f.check.toggle();
    for(let i=0;i<100;i++)t.mock.timers.tick(60);
    assert.match(f.states.at(-1)[0],expected);
    assert.equal(f.states.at(-1)[1],false);
    assert.equal(f.levels.at(-1),0);
    assert.equal(f.track.stops,1);
    assert.equal(f.closed(),1);
  });
}

test("missing capture on a secure page offers keyboard dictation without blaming HTTPS",async()=>{
  let message;
  const check=secure=>microphoneCheck({secure,onStatus:text=>{message=text;}});
  await check(true).toggle();
  assert.match(message,/keyboard dictation/);
  assert.doesNotMatch(message,/HTTPS/);
  await check(false).toggle();
  assert.match(message,/HTTPS/);
});

test("late permission releases the input even if the user cancelled first",async t=>{
  let allow;
  const f=fixture(t,1,()=>new Promise(resolve=>{allow=resolve;}));
  const start=f.check.toggle();
  await f.check.toggle();
  allow(f.stream);
  await start;
  t.mock.timers.tick(30000);
  assert.equal(f.track.stops,1);
  assert.equal(f.closed(),1);
  assert.match(f.states.at(-1)[0],/stopped/);
});

test("permission denial is distinct from silence",async t=>{
  const f=fixture(t,0,async()=>{throw new DOMException("blocked","NotAllowedError");});
  await f.check.toggle();
  assert.match(f.states.at(-1)[0],/permission was denied/);
  assert.equal(f.closed(),1);
});

test("permission timeout closes the audio context and stops a late track", async t=>{
  let allow;
  const f=fixture(t,0.1,()=>new Promise(resolve=>{allow=resolve;}));
  const pending=f.check.toggle();
  t.mock.timers.tick(15000);
  assert.match(f.states.at(-1)[0],/timed out/);
  allow(f.stream);
  await pending;
  assert.equal(f.track.stops,1);
  assert.equal(f.closed(),1);
});

test("a muted track cannot pass based on earlier sound",async t=>{
  const f=fixture(t,0.2);
  await f.check.toggle();
  for(let i=0;i<10;i++)t.mock.timers.tick(60);
  f.track.muted=true;
  t.mock.timers.tick(5400);
  assert.match(f.states.at(-1)[0],/muted or disconnected/);
  assert.equal(f.track.stops,1);
});

test("stopping an active check is idempotent and cancels all sampling",async t=>{
  const f=fixture(t,0.1);
  await f.check.toggle();
  t.mock.timers.tick(60);
  f.check.stop();
  f.check.stop();
  const count=f.levels.length;
  t.mock.timers.tick(16000);
  assert.equal(f.levels.length,count);
  assert.equal(f.track.stops,1);
  assert.equal(f.closed(),1);
});
