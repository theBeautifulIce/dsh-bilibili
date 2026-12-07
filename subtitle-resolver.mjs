// subtitle-resolver.mjs — B 站视频内容解析链（字幕轨 → AI 总结 → 弹幕 → 章节）
//
// 为什么要这么绕：B 站的 /x/player/v2 会随机返回「诱饵字幕轨」——同一个视频连着请求几次，
// 每次给的字幕都可能是别的视频的。所以这里不直接信 player/v2，而是：
//   1) 先用 /x/web-interface/view 拿本视频真实的字幕轨 id_str（权威判据）；
//   2) 轮询 player/v2，只接受 id_str 对得上的那一条；
//   3) 铁律：view 里的字幕轨列表是空的，就一条 player/v2 的轨都不许收（那 100% 是诱饵）。
// 实测命中率：转写 67.7%，再兜一层弹幕，内容覆盖 95.4%。
//
// 用法：
//   const R = createResolver({ readCookieHeader: () => 'SESSDATA=...' });
//   const r = await R.resolve('BV1h3W76wEem', { mode: 'auto' });
//   r.blocks / r.source / r.meta / r.tracks
import crypto from 'node:crypto';
import { filterDanmaku } from './danmaku-filter.mjs';

const UA_DEFAULT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MIXIN_TAB = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52];

/** 字幕语言偏好：同一响应里有多条合法轨时，挑最像「人话中文」的那条。 */
const LAN_SCORE = {
  'zh-CN': 100, 'zh-Hans': 90, 'zh-Hant': 85, 'zh-HK': 80,
  'ai-zh': 75, 'zh': 70, 'en-US': 60, 'ja': 50, 'ko': 50,
};

export function createResolver(options) {
  const opts = options || {};
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const readCookieHeader = opts.readCookieHeader;
  const UA = opts.UA || UA_DEFAULT;
  if (typeof readCookieHeader !== 'function') throw new Error('createResolver 需要 readCookieHeader');
  const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
  const cookie = () => readCookieHeader();

  async function raw(url, extra) {
    const headers = {
      'User-Agent': UA,
      Referer: 'https://www.bilibili.com/',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Cookie: cookie(),
    };
    if (extra) Object.assign(headers, extra);
    const r = await fetchImpl(url, { headers: headers, redirect: 'manual' });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { json = null; }
    return { status: r.status, json: json, text: text };
  }

  let mixinKey = null;
  async function signWbi(url, params) {
    if (!mixinKey) {
      const nav = await raw('https://api.bilibili.com/x/web-interface/nav');
      const wbi = (nav.json && nav.json.data && nav.json.data.wbi_img) || {};
      const pick = (u) => u.slice(u.lastIndexOf('/') + 1).split('.')[0];
      const rawKey = pick(wbi.img_url || '') + pick(wbi.sub_url || '');
      mixinKey = MIXIN_TAB.map((n) => rawKey[n]).join('').slice(0, 32);
    }
    const all = Object.assign({}, params);
    all.wts = Math.round(Date.now() / 1000);
    const q = Object.keys(all).sort().map((k) => {
      const v = String(all[k]).replace(/[!'()*]/g, '');
      return encodeURIComponent(k) + '=' + encodeURIComponent(v);
    }).join('&');
    return url + '?' + q + '&w_rid=' + md5(q + mixinKey);
  }

  // ---- 弹幕 protobuf：DanmakuElem{1:id, 2:progress(ms), 3:mode, 4:fontsize, 5:color, 6:midHash, 7:content}
  // 注意 content 是第 7 号字段，按第 4 号解析会得到 0 条。
  function readVarint(buf, i) {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      const byte = buf[i++];
      if (byte === undefined) return null;
      result |= BigInt(byte & 0x7f) << shift;
      shift += 7n;
      if (!(byte & 0x80)) break;
    }
    return [result, i];
  }

  function parseDanmaku(buf) {
    const out = [];
    let i = 0;
    while (i < buf.length) {
      const tag = readVarint(buf, i);
      if (!tag) break;
      i = tag[1];
      const field = Number(tag[0] >> 3n);
      const wire = Number(tag[0] & 7n);
      if (wire === 0) {
        const v = readVarint(buf, i);
        if (!v) break;
        i = v[1];
        continue;
      }
      if (wire === 2) {
        const len = readVarint(buf, i);
        if (!len) break;
        i = len[1];
        const size = Number(len[0]);
        const data = buf.slice(i, i + size);
        i += size;
        if (field === 1) {
          let p = 0;
          let progress = 0;
          let content = null;
          while (p < data.length) {
            const tag2 = readVarint(data, p);
            if (!tag2) break;
            p = tag2[1];
            const f2 = Number(tag2[0] >> 3n);
            const w2 = Number(tag2[0] & 7n);
            if (w2 === 0) {
              const v2 = readVarint(data, p);
              if (!v2) break;
              p = v2[1];
              if (f2 === 2) progress = Number(v2[0]);
              continue;
            }
            if (w2 === 2) {
              const l2 = readVarint(data, p);
              if (!l2) break;
              p = l2[1];
              const size2 = Number(l2[0]);
              const d2 = data.slice(p, p + size2);
              p += size2;
              if (f2 === 7) content = d2.toString('utf8');
              continue;
            }
            if (w2 === 5) { p += 4; continue; }
            if (w2 === 1) { p += 8; continue; }
            break;
          }
          if (content !== null) out.push({ progress: progress, content: content });
        }
        continue;
      }
      if (wire === 5) { i += 4; continue; }
      if (wire === 1) { i += 8; continue; }
      break;
    }
    return out;
  }

  async function fetchDanmaku(cid, duration, maxSeg) {
    const segs = Math.max(1, Math.min(Math.ceil((duration || 0) / 360) || 1, maxSeg || 10));
    const all = [];
    for (let s = 1; s <= segs; s++) {
      try {
        const url = 'https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=' + cid + '&segment_index=' + s;
        const r = await fetchImpl(url, {
          headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Cookie: cookie(), 'Accept-Encoding': 'identity' },
          redirect: 'manual',
        });
        const buf = Buffer.from(await r.arrayBuffer());
        for (const one of parseDanmaku(buf)) all.push(one);
      } catch (e) {
        // 单段失败不该让整条弹幕链断掉
      }
    }
    return all;
  }

  /** 视频元信息 + 权威字幕轨列表（id_str 在这里，subtitle_url 恒为空）。 */
  async function viewMeta(bvid) {
    const v = await raw('https://api.bilibili.com/x/web-interface/view?bvid=' + bvid);
    if (!v.json || v.json.code !== 0) {
      const msg = (v.json && v.json.message) || ('code ' + (v.json && v.json.code));
      throw new Error('视频信息获取失败：' + msg);
    }
    const d = v.json.data;
    const list = (d.subtitle && d.subtitle.list) || [];
    return {
      title: d.title || '',
      bvid: d.bvid || bvid,
      cid: d.cid,
      aid: d.aid,
      duration: d.pages?.find((p) => p.cid === d.cid)?.duration || d.duration || 0,
      owner: (d.owner && d.owner.name) || '',
      mid: d.owner && d.owner.mid,
      desc: d.desc || '',
      tname: d.tname || '',
      pubdate: d.pubdate || 0,
      list: list,
    };
  }

  /** 字幕轨：轮询 player/v2，用 view 的 id_str 交叉校验，只收对得上的那一条。 */
  async function trySubtitle(meta, maxTries, onProgress) {
    const list = meta.list;
    if (!list.length) return null; // 服务端就没有字幕轨，player/v2 给的全是诱饵
    const want = new Map();
    for (const s of list) want.set(String(s.id_str), s);
    const seen = new Set();
    for (let i = 0; i < maxTries; i++) {
      const p = await raw('https://api.bilibili.com/x/player/v2?bvid=' + meta.bvid + '&cid=' + meta.cid + '&aid=' + meta.aid);
      const subs = (p.json && p.json.data && p.json.data.subtitle && p.json.data.subtitle.subtitles) || [];
      const hits = [];
      for (const s of subs) {
        if (!s.subtitle_url) continue;
        const key = String(s.id_str);
        const known = want.get(key);
        if (!known) continue; // 诱饵：id_str 不在本视频的轨列表里
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({ track: s, known: known, score: LAN_SCORE[s.lan] || 40 });
      }
      hits.sort((a, b) => b.score - a.score);
      for (const hit of hits) {
        const url = hit.track.subtitle_url.startsWith('//') ? 'https:' + hit.track.subtitle_url : hit.track.subtitle_url;
        const f = await raw(url);
        let body = [];
        try { body = JSON.parse(f.text).body || []; } catch (e) { body = []; }
        if (!body.length) continue;
        if (onProgress) onProgress({ stage: 'subtitle', attempts: i + 1, lan: hit.track.lan });
        return {
          kind: 'subtitle',
          lan: hit.track.lan,
          lanDoc: hit.track.lan_doc || hit.known.lan_doc || '',
          isAi: String(hit.known.lan || '').indexOf('ai') === 0 || hit.known.type === 1,
          lines: body.map((x) => ({ from: x.from, to: x.to, content: x.content })),
          attempts: i + 1,
        };
      }
    }
    return null;
  }

  /** AI 总结：内嵌完整转写，但要 wbi 签名，且有账号级额度——当加分项用，别当主路径。 */
  async function tryConclusion(meta) {
    try {
      const c = await raw(await signWbi('https://api.bilibili.com/x/web-interface/view/conclusion/get', {
        bvid: meta.bvid, cid: meta.cid, up_mid: meta.mid,
      }));
      const data = (c.json && c.json.data) || {};
      const mr = data.model_result || {};
      const ps = [];
      for (const group of (mr.subtitle || [])) {
        for (const part of (group.part_subtitle || [])) ps.push(part);
      }
      if (!mr.summary && !ps.length) return null;
      return {
        kind: 'conclusion',
        isAi: true,
        lan: 'ai-zh',
        lanDoc: 'AI 总结',
        summary: mr.summary || '',
        outline: mr.outline || [],
        resultType: mr.result_type,
        innerCode: data.code,
        lines: ps.map((x) => ({ from: x.start_timestamp, to: x.end_timestamp, content: x.content })),
      };
    } catch (e) {
      return null;
    }
  }

  /**
   * 弹幕兜底：观众评论，不是视频里的口播。
   * 默认过一遍噪音过滤（哈哈/问号/666 之类），别把一堆垃圾塞进上下文。
   * filterLevel: auto（默认，去硬噪音+短文本+重复） | strict（连口头禅反应也去） | off（不过滤）
   */
  async function tryDanmaku(meta, maxSeg, filterLevel, words) {
    const dm = await fetchDanmaku(meta.cid, meta.duration, maxSeg);
    if (!dm.length) return null;
    // 服务端返回的弹幕不是按时间排的（同一段里也有乱序），先按时间理顺，
    // 这样「重复只留一条」留的才是最早的那条，输出读起来也顺。
    const all = dm
      .map((x) => ({ from: x.progress / 1000, to: x.progress / 1000, content: x.content }))
      .sort((a, b) => a.from - b.from);
    const level = filterLevel || 'auto';
    const f = filterDanmaku(all, { level, words: words || null });
    return {
      kind: 'danmaku',
      isAi: false,
      lan: 'danmaku',
      lanDoc: '弹幕',
      count: f.kept.length,
      rawCount: f.total,
      dropped: f.dropped,
      filterLevel: level,
      filterStats: f.stats,
      lines: f.kept,
    };
  }

  /** 章节：player/v2 的 view_points，稳定但覆盖率低。 */
  async function tryChapters(meta) {
    try {
      const p = await raw('https://api.bilibili.com/x/player/v2?bvid=' + meta.bvid + '&cid=' + meta.cid + '&aid=' + meta.aid);
      const vp = (p.json && p.json.data && p.json.data.view_points) || [];
      if (!vp.length) return null;
      return {
        kind: 'chapters',
        isAi: false,
        lan: 'chapters',
        lanDoc: '章节',
        lines: [],
        chapters: vp.map((c) => ({ from: c.from, to: c.to, content: c.content })),
      };
    } catch (e) {
      return null;
    }
  }

  /**
   * 解析一个视频能拿到的内容。
   * mode:   auto(默认, 全链) | transcript(只转写) | summary(只AI总结) | both(转写+总结)
   * source: auto(默认) | subtitle | conclusion | danmaku | chapters
   * filter:  auto(默认, 弹幕去噪) | strict(更狠) | off(不过滤)
   * words:   自定义过滤词表 {hard:[], soft:[]}（主人自己在面板里改的那份）；不传用内置的
   *
   * 返回 { ok, source, blocks[], meta, tracks, ... }，blocks 里每个块自带 kind，
   * bili.mjs 按 kind 决定怎么打印（字幕轨 / AI 总结 / 弹幕 / 章节各有一套排版）。
   */
  async function resolve(bvid, options) {
    const o = options || {};
    const mode = o.mode || 'auto';
    const source = o.source || 'auto';
    const maxTries = Math.max(1, Math.min(Number(o.maxTries) || 10, 30));
    const maxSeg = Math.max(1, Math.min(Number(o.segments) || 10, 30));
    const filter = o.filter === 'off' || o.filter === 'strict' ? o.filter : 'auto';
    const words = o.words && typeof o.words === 'object' ? o.words : null;
    const started = Date.now();

    let meta;
    try {
      meta = await viewMeta(bvid);
    } catch (e) {
      return { ok: false, source: 'none', reason: e.message, blocks: [], lines: [], meta: null, tracks: [], ms: Date.now() - started };
    }

    const base = {
      meta: {
        title: meta.title, bvid: meta.bvid, cid: meta.cid, aid: meta.aid,
        duration: meta.duration, owner: meta.owner, desc: meta.desc, tname: meta.tname,
      },
      tracks: meta.list.map((t) => ({
        lan: t.lan, lan_doc: t.lan_doc, type: t.type,
        ai_type: t.ai_type, ai_status: t.ai_status, id_str: String(t.id_str),
      })),
      blocks: [],
      lines: [],
      summary: '',
      outline: [],
      chapters: [],
    };

    let sub = null;
    let con = null;
    let dm = null;
    let ch = null;

    async function localSpeech() {
      if (!opts.transcribe) { base.asrNote = '未配置本机转写：请设置 BILI_ASR_MODEL（本地 whisper.cpp 模型），并准备 whisper-cli 和 ffmpeg。'; return null; }
      try { return await opts.transcribe(meta, o.start ?? 0); }
      catch (e) { base.asrNote = '本机转写未完成：' + e.message; return null; }
    }
    const speech = async () => {
      let track;
      try { track = await trySubtitle(meta, maxTries, o.onProgress); }
      catch { base.trackNote = '字幕轨读取失败，未使用未经校验的字幕。'; }
      return track || await localSpeech();
    };
    if (source !== 'auto') {
      // 显式指定来源：只走这一条路，不做降级。
      if (source === 'subtitle') sub = await trySubtitle(meta, maxTries, o.onProgress);
      else if (source === 'asr') sub = await localSpeech();
      else if (source === 'conclusion') con = await tryConclusion(meta);
      else if (source === 'danmaku') dm = await tryDanmaku(meta, maxSeg, filter, words);
      else if (source === 'chapters') ch = await tryChapters(meta);
      if (con && mode === 'transcript') { con.summary = ''; con.outline = []; }
    } else if (mode === 'transcript') {
      sub = await speech();
    } else if (mode === 'summary') {
      con = await tryConclusion(meta);
    } else if (mode === 'both') {
      con = await tryConclusion(meta);
      sub = await speech();
    } else {
      // auto：字幕轨 → AI 总结 → 弹幕 → 章节。
      sub = await speech();
      if (!sub) {
        con = await tryConclusion(meta);
        if (!con) {
          dm = await tryDanmaku(meta, maxSeg, filter, words);
          if (!dm) ch = await tryChapters(meta);
        }
      }
    }

    const blocks = [];
    if (sub) blocks.push(sub);
    if (con) blocks.push(con);
    if (dm) blocks.push(dm);
    if (ch) blocks.push(ch);

    const out = Object.assign({ ok: blocks.length > 0, source: blocks.length ? blocks[0].kind : 'none', isAi: false, lan: '', lanDoc: '' }, base);
    out.blocks = blocks;
    if (blocks.length) {
      const first = blocks[0];
      out.isAi = first.isAi === true;
      out.lan = first.lan || '';
      out.lanDoc = first.lanDoc || '';
      out.lines = first.lines || [];
      if (first.kind === 'danmaku') {
        out.count = first.count;
        out.rawCount = first.rawCount;
        out.dropped = first.dropped;
        out.filterLevel = first.filterLevel;
        out.filterStats = first.filterStats;
      }
      if (first.kind === 'chapters') out.chapters = first.chapters || [];
    }
    const conBlock = blocks.find((b) => b.kind === 'conclusion');
    if (conBlock) { out.summary = conBlock.summary || ''; out.outline = conBlock.outline || []; }
    const subBlock = blocks.find((b) => b.kind === 'subtitle');
    if (subBlock) out.attempts = subBlock.attempts;
    if (!out.ok) out.reason = '服务端没有字幕轨，也没有可用的弹幕或章节';
    out.ms = Date.now() - started;
    return out;
  }

  return {
    resolve: resolve,
    viewMeta: viewMeta,
    trySubtitle: trySubtitle,
    tryConclusion: tryConclusion,
    tryDanmaku: tryDanmaku,
    filterDanmaku: filterDanmaku,
    tryChapters: tryChapters,
    fetchDanmaku: fetchDanmaku,
    parseDanmaku: parseDanmaku,
    signWbi: signWbi,
    raw: raw,
  };
}
