import {mergeRanges as merge,coverageGaps,subtitleCoverage} from './plugin/lib/subtitle-coverage.js';
const exception=/但是|不过|除非|例外|相反|局限|不适用|前提|风险|然而|反而|仅当/;
const diagram=/架构图|如下图|这张图|示意图|流程图/;
const steps=/点击|按钮|点这里|选择这个/;
function scores(question){
  const q=question.toLowerCase(),terms=new Set(q.match(/[a-z0-9]+/g)||[]);
  for(const [word] of q.matchAll(/[\p{Script=Han}]+/gu)){
    if(word.length===1)terms.add(word);for(let i=0;i<word.length-1;i++)terms.add(word.slice(i,i+2));
  }
  return text=>[...terms].reduce((s,t)=>s+Number(text.toLowerCase().includes(t)),0);
}
function selectEvidence(lines,question,meta,limit,focus){
  const rows=[],rank=scores(question);
  for(const l of lines){const text=String(l.content??'').trim(),time=Math.floor(l.from);if(!text||!Number.isFinite(time)||time<0)continue;
    const part={text:text.slice(0,650),time,source:l.source};const prev=rows.at(-1);
    if(prev && l.source===prev.parts[0].source && time-prev.time<20 && prev.text.length+text.length<360){prev.parts.push(part);prev.text+=' '+text}
    else rows.push({time,text:part.text,parts:[part],cut:text.length>650});
  }
  const chosen=new Map();let size=0;
  const add=(i,anchor)=>{const row=rows[i];if(!row||chosen.has(i)||size+row.text.length>limit)return;chosen.set(i,anchor||[...row.parts].sort((a,b)=>rank(b.text)-rank(a.text))[0]);size+=row.text.length};
  // Reserve space before matches and their neighbours can exhaust the budget.
  for(let i=rows.length-1,n=0;i>=0&&n<2;i--){const part=rows[i].parts.findLast(p=>exception.test(p.text));if(part){add(i,part);n++}}
  add(rows.length-1);if(focus>0){const i=rows.findLastIndex(r=>r.time<=focus);if(i>=0)add(i,rows[i].parts.findLast(p=>p.time<=focus))}
  const matches=rows.map((r,i)=>({i,score:rank(r.text)})).filter(r=>r.score>0).sort((a,b)=>b.score-a.score);
  if(question)for(const {i} of matches.slice(0,6))add(i);
  if(question)for(const {i} of matches.slice(0,6)){add(i-1);add(i+1)}
  add(0);for(let i=0;i<10;i++)add(Math.round((rows.length-1)*i/9));if(!question||!matches.length)for(let i=0;i<rows.length;i++)add(i);
  const evidence=[...chosen].sort(([a],[b])=>a-b).map(([i,p])=>({time:p.time,quote:p.text,text:rows[i].text,source:p.source,contextStart:rows[i].time,url:'https://www.bilibili.com/video/'+meta.bvid+'/?t='+p.time}));
  return {evidence,excerpted:chosen.size<rows.length||rows.some(r=>r.cut),questionMatch:question?matches.length>0:null};
}
function visualChecks(lines,question,times){
  const visible=/标题|招牌|店牌|牌匾|屏幕上|画面中|图中|表格|示意图|按钮|菜单|点击|画一条线|这条线|如下所示/;
  const names=lines.flatMap(l=>[...l.content.matchAll(/([\p{Script=Han}]{2,4})(面馆|餐厅|公司|大学|医院|书店)/gu)].map(m=>({time:l.from,name:m[1].slice(-2)+m[2],suffix:m[2]})));
  const namesByTime=new Map(names.map(n=>[n.time,n]));const out=[],rank=scores(question);
  for(let i=0;i<lines.length;i++){const l=lines[i],t=Math.floor(l.from),near=times.filter(x=>Math.abs(x-t)<=3).sort((a,b)=>Math.abs(a-t)-Math.abs(b-t))[0];
    const context=lines.slice(Math.max(0,i-2),i+3).filter(x=>Math.abs(x.from-l.from)<=6).map(x=>x.content).join(' ');
    if(!visible.test(context)&&near===undefined)continue;
    const name=namesByTime.get(l.from),conflict=name&&names.some(n=>n.suffix===name.suffix&&n.name!==name.name&&Math.abs(n.time-name.time)<=120);
    const kind=name&&(conflict||/名称|名字|叫什么|店名/.test(question))?'name':visible.test(context)&&/[0-9%％]|[一二三四五六七八九十]比/.test(l.content)&&(rank(l.content)||/比例|多少|数字/.test(question))?'number':steps.test(l.content)?'steps':diagram.test(l.content)?'diagram':null;
    if(!kind)continue;
    out.push({kind,purpose:kind==='steps'?'steps':'diagram',...(kind==='name'||kind==='number'||near!==undefined?{times:[near??t]}:{}),time:near??t,spokenTime:t,reused:near!==undefined,priority:(kind==='name'||kind==='number'?4:0)+Number(rank(l.content)>0)});
  }return out.sort((a,b)=>b.priority-a.priority||Number(b.reused)-Number(a.reused)).reduce((kept,h)=>{if(kept.length<3&&!kept.some(x=>x.time===h.time||x.kind===h.kind&&Math.abs(x.time-h.time)<=6))kept.push(h);return kept},[]);
}
async function readWindows(meta,targets,deps,batch,began,windows){
  for(let i=0;i<targets.length;){
    if(Date.now()-began>=(deps.budgetMs??240000))return '本轮时间预算已到，已保留成功片段';
    const group=[targets[i++]];
    while(batch&&deps.readBatch&&group.length<3&&targets[i]===group.at(-1)+60)group.push(targets[i++]);
    try{const blocks=group.length>1?await deps.readBatch(meta,group):[await deps.read(meta,group[0])];
      for(const [j,t] of group.entries()){const w=blocks[j];if(w?.kind!=='asr'||w.start!==t||w.end!==Math.min(t+60,meta.duration))return '部分片段未完成，已保留成功片段';windows.set(t,w)}
    }catch(e){return String(e.message||'转写失败')}
  }return '';
}
export async function collectAnalysis({id,mode='quick',question='',start=0,focus=0},deps){
  const began=Date.now(),first=await deps.resolve(id,start),meta=first.meta;if(!meta)throw Error(first.reason||'无法读取视频信息');
  const duration=meta.duration,b=first.blocks[0];if(!Number.isFinite(duration)||duration<=0)throw Error('无法确认视频时长');
  if(!Number.isSafeInteger(start)||start<0||start>=duration)throw Error('分析起点超出视频时长');
  let lines=[],ranges=[],reason='',next=null,source=b?.kind||'none';
  let subtitleInfo=null,unchecked=[];
  if(source==='subtitle'){
    subtitleInfo=subtitleCoverage(b.lines,duration);ranges=[...subtitleInfo.ranges];lines=b.lines.map(l=>({...l,source:b.isAi?'ai-subtitle':'subtitle'}));
    const needed=new Set();for(const [a,z] of subtitleInfo.significant)for(let t=Math.floor(a/60)*60;t<z;t+=60)needed.add(t);
    const windows=new Map(),targets=[];for(const t of needed){const hit=deps.cached?.(meta,t);if(hit)windows.set(t,hit);else targets.push(t)}
    if(mode==='full'&&deps.read)reason=await readWindows(meta,targets,deps,true,began,windows);
    for(const t of needed){const w=windows.get(t);
      if(w?.kind==='asr'&&w.start===t&&w.end===Math.min(t+60,duration)){ranges.push([t,w.end]);for(const l of w.lines){if(subtitleInfo.significant.some(([a,z])=>l.from>=a&&l.from<z))lines.push({...l,source:'asr'})}}
      else unchecked.push(t)}
    if(unchecked.length){reason=reason||(!deps.read?'字幕存在缺口，未配置本机转写':'字幕缺口未核对，不能推断其中无口播');if(deps.read)next={bvid:meta.bvid,mode:'full',start:unchecked[0],...(question?{question}:{})}}
    if(lines.some(l=>l.source==='asr'))source='subtitle+asr';lines.sort((a,b)=>a.from-b.from);
  }
  else if(source==='asr'){
    const windows=new Map([[b.start,b]]),missing=[];
    // Restore previous evidence even when continuing after a deadline or a failure.
    for(let t=0;t<duration;t+=60){if(windows.has(t))continue;const hit=deps.cached(meta,t);if(hit)windows.set(t,hit);else missing.push(t)}
    let targets=missing.filter(t=>t>=start);
    if(mode==='quick'&&targets.length>2){
      let near=focus||null;
      if(question && near===null){
        const score=scores(question),candidates=[];
        for(const w of windows.values())for(const l of w.lines)candidates.push({t:l.from,score:score(l.content)});
        if(deps.chapters){try{for(const c of await deps.chapters(meta))candidates.push({t:c.from,score:score(c.content)})}catch{/* chapters are optional */}}
        near=candidates.filter(x=>x.score>0).sort((a,b)=>b.score-a.score)[0]?.t??null;
      }
      const best=near===null?targets[Math.floor((targets.length-1)/2)]:targets.reduce((a,b)=>Math.abs(a+30-near)<=Math.abs(b+30-near)?a:b);
      targets=[...new Set([best,targets.at(-1)])];reason='快速模式只补读代表片段，未覆盖部分不能据此推断';
    }
    reason=(await readWindows(meta,targets,deps,mode==='full',began,windows))||reason;
    for(const w of [...windows.values()].sort((x,y)=>x.start-y.start)){lines.push(...w.lines);ranges.push([w.start,w.end])}
    const gap=missing.find(t=>!windows.has(t));if(gap!==undefined)next={bvid:meta.bvid,mode:'full',start:gap,...(question?{question}:{})};
  }else{reason=first.asrNote||first.reason||'没有取得已校验字幕或本机转写';lines=b?.lines||[];if(b?.kind==='chapters')lines=b.chapters||[]}
  const merged=merge(ranges),complete=subtitleInfo?!coverageGaps(merged,duration).length:merged.length===1&&merged[0][0]===0&&merged[0][1]>=duration;
  lines=lines.filter(l=>typeof l.content==='string').map(l=>l.source?l:{...l,source});
  const selection=selectEvidence(lines,question,meta,question?4500:14000,focus);
  const frameHints=['subtitle','asr','subtitle+asr'].includes(source)?visualChecks(lines,question,deps.frameTimes?.(meta)||[]):[];
  return {bvid:meta.bvid,title:meta.title,duration,source:source==='subtitle'?(b.isAi?'ai-subtitle':'subtitle'):source,coverage:{status:complete?'complete':subtitleInfo&&!unchecked.length?'track-read':merged.length||subtitleInfo?'partial':'clues',complete,ranges:merged,...(subtitleInfo?{subtitleTrackRead:true,subtitleRanges:subtitleInfo.ranges,uncheckedGaps:coverageGaps(merged,duration).filter(([a,z])=>subtitleInfo.significant.some(([x,y])=>x<z&&y>a))}:{})},...selection,frameHints,next,reason, ...(source==='conclusion'?{siteSummary:String(b.summary||'').slice(0,1500)}:{})};
}
