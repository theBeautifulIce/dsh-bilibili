import {expandVideoRef} from './reading.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {framesEnabled} from './frame-settings.js';
const ref={type:'object',properties:{attachmentId:{type:'string'},mediaType:{type:'string'},bytes:{type:'number'},width:{type:'number'},height:{type:'number'},name:{type:'string'}},required:['attachmentId','mediaType','bytes','width','height']};
export function frameTool(ctx,script,run){
  const root=path.dirname(script);
  return {name:'bili_frames',description:'按需看视频画面。先对照用户问题和 progress.hints：访谈概览不取图；操作演示传 purpose=steps 和口播秒数，自动对照前后画面；架构图传 purpose=diagram，从相关章节或口播附近的 start 秒起在最多 90 秒内找长时间稳定、非纯色的画面。用户需先手动开启。每次最多 3 张，每 BV 累计 8 张；自动分析最多用前6张，followup仅用于用户追问具体位置；累计扫描最多360秒，已扫窗口直接复用。普通文字总结不必调。把附件与口播对照，只描述真正看清的图；回答时引用时间点。没有附件时可用 read_image 读返回的本地文件；不支持视觉时不要描述图片内容。用户要看图时，在最终回复正文逐行原样插入所选 evidence.markdown（不要代码块、不要只列路径）；工具附件供模型核对，不等于正文已经展示。',
    parameters:{type:'object',properties:{bvid:{type:'string',description:'BV号或带t的站内长链接'},purpose:{type:'string',enum:['diagram','steps','followup'],description:'自动图解、操作前后、用户指定位置追问（可用保留额度）'},start:{type:'integer',minimum:0,description:'稳定段扫描起点（秒），默认 0'},times:{type:'array',minItems:1,maxItems:3,items:{type:'integer',minimum:0},description:'精确取图的时间点（秒）；提供后不做稳定段扫描'}},required:['bvid']},
    output:{schema:{type:'object',properties:{text:{type:'string'},images:{type:'array',items:ref},evidence:{type:'array',items:{type:'object',properties:{time:{type:'integer'},attached:{type:'boolean'},reused:{type:'boolean'},markdown:{type:'string'}}}}},required:['text','images']},render:(_a,v)=>[{type:'text',text:v.text},...v.images.map(attachment=>({type:'image',attachment}))]},
    async execute(args,exec){
      const none=text=>({text,images:[]});if(!framesEnabled(root))return none('关键帧未启用。需要时由用户在 B站面板打开；请继续使用文字来源。');
      let ref;try{ref=await expandVideoRef(args.bvid)}catch(e){return none(e.message)}
      args={...args,bvid:ref.id};if(!args.times && ref.time){if(args.purpose==='diagram')args.start??=ref.time;else args.times=[ref.time]}
      if(!/^BV[0-9A-Za-z]{10}$/.test(args.bvid)||args.start!==undefined&&(!Number.isSafeInteger(args.start)||args.start<0)||args.times!==undefined&&(!Array.isArray(args.times)||!args.times.length||args.times.length>3||args.times.some(t=>!Number.isSafeInteger(t)||t<0)))return none('需要 BV 号、非负整数秒数，每次最多 3 个时间点。');
      const purpose=['steps','followup'].includes(args.purpose)?args.purpose:'diagram';let times=args.times;
      if(purpose==='steps' && (!times || times.length===1)){const t=times?.[0]??args.start??0;times=[...new Set([Math.max(0,t-2),t,t+2])]}
      if(purpose==='followup'&&!times)return none('请提供用户追问的具体时间点');
      const a=['frames',args.bvid,'--purpose',purpose,'--start',String(args.start??0)];if(times)a.push('--times',times.join(','));
      const raw=await run(script,a,140000);if(raw.code!==0)return none(raw.err?.trim() || '取图失败');
      const v=JSON.parse(raw.out),images=[];let capable=false,store;
      try{const agent=exec?.agent,c=agent?.session?.requestHeader?.()?.config || {};store=ctx.get('attachments');const route=await ctx.get('llm').resolveModelInfo(c.provider??agent.options.provider,c.model??agent.options.model,exec?.signal);capable=store && route.inputModalities?.includes('image')}catch{}
      const rows=[],evidence=[];for(const frame of v.frames.slice(0,3)){
        if(!framesEnabled(root))return none('关键帧已关闭。');
        if(!Number.isSafeInteger(frame.time)||frame.time<0)continue;
        const file=path.join(root,'data','frames',args.bvid,frame.time+'.jpg');let attached=false;
        if(capable){try{const r=await store.saveImage({data:await fs.readFile(file),mediaType:'image/jpeg',name:args.bvid+'-'+frame.time+'s.jpg'});const {attachmentId,mediaType,bytes,width,height,name}=r;images.push({attachmentId,mediaType,bytes,width,height,name});attached=true}catch{}}
        const target=path.resolve(file).split(path.sep).map((part,i)=>i===0&&/^[A-Za-z]:$/.test(part)?part:encodeURIComponent(part).replace(/[()]/g,c=>'%'+c.charCodeAt(0).toString(16))).join('/');
        const markdown='!['+args.bvid+' · '+frame.time+' 秒]('+target+')';
        evidence.push({time:frame.time,attached,reused:frame.reused,markdown});
        rows.push(frame.time+' 秒 · '+(frame.reused?'已复用':'新截图')+' · '+(attached?'附件 '+images.length:'本机图片')+' · '+file+'\n'+markdown);
      }
      if(!framesEnabled(root))return none('关键帧已关闭。');
      return {text:[args.bvid+' · '+(v.range?'稳定画面候选 '+v.range.join('–')+' 秒（不等于已识别图表）':'按时间点取图或复用缓存'),...rows,v.note,'累计扫描 '+(v.scanSeconds??0)+'/360 秒',!rows.length?'未返回新图；可用已缓存时间点复查。':'', '截图额度 '+v.used+'/8；缓存时间点：'+(v.available.join(', ')||'无')].filter(Boolean).join('\n'),images,evidence};
    }};
}
