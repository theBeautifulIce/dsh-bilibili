import {analyzeTool} from './lib/analyze-tool.js'
import {decodePage,expandVideoRef} from './lib/reading.js'
/**
 * dsh-bilibili —— 让 agent 自己逛 B 站（只读）。
 *
 * 设计：
 *   - 真正的抓取和解析全部在 `bili.mjs`（同目录上一级），这个插件只做"注册工具 + 起子进程"。
 *     好处：命令行和插件行为永远一致，调试时可以直接 `node bili.mjs ...` 复现。
 *   - 只读：本插件不注册任何写操作工具（不点赞/不投币/不收藏/不转发/不留言/不发弹幕）。
 *   - 登录态：由 `bili.mjs login` 扫码写入 data/cookies.json，插件只复用，不碰凭证。
 */
import {frameTool} from './lib/frame-tool.js'
import { asrConfig } from './lib/asr-config.js'
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { mountApi, API_PATH } from './lib/api.js'
import { appendActivity, buildRecord } from './lib/activity.js'

export const name = 'dsh-bilibili'
export const inject = ['tools']

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_SCRIPT = resolve(HERE, '..', 'bili.mjs')

// bili.mjs 认得的模式/来源；不认识的就不往下传，脚本会直接报错。
const SUBTITLE_MODES = new Set(['auto', 'transcript', 'summary', 'both'])
const SUBTITLE_SOURCES = new Set(['auto', 'asr', 'subtitle', 'conclusion', 'danmaku', 'chapters'])
/** 弹幕过滤档位：auto(默认, 丢掉哈哈/问号/666 这类没信息量的) | strict(更狠) | off(原始全给) */
const DANMAKU_FILTERS = new Set(['auto', 'strict', 'off'])

/** 只读工具清单（schema 是模型看到的全部内容，描述写清楚"只读"）。 */
const READONLY_TOOLS = [
  {
    name: 'bili_search',
    description: 'Search Bilibili videos by keyword. Read-only: it only reads search results, never interacts. Use it when the user asks "B站上有没有…/帮我查一下…".',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords, in the user\'s language.' },
        type: { type: 'string', description: 'What to search: video (default), article (专栏), user (UP主), all (综合).' },
        n: { type: 'number', description: 'How many results to show (1-30, default 10).' },
        page: { type: 'number', description: 'Result page, default 1.' },
      },
      required: ['query'],
    },
    build: (args) => {
      const out = ['search', String(args.query)]
      const type = ['video', 'article', 'user', 'all'].includes(args.type) ? args.type : 'video'
      if (type !== 'video') out.push('--type', type)
      if (args.page !== undefined) out.push('--page', String(Math.max(1, Math.floor(args.page))))
      out.push('--n', String(clampInt(args.n, 1, 30, 10)))
      return out
    },
  },
  {
    name: 'bili_video',
    description: 'Read one Bilibili video: title, uploader, stats, description, plus top comments. Read-only.',
    parameters: {
      type: 'object',
      properties: {
        bvid: { type: 'string', description: 'BV id or a full bilibili video URL.' },
        comments: { type: 'number', description: 'How many comments to include (0-20, default 6).' },
      },
      required: ['bvid'],
    },
    build: (args) => {
      const bvid = normalizeBvid(args.bvid)
      const n = clampInt(args.comments, 0, 20, 6)
      const steps = [['info', bvid]]
      if (n > 0) steps.push(['comments', bvid, '--n', String(n)])
      return steps
    },
  },
  {
    name: 'bili_comments',
    description: 'Read comments of a Bilibili video (hot ones first). Read-only — never reply.',
    parameters: {
      type: 'object',
      properties: {
        bvid: { type: 'string', description: 'BV id or a full bilibili video URL.' },
        n: { type: 'number', description: 'How many comments (1-30, default 12).' },
      },
      required: ['bvid'],
    },
    build: (args) => ['comments', normalizeBvid(args.bvid), '--n', String(clampInt(args.n, 1, 30, 12))],
  },
  {
    name: 'bili_feed',
    description: 'Read the logged-in user\'s Bilibili home recommendation feed (personalized). Read-only.',
    parameters: {
      type: 'object',
      properties: { n: { type: 'number', description: 'How many items (1-30, default 12).' } },
    },
    build: (args) => ['feed', '--n', String(clampInt(args.n, 1, 30, 12))],
  },
  {
    name: 'bili_dynamic',
    description: 'Read the latest posts/videos from the accounts the logged-in user follows. Read-only.',
    parameters: {
      type: 'object',
      properties: { n: { type: 'number', description: 'How many items (1-30, default 15).' } },
    },
    build: (args) => ['dynamic', '--n', String(clampInt(args.n, 1, 30, 15))],
  },
  {
    name: 'bili_history',
    description: 'Read the logged-in user\'s Bilibili watch history (what he watched and how far). Read-only.',
    parameters: {
      type: 'object',
      properties: { n: { type: 'number', description: 'How many items (1-30, default 15).' } },
    },
    build: (args) => ['history', '--n', String(clampInt(args.n, 1, 30, 15))],
  },
  {
    name: 'bili_hot',
    description: 'Read Bilibili popular (综合热门) list. Read-only.',
    parameters: {
      type: 'object',
      properties: { n: { type: 'number', description: 'How many items (1-30, default 15).' } },
    },
    build: (args) => ['hot', '--n', String(clampInt(args.n, 1, 30, 15))],
  },
  {
    name: 'bili_rank',
    description: 'Read Bilibili ranking list (by partition). Read-only.',
    parameters: {
      type: 'object',
      properties: {
        rid: { type: 'string', description: 'Partition id: 0 = all, 1 = 动画, 4 = 游戏, 5 = 娱乐, 36 = 科技, 188 = 科技数码… default 0.' },
        n: { type: 'number', description: 'How many items (1-30, default 15).' },
      },
    },
    build: (args) => ['rank', '--rid', String(args.rid ?? '0'), '--n', String(clampInt(args.n, 1, 30, 15))],
  },
  {
    name: 'bili_up',
    description: 'Read the recent videos of one Bilibili uploader (UP主). Read-only.',
    parameters: {
      type: 'object',
      properties: {
        mid: { type: 'string', description: 'Uploader mid (numeric id) or their space URL.' },
        n: { type: 'number', description: 'How many items (1-30, default 12).' },
      },
      required: ['mid'],
    },
    build: (args) => ['up', String(args.mid), '--n', String(clampInt(args.n, 1, 30, 12))],
  },
  {
    name: 'bili_article',
    description: 'Read a Bilibili column article (专栏) full text by cv id or /read/cv… URL. Use it for guides/walkthroughs that live in articles, not videos. Read-only.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'cv id such as cv53684301, or a full article URL.' },
        chars: { type: 'number', description: 'Max characters returned (500-12000, default 6000).' },
      },
      required: ['id'],
    },
    build: (args) => ['article', String(args.id), '--chars', String(clampInt(args.chars, 500, 12000, 6000))],
  },
  {
    name: 'bili_subtitle',
    description: '逐段阅读或核对原文用此工具；分析总结优先 bili_analyze。优先校验字幕，没有字幕时用已配置的本机语音识别试读60秒，再降级为站内线索。快速概览须报告仅已读范围；完整分析必须跟随 progress.next 读完并合并所有覆盖段。last-page 仅指末页，不证明前文已读。clues 不算口播。引用画面只列实际看过的秒数。progress.hints 用于定位图解/操作，不要为访谈例行截屏。遇到“这里/如下图”、架构图或演示步骤时按需调 bili_frames 核对；普通摘要不要例行取图。区分机器转写、AI 摘要、观众弹幕，不能将线索当作原话。',
    parameters: {
      type: 'object',
      properties: {
        bvid: { type: 'string', description: 'BV id or a full bilibili video URL.' },
        chars: { type: 'number', description: 'Max characters returned (500-20000, default 8000).' },
        mode: { type: 'string', description: 'auto (default) | transcript (字幕或本机转写，不返回观众线索) | summary (只要AI总结) | both (转写+总结+大纲)' },
        source: { type: 'string', description: 'auto | subtitle | asr（本机） | conclusion | danmaku | chapters' },
        start: {type:'integer', minimum:0, description:'source=asr 的起点秒数；首段为 0'},
        offset: {type:'integer', minimum:0, description:'source=subtitle 的字符游标，照抄续读提示'},
        filter: { type: 'string', description: '弹幕过滤档位: auto (default, 丢掉哈哈/问号/666 这类垃圾弹幕) | strict (连"好家伙/离谱"这类口头禅也丢) | off (原始全给)' },
      },
      required: ['bvid'],
    },
    build: async (args) => {
      const ref=await expandVideoRef(args.bvid);const out = ['subtitle', ref.id, '--format','page', ...(ref.time && args.start===undefined?['--start',String(ref.time)]:[]), '--chars', String(clampInt(args.chars, 500, 20000, 8000))]
      // 模式/来源只在认得的取值里才往下传，别人的乱值会让脚本直接报错。
      for (const key of ['start','offset']) if (Number.isSafeInteger(args[key]) && args[key]>=0) out.push('--'+key,String(args[key]))
      if (SUBTITLE_MODES.has(String(args.mode))) out.push('--mode', String(args.mode))
      if (SUBTITLE_SOURCES.has(String(args.source))) out.push('--source', String(args.source))
      if (DANMAKU_FILTERS.has(String(args.filter))) out.push('--filter', String(args.filter))
      return out
    },
  },
  {
    name: 'bili_danmaku',
    description: '读一个视频的弹幕（观众评论），可回答『观众在讨论什么/这个视频 reaction 如何』；这是观众留言，不是视频里的口播内容。默认会过滤掉哈哈/问号/666 这类没信息量的弹幕（filter: auto/strict/off）。Read-only.',
    parameters: {
      type: 'object',
      properties: {
        bvid: { type: 'string', description: 'BV id or a full bilibili video URL.' },
        n: { type: 'number', description: 'How many danmaku to read (1-200, default 50).' },
        segments: { type: 'number', description: 'How many time segments to scan (1-20, default 10).' },
        filter: { type: 'string', description: '弹幕过滤档位: auto (default, 丢掉哈哈/问号/666 这类垃圾弹幕) | strict (连"好家伙/离谱"这类口头禅也丢) | off (原始全给)' },
      },
      required: ['bvid'],
    },
    build: (args) => {
      const out = ['danmaku', normalizeBvid(args.bvid), '--n', String(clampInt(args.n, 1, 200, 50)), '--segments', String(clampInt(args.segments, 1, 20, 10))]
      if (DANMAKU_FILTERS.has(String(args.filter))) out.push('--filter', String(args.filter))
      return out
    },
  },
  {
    name: 'bili_danmaku_words',
    description: '查看/修改本机的弹幕过滤词表（硬噪音＝任何档都丢；口头禅＝只有严格档丢）。面板里有同名页面，这里给 agent 用。只改本机文件，不碰 B 站账号。Read-only w.r.t. Bilibili.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'list (default) | add | remove | edit | reset' },
        tier: { type: 'string', description: 'hard (default, 任何档都丢) | soft (只有严格档丢)' },
        word: { type: 'string', description: '要加/删/改的词。' },
        next: { type: 'string', description: 'edit 时的新词。' },
      },
    },
    build: (args) => {
      const action = ['list', 'add', 'remove', 'edit', 'reset'].includes(String(args.action)) ? String(args.action) : 'list'
      const tier = String(args.tier) === 'soft' ? 'soft' : 'hard'
      const word = String(args.word ?? '').trim()
      const next = String(args.next ?? '').trim()
      if (action === 'list' || action === 'reset') return ['words', action]
      if (action === 'add') return ['words', 'add', word, '--tier', tier]
      if (action === 'remove') return ['words', 'remove', word, '--tier', tier]
      return ['words', 'edit', word, next, '--tier', tier]
    },
  },
  {
    name: 'bili_me',
    description: 'Check which Bilibili account is logged in (name, mid, coins, vip). Read-only.',
    parameters: { type: 'object', properties: {} },
    build: () => ['me'],
  },
]

export async function apply(ctx, config = {}) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('bilibili') : ctx.logger
  const log = (level, text) => {
    try {
      const write = logger?.[level]
      if (typeof write === 'function') write.call(logger, text)
      else if (typeof console !== 'undefined' && typeof console[level] === 'function') console[level](`[bilibili] ${text}`)
    } catch {
      /* 日志失败不影响主流程 */
    }
  }

  if (config?.enabled === false) {
    log('info', '插件已禁用（config.enabled=false）')
    return
  }

  const script = typeof config?.scriptPath === 'string' && config.scriptPath !== ''
    ? config.scriptPath
    : DEFAULT_SCRIPT
  if (!existsSync(script)) {
    log('error', `找不到 bili.mjs：${script}（插件不注册工具）`)
    return
  }
  const timeoutMs = clampInt(config?.timeoutMs, 5000, 120000, 45000)
  log('info', `B站只读工具就绪，脚本 ${script}`)

  const disposers = [ctx.tools.register(frameTool(ctx,script,runScript)),ctx.tools.register(analyzeTool(ctx,script,runScript))]
  for (const def of READONLY_TOOLS) {
    const wrapped = {
      name: def.name,
      description: def.description,
      parameters: def.parameters,
      output: {
        schema: {
          type: 'object',
          properties: { text: { type: 'string' }, ...(def.name==='bili_subtitle'?{progress:{type:'object',additionalProperties:true}}:{}) },
          required: ['text'],
        },
        render(_args, value) {
          return [{ type: 'text', text: String(value?.text ?? '')+(value.progress?'\n阅读记录：'+JSON.stringify(value.progress):'') }]
        },
      },
      async execute(args) {
        const startedAt = Date.now()
        const planned = await def.build(args ?? {})
        // 有些命令需要串两次（例如"详情 + 热评"）。
        const steps = Array.isArray(planned[0]) ? planned : [planned]
        const parts = []
        let failed = ''
        for (const step of steps) {
          const result = await runScript(script, step, step[0] === 'subtitle' && asrConfig(dirname(script)) ? Math.max(timeoutMs,200000) : timeoutMs)
          const body = (result.out || '').trim()
          if (body !== '') parts.push(body)
          if (result.code !== 0) {
            failed = (result.err || '').trim() || `退出码 ${result.code}`
            parts.push(`（这一步失败：${failed}）`)
            break
          }
        }
        const text = parts.join('\n\n').trim()
        // 记一笔足迹：让主人能看见「我都看了些什么」（只写本机日志，不碰 B 站）。
        try {
          appendActivity(script, buildRecord(def.name, args ?? {}, decodePage(text).text, Date.now() - startedAt, failed === '', failed))
        } catch (error) {
          log('warn', `记足迹失败：${messageOf(error)}`)
        }
        if(def.name==='bili_subtitle')return decodePage(text);
        return { text: text === '' ? '没有取得内容（可能是未登录或接口限流）。' : text }
      },
    }
    try {
      disposers.push(ctx.tools.register(wrapped))
    } catch (error) {
      log('warn', `注册工具 ${def.name} 失败：${messageOf(error)}`)
    }
  }

  // 侧边栏面板的接口：与工具共用同一个脚本＋同一份只读白名单。
  const attachApi = () => {
    let webServer
    try {
      webServer = ctx.get('webServer')
    } catch (error) {
      log('warn', `取不到 webServer：${messageOf(error)}`)
      return
    }
    if (webServer === undefined || webServer === null || typeof webServer.register !== 'function') {
      log('info', '当前 profile 没有 webServer，侧边栏面板不可用（工具仍然可用）')
      return
    }
    try {
      const dispose = mountApi(webServer, { script, timeoutMs, log })
      if (typeof dispose === 'function') disposers.push(dispose)
      log('info', `侧边栏接口就绪 ${API_PATH}`)
    } catch (error) {
      log('warn', `侧边栏接口注册失败：${messageOf(error)}`)
    }
  }
  try {
    attachApi()
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], () => attachApi())
    }
  } catch (error) {
    log('warn', `挂载侧边栏接口失败：${messageOf(error)}`)
  }

  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        /* 已随 fiber 释放 */
      }
    }
  }, 'bilibili:tools')
}

/** 跑一次 bili.mjs；宿主是 Electron 时用 ELECTRON_RUN_AS_NODE 复用同一个可执行文件。 */
function runScript(script, argv, timeoutMs, signal) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(process.execPath, [script, ...argv], {
        signal,
        cwd: dirname(script),
        windowsHide: true,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          NO_PROXY: '*',
          no_proxy: '*',
          // 输出统一 UTF-8，避免中文在非中文代码页下变问号
          PYTHONIOENCODING: 'utf-8',
        },
      })
    } catch (error) {
      resolve({ code: -1, out: '', err: messageOf(error) })
      return
    }
    let out = ''
    let err = ''
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* 已经退出 */
      }
      finish({ code: -1, out, err: `${err}\n超时（${Math.round(timeoutMs / 1000)}s）` })
    }, timeoutMs)
    timer.unref?.()
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => { out += chunk })
    child.stderr?.on('data', (chunk) => { err += chunk })
    child.on('error', (error) => finish({ code: -1, out, err: `${err}\n${messageOf(error)}` }))
    child.on('close', (code) => finish({ code: code ?? -1, out, err }))
  })
}

/** 接受 BV 号、av 号或完整 URL，抽出 BV 号。 */
function normalizeBvid(input) {
  const raw = String(input ?? '').trim()
  const match = /(BV[0-9A-Za-z]{10})/.exec(raw)
  return match ? match[1] : raw
}

function clampInt(value, min, max, fallback) {
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback
  const rounded = Math.floor(n)
  if (rounded < min) return min
  if (rounded > max) return max
  return rounded
}

function messageOf(error) {
  if (error instanceof Error) return error.message
  return String(error)
}
