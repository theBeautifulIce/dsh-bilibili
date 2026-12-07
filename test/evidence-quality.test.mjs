import assert from 'node:assert/strict';
import {collectAnalysis} from '../analysis.mjs';
const id='BV19uW76YE7B',run=(lines,duration,options={},deps={})=>collectAnalysis({id,...options},{resolve:async()=>({meta:{bvid:id,duration},blocks:[{kind:'subtitle',isAi:true,lines}]}),cached:()=>null,...deps});
const intro=[{from:5,to:8,content:'片头提示'}];let calls=[];const read=async(m,t)=>{calls.push(t);return {kind:'asr',start:t,end:Math.min(t+60,m.duration),lines:t===60?[{from:75,content:'只在缺口中出现的结论'}]:[]}};
let v=await run(intro,1800,{}, {read});assert.equal(v.coverage.complete,false);assert.deepEqual(v.coverage.ranges,[[5,8]]);assert.equal(calls.length,0);
v=await run(intro,120,{mode:'full'},{read});assert.equal(v.coverage.complete,true);assert.deepEqual(calls,[0,60]);assert.ok(v.evidence.some(e=>e.time===75&&e.source==='asr'));assert.equal(v.coverage.subtitleTrackRead,true);
v=await run(intro,120,{mode:'full'},{read:null});assert.equal(v.coverage.complete,false);assert.equal(v.next,null);
const detailed=[{from:0,to:12,content:'先说背景。'},{from:12,to:20,content:'屏幕标题写的是林园面馆。'},{from:20,to:30,content:'我们再聊灵源面馆。'}];v=await run(detailed,30,{question:'这家面馆叫什么？'},{frameTimes:()=>[13]});assert.ok(v.evidence.some(e=>e.time===12&&e.url.endsWith('t=12')&&e.contextStart===0));assert.ok(v.frameHints.some(h=>h.kind==='name'&&h.time===13&&h.reused));
v=await run([{from:0,to:12,content:'结果增长了12%'}],12,{question:'增长多少？'},{frameTimes:()=>[]});assert.equal(v.frameHints.length,0);
const long=Array.from({length:40},(_,i)=>({from:i*21,to:(i+1)*21,content:'成本优势'.repeat(140)}));long.at(-1).content='但是最后的试验推翻了前面的结论。';v=await run(long,840,{question:'成本优势'});assert.ok(v.evidence.some(e=>e.quote.includes('推翻')&&e.time===819));console.log('evidence quality OK');

let dense=Array.from({length:30},(_,i)=>({from:i,to:i+0.95,content:'正在讨论一般原理。'}));calls=[];v=await run(dense,30,{mode:'full'},{read});assert.equal(calls.length,0);assert.equal(v.coverage.status,'track-read');assert.equal(v.next,null);assert.deepEqual(v.frameHints,[]);
v=await run(intro,120,{mode:'full'},{read:async()=>{throw Error('离线')}});assert.equal(v.next.start,0);assert.ok(v.coverage.uncheckedGaps.length);
v=await run([{from:0,to:10,content:'表格中显示增长了12%'}],10,{question:'增长多少？'});assert.equal(v.frameHints[0].kind,'number');
