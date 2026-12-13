/**
 * 「七七的足迹」自测：解析 bili.mjs 的几种排版、写读往返、接口回包。
 * 跑法：node test/activity.test.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import { appendActivity, buildRecord, readActivity, summarize } from '../plugin/lib/activity.js'
import { mountApi } from '../plugin/lib/api.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')

let failed = 0
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${name}`)
  } else {
    failed += 1
    console.log(`  FAIL ${name}${detail === '' ? '' : ` — ${detail}`}`)
  }
}

const HOT = `# 热门
  1. BV1vmWJ6LEmW   317.7万  33:34  2026-11-08  SillyZ_Official  |  当我死去，群山不会震颤｜AI长片《汤症》
  2. BV1dJWt6iEfm   23.3万   6:32   2026-11-09  浮华一清  |  组织鬼差对于追杀魂大人的态度belike（2）：
  3. BV1Vt4x6PENC   30.2万   2:36   2026-11-08  heller菌  |  DeepSeek入侵每个游戏Pt. 3`

const SEARCH = `# 搜索「影之刃零」第 1 页 (共 1000 条)
  1. BV1zp4t6LE6v   22.0万   952:23 2026-11-06  蘑菇鸭的日常  |  【影之刃零】保姆级100%收集全成就白金攻略（已完结）
  2. BV1754H64EmD   19.0万   10:28  2026-11-07  绯想幻天  |  【影之刃零】轮椅套路哪家强？`

const ARTICLE_LIST = `# 专栏搜索「DSH」第 1 页 (共 42 条)
  1. cv53684301   1.2万阅读    500赞 2026-10-01  某作者  |  写插件的日常`

const DYNAMIC = `# 关注动态
- 某UP 2026-11-08 10:00 | 新视频上线了 [BV1abc123XYZ] | 简介内容`

const HISTORY = `# 观看历史
- 2026-11-08 12:30 某个视频标题 [BV1abc123XYZ] 进度 3:00 / 10:00`

const COMMENTS = `# 评论 (共 42 条)
- 路人甲 (赞 12) 2026-11-08 12:00: 这个视频不错`

const INFO = `当我死去，群山不会震颤
bvid BV1vmWJ6LEmW | av123456 | SillyZ_Official (mid 999) | 分区 动画 | 33:34 | 2026-11-08
播放 317.7万 弹幕 12.3万 点赞 20万 投币 9.9万 收藏 8万 评论 3千 分享 1万
cid 456 | 分P 1 | 简介: 这是一个简介`

const ARTICLE = `写插件的日常
作者 某作者  发布 2026-10-01  阅读 1.2万  赞 500  专栏 cv53684301
---
正文开始`

const ME = `已登录: 缘暗丹绿 (mid 4331083) 等级 6 硬币 3631.7 会员 1`

// 新排版：首行是「# 视频标题」，第二行是元信息。
const SUBTITLE_NEW = `# 深度解析Cloud桌面端11章节功能
bvid BV1vmWJ6LEmW | UP 缘暗丹绿 | 时长 33:34 | 来源 字幕轨（AI 自动生成）
字幕轨: ai-zh(中文)
[0:00] 你对cloud code的认识可能已经过时了`

const DANMAKU = `# 深度解析Cloud桌面端11章节功能
bvid BV1vmWJ6LEmW | UP 缘暗丹绿 | 时长 33:34 | 来源 弹幕（观众评论，非视频口播）
弹幕条数: 2008
[2:40] 给猪吓一跳哈哈哈`

console.log('解析：')
const hot = summarize('bili_hot', {}, HOT)
check('热门抽出 3 条', hot.items.length === 3, JSON.stringify(hot.items))
check('热门首条 id 正确', hot.items[0]?.id === 'BV1vmWJ6LEmW')
check('热门首条标题正确', hot.items[0]?.title === '当我死去，群山不会震颤｜AI长片《汤症》', hot.items[0]?.title)

const search = summarize('bili_search', { query: '影之刃零' }, SEARCH)
check('搜索抽出 2 条', search.items.length === 2, JSON.stringify(search.items))
check('搜索目标=关键词', search.target === '影之刃零')
check('搜索总数=1000', search.total === 1000, String(search.total))

const arts = summarize('bili_search', { query: 'DSH', type: 'article' }, ARTICLE_LIST)
check('专栏列表抽出 1 条', arts.items.length === 1, JSON.stringify(arts.items))
check('专栏 id 是 cv 号', arts.items[0]?.id === 'cv53684301', arts.items[0]?.id)

const dyn = summarize('bili_dynamic', {}, DYNAMIC)
check('动态抽出 1 条', dyn.items.length === 1, JSON.stringify(dyn.items))
check('动态标题干净', dyn.items[0]?.title === '新视频上线了', dyn.items[0]?.title)

const his = summarize('bili_history', {}, HISTORY)
check('历史抽出 1 条', his.items.length === 1, JSON.stringify(his.items))
check('历史标题正确', his.items[0]?.title === '某个视频标题', his.items[0]?.title)

const com = summarize('bili_comments', { bvid: 'BV1vmWJ6LEmW' }, COMMENTS)
check('评论条数=42', com.total === 42, String(com.total))
check('评论目标=BV', com.target === 'BV1vmWJ6LEmW')

const info = summarize('bili_video', { bvid: 'BV1vmWJ6LEmW' }, INFO)
check('详情标题=第一行', info.title === '当我死去，群山不会震颤', info.title)
check('详情目标=入参 bvid', info.target === 'BV1vmWJ6LEmW')

const art = summarize('bili_article', { id: 'cv53684301' }, ARTICLE)
check('专栏标题=第一行', art.title === '写插件的日常', art.title)
check('专栏目标=cv 号', art.target === 'cv53684301')

const me = summarize('bili_me', {}, ME)
check('账号行=登录信息', me.title.startsWith('已登录'), me.title)

const sub = summarize('bili_subtitle', { bvid: 'BV1vmWJ6LEmW' }, SUBTITLE_NEW)
check('字幕目标=BV', sub.target === 'BV1vmWJ6LEmW', sub.target)
check('字幕标题=视频标题', sub.title === '深度解析Cloud桌面端11章节功能', sub.title)

const dm = summarize('bili_danmaku', { bvid: 'BV1vmWJ6LEmW' }, DANMAKU)
check('弹幕目标=BV', dm.target === 'BV1vmWJ6LEmW', dm.target)
check('弹幕标题=视频标题', dm.title === '深度解析Cloud桌面端11章节功能', dm.title)
check('弹幕条数=2008', dm.total === 2008, String(dm.total))

const dmFiltered = summarize('bili_danmaku', { bvid: 'BV1vmWJ6LEmW' }, `# 深度解析Cloud桌面端11章节功能
bvid BV1vmWJ6LEmW | UP 缘暗丹绿 | 时长 33:34 | 来源 弹幕（观众评论，非视频口播）
弹幕条数: 1341（原始 2296 条，过滤掉 955 条：过短334、笑声276）
[0:00] 我第一第一
…（共 1341 条，已显示前 50 条）`)
check('弹幕过滤后条数取过滤后的', dmFiltered.total === 1341, String(dmFiltered.total))

console.log('写读往返：')
const tmp = mkdtempSync(join(tmpdir(), 'dshbili-act-'))
const fakeScript = join(tmp, 'bili.mjs')
try {
  appendActivity(fakeScript, { ts: '2026-11-10T01:00:00.000Z', tool: 'bili_hot', action: '看热门', items: [], ms: 12, ok: true })
  appendActivity(fakeScript, { ts: '2026-11-10T02:00:00.000Z', tool: 'bili_search', action: '搜索', items: [], ms: 34, ok: true })
  const back = readActivity(fakeScript, 10)
  check('读到 2 条', back.length === 2, String(back.length))
  check('最近的排最前', back[0]?.action === '搜索', back[0]?.action)
  check('limit 生效', readActivity(fakeScript, 1).length === 1)
  check('坏行不影响其它行', (() => {
    appendActivity(fakeScript, { ts: 'x', tool: 't', action: 'a', items: [], ms: 1, ok: true })
    return readActivity(fakeScript, 10).length >= 2
  })())

  const record = buildRecord('bili_search', { query: '影之刃零' }, SEARCH, 1234.4, true, '')
  check('记录字段齐', record.tool === 'bili_search' && record.action === '搜索' && record.items.length === 2 && record.ms === 1234)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

console.log('接口回包：')
const tmp2 = mkdtempSync(join(tmpdir(), 'dshbili-act2-'))
const script2 = join(tmp2, 'bili.mjs')
appendActivity(script2, { ts: '2026-11-10T03:00:00.000Z', tool: 'bili_video', action: '看详情', target: 'BV1vmWJ6LEmW', title: '某视频', items: [], ms: 900, ok: true })
let registered = null
const fakeServer = {
  register(spec) {
    registered = spec
    return () => {}
  },
}
try {
  mountApi(fakeServer, { connection: { requestRejection: () => undefined }, script: script2, timeoutMs: 5000, log: () => {} })
  check('注册到 prefix 路由', registered?.kind === 'prefix' && registered?.path === '/dsh-bilibili/api', JSON.stringify(registered?.path))

  const reply = await new Promise((resolvePromise) => {
    const res = {
      status: 0,
      body: '',
      writeHead(status) { this.status = status },
      end(body) { this.body = body ?? ''; resolvePromise(this) },
    }
    registered.handler({ method: 'GET', url: '/dsh-bilibili/api/activity?limit=5', headers: { host: '127.0.0.1:59612' } }, res)
  })
  check('足迹接口 200', reply.status === 200, String(reply.status))
  const payload = JSON.parse(reply.body)
  check('足迹接口 ok', payload.ok === true, reply.body.slice(0, 120))
  check('足迹接口带回 1 条', payload.value?.items?.length === 1, JSON.stringify(payload.value?.items))

  const forbidden = await new Promise((resolvePromise) => {
    const res = {
      status: 0,
      body: '',
      writeHead(status) { this.status = status },
      end(body) { this.body = body ?? ''; resolvePromise(this) },
    }
    registered.handler({ method: 'GET', url: '/dsh-bilibili/api/activity', headers: { host: 'evil.example.com' } }, res)
  })
  check('非回环来源 403', forbidden.status === 403, String(forbidden.status))
} finally {
  rmSync(tmp2, { recursive: true, force: true })
}

console.log(failed === 0 ? '\n全部通过' : `\n失败 ${failed} 条`)
process.exit(failed === 0 ? 0 : 1)
