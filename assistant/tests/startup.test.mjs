import test from 'node:test';
import assert from 'node:assert/strict';
import { readStartup } from '../dave/public/startup.js';

test('workspace reconnects after a transient Render gateway response',async()=>{
  const delays=[], paths=[];
  const result=await readStartup('/workspace',async path=>{
    paths.push(path);
    if(paths.length===1)throw Object.assign(new Error(),{status:502});
    return 'ready';
  },()=>{},async ms=>delays.push(ms));
  assert.equal(result,'ready');
  assert.deepEqual(paths,['/workspace','/workspace']);
  assert.deepEqual(delays,[1500]);
});
test('startup retries stop and never resubmit a login, chat, charge or call',async()=>{
  let count=0;
  const read=(path,status)=>readStartup(path,async()=>{
    count++;
    throw Object.assign(new Error('failed'),{status});
  },()=>{},async()=>{});
  for(const path of ['/voice/session','/auth/login','/conversations/1/turns','/intelligence/ask']){
    await assert.rejects(read(path,502),/Unexpected startup/);
  }
  assert.equal(count,0);
  await assert.rejects(read('/preview/config',503),/failed/);
  assert.equal(count,4);
  for(const status of [401,403,429])await assert.rejects(read('/workspace',status),/failed/);
  assert.equal(count,7);
});
