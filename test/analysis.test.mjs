import assert from 'node:assert/strict';import {collectAnalysis} from '../analysis.mjs';
const meta={bvid:'BV19uW76YE7B',duration:480,title:'比较',cid:123};const block=t=>({kind:'asr',start:t,end:t+60,lines:[{from:t,content:t===420?'但是，离线时方案B更合适。':'方案A的比较。'}]});
let calls=[];const resolve=async()=>({meta,blocks:[block(0)]});const get=(o={},extras={})=>collectAnalysis({id:meta.bvid,...o},{resolve,read:async(m,t)=>{calls.push(t);return block(t)},cached:()=>null,...extras});
let v=await get({mode:'quick'});assert.equal(v.coverage.complete,false);assert.ok(v.coverage.ranges.some(x=>x[1]===480));assert.ok(calls.length<=2);
calls=[];v=await get({mode:'full',question:'离线时何时选方案B？'});assert.equal(v.coverage.complete,true);assert.equal(calls.length,7);assert.ok(v.evidence.some(e=>e.text.includes('离线')&&e.url.endsWith('t=420')));
calls=[];v=await get({}, {cached:(_m,t)=>block(t)});assert.equal(calls.length,0);assert.equal(v.coverage.complete,true);
v=await get({mode:'full'},{read:async()=>{throw Error('音频不可用')}});assert.equal(v.coverage.complete,false);assert.equal(v.next.start,60);
v=await get({},{resolve:async()=>({meta,blocks:[{kind:'danmaku',lines:[{from:1,content:'观众的猜测'}]}]})});assert.equal(v.coverage.status,'clues');assert.equal(v.coverage.complete,false);
console.log('analysis: quick/full, cached, question, late exception, partial failure, clues OK');

calls=[];v=await get({question:'离线选型',mode:'quick'},{chapters:async()=>[{from:72,content:'离线选型'}]});assert.ok(calls.includes(60));assert.ok(calls.includes(420));
