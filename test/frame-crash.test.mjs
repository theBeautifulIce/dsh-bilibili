import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {fork} from 'node:child_process';import {once} from 'node:events';import assert from 'node:assert/strict';import {capture} from '../frames.mjs';import {setFrames} from '../plugin/lib/frame-settings.js';
const bv='BV19uW76YE7B';const shot=async(t,p)=>fs.writeFileSync(p,'img');
if(process.argv[2]){await capture(process.argv[2],bv,{times:[1]},{duration:async()=>{process.send('locked');return new Promise(()=>{})},shot})}else{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'frames-crash-'));setFrames(root,true);const child=fork(new URL(import.meta.url),[root],{stdio:['ignore','ignore','inherit','ipc']});
 try{await once(child,'message');await assert.rejects(capture(root,bv,{times:[1]},{duration:async()=>60,shot}),/占用|正在/);const exit=once(child,'exit');child.kill();await exit;assert.equal((await capture(root,bv,{times:[1]},{duration:async()=>60,shot})).used,1)}finally{child.kill();fs.rmSync(root,{recursive:true,force:true})}
}
