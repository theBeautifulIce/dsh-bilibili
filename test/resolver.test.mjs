/**
 * subtitle-resolver 自测：用假 fetch 跑解析链，不联网。
 * 重点验证「不串台」这件事——player/v2 会返回别的视频的字幕轨，必须靠 view 的 id_str 拦住。
 * 跑法：node test/resolver.test.mjs
 */
import { createResolver } from '../subtitle-resolver.mjs';

let failed = 0
function check(name, condition, detail = '') {
  if (condition) console.log('  ok   ' + name)
  else {
    failed += 1
    console.log('  FAIL ' + name + (detail === '' ? '' : ' — ' + detail))
  }
}

const VIEW_BV = 'BV1TEST00001'

// 一条真实的弹幕：外层 field1(len)，内层 field1=id / field2=progress(ms) / field7=content
function varint(n) {
  const out = []
  let v = n
  while (v > 127) {
    out.push((v & 0x7f) | 0x80)
    v = Math.floor(v / 128)
  }
  out.push(v)
  return Buffer.from(out)
}
const ptag = (num, wire) => varint((num << 3) | wire)
const plen = (num, bytes) => Buffer.concat([ptag(num, 2), varint(bytes.length), bytes])

/** 造一条弹幕的 protobuf（DanmakuElem: field1=id, field2=progress(ms), field7=content）。 */
function dmElem(content, progress = 1234, id = 1) {
  return plen(1, Buffer.concat([
    ptag(1, 0), varint(id),
    ptag(2, 0), varint(progress),
    plen(7, Buffer.from(content, 'utf8')),
  ]))
}

/** 造一个 segment 的原始字节（多条弹幕拼起来）。 */
function dmBuf(...contents) {
  return Buffer.concat(contents.map((c) => dmElem(c)))
}

const DANMAKU_BUF = dmBuf('hello')
// 中文弹幕：过滤后应该还留着（纯拉丁字母会被当噪音丢掉）
const DANMAKU_CN = dmBuf('这个视频讲得很好')
const CID = 999

/** 造一条字幕轨（player/v2 视角，带 subtitle_url）。 */
function track(idStr, lan, lanDoc, type) {
  return {
    id_str: idStr,
    lan: lan,
    lan_doc: lanDoc,
    type: type,
    ai_type: type === 1 ? 0 : null,
    ai_status: null,
    is_lock: false,
    subtitle_url: '//aisubtitle.hdslb.com/bfs/ai_subtitle/prod/' + idStr + '?auth_key=1-2-0-3',
  }
}

/** 造一个假 fetch：按 URL 形状返回不同的东西。 */
function makeFetch(spec) {
  return async (url) => {
    const u = String(url)
    const text = (body) => ({
      status: 200,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
      arrayBuffer: async () => new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)).buffer,
    })
    if (u.includes('/x/web-interface/view?bvid=')) {
      return text(JSON.stringify({ code: 0, data: spec.view }))
    }
    if (u.includes('/x/player/v2')) {
      const i = spec.playerCalls++
      const subs = spec.player[i] ?? spec.player[spec.player.length - 1] ?? []
      return text(JSON.stringify({ code: 0, data: { subtitle: { subtitles: subs }, view_points: spec.viewPoints ?? [] } }))
    }
    if (u.includes('/seg.so')) {
      // 只给第 1 段真数据：duration 600 会分成 2 段，第 2 段故意空着。
      const seg = Number(/segment_index=(\d+)/.exec(u)?.[1] ?? 1)
      const buf = seg === 1 ? (spec.danmakuBinary ?? Buffer.alloc(0)) : Buffer.alloc(0)
      return { status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }
    }
    if (u.includes('aisubtitle.hdslb.com')) {
      return text(JSON.stringify({ body: spec.body ?? [{ from: 0, to: 1, content: '正文' }] }))
    }
    if (u.includes('/nav')) {
      return text(JSON.stringify({ code: 0, data: { wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/abc.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/def.png' } } }))
    }
    return text(JSON.stringify({ code: 0, data: {} }))
  }
}

const viewBase = {
  title: '测试视频',
  bvid: VIEW_BV,
  cid: CID,
  aid: 123,
  duration: 600,
  owner: { name: '测试UP', mid: 555 },
  desc: '这是简介',
  tname: '科技',
  subtitle: { list: [] },
}

console.log('view 列表为空时：')
{
  const R = createResolver({
    fetchImpl: makeFetch({ view: { ...viewBase }, player: [[track('9999', 'ai-zh', '中文', 1)]], playerCalls: 0 }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const r = await R.resolve(VIEW_BV, { maxTries: 3 })
  check('空列表不吃 player/v2 的诱饵轨', r.ok === false, JSON.stringify(r.source))
  check('理由写清楚了', String(r.reason).includes('没有字幕轨'), r.reason)
}

console.log('诱饵轨被拦下：')
{
  const R = createResolver({
    fetchImpl: makeFetch({
      view: { ...viewBase, subtitle: { list: [ { id_str: '777', lan: 'zh-CN', lan_doc: '中文（中国）', type: 0 } ] } },
      player: [[track('9999', 'ai-zh', '中文', 1)], [track('777', 'zh-CN', '中文（中国）', 0)]],
      playerCalls: 0,
      body: [{ from: 0, to: 2, content: '正确的转写' }],
    }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const r = await R.resolve(VIEW_BV, { maxTries: 5 })
  check('第二轮命中合法轨', r.ok === true && r.source === 'subtitle', r.source)
  check('拿到的是正确内容', r.lines.length === 1 && r.lines[0].content === '正确的转写', JSON.stringify(r.lines[0]))
  check('轮询次数被记录', r.attempts === 2, String(r.attempts))
}

console.log('多条合法轨时挑人话中文：')
{
  const R = createResolver({
    fetchImpl: makeFetch({
      view: {
        ...viewBase,
        subtitle: { list: [
          { id_str: '1', lan: 'ai-zh', lan_doc: '中文', type: 1 },
          { id_str: '2', lan: 'zh-CN', lan_doc: '中文（中国）', type: 0 },
        ] },
      },
      player: [[track('1', 'ai-zh', '中文', 1), track('2', 'zh-CN', '中文（中国）', 0)]],
      playerCalls: 0,
      body: [{ from: 0, to: 2, content: '转写' }],
    }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const r = await R.resolve(VIEW_BV, { maxTries: 2 })
  check('选了 zh-CN 而不是 ai-zh', r.lan === 'zh-CN', r.lan)
  check('AI 标记跟着轨走', r.isAi === false, String(r.isAi))
}

console.log('transcript 模式不许拿弹幕冒充口播：')
{
  const R = createResolver({
    fetchImpl: makeFetch({
      view: { ...viewBase },
      player: [[track('9999', 'ai-zh', '中文', 1)]],
      playerCalls: 0,
      danmakuBinary: DANMAKU_BUF,
    }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const r = await R.resolve(VIEW_BV, { mode: 'transcript', maxTries: 2 })
  check('transcript 模式拿不到就是拿不到', r.ok === false, JSON.stringify(r.source))
}

console.log('auto 模式会兜底到弹幕：')
{
  const R = createResolver({
    fetchImpl: makeFetch({
      view: { ...viewBase },
      player: [[track('9999', 'ai-zh', '中文', 1)]],
      playerCalls: 0,
      danmakuBinary: DANMAKU_CN,
    }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const r = await R.resolve(VIEW_BV, { mode: 'auto', maxTries: 2 })
  check('兜底到弹幕', r.ok === true && r.source === 'danmaku', r.source)
  check('弹幕条数被记上', r.count === 1, String(r.count))
  check('弹幕内容解出来了', r.lines.length === 1 && r.lines[0].content === '这个视频讲得很好', JSON.stringify(r.lines[0]))
}

console.log('弹幕过滤（默认 auto）：')
{
  const noisy = dmBuf('哈哈', '？', '666', '前排', '这个视频讲得很好', '哈哈哈', '文明')
  const R = createResolver({
    fetchImpl: makeFetch({ view: { ...viewBase }, player: [[]], playerCalls: 0, danmakuBinary: noisy }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const r = await R.resolve(VIEW_BV, { mode: 'auto', maxTries: 2 })
  check('兜底到弹幕', r.source === 'danmaku', r.source)
  check('过滤后只剩有信息的', r.count === 1 && r.lines[0].content === '这个视频讲得很好', JSON.stringify(r.lines.map((l) => l.content)))
  check('原始条数被记下', r.rawCount === 7, String(r.rawCount))
  check('丢弃条数被记下', r.dropped === 6, String(r.dropped))
  check('过滤档位是 auto', r.filterLevel === 'auto', String(r.filterLevel))
  check('噪音分类统计有内容', r.filterStats && Object.keys(r.filterStats).length > 0, JSON.stringify(r.filterStats))
}

console.log('弹幕过滤 off / strict：')
{
  const noisy = dmBuf('哈哈', '？', '666', '这个视频讲得很好', '好家伙')
  const R = createResolver({
    fetchImpl: makeFetch({ view: { ...viewBase }, player: [[]], playerCalls: 0, danmakuBinary: noisy }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const off = await R.resolve(VIEW_BV, { mode: 'auto', maxTries: 2, filter: 'off' })
  check('off 不过滤', off.count === 5, String(off.count))
  const strict = await R.resolve(VIEW_BV, { mode: 'auto', maxTries: 2, filter: 'strict' })
  check('strict 更狠（口头禅也丢）', strict.count === 1 && strict.lines[0].content === '这个视频讲得很好', JSON.stringify(strict.lines.map((l) => l.content)))
  const bogus = await R.resolve(VIEW_BV, { mode: 'auto', maxTries: 2, filter: 'bogus' })
  check('乱值回落 auto', bogus.filterLevel === 'auto', String(bogus.filterLevel))
}

console.log('弹幕 protobuf：content 是第 7 号字段：')
{
  const R = createResolver({ fetchImpl: makeFetch({ view: viewBase }), readCookieHeader: () => 'SESSDATA=x' })
  const parsed = R.parseDanmaku(DANMAKU_BUF)
  check('解出 1 条', parsed.length === 1, JSON.stringify(parsed))
  check('内容正确', parsed[0]?.content === 'hello', JSON.stringify(parsed[0]))
  check('时间戳是毫秒', parsed[0]?.progress === 1234, String(parsed[0]?.progress))
}

console.log('source=subtitle 时不做降级：')
{
  const R = createResolver({
    fetchImpl: makeFetch({
      view: { ...viewBase },
      player: [[track('9999', 'ai-zh', '中文', 1)]],
      playerCalls: 0,
    }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const r = await R.resolve(VIEW_BV, { source: 'subtitle', maxTries: 2 })
  check('强制字幕源时失败就失败', r.ok === false, JSON.stringify(r.source))
}

console.log('轨道清单带出来：')
{
  const R = createResolver({
    fetchImpl: makeFetch({
      view: { ...viewBase, subtitle: { list: [ { id_str: '42', lan: 'ai-zh', lan_doc: '中文', type: 1, ai_type: 0, ai_status: 0 } ] } },
      player: [[track('42', 'ai-zh', '中文', 1)]],
      playerCalls: 0,
    }),
    readCookieHeader: () => 'SESSDATA=x',
  })
  const r = await R.resolve(VIEW_BV, { maxTries: 2 })
  check('tracks 有一项', r.tracks.length === 1, JSON.stringify(r.tracks))
  check('track 带 id_str', r.tracks[0]?.id_str === '42', JSON.stringify(r.tracks[0]))
}

{
  const calls = []
  const R = createResolver({fetchImpl: makeFetch({view:viewBase,player:[],playerCalls:0}),readCookieHeader:()=>'', transcribe:async (meta,start)=>{calls.push([meta.cid,start]);return {kind:'asr',lines:[]}}})
  check('无字幕走本机试读', (await R.resolve(VIEW_BV)).source === 'asr')
  check('强制续读指定秒数', (await R.resolve(VIEW_BV,{source:'asr',start:60})).source === 'asr' && calls[1]?.[1] === 60)
  await R.resolve(VIEW_BV,{source:'subtitle'})
  check('强制字幕不启动 ASR',calls.length===2)
}
console.log(failed === 0 ? '\n全部通过' : '\n失败 ' + failed + ' 条')
process.exit(failed === 0 ? 0 : 1)
