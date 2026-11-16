/**
 * 「七七的足迹」——记录管家（agent）每一次只读调用都看了什么。
 *
 * 只写本机文件：<脚本同级>/data/activity.jsonl（data/ 已在 .gitignore，不入库）。
 * 不碰 B 站账号、不做任何写操作，只是把「我读过什么」落到本地，给主人一眼能看。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const MAX_BYTES = 4 * 1024 * 1024      // 超过就滚动一份旧的，不让它无限长
const MAX_ITEMS = 300                 // 单次最多记多少条摘要
const DEFAULT_LIMIT = 80

/** 工具 → 人话动作。 */
export const ACTIONS = {
  bili_search: '搜索',
  bili_video: '看详情',
  bili_comments: '读评论',
  bili_feed: '翻推荐',
  bili_dynamic: '看动态',
  bili_history: '查历史',
  bili_hot: '看热门',
  bili_rank: '看排行',
  bili_up: '看 UP 投稿',
  bili_article: '读专栏',
  bili_subtitle: '读字幕',
  bili_danmaku: '读弹幕',
  bili_danmaku_words: '管过滤词表',
  bili_me: '查账号',
}

/** 足迹文件：和 cookies.json 同目录，数据不出本机。 */
export function activityFile(scriptPath) {
  return join(dirname(scriptPath), 'data', 'activity.jsonl')
}

export function appendActivity(scriptPath, record) {
  const file = activityFile(scriptPath)
  try {
    mkdirSync(dirname(file), { recursive: true })
    if (existsSync(file) && statSync(file).size > MAX_BYTES) {
      renameSync(file, `${file}.1`)     // 留一份旧的，就够了
    }
    appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8')
  } catch {
    /* 记足迹失败不该拖垮工具调用 */
  }
}

/** 读最近的足迹，最近的排在最前面。 */
export function readActivity(scriptPath, limit = DEFAULT_LIMIT) {
  const file = activityFile(scriptPath)
  if (!existsSync(file)) return []
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const lines = raw.split('\n').filter((line) => line.trim() !== '')
  const out = []
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
    try {
      const item = JSON.parse(lines[i])
      if (item && typeof item === 'object') out.push(item)
    } catch {
      /* 坏行跳过，别让一行坏数据毁掉整份记录 */
    }
  }
  return out
}

/**
 * 把 bili.mjs 的纯文本输出压成「看了什么」。
 * 认得几种常见排版：编号列表（视频/专栏）、动态行、历史行、综合搜索行、UP 主行。
 */
export function summarize(tool, args = {}, text = '') {
  const lines = String(text ?? '').split('\n')
  const items = []
  const add = (id, name) => {
    if (items.length >= MAX_ITEMS) return
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim()
    if (clean !== '') items.push({ id: String(id ?? ''), title: clean })
  }

  for (const line of lines) {
    let m = /^\s*\d+\.\s+(BV[0-9A-Za-z]{10}|cv\d+)\s+.*\|\s*([^|]+)$/.exec(line)
    if (m !== null) { add(m[1], m[2]); continue }
    m = /^\s*-\s+[^|]*\|\s*(.*?)\s*\[(BV[0-9A-Za-z]{10})\]/.exec(line)
    if (m !== null) { add(m[2], m[1]); continue }
    m = /^\s*-\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+(.*?)\s*\[(BV[0-9A-Za-z]{10})\]/.exec(line)
    if (m !== null) { add(m[2], m[1]); continue }
    m = /^\s{2,}(.+?)\s+\[(BV[0-9A-Za-z]{10})\]\s*$/.exec(line)
    if (m !== null) { add(m[2], m[1]); continue }
    m = /^(\S.*?)\s+\[mid (\d+)\]/.exec(line.trim())
    if (m !== null) { add(`mid:${m[2]}`, m[1]) }
  }

  const first = lines.find((line) => line.trim() !== '' && !/^#/.test(line.trim())) ?? ''
  const totalMatch = /共\s*(\d+)\s*条/.exec(String(text ?? ''))
  // 弹幕那一行自带条数（过滤后剩多少），比「共 N 条」更准。
  const dmMatch = /弹幕条数:\s*(\d+)/.exec(String(text ?? ''))
  const total = dmMatch !== null
    ? Number(dmMatch[1])
    : (totalMatch !== null ? Number(totalMatch[1]) : items.length)

  let target = ''
  let title = ''
  switch (tool) {
    case 'bili_search':
      target = String(args?.query ?? '')
      break
    case 'bili_video':
    case 'bili_comments':
    case 'bili_subtitle':
    case 'bili_danmaku':
    case 'bili_chapters':
      target = String(args?.bvid ?? '')
      break
    case 'bili_article':
      target = String(args?.id ?? '')
      break
    case 'bili_up':
      target = String(args?.mid ?? '')
      break
    default:
      break
  }

  if (tool === 'bili_video' || tool === 'bili_article' || tool === 'bili_me') {
    title = first.trim()
  } else if (tool === 'bili_subtitle' || tool === 'bili_danmaku' || tool === 'bili_chapters') {
    // 新排版首行是「# 视频标题」，去掉 # 就是标题，不再猜「字幕轨」那一行。
    const head = lines.find((line) => line.trim() !== '')
    title = (head ?? '').trim().replace(/^#\s*/, '').slice(0, 120)
  } else if (tool === 'bili_comments') {
    title = target === '' ? '' : `${target} 的评论`
  }

  return { target, title, total, items }
}

/** 拼出一条足迹记录。 */
export function buildRecord(tool, args, text, ms, ok = true, note = '') {
  const info = summarize(tool, args, text)
  return {
    ts: new Date().toISOString(),
    tool,
    action: ACTIONS[tool] ?? tool,
    target: info.target,
    title: info.title,
    total: info.total,
    count: info.items.length,
    items: info.items.slice(0, 12),
    ms: Math.max(0, Math.round(ms)),
    ok,
    note: String(note ?? ''),
  }
}
