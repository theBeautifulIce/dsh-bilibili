/**
 * 弹幕过滤词表自测：存储层（danmaku-words.mjs）+ 插件侧（plugin/lib/words.js）+ 接口（/dsh-bilibili/api/words）。
 * 不联网，不碰真的 data 目录（全部用临时目录）。
 * 跑法：node test/words.test.mjs
 */
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  addWord, defaultWords, normalizeList, normalizeWord, readWordsIn,
  removeWord, replaceWord, resetWordsIn, wordsFileIn, writeWordsIn,
} from '../danmaku-words.mjs'
import { readWords, updateWords, wordsDir } from '../plugin/lib/words.js'
import { mountApi, ALLOWED } from '../plugin/lib/api.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')

let failed = 0
function check(name, condition, detail = '') {
  if (condition) console.log('  ok   ' + name)
  else {
    failed += 1
    console.log('  FAIL ' + name + (detail === '' ? '' : ' — ' + detail))
  }
}

console.log('存储层：')
{
  const tmp = mkdtempSync(join(tmpdir(), 'dshbili-words-'))
  try {
    const file = wordsFileIn(tmp)
    check('词表文件在数据目录里', file.endsWith(join('data', 'danmaku-words.json')) || file === join(tmp, 'danmaku-words.json'), file)

    const fresh = readWordsIn(tmp)
    check('没有文件时用内置词表', fresh.builtIn === true, JSON.stringify(fresh.builtIn))
    check('内置硬噪音非空', fresh.hard.length > 0, String(fresh.hard.length))
    check('内置口头禅非空', fresh.soft.length > 0, String(fresh.soft.length))

    const saved = writeWordsIn(tmp, { custom: { hard: ['垃圾词'], soft: ['口头禅词'] }, removed: { hard: [], soft: [] } })
    check('写盘后 builtIn 为 false', saved.builtIn === false)
    check('文件真的落盘了', existsSync(wordsFileIn(tmp)))
    const back = readWordsIn(tmp)
    check('我的词进了硬噪音档', back.custom.hard.includes('垃圾词'), JSON.stringify(back.custom))
    check('我的词进了口头禅档', back.custom.soft.includes('口头禅词'), JSON.stringify(back.custom))
    check('读回不再是内置', back.builtIn === false)
    check('内置词没被覆盖', back.hard.length === defaultWords().hard.length + 1, String(back.hard.length))

    const added = addWord(back, 'hard', '新垃圾')
    check('加词生效', added.custom.hard.includes('新垃圾'), JSON.stringify(added.custom))
    const addedAgain = addWord(added, 'hard', '新垃圾')
    check('同词不重复加', addedAgain.custom.hard.filter((x) => x === '新垃圾').length === 1, JSON.stringify(addedAgain.custom.hard))
    const addedSoft = addWord(added, 'soft', '新垃圾')
    check('两档可以各有一份', addedSoft.custom.hard.includes('新垃圾') && addedSoft.custom.soft.includes('新垃圾'))

    const removed = removeWord(addedSoft, 'hard', '新垃圾')
    check('删词只删那一档', !removed.custom.hard.includes('新垃圾') && removed.custom.soft.includes('新垃圾'), JSON.stringify(removed.custom))

    // 内置词不能真删，只能屏蔽；再加回来就是取消屏蔽。
    const builtin = defaultWords().hard[0]
    const shielded = removeWord(back, 'hard', builtin)
    check('删内置词＝屏蔽', shielded.removed.hard.includes(builtin), JSON.stringify(shielded.removed))
    check('屏蔽后不生效了', !shielded.hard.includes(builtin), String(shielded.hard.includes(builtin)))
    const restored = addWord(shielded, 'hard', builtin)
    check('再加回来＝取消屏蔽', !restored.removed.hard.includes(builtin) && restored.hard.includes(builtin), JSON.stringify(restored.removed))

    const base = { custom: { hard: ['旧词'], soft: [] }, removed: { hard: [], soft: [] } }
    const replaced = replaceWord(base, '旧词', '新词', 'hard')
    check('改词=删旧加新', replaced.custom.hard.length === 1 && replaced.custom.hard[0] === '新词', JSON.stringify(replaced.custom.hard))
    const replacedSoft = replaceWord(base, '旧词', '新词', 'soft')
    check('改到 soft 档', replacedSoft.custom.soft.includes('新词'), JSON.stringify(replacedSoft.custom))
    check('改词只动那一档（soft 档的旧词不在 soft 里）', !replacedSoft.custom.soft.includes('旧词'), JSON.stringify(replacedSoft.custom.soft))

    const reset = resetWordsIn(tmp)
    check('恢复默认后 builtIn 为 true', reset.builtIn === true)
    check('恢复默认后词表回到内置', reset.hard.length === defaultWords().hard.length, String(reset.hard.length))
    check('恢复默认后自定义文件被挪走', !existsSync(wordsFileIn(tmp)))
    check('留了 .bak 备份', existsSync(wordsFileIn(tmp) + '.bak'))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

console.log('归一化：')
{
  check('去首尾空白', normalizeWord('  哈哈  ') === '哈哈')
  check('空串归零', normalizeWord('   ') === '')
  check('超长截断', normalizeWord('x'.repeat(500)).length === 200)
  const list = normalizeList(['a', 'A', '', '  ', 'b'])
  check('去空去重', list.length === 2 && list[0] === 'a' && list[1] === 'b', JSON.stringify(list))
  check('非数组当空', normalizeList(null).length === 0)
}

console.log('插件侧读写：')
{
  const tmp = mkdtempSync(join(tmpdir(), 'dshbili-words2-'))
  try {
    const script = join(tmp, 'bili.mjs')
    check('数据目录在脚本旁边', wordsDir(script) === join(tmp, 'data'), wordsDir(script))
    const read = readWords(script)
    check('读得到内置词表', read.hard.length > 0 && read.builtIn === true)

    const addResult = updateWords(script, { action: 'add', tier: 'hard', word: '测试垃圾词' })
    check('add 成功', addResult.ok === true, JSON.stringify(addResult))
    check('add 后带上了新词', addResult.value.hard.includes('测试垃圾词'), JSON.stringify(addResult.value.hard))
    check('add 有提示文案', String(addResult.value.message ?? '').includes('测试垃圾词'), String(addResult.value.message))

    const addSoft = updateWords(script, { action: 'add', tier: 'soft', word: '测试口头禅' })
    check('add 到 soft 档', addSoft.value.soft.includes('测试口头禅'), JSON.stringify(addSoft.value.soft))

    const badTier = updateWords(script, { action: 'add', tier: 'weird', word: '乱档词' })
    check('乱档位当 hard 处理', badTier.value.hard.includes('乱档词'), JSON.stringify(badTier.value.hard))

    const empty = updateWords(script, { action: 'add', word: '   ' })
    check('空词被拒', empty.ok === false && empty.error.code === 'bad_word', JSON.stringify(empty))

    const editResult = updateWords(script, { action: 'edit', tier: 'hard', word: '测试垃圾词', next: '测试垃圾词改' })
    check('edit 成功', editResult.ok === true && editResult.value.hard.includes('测试垃圾词改'), JSON.stringify(editResult.value.hard))
    check('edit 后旧词没了', !editResult.value.hard.includes('测试垃圾词'))

    const removeResult = updateWords(script, { action: 'remove', tier: 'hard', word: '测试垃圾词改' })
    check('remove 成功', removeResult.ok === true && !removeResult.value.hard.includes('测试垃圾词改'), JSON.stringify(removeResult.value.hard))
    check('remove 后从我的词里掉了', !removeResult.value.custom.hard.includes('测试垃圾词改'), JSON.stringify(removeResult.value.custom))

    // 面板上「删内置词」＝屏蔽，不是不见了。
    const builtin = defaultWords().hard[0]
    const shieldResult = updateWords(script, { action: 'remove', tier: 'hard', word: builtin })
    check('屏蔽内置词成功', shieldResult.ok === true && shieldResult.value.removed.hard.includes(builtin), JSON.stringify(shieldResult.value.removed))
    check('屏蔽后不生效了', !shieldResult.value.hard.includes(builtin), String(shieldResult.value.hard.includes(builtin)))
    const restoreResult = updateWords(script, { action: 'add', tier: 'hard', word: builtin })
    check('恢复内置词成功', restoreResult.ok === true && !restoreResult.value.removed.hard.includes(builtin) && restoreResult.value.hard.includes(builtin), JSON.stringify(restoreResult.value.removed))

    const unknown = updateWords(script, { action: 'nope' })
    check('不认识的操作被拒', unknown.ok === false && unknown.error.code === 'bad_action', JSON.stringify(unknown))

    const resetResult = updateWords(script, { action: 'reset' })
    check('reset 成功', resetResult.ok === true && resetResult.value.builtIn === true, JSON.stringify(resetResult.value))
    check('reset 后回到内置', resetResult.value.hard.length === defaultWords().hard.length, String(resetResult.value.hard.length))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

console.log('接口：')
{
  const tmp = mkdtempSync(join(tmpdir(), 'dshbili-words3-'))
  const script = join(tmp, 'bili.mjs')
  let registered = null
  const fakeServer = {
    register(spec) {
      registered = spec
      return () => {}
    },
  }

  /** 造一个假 req：带方法、url、headers，能喂 body。 */
  function fakeReq(method, url, headers = {}, body = null) {
    const listeners = {}
    return {
      method,
      url,
      headers: { host: '127.0.0.1:59612', ...headers },
      on(event, fn) {
        listeners[event] = fn
        if (event === 'end' && body !== null) {
          setTimeout(() => {
            if (body !== '') listeners.data?.(Buffer.from(body))
            listeners.end?.()
          }, 0)
        }
        return this
      },
      destroy() {},
    }
  }

  async function call(method, url, headers = {}, body = null) {
    return await new Promise((resolvePromise) => {
      const res = {
        status: 0,
        body: '',
        writeHead(status) { this.status = status },
        end(payload) { this.body = payload ?? ''; resolvePromise(this) },
      }
      registered.handler(fakeReq(method, url, headers, body), res)
    })
  }

  try {
    mountApi(fakeServer, { connection: { requestRejection: () => undefined }, script, timeoutMs: 5000, log: () => {} })
    check('注册到 prefix 路由', registered?.kind === 'prefix' && registered?.path === '/dsh-bilibili/api', JSON.stringify(registered?.path))
    check('白名单里有 words 命令', ALLOWED.has('words'), JSON.stringify([...ALLOWED]))
    check('白名单里仍有只读命令', ALLOWED.has('danmaku') && ALLOWED.has('subtitle') && ALLOWED.has('chapters'))

    const getReply = await call('GET', '/dsh-bilibili/api/words')
    check('GET 词表 200', getReply.status === 200, String(getReply.status))
    const getPayload = JSON.parse(getReply.body)
    check('GET 词表 ok', getPayload.ok === true, getReply.body.slice(0, 120))
    check('GET 词表带两档', Array.isArray(getPayload.value?.hard) && Array.isArray(getPayload.value?.soft), JSON.stringify(Object.keys(getPayload.value ?? {})))

    const postReply = await call('POST', '/dsh-bilibili/api/words', { 'content-type': 'application/json' }, JSON.stringify({ action: 'add', tier: 'hard', word: '接口测试词' }))
    check('POST 词表 200', postReply.status === 200, String(postReply.status))
    const postPayload = JSON.parse(postReply.body)
    check('POST 词表 ok', postPayload.ok === true, postReply.body.slice(0, 160))
    check('POST 词表加上了', postPayload.value?.hard?.includes('接口测试词'), JSON.stringify(postPayload.value?.hard))
    check('文件真的写了', existsSync(join(tmp, 'data', 'danmaku-words.json')))

    const badReply = await call('POST', '/dsh-bilibili/api/words', { 'content-type': 'application/json' }, JSON.stringify({ action: 'add', word: '' }))
    check('空词 POST 回 400', badReply.status === 400, String(badReply.status))
    check('空词 POST 带错误信息', JSON.parse(badReply.body)?.error?.code === 'bad_word', badReply.body.slice(0, 120))

    const forbidden = await call('GET', '/dsh-bilibili/api/words', { host: 'evil.example.com' })
    check('非回环来源 403', forbidden.status === 403, String(forbidden.status))

    const crossSite = await call('GET', '/dsh-bilibili/api/words', { 'sec-fetch-site': 'cross-site' })
    check('跨站请求 403', crossSite.status === 403, String(crossSite.status))

    const badMethod = await call('PUT', '/dsh-bilibili/api/words')
    check('不支持的方法 405', badMethod.status === 405, String(badMethod.status))

    const resetReply = await call('POST', '/dsh-bilibili/api/words', { 'content-type': 'application/json' }, JSON.stringify({ action: 'reset' }))
    check('POST reset 200', resetReply.status === 200, String(resetReply.status))
    check('reset 后回到内置', JSON.parse(resetReply.body)?.value?.builtIn === true)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

console.log('词表命令走 /api 通道：')
{
  let registered = null
  const fakeServer = {
    register(spec) {
      registered = spec
      return () => {}
    },
  }

  function fakeReq(method, url, headers = {}, body = null) {
    const listeners = {}
    return {
      method,
      url,
      headers: { host: '127.0.0.1:59612', ...headers },
      on(event, fn) {
        listeners[event] = fn
        if (event === 'end' && body !== null) {
          setTimeout(() => {
            if (body !== '') listeners.data?.(Buffer.from(body))
            listeners.end?.()
          }, 0)
        }
        return this
      },
      destroy() {},
    }
  }

  async function call(method, url, headers = {}, body = null) {
    return await new Promise((resolvePromise) => {
      const res = {
        status: 0,
        body: '',
        writeHead(status) { this.status = status },
        end(payload) { this.body = payload ?? ''; resolvePromise(this) },
      }
      registered.handler(fakeReq(method, url, headers, body), res)
    })
  }

  try {
    // 用真脚本，只跑只读的 words list（不写任何文件）。
    mountApi(fakeServer, { connection: { requestRejection: () => undefined }, script: join(REPO, 'bili.mjs'), timeoutMs: 20000, log: () => {} })
    const reply = await call('POST', '/dsh-bilibili/api', { 'content-type': 'application/json' }, JSON.stringify({ args: ['words', 'list'] }))
    check('words list 经 /api 通道 200', reply.status === 200, String(reply.status))
    const payload = JSON.parse(reply.body)
    check('words list 经 /api 通道回的是词表', String(payload?.value?.text ?? '').includes('硬噪音'), String(payload?.value?.text ?? '').slice(0, 120))
  } finally {
    /* 不删真 data 目录 */
  }
}

console.log(failed === 0 ? '\n全部通过' : '\n失败 ' + failed + ' 条')
process.exit(failed === 0 ? 0 : 1)
