/**
 * 面板 ↔ 词表接口的契约测试：真起一个 HTTP 服务器挂上真的 plugin/lib/api.js 路由，
 * 再用 plugin/client.js 里自己的 callWords / mutateWords 去打它。
 *
 * 目的：确认面板那侧的 fetch 形状（GET 读、POST {action,tier,word,next} 改）
 * 跟接口那侧对得上，且 packWords 能吃下真返回。
 *
 * 跑法：node test/panel-api.test.mjs（不联网，只打本机回环）
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import vm from 'node:vm'

import { mountApi, panelAccess } from '../plugin/lib/api.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const SCRIPT = resolve(REPO, 'bili.mjs')

let failed = 0
function check(name, condition, detail = '') {
  if (condition) console.log('  ok   ' + name)
  else {
    failed += 1
    console.log('  FAIL ' + name + (detail === '' ? '' : ' — ' + detail))
  }
}

// ---------------------------------------------------------------- 假 webServer

let route = null
const fakeWebServer = {
  register(spec) {
    route = spec
    return () => { route = null }
  },
}
const stop = new AbortController()
const owner = { principal: { kind: 'owner' }, signal: stop.signal }
const request = { headers: { host: 'localhost' } }
const modern = { admit() {}, requestRejection() { throw Error('unexpected legacy admission') } }
check('新版接受已认证的本机用户', panelAccess(modern, request, owner) === undefined)
check('新版缺失身份不降级', panelAccess(modern, request) === 401)
check('新版拒绝非所有者', panelAccess(modern, request, { ...owner, principal: { kind: 'other' } }) === 403)
check('旧桌面双参数路由使用宿主认证结果', panelAccess({ ...modern, admit: () => ({ peer: owner }) }, request) === undefined)
check('拒绝时不改走旧鉴权', panelAccess({ ...modern, admit: () => ({ rejection: 403 }) }, request) === 403)
stop.abort()
check('身份已失效后拒绝操作', panelAccess(modern, request, owner) === 401)
check('未连接宿主的请求不会操作本地文件', panelAccess(undefined, request) === 401)
check('旧版保留拒绝结果', panelAccess({ requestRejection: () => 403 }, request) === 403)
mountApi(fakeWebServer, { connection: { requestRejection: () => undefined }, script: SCRIPT, timeoutMs: 20000, log: () => {} })

const server = http.createServer((req, res) => {
  if (route && String(req.url ?? '').startsWith(route.path)) {
    route.handler(req, res)
    return
  }
  res.writeHead(404)
  res.end('{}')
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const origin = 'http://127.0.0.1:' + server.address().port

// ---------------------------------------------------------------- 载入 client.js

function loadClient() {
  const code = readFileSync(resolve(REPO, 'plugin/client.js'), 'utf8')
  let factory = null
  const React = {
    createElement(type, props, ...children) {
      const p = { ...(props ?? {}) }
      if (children.length === 1) p.children = children[0]
      else if (children.length > 1) p.children = children
      return { type, props: p }
    },
    useState: () => [undefined, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
  }
  const sandbox = {
    window: {
      __ModuleLoader__: { load(spec) { factory = spec.factory } },
      location: { origin },
    },
    document: {
      baseURI: origin + '/',
      getElementById: () => null,
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
      head: { appendChild() {} },
    },
    globalThis: {},
    console,
    // vm 新上下文没有 URL / fetch 这些宿主提供的全局，要手动塞进去
    URL,
    fetch: (url, init) => fetch(url, init),
    setTimeout,
    clearTimeout,
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'plugin/client.js' })
  if (factory === null) throw new Error('client.js 没调用 __ModuleLoader__.load')
  return factory((name) => {
    if (name === 'react') return React
    throw new Error('测试里不该依赖别的模块：' + name)
  })
}

const client = loadClient()
const { callWords, mutateWords, packWords } = client.__internals

// ---------------------------------------------------------------- 真的打一遍

console.log('面板 callWords ↔ 接口 GET /words：')
{
  const value = await callWords()
  check('拿到词表', value !== undefined && value !== null)
  check('带生效词表 hard/soft', Array.isArray(value?.hard) && Array.isArray(value?.soft), JSON.stringify(Object.keys(value ?? {})))
  check('带我的词 custom', !!value?.custom && Array.isArray(value.custom.hard) && Array.isArray(value.custom.soft))
  check('带已屏蔽 removed', !!value?.removed && Array.isArray(value.removed.hard) && Array.isArray(value.removed.soft))
  check('内置词非空', (value?.hard?.length ?? 0) > 0, String(value?.hard?.length))

  const packed = packWords(value)
  check('packWords 吃下真返回', packed.hard.length === value.hard.length && packed.custom.hard.length === value.custom.hard.length)
  check('packWords 缺字段也不炸', packWords({}).hard.length === 0 && packWords(undefined).soft.length === 0)
}

console.log('面板 mutateWords ↔ 接口 POST /words：')
{
  const marker = '面板契约临时词'
  const added = await mutateWords({ action: 'add', tier: 'hard', word: marker })
  check('加词返回 ok', added !== undefined, JSON.stringify(added))
  check('加词返回 message', typeof added?.message === 'string' && added.message.includes(marker), added?.message)

  const after = await callWords()
  check('加完再读能看到', (after?.custom?.hard ?? []).includes(marker), JSON.stringify(after?.custom))

  const removed = await mutateWords({ action: 'remove', tier: 'hard', word: marker })
  check('删词返回 message', typeof removed?.message === 'string', removed?.message)
  const after2 = await callWords()
  check('删完再读就没了', !(after2?.custom?.hard ?? []).includes(marker), JSON.stringify(after2?.custom))

  // 出错时的形状：面板靠 payload.error.message 弹错
  let threw = ''
  try {
    await mutateWords({ action: 'add', word: '' })
  } catch (error) {
    threw = String(error?.message ?? error)
  }
  check('空词会抛错且带提示', threw.includes('不能为空'), threw)
}

{
  const url=origin+'/dsh-bilibili/api';const req=async(args)=>(await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({args})})).json();
  const rejected=await req(['subtitle','https://www.bilibili.com/video/BV19uW76YE7B/?p=2&t=54']);check('面板分P不会静默回到P1',rejected.error?.message.includes('分P'));
  const bad=await req(['search','any?unsafe']);check('搜索校验没有被放宽',bad.error?.code==='bad_arg');
  const stats=await (await fetch(url+'/transcripts')).json();check('缓存面板能读取统计',stats.ok&&Number.isSafeInteger(stats.value.entries));
}
server.close()
console.log(failed === 0 ? '\n全部通过' : '\n失败 ' + failed + ' 条')
process.exit(failed === 0 ? 0 : 1)
