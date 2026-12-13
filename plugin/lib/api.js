import {cacheStats,clearSpeech} from './transcript-cache.js'
import {decodePage,expandVideoRef} from './reading.js'
/**
 * dsh-bilibili 的侧边栏（浏览器）接口。
 *
 * 主线只做一件事：把白名单里的命令转成一次 `bili.mjs` 子进程，把纯文本结果回给前端。
 * 和模型工具走的是同一个脚本，所以界面上看到的和工具拿到的一定一致。
 * 另一条线是弹幕过滤词表：GET 读、POST 改，只碰本机 data/danmaku-words.json。
 *
 * 安全边界：
 *   - 命令白名单（ALLOWED），不接受任意参数拼命令，只接受字符串数组；
 *   - 只信任回环/同源请求（isTrustedRequest），挡掉跨站；
 *   - 唯一的写入口是本机的弹幕过滤词表（/dsh-bilibili/api/words），不碰 B 站账号。
 */
import {framesEnabled,setFrames} from './frame-settings.js'
import { asrConfig } from './asr-config.js'
import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { readActivity } from './activity.js'
import { readWords, updateWords } from './words.js'

export const API_PATH = '/dsh-bilibili/api'
/** 足迹接口：只读本机日志，给面板显示「七七的足迹」。 */
export const ACTIVITY_PATH = `${API_PATH}/activity`
/** 弹幕过滤词表接口：GET 读，POST 改（add / remove / edit / reset）。 */
export const WORDS_PATH = `${API_PATH}/words`

/** 前端可调用的命令。除 words 外都是只读命令；words 只改本机词表文件，不碰 B 站。 */
export const ALLOWED = new Set(['search', 'info', 'comments', 'feed', 'dynamic', 'history', 'hot', 'rank', 'up', 'me', 'article', 'subtitle', 'danmaku', 'chapters', 'words'])

const MAX_ARGS = 10
const ARG_PATTERN = /^[\w\u4e00-\u9fa5 ./:-]{1,120}$/u

// DSH 0.3 admits a live peer on required routes. Only DSH 0.2 uses
// requestRejection. Never retry a rejected 0.3 request through the old API.
export function panelAccess(connection, req, peer) {
  if (req.aborted || req.socket?.destroyed) return 401
  if (!isTrustedRequest(req)) return 403
  if (typeof connection?.admit === 'function') {
    // 0.3 passes its admitted Peer to the route. 0.2.2 exposes the same
    // admission result on the connection, with a two-argument route handler.
    const result = peer === undefined ? connection.admit(req) : { peer }
    if (result?.rejection !== undefined) return result.rejection === 403 ? 403 : 401
    if (result?.peer?.signal?.aborted !== false) return 401
    return result.peer.principal?.kind === 'owner' ? undefined : 403
  }
  return typeof connection?.requestRejection === 'function' ? connection.requestRejection(req) : 401
}

export function mountApi(webServer, options = {}) {
  const { script, connection } = options
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 45000
  const log = typeof options.log === 'function' ? options.log : () => {}
  return webServer.register({
    kind: 'prefix',
    path: API_PATH,
    auth: 'required',
    async handler(req, res, peer) {
      const check = () => panelAccess(connection, req, peer)
      const deny = code => sendJson(res, code === 403 ? 403 : 401,
        { ok: false, error: { code: 'access_denied', message: '请从本机 DSH 已登录的 B 站面板操作。' } })
      try {
        const initial = check()
        if (initial !== undefined) return deny(initial)
        const path = String(req.url ?? '').split('?')[0]
        const body = req.method === 'POST' ? await readJsonBody(req) : undefined
        if (req.method === 'POST') {
          const current = check()
          if (current !== undefined) return deny(current)
        }
        if (path === API_PATH + '/transcripts') {
          const root = dirname(script)
          if (req.method === 'GET') return sendJson(res, 200, { ok: true, value: cacheStats(root) })
          if (req.method === 'POST' && /^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') && body?.action === 'clear') {
            return sendJson(res, 200, { ok: true, value: clearSpeech(root) })
          }
          return sendJson(res, 400, { ok: false })
        }
        if (path === API_PATH + '/frame-settings') return await handleFrameSettings(req, res, dirname(script), body)
        if (path === WORDS_PATH) return await handleWords(req, res, script, log, body)
        if (path === ACTIVITY_PATH) return await handleActivity(req, res, script, log)
        if (path === API_PATH) return await handle(req, res, script, timeoutMs, log, body)
        return sendJson(res, 404, { ok: false })
      } catch (error) {
        log('warn', '侧边栏接口异常：' + message(error))
        sendJson(res, 500, { ok: false, error: { code: 'internal', message: 'B 站面板请求未完成。' } })
      }
    },
  })
}

/** 足迹：读本机 activity.jsonl，不调 B 站。 */
async function handleActivity(req, res, script, log) {
  if (!isTrustedRequest(req)) {
    sendJson(res, 403, { ok: false, error: { code: 'forbidden', message: '请求来源不受信任' } })
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET' })
    res.end()
    return
  }
  const limit = clampLimit(req?.url)
  const items = readActivity(script, limit)
  log('info', `api activity ${items.length} 条`)
  sendJson(res, 200, { ok: true, value: { items } })
}

/** 弹幕过滤词表：GET 读，POST 改。只碰本机 data/danmaku-words.json，不碰 B 站。 */
async function handleWords(req, res, script, log, body) {
  if (!isTrustedRequest(req)) {
    sendJson(res, 403, { ok: false, error: { code: 'forbidden', message: '请求来源不受信任' } })
    return
  }
  const method = String(req.method ?? 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') {
    const value = readWords(script)
    log('info', `api words 读 ${value.hard.length + value.soft.length} 条`)
    sendJson(res, 200, { ok: true, value })
    return
  }
  if (method !== 'POST') {
    res.writeHead(405, { allow: 'GET, POST' })
    res.end()
    return
  }
  const result = updateWords(script, body)
  if (result.ok === true) log('info', `api words ${String(body?.action ?? '')} ${result.value?.message ?? ''}`)
  sendJson(res, result.ok === true ? 200 : 400, result)
}

async function handleFrameSettings(req,res,root,body){
  if(!isTrustedRequest(req))return sendJson(res,403,{ok:false,error:{message:'请求来源不受信任'}})
  if(req.method==='GET')return sendJson(res,200,{ok:true,value:{enabled:framesEnabled(root)}})
  if(req.method!=='POST')return sendJson(res,405,{ok:false,error:{message:'仅支持 GET / POST'}})
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return sendJson(res,415,{ok:false,error:{message:'需要 JSON'}})
  if(typeof body?.enabled!=='boolean')return sendJson(res,400,{ok:false,error:{message:'需要布尔值 enabled'}})
  sendJson(res,200,{ok:true,value:setFrames(root,body.enabled)})
}

function clampLimit(url) {
  let raw = ''
  try {
    raw = new URL(String(url ?? ''), 'http://127.0.0.1').searchParams.get('limit') ?? ''
  } catch {
    raw = ''
  }
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 80
  return Math.min(200, Math.floor(n))
}

async function handle(req, res, script, timeoutMs, log, body) {
  if (!isTrustedRequest(req)) {
    sendJson(res, 403, { ok: false, error: { code: 'forbidden', message: '请求来源不受信任' } })
    return
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' })
    res.end()
    return
  }
  const args = Array.isArray(body?.args) ? body.args.map((item) => String(item)) : []
  if (args.length === 0 || !ALLOWED.has(args[0])) {
    sendJson(res, 400, { ok: false, error: { code: 'bad_command', message: `不支持的命令：${args[0] ?? '(空)'}` } })
    return
  }
  if(['subtitle','danmaku','info','comments'].includes(args[0])){try{const ref=await expandVideoRef(args[1]);args[1]=ref.id;if(ref.time && args[0]==='subtitle'&&!args.includes('--start'))args.push('--start',String(ref.time))}catch(e){return sendJson(res,400,{ok:false,error:{code:'invalid_link',message:e.message}})}}
  if (args.length > MAX_ARGS) {
    sendJson(res, 400, { ok: false, error: { code: 'too_many_args', message: '参数过多' } })
    return
  }
  for (const arg of args) {
    if (!ARG_PATTERN.test(arg)) {
      sendJson(res, 400, { ok: false, error: { code: 'bad_arg', message: `参数不合法：${arg}` } })
      return
    }
  }
  if(args[0]==='subtitle')args.push('--format','page');
  const result = await runScript(script, args, args[0] === 'subtitle' && asrConfig(dirname(script)) ? Math.max(timeoutMs,200000) : timeoutMs)
  const text = (result.out || '').trim()
  if (result.code !== 0 && text === '') {
    sendJson(res, 502, { ok: false, error: { code: 'script_failed', message: (result.err || '').trim() || `退出码 ${result.code}` } })
    return
  }
  log('info', `api ${args[0]} ${result.code === 0 ? 'ok' : `partial(${result.code})`}`)
  sendJson(res, 200, { ok: true, value: { ...(args[0]==='subtitle'?decodePage(text):{text}), code: result.code } })
}

/** 只认回环；自定义协议（dsh-app://）的页面 origin 不参与 host 比较。 */
export function isTrustedRequest(req) {
  const hostHeader = req.headers?.host
  if (typeof hostHeader !== 'string' || hostHeader === '') return false
  let host
  try {
    host = new URL(`http://${hostHeader}`)
  } catch {
    return false
  }
  const hostname = host.hostname.replace(/^\[|\]$/g, '')
  const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
  if (!loopback) return false
  if (req.headers?.['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers?.origin
  if (typeof origin === 'string' && origin !== '') {
    try {
      const parsed = new URL(origin)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        if (parsed.host !== hostHeader) return false
      }
    } catch {
      return false
    }
  }
  return true
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = ''
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 64 * 1024) {
        req.destroy()
        resolve({})
        return
      }
      raw += chunk
    })
    req.on('end', () => {
      try {
        resolve(raw === '' ? {} : JSON.parse(raw))
      } catch {
        resolve({})
      }
    })
    req.on('error', () => resolve({}))
  })
}

function sendJson(res, status, payload) {
  try {
    const body = JSON.stringify(payload)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(body)
  } catch {
    /* 连接可能已经关闭 */
  }
}

function runScript(script, argv, timeoutMs) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(process.execPath, [script, ...argv], {
        cwd: dirname(script),
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NO_PROXY: '*', no_proxy: '*' },
      })
    } catch (error) {
      resolve({ code: -1, out: '', err: message(error) })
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
        /* 已退出 */
      }
      finish({ code: -1, out, err: `${err}\n超时（${Math.round(timeoutMs / 1000)}s）` })
    }, timeoutMs)
    timer.unref?.()
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => { out += chunk })
    child.stderr?.on('data', (chunk) => { err += chunk })
    child.on('error', (error) => finish({ code: -1, out, err: `${err}\n${message(error)}` }))
    child.on('close', (code) => finish({ code: code ?? -1, out, err }))
  })
}

function message(error) {
  if (error instanceof Error) return error.message
  return String(error)
}
