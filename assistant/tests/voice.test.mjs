import test from 'node:test';
import assert from 'node:assert/strict';
import {setupConnections} from '../dave/public/connections.js';

test('cancel while waiting for microphone releases late tracks and never starts a call', async () => {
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
