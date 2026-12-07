import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {framesEnabled} from './plugin/lib/frame-settings.js';
const exec=promisify(execFile), pixels=64*36;
export function stableTimes(raw,start){
  const runs=[];let base=null,first=0,previous=null;
  function finish(i){if(base && i-first>=3)runs.push({t:start+first+i-1,length:i-first,base})}
  const difference=(a,b)=>{let sum=0;for(let k=0;k<pixels;k++)sum+=Math.abs(a[k]-b[k]);return sum/pixels};
  const n=Math.floor(raw.length/pixels);
  for(let i=0;i<n;i++){
    const cur=raw.subarray(i*pixels,(i+1)*pixels);
    if(base && difference(previous,cur)<=5 && difference(base,cur)<=9){previous=cur;continue}
    finish(i);first=i;previous=cur;base=Math.max(...cur)-Math.min(...cur)>=30 ? cur : null;
  }
  finish(n);const kept=[];
  for(const r of runs.sort((a,b)=>b.length-a.length)){if(kept.every(x=>difference(x.base,r.base)>7))kept.push(r);if(kept.length===3)break}
  return kept.map(r=>r.t).sort((a,b)=>a-b);
}
export function frameMedia(url,ua){
  const input=t=>['-nostdin','-loglevel','error','-protocol_whitelist','https,tls,tcp,crypto','-user_agent',ua,'-referer','https://www.bilibili.com/','-ss',String(t),'-i',url];
  const run=async args=>{try{return (await exec('ffmpeg',args,{encoding:'buffer',timeout:25000,maxBuffer:2*1024*1024,windowsHide:true})).stdout}catch{throw Error('FFmpeg 读取视频失败或超时，未返回该画面')}};
  return {scan:async(start,duration)=>stableTimes(await run([...input(start),'-t',String(duration),'-an','-vf','fps=1/2,scale=64:36,format=gray','-f','rawvideo','pipe:1']),start),
    shot:async(t,p)=>run([...input(t),'-frames:v','1','-an','-vf',"scale='min(1280,iw)':-2",'-q:v','3','-f','image2',p])};
}
// A kernel-owned socket releases on process death; an abandoned .busy directory never blocks a new owner.
async function acquire(dir){
  const hash=createHash('sha256').update(path.resolve(dir)).digest();
  const server=net.createServer(s=>s.destroy());
  const address=process.platform==='win32'?{path:'\\\\.\\pipe\\bili-frames-'+hash.toString('hex')}:{host:'127.0.0.1',port:20000+hash.readUInt16BE(0)%40000};
  await new Promise((ok,fail)=>{server.once('error',()=>fail(Error('该视频正在取图或本机锁被占用，请稍后重试')));server.listen(address,ok)});
  return ()=>new Promise(done=>server.close(done));
}
export async function capture(root,bvid,{times,start=0,purpose=times?'followup':'diagram'},deps){
  const gate=()=>{if(!framesEnabled(root))throw Error('关键帧未启用，请在 B站面板手动开启。')};gate();
  if(!/^BV[0-9A-Za-z]{10}$/.test(bvid))throw Error('请输入第一分P的 BV 号');
  if(!Number.isSafeInteger(start)||start<0||times!==undefined&&(!Array.isArray(times)||!times.length||times.length>3||times.some(t=>!Number.isSafeInteger(t)||t<0)))throw Error('起点和时间点须为非负整数，每次 1–3 个时间点');
  const dir=path.join(root,'data','frames',bvid);fs.mkdirSync(dir,{recursive:true});
  const release=await acquire(dir),tmp=path.join(dir,'.pending.jpg'),manifest=path.join(dir,'scans.json');
  try{
    const stored=fs.readdirSync(dir).filter(n=>/^\d+\.jpg$/.test(n)).map(n=>parseInt(n)).sort((a,b)=>a-b);
    let ledger={spent:0,windows:{}};try{ledger=JSON.parse(fs.readFileSync(manifest,'utf8'))}catch(e){if(e.code!=='ENOENT')throw Error('扫描记录不可读，已停止以保护预算')}
    const save=()=>{const p=manifest+'.tmp';fs.writeFileSync(p,JSON.stringify(ledger));fs.renameSync(p,manifest)};
    const cap=purpose==='followup'&&times?8:6;let candidates=times,range,note='';
    if(!times){const cached=ledger.windows[start];if(cached){range=cached.range;candidates=cached.times;note='复用扫描记录'}
      else if(stored.length>=cap || ledger.spent>=360){candidates=stored.filter(t=>t>=start&&t<start+90);note='自动截图或扫描预算已满，只复用已有画面'}
      else{const duration=await deps.duration();if(!(duration>start))throw Error('扫描起点超出视频');const span=Math.min(90,duration-start,360-ledger.spent);range=[start,start+span];ledger.spent+=span;save();gate();candidates=(await deps.scan(start,span)).filter(t=>t>=start&&t<range[1]);ledger.windows[start]={range,times:candidates};save()}}
    if(times && stored.length<cap && times.some(t=>!stored.includes(t))){const duration=await deps.duration();if(times.some(t=>t>=duration))throw Error('时间点超出本分P时长')}
    const frames=[];
    for(const t of [...new Set(candidates)].slice(0,3)){
      gate();const p=path.join(dir,t+'.jpg');const reused=stored.includes(t);
      if(!reused){if(stored.length>=cap){note='已达本用途配额，未新增截图';continue}fs.rmSync(tmp,{force:true});await deps.shot(t,tmp);gate();if(!fs.statSync(tmp).size)throw Error('未解码出该时间点的画面');fs.renameSync(tmp,p);stored.push(t)}
      frames.push({time:t,path:p,reused});
    }
    gate();return {bvid,frames,range,note,scanSeconds:ledger.spent,used:stored.length,available:stored.sort((a,b)=>a-b)};
  }finally{try{fs.rmSync(tmp,{force:true})}finally{await release()}}
}
