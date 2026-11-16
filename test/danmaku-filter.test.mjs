/**
 * danmaku-filter 自测：弹幕去噪规则。不联网。
 * 跑法：node test/danmaku-filter.test.mjs
 */
import { classify, filterDanmaku, NOISE_LEVELS } from '../danmaku-filter.mjs'

let failed = 0
function check(name, condition, detail = '') {
  if (condition) console.log('  ok   ' + name)
  else {
    failed += 1
    console.log('  FAIL ' + name + (detail === '' ? '' : ' — ' + detail))
  }
}

/** 把一批文本包成弹幕行。 */
const rows = (...texts) => texts.map((content, i) => ({ from: i, to: i, content }))

console.log('classify 判定：')
check('空串是噪音', classify('').tag === 'empty', JSON.stringify(classify('')))
check('纯标点是噪音', classify('？？？？').tag === 'symbol', JSON.stringify(classify('？？？？')))
check('纯笑声是噪音', classify('哈哈哈').tag === 'laugh', JSON.stringify(classify('哈哈哈')))
check('纯数字是噪音', classify('666').tag === 'digits', JSON.stringify(classify('666')))
check('纯字母是噪音', classify('nb').tag === 'ascii', JSON.stringify(classify('nb')))
check('纯表情是噪音', classify('[笑哭]').tag === 'emoticon', JSON.stringify(classify('[笑哭]')))
check('白名单短语是噪音', classify('前排').tag === 'phrase', JSON.stringify(classify('前排')))
check('正常句子不是噪音', classify('这个视频讲的是新加坡公务员加薪') === null, JSON.stringify(classify('这个视频讲的是新加坡公务员加薪')))
check('带正文的笑声不被误伤', classify('这不是常规操作吗？哈哈哈哈哈哈') === null, JSON.stringify(classify('这不是常规操作吗？哈哈哈哈哈哈')))

console.log('filterDanmaku 各级别：')
{
  const lines = rows(
    '哈哈', '哈哈哈哈', '？', '666', '文明', '难说', '前排', '打卡', 'nb',
    '这视频讲的是新加坡公务员加薪政策', '新加坡的制度挺有意思的',
  )
  const off = filterDanmaku(lines, { level: 'off' })
  check('off 一条不丢', off.kept.length === lines.length, String(off.kept.length))
  check('off dropped 为 0', off.dropped === 0, String(off.dropped))

  const auto = filterDanmaku(lines, { level: 'auto' })
  check('auto 过滤掉噪音', auto.kept.length < lines.length, String(auto.kept.length))
  check('auto 留下有信息的弹幕', auto.kept.some((l) => l.content.includes('新加坡')), JSON.stringify(auto.kept.map((l) => l.content)))
  check('auto 丢掉了哈哈', !auto.kept.some((l) => l.content === '哈哈'), JSON.stringify(auto.kept.map((l) => l.content)))
  check('auto 统计了总数', auto.total === lines.length, String(auto.total))
  check('dropped 与 kept 对得上', auto.dropped === lines.length - auto.kept.length, String(auto.dropped))

  const strict = filterDanmaku(lines, { level: 'strict' })
  check('strict 比 auto 更狠', strict.kept.length <= auto.kept.length, strict.kept.length + ' vs ' + auto.kept.length)
}

console.log('重复折叠：')
{
  // 注意：纯笑声会先被 laugh 规则干掉，所以这里用一条有信息的重复句测 dup。
  const lines = rows('这个视频讲得很好', '这个视频讲得很好', '这个视频讲得很好', '另一条有价值的观点')
  const r = filterDanmaku(lines, { level: 'auto' })
  check('重复的只留一条', r.kept.filter((l) => l.content === '这个视频讲得很好').length === 1, JSON.stringify(r.kept.map((l) => l.content)))
  check('重复计入 dup 统计', (r.stats.dup || 0) >= 1, JSON.stringify(r.stats))
  check('不重复的都留下', r.kept.some((l) => l.content === '另一条有价值的观点'), JSON.stringify(r.kept.map((l) => l.content)))
}

console.log('笑声类先按 laugh 归类：')
{
  const lines = rows('哈哈哈', '哈哈哈哈', '哈哈哈')
  const r = filterDanmaku(lines, { level: 'auto' })
  check('全是笑声时一条不留', r.kept.length === 0, JSON.stringify(r.kept.map((l) => l.content)))
  check('计入 laugh 统计', (r.stats.laugh || 0) === 3, JSON.stringify(r.stats))
}

console.log('白名单与档位：')
{
  check('NOISE_LEVELS 包含三档', NOISE_LEVELS.join(',') === 'off,auto,strict', NOISE_LEVELS.join(','))
  const soft = filterDanmaku(rows('好家伙', '离谱', '有价值的观点'), { level: 'auto' })
  check('auto 保留口头禅', soft.kept.some((l) => l.content === '好家伙'), JSON.stringify(soft.kept.map((l) => l.content)))
  const strict = filterDanmaku(rows('好家伙', '离谱', '有价值的观点'), { level: 'strict' })
  check('strict 丢掉口头禅', !strict.kept.some((l) => l.content === '好家伙'), JSON.stringify(strict.kept.map((l) => l.content)))
}

console.log('边界：')
{
  const r = filterDanmaku([], { level: 'auto' })
  check('空数组不炸', r.kept.length === 0 && r.total === 0, JSON.stringify(r))
  const bad = filterDanmaku(null, { level: 'auto' })
  check('null 输入不炸', bad.kept.length === 0, JSON.stringify(bad))
  const junk = filterDanmaku([{ content: undefined }, {}], { level: 'auto' })
  check('缺 content 的行被当噪音丢掉', junk.kept.length === 0, JSON.stringify(junk.kept))
}

console.log(failed === 0 ? '\n全部通过' : '\n失败 ' + failed + ' 条')
process.exit(failed === 0 ? 0 : 1)
