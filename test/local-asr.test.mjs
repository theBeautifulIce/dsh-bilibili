import assert from 'node:assert/strict';
import { writeFile, access } from 'node:fs/promises';
import { projectModel, asrConfig } from '../plugin/lib/asr-config.js';
import path from 'node:path';
import { selectAudioUrl, transcribeWindow } from '../local-asr.mjs';
import { fileURLToPath } from 'node:url';
const pretend = p => p.endsWith('ggml-large-v3-turbo-q5_0.bin') || p.endsWith('whisper-cli.exe');
assert.equal(asrConfig('repo',{},()=>false),null);
assert.deepEqual(asrConfig('repo',{},pretend),{model:projectModel('repo'),binary:path.join('repo','data','asr','engine','whisper-cli.exe')});
assert.deepEqual(asrConfig('repo',{BILI_ASR_MODEL:'custom',BILI_WHISPER_BIN:'custom-cli'},pretend),{model:'custom',binary:'custom-cli'});
assert.equal(selectAudioUrl([{baseUrl:'http://outside.example/x',backupUrl:['https://upos-sz-mirrorcos.bilivideo.com/a']}]),'https://upos-sz-mirrorcos.bilivideo.com/a');
assert.throws(()=>selectAudioUrl([{baseUrl:'https://untrusted.example'}]),/音频/);
const meta={duration:95};
let files=[];
const options={model:fileURLToPath(import.meta.url),userAgent:'session-UA',audioUrl:async()=> 'https://cache.bilivideo.com/a',run:async(bin,args)=>{
  if(bin==='ffmpeg') {
    assert.equal(args[args.indexOf('-user_agent')+1], 'session-UA');
    assert.equal(args[args.indexOf('-ss')+1],'60'); assert.equal(args[args.indexOf('-t')+1],'35');
    files.push(args.at(-1)); await writeFile(args.at(-1),Buffer.alloc((35-0.56)*32000));
  } else {
    assert.equal(bin,'whisper-cli');const name=args.at(-1)+'.json';files.push(name);
    await writeFile(name,JSON.stringify({transcription:[{offsets:{from:1500},text:' 你好 '}]}));
  }
}};
const r=await transcribeWindow(meta,60,options);
assert.deepEqual(r.lines,[{from:61.5,content:'你好'}]);assert.equal(r.end,95);assert.equal(r.eta,0);
for(const f of files) await assert.rejects(access(f));
await assert.rejects(transcribeWindow(meta,95,options),/起点/);
await assert.rejects(transcribeWindow(meta,0,{...options,audioUrl:async()=> 'https://localhost/file'}),/音频地址/);
await assert.rejects(transcribeWindow(meta,0,{...options,run:async()=>{throw Error('secret-token')}}),/FFmpeg 读取片段失败/);
console.log('本地转写：尾段、时间戳、清理、越界及错误脱敏通过');
