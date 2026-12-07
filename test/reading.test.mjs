import assert from 'node:assert/strict';
import {expandVideoRef,videoRef,readingPage,decodePage} from '../plugin/lib/reading.js';
const bv='BV19uW76YE7B';assert.deepEqual(videoRef('https://www.bilibili.com/video/'+bv+'/?p=1&t=54&share=abc'),{id:bv,time:54});assert.throws(()=>videoRef('https://bad.example/video/'+bv));assert.throws(()=>videoRef('https://www.bilibili.com/video/'+bv+'/?p=2'),/分P/);
const meta={bvid:bv,duration:90};const page=(blocks,offset=0,chars=500)=>readingPage({meta,blocks},offset,chars);
assert.equal(page([{kind:'asr',start:60,end:90}]).whole,false);assert.equal(page([{kind:'danmaku'}]).status,'clues');assert.equal(page([{kind:'asr',start:0,end:60}]).next.start,60);
const sub={kind:'subtitle',lines:[{from:1,to:4,content:'架构图'.repeat(50)},{from:8,to:12,content:'下一页'}]};assert.equal(page([sub],0,10).next.offset,10);assert.equal(page([sub]).whole,true);assert.equal(decodePage('legacy').text,'legacy');

assert.deepEqual(await expandVideoRef('https://b23.tv/abcd',async()=>new Response(null,{status:302,headers:{location:'https://www.bilibili.com/video/'+bv+'/?t=54'}})),{id:bv,time:54});await assert.rejects(expandVideoRef('https://b23.tv/abcd',async()=>new Response(null,{status:302,headers:{location:'https://other.example/video/'+bv}})));
