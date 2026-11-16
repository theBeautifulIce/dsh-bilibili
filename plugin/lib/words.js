/**
 * 弹幕过滤词表的读写接口（面板用）。
 *
 * 只碰本机 <脚本同级>/data/danmaku-words.json，不碰 B 站账号，不碰别的文件。
 * GET  读当前词表；POST 改（add / remove / edit / reset）。
 *
 * 词表有三块：
 *   内置词（内置词表 hard/soft）：默认就丢 / 严格档才丢，只能屏蔽不能真删。
 *   我的词（custom.hard/custom.soft）：主人自己加的，按「包含」匹配。
 *   已屏蔽（removed.hard/removed.soft）：被屏蔽掉的内置词。
 */
import { dirname, join } from 'node:path'
import { readWordsIn, writeWordsIn, resetWordsIn, addWord, removeWord, replaceWord, defaultWords } from '../../danmaku-words.mjs'

/** 词表文件所在的数据目录（和 cookies.json、activity.jsonl 同一个）。 */
export function wordsDir(scriptPath) {
  return join(dirname(scriptPath), 'data')
}

/** 读当前词表。 */
export function readWords(scriptPath) {
  return readWordsIn(wordsDir(scriptPath))
}

function pack(value, message) {
  return {
    ok: true,
    value: {
      hard: value.hard ?? [],
      soft: value.soft ?? [],
      custom: value.custom ?? { hard: [], soft: [] },
      removed: value.removed ?? { hard: [], soft: [] },
      builtIn: value.builtIn === true,
      updatedAt: String(value.updatedAt ?? ''),
      message,
    },
  }
}

/**
 * 改词表。
 * @param {string} scriptPath
 * @param {{action?:string, tier?:string, word?:string, next?:string}} body
 * @returns {{ok:true, value:object} | {ok:false, error:{code:string,message:string}}}
 */
export function updateWords(scriptPath, body) {
  const action = String(body?.action ?? '')
  const tier = String(body?.tier ?? 'hard') === 'soft' ? 'soft' : 'hard'
  const word = String(body?.word ?? '').trim()
  const next = String(body?.next ?? '').trim()
  const dir = wordsDir(scriptPath)
  const current = readWordsIn(dir)

  if (action === 'reset') {
    const saved = resetWordsIn(dir)
    return pack(saved, '已恢复内置默认词表')
  }

  if (action === 'add') {
    if (word === '') return { ok: false, error: { code: 'bad_word', message: '词不能为空' } }
    const key = word.toLowerCase()
    const builtIn = defaultWords()[tier].some((x) => x.toLowerCase() === key)
    const wasShielded = current.removed[tier].some((x) => x.toLowerCase() === key)
    const wasMine = current.custom[tier].some((x) => x.toLowerCase() === key)
    const saved = writeWordsIn(dir, addWord(current, tier, word))
    if (wasShielded) return pack(saved, '已恢复（这个词又开始被过滤了）：' + word)
    if (builtIn) return pack(saved, '这是内置词，本来就会被过滤：' + word)
    if (wasMine) return pack(saved, '已经在我的词里了：' + word)
    return pack(saved, '已加入（' + tier + '，按包含匹配）：' + word)
  }

  if (action === 'remove') {
    if (word === '') return { ok: false, error: { code: 'bad_word', message: '词不能为空' } }
    const key = word.toLowerCase()
    const builtIn = defaultWords()[tier].some((x) => x.toLowerCase() === key)
    const wasMine = current.custom[tier].some((x) => x.toLowerCase() === key)
    const saved = writeWordsIn(dir, removeWord(current, tier, word))
    if (builtIn) return pack(saved, '已屏蔽（这个词以后不再被过滤）：' + word)
    if (wasMine) return pack(saved, '已删除：' + word)
    return pack(saved, '本来就没有这个词：' + word)
  }

  if (action === 'edit') {
    if (word === '' || next === '') return { ok: false, error: { code: 'bad_word', message: '旧词和新词都不能为空' } }
    const key = word.toLowerCase()
    const wasBuiltIn = defaultWords()[tier].some((x) => x.toLowerCase() === key)
    const saved = writeWordsIn(dir, replaceWord(current, word, next, tier))
    if (wasBuiltIn) return pack(saved, '已改：' + word + ' -> ' + next + '（内置词被换成你的词，旧的内置词已屏蔽）')
    return pack(saved, '已改：' + word + ' -> ' + next)
  }

  return { ok: false, error: { code: 'bad_action', message: '不认识的操作：' + action } }
}
