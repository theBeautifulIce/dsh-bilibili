/**
 * 重启 DSH 之后的现场验收脚本（弹幕过滤词表管理页面）。
 *
 * 用法：
 *   node live-accept.mjs            # 自动找 DSH 的 Web GUI 端口再验收
 *   node live-accept.mjs 65155      # 指定端口
 *
 * 它只打本机回环地址，不碰 B 站账号；只在「读」和「写本机词表」之间操作，
 * 验收用的临时词会在结束时删掉。
 */
import http from 'node:http'
import { execFileSync } from 'node:child_process'

const PROCESS_NAME = 'DeepSeek Harness.exe'
const API_PATH = '/dsh-bilibili/api'

let failed = 0
function check(name, ok, detail = '') {
  if (ok) console.log('  ok   ' + name)
  else {
    failed += 1
    console.log('  FAIL ' + name + (detail === '' ? '' : ' — ' + detail))
  }
}

/** 找出 DSH 宿主进程在听的回环端口。 */
function findPorts() {
  let pids = new Set()
  try {
    const csv = execFileSync('tasklist', ['/FI', 'IMAGENAME eq ' + PROCESS_NAME, '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    for (const line of csv.split(/\r?\n/)) {
      const m = line.match(/"([^"]+)","(\d+)"/)
      if (m) pids.add(m[2])
    }
  } catch {
    return []
  }
  const ports = new Set()
  try {
    const netstat = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' })
    for (const line of netstat.split(/\r?\n/)) {
      const m = line.match(/^\s*TCP\s+(127\.0\.0\.1|\[::1\]):(\d+)\s+\S+\s+LISTENING\s+(\d+)/)
      if (m && pids.has(m[3])) ports.add(Number(m[2]))
    }
  } catch {
    return []
  }
  return [...ports]
}

async function probe(port, path) {
  try {
    const res = await fetch('http://127.0.0.1:' + port + path, { headers: { accept: 'application/json' } })
    const text = await res.text()
    return { status: res.status, text }
  } catch (error) {
    return { status: 0, text: String(error?.message ?? error) }
  }
}

const explicit = process.argv[2] ? Number(process.argv[2]) : null
const candidates = explicit ? [explicit] : findPorts()
console.log('候选端口：' + (candidates.length === 0 ? '（没找到）' : candidates.join(', ')))

let port = null
for (const p of candidates) {
  const res = await probe(p, API_PATH + '/words')
  if (res.status === 200) { port = p; break }
  if (res.status === 405) {
    console.log('端口 ' + p + ' 上跑的还是旧代码（GET ' + API_PATH + '/words -> 405）。')
    console.log('宿主侧模块（plugin/index.js、plugin/lib/api.js、plugin/lib/words.js）是启动时加载的，')
    console.log('需要重启 DSH 才能生效。')
    process.exit(2)
  }
}
if (port === null) {
  console.log('没找到带 ' + API_PATH + '/words 的 DSH 端口。先重启 DSH 再跑本脚本。')
  process.exit(2)
}
console.log('用端口 ' + port + ' 验收\n')

async function req(method, path, body = null, headers = {}) {
  const res = await fetch('http://127.0.0.1:' + port + path, {
    method,
    headers: { ...(body === null ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === null ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: res.status, text, json }
}

const g = await req('GET', API_PATH + '/words')
check('GET ' + API_PATH + '/words 200', g.status === 200, String(g.status))
check('返回 ok=true', g.json?.ok === true, g.text.slice(0, 120))
check('带两档生效词表', Array.isArray(g.json?.value?.hard) && Array.isArray(g.json?.value?.soft))
check('带我的词 / 已屏蔽', !!g.json?.value?.custom && !!g.json?.value?.removed)

const marker = '验收临时词'
const a = await req('POST', API_PATH + '/words', { action: 'add', tier: 'hard', word: marker })
check('POST add 200', a.status === 200, String(a.status))
const g2 = await req('GET', API_PATH + '/words')
check('加完词表里就有', (g2.json?.value?.custom?.hard ?? []).includes(marker), JSON.stringify(g2.json?.value?.custom))

const bad = await req('POST', API_PATH + '/words', { action: 'add', word: '' })
check('空词 400 bad_word', bad.status === 400 && bad.json?.error?.code === 'bad_word', bad.text.slice(0, 120))
const unknown = await req('POST', API_PATH + '/words', { action: 'nope' })
check('非法 action 400 bad_action', unknown.status === 400 && unknown.json?.error?.code === 'bad_action', bad.text.slice(0, 120))
const put = await req('PUT', API_PATH + '/words')
check('PUT 405', put.status === 405, String(put.status))
const cross = await req('GET', API_PATH + '/words', null, { 'sec-fetch-site': 'cross-site' })
check('跨站请求 403', cross.status === 403, String(cross.status))

// 非回环 Host 要用原生 http.request（fetch 不许改 Host 头）。
const evil = await new Promise((done) => {
  const rq = http.request({ host: '127.0.0.1', port, path: API_PATH + '/words', method: 'GET', headers: { host: 'evil.example.com' } }, (res) => {
    res.resume()
    res.on('end', () => done(res.statusCode))
  })
  rq.end()
})
check('非回环 Host 403', evil === 403, String(evil))

const cmd = await req('POST', API_PATH, { args: ['words', 'list'] })
check('POST ' + API_PATH + ' 跑 words list 200', cmd.status === 200, String(cmd.status))
check('words list 回的是词表', String(cmd.json?.value?.text ?? '').includes('硬噪音'))

const del = await req('POST', API_PATH + '/words', { action: 'remove', tier: 'hard', word: marker })
check('清理临时词 200', del.status === 200, String(del.status))
const after = await req('GET', API_PATH + '/words')
check('临时词已不在我的词里', !(after.json?.value?.custom?.hard ?? []).includes(marker), JSON.stringify(after.json?.value?.custom))

console.log(failed === 0 ? '\n全部通过（面板页签和 agent 工具要人眼在 DSH 里点一下）' : '\n失败 ' + failed + ' 条')
process.exit(failed === 0 ? 0 : 1)
