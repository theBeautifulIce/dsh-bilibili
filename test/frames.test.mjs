import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {capture,stableTimes} from '../frames.mjs';
import {frameTool} from '../plugin/lib/frame-tool.js';
import {mountApi} from '../plugin/lib/api.js';
import http from 'node:http';
import {setFrames} from '../plugin/lib/frame-settings.js';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'bili-frames-test-')),bv='BV19uW76YE7B';
const image=Buffer.alloc(64*36);for(let i=0;i<image.length;i++)image[i]=i%2?160:50;
assert.deepEqual(stableTimes(Buffer.concat(Array(6).fill(image)),10),[15]);assert.deepEqual(stableTimes(Buffer.alloc(image.length*6),0),[]);
let calls=0;const deps={duration:async()=>400,scan:async()=>[20,32,44],shot:async(t,p)=>{calls++;fs.writeFileSync(p,'jpeg fixture')}};
try{await assert.rejects(capture(root,bv,{times:[0]},deps),/未启用/);assert.equal(calls,0);setFrames(root,true);
const other='BV19uW76YE7A';let scans=0;const empty={...deps,duration:async()=>900,scan:async()=>{scans++;return []}};
await capture(root,other,{start:0},empty);await capture(root,other,{start:0},empty);assert.equal(scans,1);for(const start of [90,180,270])await capture(root,other,{start},empty);await capture(root,other,{start:360},empty);assert.equal(scans,4);
const reserve='BV19uW76YE7Z';for(const times of [[1,2,3],[4,5,6],[7,8]])await capture(root,reserve,{purpose:'steps',times},deps);assert.equal((await capture(root,reserve,{purpose:'diagram',start:0},deps)).used,6);assert.equal((await capture(root,reserve,{purpose:'followup',times:[7,8]},deps)).used,8);calls=0;
for(const times of [[0,3,6],[9,12,15],[18,21,24]])await capture(root,bv,{times},deps);
assert.equal(calls,8);assert.equal((await capture(root,bv,{times:[0,21,24]},deps)).frames.length,2);assert.equal(calls,8);await assert.rejects(capture(root,bv,{times:[0,1,2,3]},deps),/3/);setFrames(root,false);await assert.rejects(capture(root,bv,{times:[0]},deps),/未启用/);
  let route;mountApi({register:r=>{route=r}},{connection:{requestRejection:()=>undefined},script:path.join(root,'bili.mjs')});
  const server=http.createServer(route.handler);await new Promise(done=>server.listen(0,'127.0.0.1',done));
  try{const url='http://127.0.0.1:'+server.address().port+'/dsh-bilibili/api/frame-settings';const post=(body,headers={})=>fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
    assert.equal((await (await fetch(url)).json()).value.enabled,false);assert.equal((await post({enabled:true},{origin:'https://other.example'})).status,403);assert.equal((await post({enabled:1})).status,400);assert.equal((await (await post({enabled:true})).json()).value.enabled,true);
    const ctx={get:k=>k==='attachments'?{saveImage:async({data,name})=>{assert.equal(data.toString(),'jpeg fixture');return {attachmentId:'test-ref',name,width:8,height:8,bytes:data.length,mediaType:'image/jpeg'}}}:{resolveModelInfo:async(p,m)=>({inputModalities:m==='vision'?['image']:['text']})}};
    const tool=frameTool(ctx,path.join(root,'bili.mjs'),async()=>({code:0,out:JSON.stringify({frames:[{time:0,reused:true}],used:8,available:[0]})}));
    const get=async model=>tool.execute({bvid:bv,times:[0]},{agent:{session:{requestHeader:()=>({config:{provider:'p',model}})}}});
    const yes=await get('vision');assert.equal(tool.output.render({},yes)[1].attachment.attachmentId,'test-ref');assert.equal((await get('text')).images.length,0);
    for(const result of [yes,await get('text')]){assert.match(result.text,/!\[.*0 秒.*\]\(.*0\.jpg\)/);assert.equal(result.evidence[0].markdown.startsWith('!['),true)}
    await post({enabled:false});assert.match((await get('vision')).text,/未启用/);
  }finally{await new Promise(done=>server.close(done))}
}finally{fs.rmSync(root,{recursive:true,force:true})}console.log('frames: stable detection, switch, per-call and durable per-video caps OK');
