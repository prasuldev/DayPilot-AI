import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

function install(standalone=false) {
  const listeners={}, registrations=[];
  const help={open:false,showModal(){this.open=true;},close(){this.open=false;}};
  const row={};
  const buttons=[null,row].map(parent=>({
    closest:()=>parent,addEventListener(event,fn){this[event]=fn;},
  }));
  const script=readFileSync(new URL("../dave/public/install.js",import.meta.url),"utf8");
  vm.runInNewContext(script,{
    document:{querySelectorAll:()=>buttons,getElementById:()=>help},
    matchMedia:()=>({matches:false}),
    navigator:{standalone,serviceWorker:{register:async (url,options)=>registrations.push([url,options.scope])}},
    window:{isSecureContext:true,addEventListener:(name,fn)=>{listeners[name]=fn;}},
  });
  return {listeners,buttons,registrations,help,row};
}

test("install uses the native prompt on explicit click only and hides both controls on success",async()=>{
  const {listeners,buttons,registrations,help,row}=install();
  assert.deepEqual(registrations,[["./install-worker.js","./"]]);
  let requests=0;
  listeners.beforeinstallprompt({preventDefault(){},prompt(){requests++;},userChoice:Promise.resolve()});
  assert.equal(requests,0);
  await buttons[0].click();
  assert.equal(requests,1);
  assert.equal(help.open,false);
  listeners.appinstalled();
  assert.ok(buttons[0].hidden && row.hidden);
});

test("menu guidance works without an install event and iOS standalone hides it",async()=>{
  const {buttons,help}=install();
  await buttons[1].click();
  assert.ok(help.open);
  const app=install(true);
  assert.ok(app.buttons[0].hidden && app.row.hidden);
});

test("worker ignores private APIs and only offers a no-store reconnect page offline",async()=>{
  const scope="https://example.org/dave/";
  let handler,cache;
  const script=readFileSync(new URL("../dave/public/install-worker.js",import.meta.url),"utf8");
  vm.runInNewContext(script,{
    self:{registration:{scope},addEventListener:(_,fn)=>{handler=fn;}},
    URL,Response,fetch:async(_,options)=>{cache=options.cache;throw Error("offline");},
  });
  let response;
  const probe=(url,mode="navigate",method="GET")=>handler({
    request:{url,mode,method},respondWith:result=>{response=result;},
  });
  probe(scope+"workspace");
  probe(scope,"same-origin");
  probe(scope,"navigate","POST");
  probe("https://example.org/");
  assert.equal(response,undefined);
  probe(scope);
  const page=await response;
  assert.equal(cache,"no-store");
  assert.equal(page.status,503);
  assert.equal(page.headers.get("cache-control"),"no-store");
  assert.match(await page.text(),/Reconnect/);
});
