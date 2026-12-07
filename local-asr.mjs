import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const exec = promisify(execFile);

function allowed(url) {
  return url.protocol === 'https:' && /[.](bilivideo[.]com|bilivideo[.]cn)$/i.test(url.hostname);
}

export function selectAudioUrl(tracks) {
  const candidates = [...tracks].sort((a,b)=>a.bandwidth-b.bandwidth).flatMap(a=>[a.baseUrl || a.base_url,...(a.backupUrl || a.backup_url || [])]);
  const urls = candidates.filter(u=>typeof u === 'string' && URL.canParse(u)).map(u=>new URL(u)).filter(allowed);
  const url = urls.find(u=>u.hostname.startsWith('upos-')) || urls[0];
  if (!url) throw new Error('当前登录态没有受支持的 B 站 DASH 音频');
  return url.href;
}

export async function transcribeWindow(meta,start,options){
  return (await transcribeBatch(meta,[start],options))[0];
}

// One audio URL and model load, but independent WAV inputs and absolute timestamps.
export async function transcribeBatch(meta, starts, {model,binary='whisper-cli',audioUrl,userAgent,run=exec}) {
  if (!Array.isArray(starts)||!starts.length||starts.length>3||starts.some((t,i)=>!Number.isSafeInteger(t)||t<0||t>=meta.duration||(i>0&&t!==starts[i-1]+60)))throw new Error('片段起点无效：每批最多三个相邻片段');
  await access(model).catch(()=>{throw new Error('找不到 BILI_ASR_MODEL 指定的本地模型')});
  const begin=Date.now(),dir=await mkdtemp(path.join(tmpdir(),'bili-asr-'));
  async function invoke(bin,args,timeout,label){
    try{await run(bin,args,{timeout,windowsHide:true,maxBuffer:4*1024*1024})}
    catch(e){throw new Error(label+(e.code==='ENOENT'?'：未找到程序':e.killed?'：超时':'失败，请检查依赖、模型或音频可用性'))}
  }
  try{
    const url=new URL(await audioUrl(meta));if(!allowed(url))throw new Error('没有受支持的 B 站音频地址');
    const ready=[];let failure;
    const prepared=await Promise.allSettled(starts.map(async start=>{const seconds=Math.min(60,meta.duration-start),wav=path.join(dir,start+'.wav');
      await invoke('ffmpeg',['-nostdin','-loglevel','error','-protocol_whitelist','https,tls,tcp,crypto',...(userAgent?['-user_agent',userAgent]:[]),'-referer','https://www.bilibili.com/','-ss',String(start),'-i',url.href,'-t',String(seconds),'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',wav],30000,'FFmpeg 读取片段');
        const bytes=(await stat(wav)).size,tolerance=start+seconds===meta.duration?1:0.5;
        if(bytes<=80||bytes<(seconds-tolerance)*32000)throw new Error('音频片段不完整，不能跳到下一段');return {start,seconds,wav};
    }));
    for(const item of prepared){if(item.status==='rejected'){failure=item.reason;break}ready.push(item.value)}
    if(!ready.length)throw failure;
    try{await invoke(binary,['-m',model,'-l','auto','-oj',...ready.map(w=>w.wav)],120000,'whisper-cli 转写')}catch(e){failure=e}
    const results=[],total=ready.reduce((sum,w)=>sum+w.seconds,0),wall=Math.max(0.001,(Date.now()-begin)/1000);
    for(const {start,seconds,wav} of ready){try{
      const json=JSON.parse(await readFile(wav+'.json','utf8'));if(!Array.isArray(json.transcription))throw Error('whisper-cli 未返回转写段');
      const lines=json.transcription.filter(x=>x.text?.trim()).map(x=>({from:start+Number(x.offsets.from)/1000,content:x.text.trim()}));
      if(!lines.every(l=>Number.isFinite(l.from)))throw Error('转写时间戳无效');
      results.push({kind:'asr',lines,start,end:start+seconds,elapsed:wall*seconds/total,eta:Math.ceil((meta.duration-start-seconds)*wall/total)});
    }catch(e){failure??=e.code==='ENOENT'?Error('转写结果不完整'):e;break}}
    if(!results.length)throw failure||Error('转写结果为空');return results;
  }finally{await rm(dir,{recursive:true,force:true})}
}
