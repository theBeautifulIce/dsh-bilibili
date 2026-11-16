/**
 * 弹幕过滤词表：主人自己增删改的那一份。
 *
 * 存在 <数据目录>/danmaku-words.json（data/ 已在 .gitignore，不入库）。
 * 面板、CLI、agent 工具三处共用这一份，改一处三处都生效。
 *
 * 词表分三块：
 *   内置词（danmaku-filter.mjs 里那两份）：默认就丢/严格档才丢，只能「屏蔽」不能删。
 *   我的词（custom）：主人自己加的，按「包含」匹配（内置词是精确匹配）。
 *   已屏蔽（removed）：被主人屏蔽掉的内置词，不再丢。
 *
 * 文件格式 v2：{ version:2, updatedAt, custom:{hard,soft}, removed:{hard,soft} }
 * 旧格式 v1（{hard,soft} 就是生效列表）读进来会自动折算成 custom/removed。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { HARD_PHRASES, SOFT_PHRASES } from './danmaku-filter.mjs'

export const WORDS_FILE = 'danmaku-words.json'
/** 两个档位：hard = 任何过滤档都丢；soft = 只有严格档才丢。 */
export const TIERS = ['hard', 'soft']
export const MAX_WORD_LEN = 200
export const MAX_LIST = 2000
const FILE_VERSION = 2

/** 词表文件路径：和 cookies.json、activity.jsonl 同一个 data 目录。 */
export function wordsFileIn(dataDir) {
  return join(dataDir, WORDS_FILE)
}

/** 兼容旧调用：给脚本路径，算出它旁边的 data 目录。 */
export function wordsFile(scriptPath) {
  return wordsFileIn(join(dirname(scriptPath), 'data'))
}

/** 内置词表（原文照抄一份，改它等于改内置规则）。 */
export function defaultWords() {
  return {
    hard: [...HARD_PHRASES],
    soft: [...SOFT_PHRASES],
    custom: { hard: [], soft: [] },
    removed: { hard: [], soft: [] },
  }
}

function lower(value) {
  return String(value ?? '').toLowerCase()
}

/** 单个词：去首尾空白，超长截断。 */
export function normalizeWord(value) {
  const s = String(value ?? '').trim()
  if (s === '') return ''
  return s.length > MAX_WORD_LEN ? s.slice(0, MAX_WORD_LEN) : s
}

/** 整份词表：去空、去重（忽略大小写）、限量。 */
export function normalizeList(list) {
  const out = []
  const seen = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    const s = normalizeWord(item)
    if (s === '') continue
    const key = lower(s)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
    if (out.length >= MAX_LIST) break
  }
  return out
}

/**
 * 由 custom / removed 算出当前真正生效的两份词表。
 * 生效 = （内置 − 已屏蔽） + 我的词
 */
function effectiveOf(custom, removed) {
  const def = defaultWords()
  const out = { hard: [], soft: [] }
  for (const tier of TIERS) {
    const gone = new Set((removed?.[tier] ?? []).map(lower))
    const list = []
    for (const word of def[tier]) {
      if (!gone.has(lower(word))) list.push(word)
    }
    for (const word of custom?.[tier] ?? []) {
      if (!list.some((x) => lower(x) === lower(word))) list.push(word)
    }
    out[tier] = list
  }
  return out
}

/** 把 custom/removed 打包成一份完整状态（带生效词表）。 */
function makeState(custom, removed) {
  const eff = effectiveOf(custom, removed)
  return {
    hard: eff.hard,
    soft: eff.soft,
    custom: { hard: [...(custom?.hard ?? [])], soft: [...(custom?.soft ?? [])] },
    removed: { hard: [...(removed?.hard ?? [])], soft: [...(removed?.soft ?? [])] },
  }
}

function emptyState() {
  return makeState({ hard: [], soft: [] }, { hard: [], soft: [] })
}

/**
 * 读当前生效的词表。
 * @returns {{hard:string[], soft:string[], custom:{hard:string[],soft:string[]}, removed:{hard:string[],soft:string[]}, builtIn:boolean, updatedAt:string, error?:string}}
 */
export function readWordsIn(dataDir) {
  const file = wordsFileIn(dataDir)
  if (!existsSync(file)) return { ...emptyState(), builtIn: true, updatedAt: '' }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    if (raw && Number(raw.version) >= 2 && raw.custom) {
      const custom = { hard: normalizeList(raw.custom.hard), soft: normalizeList(raw.custom.soft) }
      const removed = { hard: normalizeList(raw.removed?.hard), soft: normalizeList(raw.removed?.soft) }
      return { ...makeState(custom, removed), builtIn: false, updatedAt: String(raw.updatedAt ?? '') }
    }
    // 旧格式：hard/soft 直接就是生效列表，折算成 custom/removed（生效结果不变）。
    const want = { hard: normalizeList(raw?.hard), soft: normalizeList(raw?.soft) }
    const def = defaultWords()
    const custom = { hard: [], soft: [] }
    const removed = { hard: [], soft: [] }
    for (const tier of TIERS) {
      const base = new Set(def[tier].map(lower))
      for (const word of want[tier]) {
        if (!base.has(lower(word))) custom[tier].push(word)
      }
      for (const word of def[tier]) {
        if (!want[tier].some((x) => lower(x) === lower(word))) removed[tier].push(word)
      }
    }
    return { ...makeState(custom, removed), builtIn: false, updatedAt: String(raw?.updatedAt ?? '') }
  } catch {
    return { ...emptyState(), builtIn: true, updatedAt: '', error: '词表文件读不出来，先用内置的' }
  }
}

/** 兼容旧调用：给脚本路径。 */
export function readWords(scriptPath) {
  return readWordsIn(join(dirname(scriptPath), 'data'))
}

/** 写词表（先写临时文件再改名，避免写一半断电）。 */
export function writeWordsIn(dataDir, state) {
  const payload = {
    version: FILE_VERSION,
    updatedAt: new Date().toISOString(),
    custom: { hard: normalizeList(state?.custom?.hard), soft: normalizeList(state?.custom?.soft) },
    removed: { hard: normalizeList(state?.removed?.hard), soft: normalizeList(state?.removed?.soft) },
  }
  mkdirSync(dataDir, { recursive: true })
  const file = wordsFileIn(dataDir)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8')
  renameSync(tmp, file)
  return { ...makeState(payload.custom, payload.removed), builtIn: false, updatedAt: payload.updatedAt }
}

/** 兼容旧调用：给脚本路径。 */
export function writeWords(scriptPath, state) {
  return writeWordsIn(join(dirname(scriptPath), 'data'), state)
}

/** 恢复内置默认：把自定义文件挪走（留一份 .bak），下次读就是默认的。 */
export function resetWordsIn(dataDir) {
  const file = wordsFileIn(dataDir)
  if (existsSync(file)) {
    try {
      renameSync(file, `${file}.bak`)
    } catch {
      /* 挪不动就算了 */
    }
  }
  return { ...emptyState(), builtIn: true, updatedAt: '' }
}

/**
 * 加一个词。
 * - 词在「我的词」里：去重，不再加一遍。
 * - 词是内置词：等于取消屏蔽，重新开始丢。
 */
export function addWord(state, tier, word) {
  const key = tier === 'soft' ? 'soft' : 'hard'
  const text = normalizeWord(word)
  if (text === '') return state
  const custom = { hard: [...(state?.custom?.hard ?? [])], soft: [...(state?.custom?.soft ?? [])] }
  const removed = { hard: [...(state?.removed?.hard ?? [])], soft: [...(state?.removed?.soft ?? [])] }
  const isBuiltIn = new Set(defaultWords()[key].map(lower)).has(lower(text))
  removed[key] = removed[key].filter((x) => lower(x) !== lower(text))
  if (isBuiltIn) {
    custom[key] = custom[key].filter((x) => lower(x) !== lower(text))
  } else if (!custom[key].some((x) => lower(x) === lower(text))) {
    custom[key].push(text)
  }
  return makeState(custom, removed)
}

/**
 * 删一个词。
 * - 词是内置词：记进「已屏蔽」，以后不再丢它。
 * - 词是我的词：直接从「我的词」里去掉。
 */
export function removeWord(state, tier, word) {
  const key = tier === 'soft' ? 'soft' : 'hard'
  const text = normalizeWord(word)
  if (text === '') return state
  const custom = { hard: [...(state?.custom?.hard ?? [])], soft: [...(state?.custom?.soft ?? [])] }
  const removed = { hard: [...(state?.removed?.hard ?? [])], soft: [...(state?.removed?.soft ?? [])] }
  const isBuiltIn = new Set(defaultWords()[key].map(lower)).has(lower(text))
  custom[key] = custom[key].filter((x) => lower(x) !== lower(text))
  if (isBuiltIn && !removed[key].some((x) => lower(x) === lower(text))) {
    removed[key].push(text)
  }
  return makeState(custom, removed)
}

/** 改一个词：先删再加（等于换个说法）。 */
export function replaceWord(state, oldWord, newWord, tier) {
  const key = tier === 'soft' ? 'soft' : 'hard'
  const text = normalizeWord(newWord)
  if (text === '') return removeWord(state, key, oldWord)
  return addWord(removeWord(state, key, oldWord), key, text)
}
