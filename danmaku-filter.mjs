/**
 * 弹幕过滤：把「哈哈」「？？」「666」这类没信息量的弹幕从上下文里剔掉。
 * 纯规则，不联网，可单测（test/danmaku-filter.test.mjs）。
 *
 * 分两级：
 *   hard（默认就丢）：纯笑声、纯标点、纯数字、纯拉丁字母、纯表情、空白、
 *                      以及一份「一眼就是刷屏」的白名单短语。
 *   soft（严格模式才丢）：有情绪但没信息量的口头禅（好家伙、离谱、绷不住了…）。
 *
 * 另外做两件事：
 *   - 短文本过滤：默认少于 3 个字的丢掉（"文明" "难说" "牛逼"）。
 *   - 重复折叠：同一句话只留最早的一条（"哈哈哈" 出现 54 次 → 留 1 条）。
 */

// 只有笑声/语气词构成的字符集合（整条弹幕由它们拼成时算噪音）
const LAUGH_CHARS = new Set('哈呵嘻嘿吼嗷呜噢喔嗯哼嗨额呃唷噶咯啊阿呀哟哦'.split(''));

// 常见「刷屏口水词」：默认就丢
const HARD_PHRASES = new Set([
  '已缓存', '缓存了', '缓存', '正在缓存', '开始缓存', '前排', '沙发', '前排出售',
  '打卡', '签到', '打卡完毕', '已阅', '骗经验', '第一次来', '慕名而来',
  '一键三连', '已点赞', '已关注', '关注了', '投币了', '收藏了', '收藏',
  '爷青回', '泪目', 'awsl', 'yysy', 'u1s1', 'tmd', 'nmsl', 'gg', 'orz',
  '草泥马', '草', '艹', '晚安', '早安', '午安', '晚好', '早上好', '下午好',
  '新年快乐', '新年好', '圣诞快乐', '生日快乐', '恭喜发财', '万事如意',
  '6666', '66666', '2333', '23333', '233333', '2333333', 'hahaha', 'wwww',
  '下课了', '到点了', '下班了', '晚点看', '前排出售一下', '沙发预定',
]);

// 有情绪但没信息量：严格模式才丢
const SOFT_PHRASES = new Set([
  '好家伙', '离谱', '绷不住了', '笑死', '绝了', '好家伙啊', '太强了', '太秀了',
  '学到了', '收藏了', '爷来了', '爷青结', '蚌埠住了', '爱了爱了', '好耶',
]);

const EMOJI_TOKEN = /\[[^\]]{1,12}\]|[\(（【][^\)）】]{1,12}[\)）】]/g;

function stripSpace(t) {
  return t.replace(/\s+/g, '');
}

/** 一整条是不是由笑声/语气词拼成的（「哈哈哈」「啊哈哈哈哈」「哈哈哈哈哈」都算）。 */
function isLaughOnly(t) {
  const s = stripSpace(t).replace(/[!！?？。,~～…、\-]/g, '');
  if (s.length === 0) return false;
  let hasLaugh = false;
  for (const ch of s) {
    if (!LAUGH_CHARS.has(ch)) return false;
    if ('哈呵嘻嘿吼嗷呜噢喔嗯哼嗨'.includes(ch)) hasLaugh = true;
  }
  return hasLaugh;
}

/** 去掉表情 token 后还剩什么？什么都不剩就是纯表情。 */
function isEmoticonOnly(t) {
  if (!EMOJI_TOKEN.test(t)) {
    EMOJI_TOKEN.lastIndex = 0;
    return false;
  }
  EMOJI_TOKEN.lastIndex = 0;
  const rest = t.replace(EMOJI_TOKEN, '').replace(/[!！?？。,~～…、\s]/g, '');
  return rest.length === 0;
}

/** 有没有任何「有信息的字」（汉字/字母/数字）。没有 → 纯符号或纯 emoji。 */
function hasMeaningfulChar(t) {
  return /[\p{Script=Han}A-Za-z0-9]/u.test(t);
}

/**
 * 判一条弹幕是不是噪音。
 * @returns {null|{tag:string}} null = 不是噪音；否则返回命中的噪音类型
 */
export function classify(text) {
  const t = String(text ?? '').trim();
  if (t === '') return { tag: 'empty' };
  if (!hasMeaningfulChar(t)) return { tag: 'symbol' };
  if (isLaughOnly(t)) return { tag: 'laugh' };
  if (/^\d+$/.test(t)) return { tag: 'digits' };
  if (/^[A-Za-z]+$/.test(t)) return { tag: 'ascii' };
  if (isEmoticonOnly(t)) return { tag: 'emoticon' };
  const key = stripSpace(t).toLowerCase();
  if (HARD_PHRASES.has(key) || HARD_PHRASES.has(t.toLowerCase())) return { tag: 'phrase' };
  if (SOFT_PHRASES.has(key) || SOFT_PHRASES.has(t.toLowerCase())) return { tag: 'reaction' };
  return null;
}

/** 折叠用：去空白、去标点、转小写，这样「哈哈哈 」和「哈哈哈」算同一条。 */
function dedupKey(text) {
  return stripSpace(String(text ?? '')).replace(/[!！?？。,~～…、;；:：\-]/g, '').toLowerCase();
}

const LEVELS = {
  off: { minLen: 0, maxDupes: Infinity, soft: false },
  auto: { minLen: 3, maxDupes: 1, soft: false },
  strict: { minLen: 6, maxDupes: 1, soft: true },
};

/**
 * 过滤一批弹幕。
 * @param {Array<{from:number,content:string}>} lines
 * @param {{level?:'off'|'auto'|'strict', minLen?:number, maxDupes?:number}} opts
 * @returns {{kept:Array, dropped:number, total:number, stats:Object}}
 */
export function filterDanmaku(lines, opts = {}) {
  const level = LEVELS[opts.level] ? opts.level : 'auto';
  if (level === 'off' && opts.minLen === undefined && opts.maxDupes === undefined) {
    const all = Array.isArray(lines) ? lines.slice() : [];
    return { kept: all, dropped: 0, total: all.length, stats: {} };
  }
  const conf = LEVELS[level];
  const minLen = Number.isFinite(opts.minLen) ? Number(opts.minLen) : conf.minLen;
  const maxDupes = Number.isFinite(opts.maxDupes) ? Number(opts.maxDupes) : conf.maxDupes;

  const kept = [];
  const seen = new Map();
  const stats = {};
  const total = Array.isArray(lines) ? lines.length : 0;
  let dropped = 0;

  for (const line of Array.isArray(lines) ? lines : []) {
    const content = String(line?.content ?? '');
    const hit = classify(content);
    let tag = hit ? hit.tag : null;
    if (tag === 'reaction' && !conf.soft) tag = null;
    if (!tag && minLen > 0) {
      const len = stripSpace(content).length;
      if (len < minLen) tag = 'short';
    }
    if (!tag) {
      const key = dedupKey(content);
      const used = seen.get(key) || 0;
      if (used >= maxDupes) tag = 'dup';
      else seen.set(key, used + 1);
    }
    if (tag) {
      dropped += 1;
      stats[tag] = (stats[tag] || 0) + 1;
      continue;
    }
    kept.push(line);
  }

  return { kept, dropped, total, stats };
}

export const NOISE_LEVELS = Object.keys(LEVELS);
export { HARD_PHRASES, SOFT_PHRASES };
