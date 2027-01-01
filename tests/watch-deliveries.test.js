import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const js = ts.transpile(readFileSync(new URL("../src/lib/watch-deliveries.ts",import.meta.url),"utf8"),
  { module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 });

test("remote delivery updates, missed messages, hidden tabs and cleanup",async()=>{
  const tab = new EventTarget(), doc = new EventTarget();
  let signal, tick, removed=false, ids=["dn1"], local=["dn1"], reads=0, updates=0;
  const channel = {
    on(type,filter,fn){ assert.equal(filter.event,"changed"); signal=fn; return this; },
    subscribe(){return this;},
  };
  const api = { createClient:()=>({channel:()=>channel,removeChannel:()=>{removed=true;}}) };
  const mod={};
  const get = async (url,opts)=>{
    assert.equal(opts.cache,"no-store");
    assert.match(url,/pendingOnly=1/);
    reads++;
    return {ok:true,json:async()=>({ids})};
  };
  new Function("exports","require","window","document","fetch","setInterval","clearInterval",js)(
    mod,()=>api,tab,doc,get,fn=>{tick=fn;return 1;},()=>{tick=null;}
  );
  const stop=mod.watchDeliveries(()=>local,async()=>{updates++;local=ids;});
  const settle=()=>new Promise(resolve=>setTimeout(resolve,275));
  signal({status:"DELIVERED"}); await settle();
  assert.equal(updates,0,"message cannot override the database");
  ids=[]; signal(); signal(); await settle();
  assert.equal(updates,1);
  assert.equal(reads,2);
  local=["dn2"]; tick(); await settle();
  assert.equal(updates,2);
  doc.hidden=true; signal(); await settle();
  assert.equal(reads,3);
  doc.hidden=false; local=["dn3"]; doc.dispatchEvent(new Event("visibilitychange")); await settle();
  assert.equal(updates,3);
  stop(); assert.ok(removed); assert.equal(tick,null);
  tab.dispatchEvent(new Event("focus")); signal(); await settle();
  assert.equal(reads,4);
});
