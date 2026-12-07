import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import {fileURLToPath} from 'node:url';
import {transcribeBatch} from '../local-asr.mjs';import {collectAnalysis} from '../analysis.mjs';
const meta={duration:249,bvid:'BV19uW76YE7B'}, opts={model:fileURLToPath(import.meta.url),audioUrl:async()=> 'https://cdn.bilivideo.com/a'};let models=0,wavs=[];
const result=await transcribeBatch(meta,[120,180,240],{...opts,run:async(bin,args)=>{if(bin==='ffmpeg'){const file=args.at(-1);wavs.push(file);await fs.writeFile(file,Buffer.alloc(Number(args[args.indexOf('-t')+1])*32000));}else{models++;assert.ok(args.includes('auto'));for(const w of wavs){assert.ok(args.includes(w));await fs.writeFile(w+'.json',JSON.stringify({transcription:[{text:'词',offsets:{from:500}}]}))}}}});
assert.equal(models,1);assert.deepEqual(result.map(r=>[r.lines[0].from,r.end]),[[120.5,180],[180.5,240],[240.5,249]]);for(const w of wavs)await assert.rejects(fs.access(w));await assert.rejects(transcribeBatch(meta,[0,120],opts));
const w=t=>({kind:'asr',start:t,end:Math.min(t+60,meta.duration),lines:[{from:t,content:'词'}]});let groups=[],singles=[];
const deps={resolve:async()=>({meta,blocks:[w(0)]}),cached:()=>null,read:async(m,t)=>{singles.push(t);return w(t)},readBatch:async(m,ts)=>{groups.push(ts);return ts.map(w)}};
const full=()=>collectAnalysis({id:meta.bvid,mode:'full'},deps);assert.ok((await full()).coverage.complete);assert.deepEqual(groups,[[60,120,180]]);assert.deepEqual(singles,[240]);groups=[];await collectAnalysis({id:meta.bvid,mode:'quick'},deps);assert.deepEqual(groups,[]);
deps.cached=(m,t)=>t===120?w(t):null;await full();assert.deepEqual(groups,[[180,240]]);
deps.cached=()=>null;deps.readBatch=async(m,ts)=>[w(ts[0])];assert.equal((await full()).next.start,120);
console.log('batch: one model load, tail, timestamps, cleanup, quick isolation, cache split and resume OK');

const sparse={...deps,resolve:async()=>({meta,blocks:[{kind:'subtitle',lines:[{from:0,to:1,content:'开头'}]}]}),cached:()=>null,readBatch:async(m,ts)=>{groups.push(ts);return ts.map(w)}};groups=[];assert.ok((await collectAnalysis({id:meta.bvid,mode:'full'},sparse)).coverage.complete);assert.deepEqual(groups,[[0,60,120],[180,240]]);
let firstFile;const partial=await transcribeBatch(meta,[0,60],{...opts,run:async(bin,args)=>{if(bin==='ffmpeg'){if(args[args.indexOf('-ss')+1]==='60')throw Error('media failed');firstFile=args.at(-1);await fs.writeFile(firstFile,Buffer.alloc(60*32000));}else await fs.writeFile(firstFile+'.json',JSON.stringify({transcription:[]}))}});assert.deepEqual(partial.map(w=>w.start),[0]);await assert.rejects(fs.access(firstFile));
