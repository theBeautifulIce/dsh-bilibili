import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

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

/** 造一个够用的 React 替身：createElement 返回 {type, props}，组件直接当函数调。 */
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
  }
  const sandbox = {
    window: { __ModuleLoader__: { load(spec) { factory = spec.factory } } },
    document: { baseURI: 'http://127.0.0.1:1/', getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} } },
    globalThis: {},
    console,
    fetch: async () => { throw new Error('测试里不该联网') },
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

const module = loadClient()
const internals = module.__internals
check('阅读页按来源和标题拆分结果', internals.readingSections?.('# 示例\nbvid BV1 | UP 作者 | 时长 1:30 | 来源 字幕轨\n[00:01] 正文')?.[0]?.source === '字幕轨')
check('续读保留原视频和秒数', JSON.stringify(internals.continuation('BV1','续读：source=asr start=60（估算）')) === JSON.stringify(['subtitle','BV1','--source','asr','--start','60']))
check('字幕续读按字符而非秒', internals.continuation('BV1','续读：source=subtitle offset=8000')[4] === '--offset')
check('末页没有续读', internals.continuation('BV1','[01:00] 完') === null)

console.log('面板结构：')
{
  check('导出 __internals', internals !== undefined)
  check('有 WordsView', typeof internals?.WordsView === 'function')
  check('有 callWords', typeof internals?.callWords === 'function')
  check('有 mutateWords', typeof internals?.mutateWords === 'function')
}

/** 在渲染树里找出所有 button 元素。 */
function buttons(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const one of node) buttons(one, out); return out }
  if (typeof node !== 'object') return out
  if (node.type === 'button') out.push(node)
  const kids = node.props?.children
  if (kids !== undefined) buttons(kids, out)
  return out
}

/** 找出所有输入框。 */
function inputs(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const one of node) inputs(one, out); return out }
  if (typeof node !== 'object') return out
  if (node.type === 'input') out.push(node)
  const kids = node.props?.children
  if (kids !== undefined) inputs(kids, out)
  return out
}

/** 把树里所有文本节点拼起来。 */
function texts(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { for (const one of node) texts(one, out); return out }
  if (typeof node !== 'object') return out
  const kids = node.props?.children
  if (kids !== undefined) texts(kids, out)
  return out
}

const baseState = {
  words: {
    hard: ['已缓存', '我的硬词'],
    soft: ['好家伙'],
    custom: { hard: ['我的硬词'], soft: ['我的口头禅'] },
    removed: { hard: ['草'], soft: ['泪目'] },
    builtIn: false,
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  loading: false,
  error: '',
  msg: '',
  tier: 'hard',
  newHard: '',
  newSoft: '',
  editOld: '',
  editNew: '',
}

console.log('过滤词表页签：')
{
  const calls = []
  const state = { ...baseState }
  const tree = internals.WordsView({
    state,
    onChange: (patch) => calls.push(['change', patch]),
    onAction: (action, tier, word) => calls.push(['action', action, tier, word]),
  })
  const all = texts(tree).join('|')
  check('渲染出「我加的硬噪音词」段', all.includes('我加的硬噪音词'), all.slice(0, 120))
  check('渲染出我的词', all.includes('我的硬词'), all.slice(0, 120))
  check('渲染出我的口头禅', all.includes('我的口头禅'))
  check('渲染出内置词段', all.includes('内置词'))
  check('渲染出已屏蔽段', all.includes('已屏蔽'))
  check('渲染出已屏蔽的硬噪音', all.includes('草'), all.slice(0, 200))

  const bs = buttons(tree)
  check('有「加上」按钮', bs.some((b) => b.props.children === '加上'), JSON.stringify(bs.map((b) => b.props.children).slice(0, 12)))
  check('有「改」「删」按钮', bs.some((b) => b.props.children === '改') && bs.some((b) => b.props.children === '删'))
  check('有「刷新」「恢复默认」按钮', bs.some((b) => b.props.children === '刷新') && bs.some((b) => b.props.children === '恢复默认'))

  // 点「加上」（硬档输入框）
  const addBtn = bs.find((b) => b.props.children === '加上')
  const boxes = inputs(tree)
  check('有两个输入框（硬词/口头禅各一）', boxes.length >= 2, String(boxes.length))
  addBtn.props.onClick()
  check('点「加上」触发 add 动作', calls.some((c) => c[0] === 'action' && c[1] === 'add'), JSON.stringify(calls))

  // 点「删」（我的词那一行）
  const delBtn = bs.find((b) => b.props.children === '删')
  delBtn.props.onClick()
  const delCall = calls.find((c) => c[0] === 'action' && c[1] === 'remove')
  check('点「删」触发 remove 动作', delCall !== undefined, JSON.stringify(calls))
  check('删的是我的硬词', delCall?.[3] === '我的硬词', JSON.stringify(delCall))
  check('删的时候带着档位', delCall?.[2] === 'hard', JSON.stringify(delCall))

  // 内置词的 ×（屏蔽）
  const shieldBtn = bs.find((b) => b.props.children === '×')
  check('内置词有屏蔽按钮', shieldBtn !== undefined)
  shieldBtn?.props.onClick()
  const shieldCall = calls.find((c) => c[0] === 'action' && c[1] === 'remove' && c[3] !== '我的硬词')
  check('点 × 触发屏蔽内置词', shieldCall !== undefined, JSON.stringify(calls))

  // 已屏蔽的 ↺（恢复）
  const restoreBtn = bs.find((b) => b.props.children === '↺')
  check('已屏蔽的词有恢复按钮', restoreBtn !== undefined)
  restoreBtn?.props.onClick()
  const restoreCall = calls.find((c) => c[0] === 'action' && c[1] === 'restore')
  check('点 ↺ 触发 restore 动作', restoreCall !== undefined, JSON.stringify(calls))
  check('恢复带着对的档位', restoreCall?.[2] === 'hard' || restoreCall?.[2] === 'soft', JSON.stringify(restoreCall))
}

console.log(failed === 0 ? '\n全部通过' : '\n失败 ' + failed + ' 条')
process.exit(failed === 0 ? 0 : 1)