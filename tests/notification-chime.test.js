import {test} from "node:test";
import assert from "node:assert/strict";
import {collectAlerts,playChime} from "../src/lib/notification-chime.ts";

test("initial alerts, repeats, reordered and reappearing IDs stay silent",()=>{
 const read=new Set();
 const {seen,fresh}=collectAlerts(null,["a","b"],read,true);
 assert.deepEqual(fresh,[]);
 for(const ids of [["b","a"],[],["a"],["a","b"]]){
   assert.deepEqual(collectAlerts(seen,ids,read,true).fresh,[]);
 }
});
test("empty initial feed and new batch, with duplicate, read and muted alerts",()=>{
 const read=new Set(["read"]);
 const {seen}=collectAlerts(null,[],read,true);
 assert.deepEqual(collectAlerts(seen,["read","a","a","b"],read,true).fresh,["a","b"]);
 assert.deepEqual(collectAlerts(seen,["c"],read,false).fresh,[]);
 assert.deepEqual(collectAlerts(seen,["a","b","c"],read,true).fresh,[]);
});
test("chime has two distinct non-overlapping tones at high gain below clipping",()=>{
 const tones=[], peaks=[];
 playChime({
  currentTime:0,
  createOscillator(){
   const t={frequency:{},connect:g=>g,start:at=>t.startTime=at,stop:at=>t.endTime=at};
   tones.push(t);return t;
  },
  createGain(){return {connect(){},gain:{setValueAtTime(){},linearRampToValueAtTime:v=>peaks.push(v),exponentialRampToValueAtTime(){}}}}
 });
 assert.equal(tones.length,2);
 assert.ok(tones[0].frequency.value<tones[1].frequency.value);
 assert.ok(tones[0].endTime<=tones[1].startTime);
 assert.ok(tones[1].endTime<=1);
 assert.equal(peaks.length,2);
 assert.ok(peaks.every(v=>v>=0.9&&v<1));
});
