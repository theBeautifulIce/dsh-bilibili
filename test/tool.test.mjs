/**
 * 端到端自测：用假 ctx 把插件挂起来，真跑一次工具，看足迹有没有落到本机日志里。
 * 跑法：node test/tool.test.mjs
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply } from '../plugin/index.js'
import { readActivity, activityFile } from '../plugin/lib/activity.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const SCRIPT = join(REPO, 'bili.mjs')

let failed = 0
function check(name, condition, detail = '') {
  if (condition) console.log(`  ok   ${name}`)
  else {
    failed += 1
    console.log(`  FAIL ${name}${detail === '' ? '' : ` — ${detail}`}`)
  }
}

const tools = new Map()
const logs = []
const ctx = {
  logger: () => ({
    info: (text) => logs.push(`info ${text}`),
    warn: (text) => logs.push(`warn ${text}`),
    error: (text) => logs.push(`error ${text}`),
  }),
  tools: {
    register(wrapped) {
      tools.set(wrapped.name, wrapped)
      return () => {}
    },
  },
  get() {
    throw new Error('no webServer in test')
  },
  effect(fn) {
    fn(() => {})
  },
}

await apply(ctx, { scriptPath: SCRIPT })

check('注册了 16 个只读工具', tools.size === 16, String(tools.size))
check('分析入口拒绝未指定的视频', Boolean((await tools.get('bili_analyze').execute({})).error))
check('有 bili_search', tools.has('bili_search'))
check('有 bili_danmaku', tools.has('bili_danmaku'))
check('有 bili_danmaku_words', tools.has('bili_danmaku_words'))

const before = existsSync(activityFile(SCRIPT)) ? readActivity(SCRIPT, 500).length : 0
const result = await tools.get('bili_search').execute({ query: '影之刃零', n: 3 })
const text = String(result?.text ?? '')
check('工具返回了内容', text.includes('BV'), text.slice(0, 80))

const after = readActivity(SCRIPT, 500)
check('足迹多了一条', after.length === before + 1, `${before} -> ${after.length}`)
const last = after[after.length - 1]
check('记录的工具是 bili_search', last?.tool === 'bili_search', last?.tool)
check('记录了动作', last?.action === '搜索', last?.action)
check('记录了关键词', last?.target === '影之刃零', last?.target)
check('记录了条目', (last?.items?.length ?? 0) >= 1, JSON.stringify(last?.items))
check('记录了耗时', typeof last?.ms === 'number' && last.ms >= 0, String(last?.ms))
check('日志文件在本机 data 目录', activityFile(SCRIPT).endsWith('data\\activity.jsonl'), activityFile(SCRIPT))

// 词表工具：查一下词表（只读），再确认它确实会留下足迹。
const wordsResult = await tools.get('bili_danmaku_words').execute({ action: 'list' })
const wordsText = String(wordsResult?.text ?? '')
check('词表工具返回了词表', wordsText.includes('硬噪音'), wordsText.slice(0, 80))
const afterWords = readActivity(SCRIPT, 500)
check('词表工具也记了足迹', afterWords.length === after.length + 1, `${after.length} -> ${afterWords.length}`)
check('词表足迹动作是「管过滤词表」', afterWords[0]?.action === '管过滤词表', afterWords[0]?.action)

console.log('最后一条足迹：')
console.log(JSON.stringify(last, null, 2))

console.log(failed === 0 ? '\n全部通过' : `\n失败 ${failed} 条`)
process.exit(failed === 0 ? 0 : 1)
