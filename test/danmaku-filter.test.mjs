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

console.log('规则 A/B/C（暂停时定下的三条）：')
{
  // A 笑声变体：剥掉数字/表情/填充字后仍是笑声
  check('A 笑声变体（带和字）', classify('和哈哈哈哈').tag === 'laugh2', JSON.stringify(classify('和哈哈哈哈')))
  check('A 笑声变体（带数字）', classify('6666哈哈哈哈哈').tag === 'laugh2', JSON.stringify(classify('6666哈哈哈哈哈')))
  check('A 带正文的笑声不误伤', classify('这不是常规操作吗？哈哈哈哈哈哈') === null, JSON.stringify(classify('这不是常规操作吗？哈哈哈哈哈哈')))

  // B 单字符刷屏
  check('B 字符刷屏（喂）', classify('喂喂喂喂喂').tag === 'repeatChar', JSON.stringify(classify('喂喂喂喂喂')))
  check('B 字符刷屏（诶）', classify('诶诶诶诶诶').tag === 'repeatChar', JSON.stringify(classify('诶诶诶诶诶')))
  check('B 三个重复不算刷屏', classify('喂喂喂')?.tag !== 'repeatChar', JSON.stringify(classify('喂喂喂')))
  check('B 正常重复词不误伤', classify('看看看这里') === null, JSON.stringify(classify('看看看这里')))

  // C 复合刷屏标记
  check('C 打卡观看', classify('打卡观看').tag === 'spam', JSON.stringify(classify('打卡观看')))
  check('C 已打卡', classify('已打卡').tag === 'spam', JSON.stringify(classify('已打卡')))
  check('C 打卡day', classify('打卡day').tag === 'spam', JSON.stringify(classify('打卡day')))
  check('C 点赞收藏投币', classify('点赞收藏投币').tag === 'spam', JSON.stringify(classify('点赞收藏投币')))
  check('C 缓存警告', classify('缓存警告').tag === 'spam', JSON.stringify(classify('缓存警告')))
  check('C 慕名而来也是噪音（内置硬词先命中）', classify('慕名而来') !== null, JSON.stringify(classify('慕名而来')))
  check('C 前排出售也是噪音（内置硬词先命中）', classify('前排出售') !== null, JSON.stringify(classify('前排出售')))
  check('C 短词「打卡」不误伤', classify('他每天打卡健身') === null, JSON.stringify(classify('他每天打卡健身')))
}

console.log('自定义词表：')
{
  const lines = rows('垃圾弹幕内容', '正常内容在这里')
  const custom = filterDanmaku(lines, { level: 'auto', words: { hard: ['垃圾弹幕内容'], soft: [] } })
  check('自定义词表能挡掉新词', !custom.kept.some((l) => l.content === '垃圾弹幕内容'), JSON.stringify(custom.kept.map((l) => l.content)))
  check('自定义词表不影响别的', custom.kept.some((l) => l.content === '正常内容在这里'))
  const softCustom = filterDanmaku(lines, { level: 'auto', words: { hard: [], soft: ['垃圾弹幕内容'] } })
  check('口头禅档 auto 不丢', softCustom.kept.length === 2, String(softCustom.kept.length))
  const softStrict = filterDanmaku(lines, { level: 'strict', words: { hard: [], soft: ['垃圾弹幕内容'] } })
  check('口头禅档 strict 才丢', softStrict.kept.length === 1, String(softStrict.kept.length))
}

console.log('自定义词（我的词，按包含匹配）：')
{
  const words = { hard: [], soft: [], custom: { hard: ['忠诚'], soft: ['离谱'] } }
  check('我的硬词能挡住带后缀的弹幕', classify('忠诚！', words).tag === 'custom', JSON.stringify(classify('忠诚！', words)))
  check('我的硬词能挡住带前缀的弹幕', classify('忠诚啊', words).tag === 'custom', JSON.stringify(classify('忠诚啊', words)))
  check('不含我的词就不命中', classify('今天天气不错', words) === null, JSON.stringify(classify('今天天气不错', words)))
  check('我的口头禅命中 reaction', classify('太离谱了', words).tag === 'customReaction', JSON.stringify(classify('太离谱了', words)))

  const lines = rows('忠诚！', '忠诚啊', '今天天气不错', '正常内容')
  const auto = filterDanmaku(lines, { level: 'auto', words })
  check('auto 档丢掉我的硬词', !auto.kept.some((l) => l.content.startsWith('忠诚')), JSON.stringify(auto.kept.map((l) => l.content)))
  check('auto 档保留正常内容', auto.kept.some((l) => l.content === '正常内容'))
  check('我的硬词计入 custom 统计', (auto.stats.custom || 0) === 2, JSON.stringify(auto.stats))

  const strict = filterDanmaku(rows('太离谱了'), { level: 'strict', words })
  check('strict 档丢掉我的口头禅', strict.kept.length === 0, JSON.stringify(strict.kept.map((l) => l.content)))
  check('我的口头禅计入 customReaction 统计', (strict.stats.customReaction || 0) === 1, JSON.stringify(strict.stats))

  // 内置词仍是精确匹配，短词不会误伤一片。
  const builtin = { hard: ['好'], soft: [], custom: { hard: [], soft: [] } }
  check('内置词精确匹配不会误伤', classify('好家伙啊', builtin) === null, JSON.stringify(classify('好家伙啊', builtin)))

  // 档位优先级：硬档（自定义或内置）压过软档，避免一条硬噪音被降级成「只在严格档丢」。
  const mixed = { hard: ['缓存'], soft: ['离谱'], custom: { hard: [], soft: ['缓存'] } }
  check('内置硬词压过我的口头禅', classify('缓存', mixed).tag === 'phrase', JSON.stringify(classify('缓存', mixed)))
  const mixed2 = { hard: ['缓存'], soft: ['离谱'], custom: { hard: ['缓存'], soft: [] } }
  check('我的硬词压过内置硬词（都算硬）', classify('缓存', mixed2).tag === 'custom', JSON.stringify(classify('缓存', mixed2)))
  const autoMixed = filterDanmaku(rows('缓存'), { level: 'auto', words: mixed })
  check('硬档在 auto 档就被丢', autoMixed.kept.length === 0, JSON.stringify(autoMixed.kept.map((l) => l.content)))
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
