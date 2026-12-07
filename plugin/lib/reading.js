import {subtitleCoverage} from './subtitle-coverage.js';
export async function expandVideoRef(input,fetchImpl=fetch){
  const raw=String(input??'').trim();if(!/^https?:\/\/b23\.tv\//i.test(raw))return videoRef(raw);
  const u=new URL(raw);if(u.username||u.password||u.port||!/^\/[A-Za-z0-9]+\/?$/.test(u.pathname))throw Error('无效的 B站短链接');
  const response=await fetchImpl('https://b23.tv'+u.pathname,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(6000)});await response.body?.cancel();
  const location=response.headers.get('location');if(![301,302,303,307,308].includes(response.status)||!location)throw Error('无法展开 B站短链接，请粘贴视频长链接');
  const ref=videoRef(new URL(location,'https://b23.tv').href);return ref;
}
const idPattern=/^(BV[0-9A-Za-z]{10}|av\d+)$/;
export function videoRef(input){
  const raw=String(input??'').trim();if(idPattern.test(raw))return {id:raw,time:0};
  let u;try{u=new URL(raw)}catch{throw Error('请输入 BV、av 号或 B站视频长链接')}
  const id=/^\/video\/(BV[0-9A-Za-z]{10}|av\d+)\/?$/.exec(u.pathname)?.[1];
  if(!['https:','http:'].includes(u.protocol)||!['www.bilibili.com','bilibili.com','m.bilibili.com'].includes(u.hostname)||u.username||u.password||u.port||!id)throw Error('只支持 B站视频长链接');
  if(u.searchParams.has('p')&&u.searchParams.get('p')!=='1')throw Error('暂只支持第一分P，不会返回其他分P的内容');
  const time=Number(u.searchParams.get('t')||0);if(!Number.isFinite(time)||time<0||!Number.isSafeInteger(Math.floor(time)))throw Error('时间点不合法');return {id,time:Math.floor(time)};
}
const stamp=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t)%60).padStart(2,'0');
export const subtitleRow=l=>'['+stamp(l.from)+'] '+l.content;
export function readingPage(r,offset,chars){
  const b=r.blocks.find(b=>['asr','subtitle'].includes(b.kind)),id=r.meta?.bvid,duration=r.meta?.duration||0;
  const p={bvid:id,duration,source:b?.kind||r.blocks[0]?.kind||'none',status:'clues',range:null,whole:false,next:null,hints:[]};
  if(!b)return p;
  p.fromBeginning=b.kind==='asr'?b.start===0:offset===0;
  let lines=b.lines||[];
  if(b.kind==='asr'){p.range=[b.start,b.end];if(b.end<duration)p.next={bvid:id,source:'asr',start:b.end};p.whole=b.start===0&&!p.next;p.cached=!!b.cached}
  else {const c=subtitleCoverage(b.lines||[],duration);p.subtitleGaps=c.significant;p.subtitleRanges=c.ranges;let pos=0;const slice=[];for(const l of lines){const len=subtitleRow(l).length;if(pos+len>offset && pos<offset+chars)slice.push(l);pos+=len+1}const total=Math.max(0,pos-1);lines=slice;p.range=lines.length?[lines[0].from,lines.at(-1).to??lines.at(-1).from]:null;if(offset+chars<total)p.next={bvid:id,source:'subtitle',offset:offset+chars};p.whole=offset===0&&!p.next;}
  p.status=p.whole?'complete':p.next?'partial':'last-page';
  for(const l of lines){const kind=/点[击开]|按钮|在这里|选择这个/.test(l.content)?'steps':/如图|下图|架构图|示意图|流程图|这张图/.test(l.content)?'diagram':null;if(kind && p.hints.length<4)p.hints.push({kind,time:Math.floor(l.from)})}return p;
}
export function decodePage(raw){const i=raw.lastIndexOf('\n@bili-page ');if(i<0)return {text:raw};try{return {text:raw.slice(0,i),progress:JSON.parse(raw.slice(i+"\n@bili-page ".length))}}catch{return {text:raw}}}
