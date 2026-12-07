#!/usr/bin/env node
// dsh-bilibili — 啸春给的自留地：让管家能自己逛 B 站。
// 匿名可看：搜索 / 视频详情 / 热门 / 排行 / 评论 / UP 主投稿 / 在线人数
// 登录后可看：首页推荐、关注动态、观看历史、稍后再看、字幕、高清播放地址
//
// 用法: node bili.mjs <command> [args]
//   login [--timeout 180]      生成登录二维码（SVG 自动打开），扫码后保存 cookie
//   me                         当前登录状态
//   search <关键词> [--type video|all] [--page N]
//   info <bvid|av号>           视频详情
//   hot [--n 20]               热门
//   rank [--rid 0]             排行榜
//   comments <bvid|av号> [--n 20]
//   up <mid> [--n 20]          UP 主投稿列表
//   feed [--n 20]              首页推荐（登录）
//   dynamic [--n 20]           关注动态（登录）
//   history [--n 20]           观看历史（登录）
//   subtitle <bvid>            视频内容：字幕轨→AI总结→弹幕→章节（登录）
//                              [--chars N] [--mode auto|transcript|summary|both]
//                              [--source auto|subtitle|conclusion|danmaku|chapters] [--max-tries N]
//   danmaku <bvid>             弹幕（观众评论） [--n N] [--segments N] [--filter auto|strict|off]
//   words                      弹幕过滤词表（面板里也能改，三处共用一份）
//                              words list                       列出词表
//                              words add <词> [--tier hard|soft]  加一个词（按「包含」匹配）
//                              words remove <词> [--tier hard|soft]  删一个词（内置词＝屏蔽它）
//                              words edit <旧词> <新词> [--tier hard|soft]  改一个词
//                              words reset                      恢复内置默认
//   chapters <bvid>            章节
//   playurl <bvid> [--qn 80]   播放地址
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import {framesEnabled} from './plugin/lib/frame-settings.js';
import {collectAnalysis} from './analysis.mjs';
import {cachedSpeech,lookupSpeech,storeSpeech} from './plugin/lib/transcript-cache.js';
import {expandVideoRef,readingPage,subtitleRow} from './plugin/lib/reading.js';
import {capture,frameMedia} from './frames.mjs';
import { asrConfig } from './plugin/lib/asr-config.js';
import { selectAudioUrl, transcribeWindow, transcribeBatch } from './local-asr.mjs';
import { createResolver } from './subtitle-resolver.mjs';
import { readWordsIn, writeWordsIn, resetWordsIn, addWord, removeWord, replaceWord, defaultWords } from './danmaku-words.mjs';

const require = createRequire(import.meta.url);
const qrcode = require('./vendor/qrcode.js');

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, 'data');
const COOKIE_FILE = path.join(DATA, 'cookies.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

fs.mkdirSync(DATA, { recursive: true });

// ---------- cookie store ----------
function loadCookies() {
  try {
    const j = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
    return { ...(j.cookies || {}), __meta: j };
  } catch { return {}; }
}
function saveCookies(cookies, meta = {}) {
  const clean = {};
  for (const [k, v] of Object.entries(cookies)) if (!k.startsWith('__')) clean[k] = v;
  const prev = (() => { try { return JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8')); } catch { return {}; } })();
  fs.writeFileSync(COOKIE_FILE, JSON.stringify({ ...prev, ...meta, cookies: { ...(prev.cookies || {}), ...clean }, savedAt: new Date().toISOString() }, null, 2), 'utf8');
}
function cookieHeader(cookies) {
  return Object.entries(cookies).filter(([k]) => !k.startsWith('__')).map(([k, v]) => `${k}=${v}`).join('; ');
}

// ---------- wbi signing ----------
const MIXIN_TAB = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52];
let wbiCache = { at: 0, mixin: null };

async function getMixinKey(headers) {
  if (wbiCache.mixin && Date.now() - wbiCache.at < 3600_000) return wbiCache.mixin;
  const j = await api('https://api.bilibili.com/x/web-interface/nav', {}, headers);
  const img = j?.data?.wbi_img?.img_url || '', sub = j?.data?.wbi_img?.sub_url || '';
  const pick = (u) => u.slice(u.lastIndexOf('/') + 1).split('.')[0];
  const raw = pick(img) + pick(sub);
  const mixin = MIXIN_TAB.map((n) => raw[n]).join('').slice(0, 32);
  wbiCache = { at: Date.now(), mixin };
  return mixin;
}

function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

async function signWbi(url, params, headers) {
  const mixin = await getMixinKey(headers);
  const all = { ...params, wts: Math.round(Date.now() / 1000) };
  const query = Object.keys(all).sort()
    .map((k) => {
      const v = String(all[k]).replace(/[!'()*]/g, '');
      return `${encodeURIComponent(k)}=${encodeURIComponent(v)}`;
    }).join('&');
  return `${url}?${query}&w_rid=${md5(query + mixin)}`;
}

// ---------- http ----------
async function api(url, opts = {}, extraHeaders = {}) {
  const cookies = loadCookies();
  const headers = {
    'User-Agent': UA,
    'Referer': 'https://www.bilibili.com/',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'Cookie': cookieHeader(cookies),
    ...extraHeaders,
    ...(opts.headers || {}),
  };
  const r = await fetch(url, { ...opts, headers, redirect: 'manual' });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { code: -1, message: `non-json(${r.status})`, raw: text.slice(0, 200) }; }
}

// ---------- formatting ----------
const pad = (s, n) => { s = String(s); return s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length); };
const dur = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const wan = (n) => n >= 10000 ? (n / 10000).toFixed(1) + '万' : String(n ?? 0);
const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);

function printVideoList(list, title) {
console.log(`# ${title}`);
let i = 0;
for (const v of list) {
const t = (v.title ?? '').replace(/<[^>]+>/g, '').trim();
const bvid = v.bvid ?? v.bv_id ?? '';
if (!t) continue;                       // 广告卡/直播卡没有标题，跳过
const owner = v.owner?.name ?? v.author ?? v.up_name ?? '?';
const views = v.stat?.view ?? v.play ?? 0;
const d = v.duration ?? 0;
const pub = v.pubdate ?? v.created ?? v.pub_date ?? 0;
  const dlabel = typeof d === 'number' ? dur(d) : String(d).replace(/^0:/, '').slice(0, 7);
    const plabel = pub ? day(pub) : '----------';
    i++;
    console.log(`${String(i).padStart(3)}. ${pad(bvid || '—', 14)} ${pad(wan(views), 7)} ${pad(dlabel, 6)} ${plabel}  ${owner}  |  ${t.slice(0, 70)}`);
  }
}

function printArticleList(list, title) {
  console.log(`# ${title}`);
  let i = 0;
  for (const a of list) {
    const t = String(a.title ?? '').replace(/<[^>]+>/g, '').trim();
    if (!t) continue;
    const id = a.id ?? a.aid ?? '';
    const author = a.author ?? a.name ?? '?';
    const views = a.view ?? a.stat?.view ?? 0;
    const likes = a.like ?? a.stat?.like ?? 0;
    const pub = a.pub_time ?? a.pubdate ?? a.pub_time_text ?? 0;
    const plabel = typeof pub === 'number' && pub ? day(pub) : String(pub || '----------').slice(0, 10);
    i++;
    console.log(`${String(i).padStart(3)}. cv${pad(id, 12)} ${pad(wan(views), 7)}阅读 ${pad(wan(likes), 6)}赞 ${plabel}  ${author}  |  ${t.slice(0, 60)}`);
  }
}

// ---------- commands ----------
async function cmdMe() {
  const j = await api('https://api.bilibili.com/x/web-interface/nav');
  const d = j.data || {};
  if (!d.isLogin) { console.log('未登录（匿名模式）'); console.log('cookie keys: ' + (Object.keys(loadCookies()).filter((k) => !k.startsWith('__')).join(',') || 'none')); return; }
  console.log(`已登录: ${d.uname} (mid ${d.mid}) 等级 ${d.level_info?.current_level ?? d.level} 硬币 ${d.money} 会员 ${d.vipStatus}`);
}

async function ensureBuvid() {
  const c = loadCookies();
  if (c.buvid3 && c.buvid4) return c;
  const j = await api('https://api.bilibili.com/x/frontend/finger/spi');
  if (j.code !== 0) return c;
  const merged = { ...c, buvid3: j.data.b_3, buvid4: j.data.b_4 };
  saveCookies({ buvid3: j.data.b_3, buvid4: j.data.b_4 });
  return merged;
}

function qrSvg(url, file) {
  const qr = qrcode(0, 'M');
  qr.addData(url); qr.make();
  const n = qr.getModuleCount(), s = 8, m = 4 * s, size = n * s + m * 2;
  let rects = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) rects += `<rect x="${m + c * s}" y="${m + r * s}" width="${s}" height="${s}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
  if (file) fs.writeFileSync(file, svg, 'utf8');
  return svg;
}

// 本地登录页：浏览器直接渲染；二维码从 /qr.svg 动态拉，换码会自动刷新
function serveLoginPage(port = 8777) {
  const state = { svg: '', status: '准备中', url: '', version: 1, bornAt: Date.now() };
  const page = () => `<!doctype html><meta charset="utf-8"><title>七七登录</title>
<body style="margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:system-ui,'Microsoft YaHei';background:#fafafa;color:#222">
<div style="background:#fff;padding:18px;border-radius:14px;box-shadow:0 6px 28px rgba(0,0,0,.12)"><img id="qr" src="/qr.svg?v=1" width="300" height="300" alt="二维码"></div>
<p style="font-size:20px;margin:22px 0 4px">手机 B 站扫上面这张码，然后点确认</p>
<p style="font-size:15px;color:#888">状态：<b id="s">${state.status}</b> · 码版本 <span id="v">1</span></p>
<p style="font-size:13px;color:#bbb;max-width:560px;text-align:center">如果一会没反应，按 Ctrl+F5 刷新本页再看</p>
<script>
let ver=1;
async function tick(){try{const r=await fetch('/state',{cache:'no-store'});const j=await r.json();
 document.getElementById('s').textContent=j.status;
 if(j.version!==ver){ver=j.version;document.getElementById('qr').src='/qr.svg?v='+ver;document.getElementById('v').textContent=ver;}
}catch(e){} }
setInterval(tick,1500);
</script></body>`;

  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    if (u === '/state') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ status: state.status, version: state.version }));
    }
    if (u === '/qr.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(state.svg);
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(page());
  });
  server.listen(port, '127.0.0.1');
  return { state, server };
}

async function cmdLogin(argv) {
  const timeout = Number(argOf(argv, '--timeout', 300));
  const port = Number(argOf(argv, '--port', 8777));
  await ensureBuvid();
  const gen = await api('https://passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-site-header');
  if (gen.code !== 0) { console.log('生成二维码失败: ' + gen.message); return; }
  let { url, qrcode_key } = gen.data;
  const { state, server } = serveLoginPage(port);
  state.svg = qrSvg(url, path.join(DATA, 'login-qr.svg'));
  state.url = url;
  console.log(`二维码页: http://127.0.0.1:${port}/`);
  execFile('cmd', ['/c', 'start', '', `http://127.0.0.1:${port}/`], () => {});
  const until = Date.now() + timeout * 1000;
  let last = -1;
  while (Date.now() < until) {
    // 关键：poll 的 cookie 在 Set-Cookie 响应头里，不在 data.url 的 query 上。两边都抓。
    let p = {}, setCookie = [];
    try {
      const r = await fetch(`https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${qrcode_key}&source=main-fe-site-header`, {
        headers: { 'User-Agent': UA, 'Referer': 'https://www.bilibili.com/' },
        redirect: 'manual',
      });
      setCookie = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || ''];
      p = await r.json().catch(() => ({}));
    } catch (e) { console.log('poll err ' + e.message); }
    const code = p?.data?.code;
    if (code !== last) {
      const label = { 86101: '等待扫码', 86090: '已扫码，等手机点确认', 86038: '二维码过期了', 0: '登录成功' }[code] ?? `状态 ${code}`;
      state.status = label;
      console.log(`[${new Date().toTimeString().slice(0, 8)}] ${label}`);
      last = code;
    }
    if (code === 0) {
      const pick = {};
      const addPair = (k, v) => { if (k && v) { try { pick[k] = decodeURIComponent(v); } catch { pick[k] = v; } } };
      for (const sc of setCookie) {
        for (const part of String(sc).split(/,(?=[^;,]+=)/)) {
          const m = part.match(/^\s*([^=;]+)=([^;]*)/);
          if (m) addPair(m[1].trim(), m[2]);
        }
      }
      let fromUrl = [];
      if (p?.data?.url) {
        try {
          const q = new URL(p.data.url).searchParams;
          for (const k of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid', 'refresh_token']) {
            const v = q.get(k); if (v) { addPair(k, v); fromUrl.push(k); }
          }
        } catch { }
      }
      console.log('cookie 来源: set-cookie=' + setCookie.length + ' 条, url参数=' + (fromUrl.join('|') || '无'));
      saveCookies(pick, { loginAt: new Date().toISOString() });
      state.status = '登录成功';
      console.log('已保存 cookie: ' + Object.keys(pick).join(', '));
      await cmdMe();
      setTimeout(() => server.close(), 3000);
      return;
    }
    if (code === 86038) {
      const g2 = await api('https://passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-site-header');
      if (g2.code === 0) {
        qrcode_key = g2.data.qrcode_key;
        url = g2.data.url;
        state.svg = qrSvg(url, null);
        state.url = url;
        state.version++;
        state.status = '换了新码，请扫页面上的新码';
        console.log('二维码过期，已换新码 v' + state.version);
        last = -1;
      }
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  state.status = '超时'; server.close();
  console.log('超时，未完成登录');
}

async function cmdSearch(argv) {
  const kw = argv._[0];
  if (!kw) return console.log('需要关键词');
  const type = argOf(argv, '--type', 'video');
  const page = Number(argOf(argv, '--page', 1));
  if (type === 'article') {
    const j = await api(await signWbi('https://api.bilibili.com/x/web-interface/wbi/search/type', { search_type: 'article', keyword: kw, page }));
    if (j.code !== 0) return console.log('失败: ' + j.message + ' (code ' + j.code + ')');
    printArticleList(j.data.result || [], `专栏搜索「${kw}」第 ${page} 页 (共 ${j.data.numResults} 条)`);
    return;
  }
  if (type === 'user') {
    const j = await api(await signWbi('https://api.bilibili.com/x/web-interface/wbi/search/type', { search_type: 'bili_user', keyword: kw, page }));
    if (j.code !== 0) return console.log('失败: ' + j.message + ' (code ' + j.code + ')');
    for (const u of (j.data.result || []).slice(0, Number(argOf(argv, '--n', 20)))) {
      console.log(`${u.uname}  [mid ${u.mid}]  ${wan(u.fans)}粉  ${u.videos ?? 0}作`);
    }
    return;
  }
  if (type === 'all') {
    const j = await api(await signWbi('https://api.bilibili.com/x/web-interface/wbi/search/all/v2', { keyword: kw, page }));
    if (j.code !== 0) return console.log('失败: ' + j.message);
    for (const grp of (j.data.result || [])) {
      if (['video', 'media_bangumi', 'bili_user', 'article'].includes(grp.result_type) && grp.data?.length) {
        console.log(`## ${grp.result_type}`);
        grp.data.slice(0, 6).forEach((v) => console.log('  ' + (v.title ?? v.uname ?? v.name ?? '').replace(/<[^>]+>/g, '').slice(0, 80) + (v.bvid ? `  [${v.bvid}]` : '') + (v.mid ? `  [mid ${v.mid}]` : '')));
      }
    }
    return;
  }
  const j = await api(await signWbi('https://api.bilibili.com/x/web-interface/wbi/search/type', { search_type: 'video', keyword: kw, page }));
  if (j.code !== 0) return console.log('失败: ' + j.message);
  const list = (j.data.result || []).map((v) => ({ ...v, bvid: v.bvid, owner: { name: v.author }, stat: { view: v.play }, duration: v.duration, pubdate: v.pubdate }));
  const n = Number(argOf(argv, '--n', 20));
  printVideoList(list.slice(0, n), `搜索「${kw}」第 ${page} 页 (共 ${j.data.numResults} 条)`);
}

async function cmdArticle(argv) {
  const raw = argv._[0] || '';
  const m = String(raw).match(/(?:cv|read\/cv)?(\d{5,})/i);
  if (!m) return console.log('需要专栏 id（cv 号）或链接');
  const id = m[1];
  const j = await api(`https://api.bilibili.com/x/article/view?id=${id}`);
  if (j.code !== 0) return console.log('失败: ' + j.message + ' (code ' + j.code + ')');
  const d = j.data || {};
  console.log(d.title || '(无标题)');
  console.log(`作者 ${d.author?.name ?? '?'}  发布 ${d.publish_time ? day(d.publish_time) : '?'}  阅读 ${wan(d.stats?.view)}  赞 ${wan(d.stats?.like)}  专栏 cv${id}`);
  console.log('---');
  const text = String(d.content ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h\d|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const max = Number(argOf(argv, '--chars', 6000));
  console.log(text.length > max ? text.slice(0, max) + `\n…（全文 ${text.length} 字，已截断）` : text);
}

async function resolveAid(bvidOrAv) {
  if (/^av\d+$/i.test(bvidOrAv)) return Number(bvidOrAv.slice(2));
  const j = await api(`https://api.bilibili.com/x/web-interface/view?bvid=${bvidOrAv}`);
  return j?.data?.aid;
}

async function cmdInfo(argv) {
  const id = argv._[0];
  const j = await api(`https://api.bilibili.com/x/web-interface/view?bvid=${id}`);
  if (j.code !== 0) return console.log('失败: ' + j.message);
  const d = j.data;
  console.log(`${d.title}`);
  console.log(`bvid ${d.bvid} | av${d.aid} | ${d.owner.name} (mid ${d.owner.mid}) | 分区 ${d.tname} | ${dur(d.duration)} | ${day(d.pubdate)}`);
  console.log(`播放 ${wan(d.stat.view)} 弹幕 ${wan(d.stat.danmaku)} 点赞 ${wan(d.stat.like)} 投币 ${wan(d.stat.coin)} 收藏 ${wan(d.stat.favorite)} 评论 ${wan(d.stat.reply)} 分享 ${wan(d.stat.share)}`);
  console.log(`cid ${d.cid} | 分P ${d.videos} | 简介: ${(d.desc || '').replace(/\s+/g, ' ').slice(0, 300)}`);
  const tags = await api(`https://api.bilibili.com/x/tag/archive/tags?bvid=${d.bvid}`);
  if (tags.code === 0 && tags.data?.length) console.log('标签: ' + tags.data.map((t) => t.tag_name).join(' / '));
}

async function cmdHot(argv) {
  const n = Number(argOf(argv, '--n', 20));
  const j = await api(`https://api.bilibili.com/x/web-interface/popular?ps=${Math.min(n, 50)}&pn=1`);
  if (j.code !== 0) return console.log('失败: ' + j.message);
  printVideoList(j.data.list, '热门');
}

async function cmdRank(argv) {
  const rid = argOf(argv, '--rid', '0');
  const j = await api(`https://api.bilibili.com/x/web-interface/ranking/v2?rid=${rid}&type=all`);
  if (j.code !== 0) return console.log('失败: ' + j.message);
  printVideoList(j.data.list.slice(0, 30), `排行榜 rid=${rid}`);
}

async function cmdComments(argv) {
  const id = argv._[0];
  const n = Number(argOf(argv, '--n', 20));
  const aid = await resolveAid(id);
  if (!aid) return console.log('取不到 aid');
  const j = await api(`https://api.bilibili.com/x/v2/reply?type=1&oid=${aid}&pn=1&ps=${Math.min(n, 49)}&sort=1`);
  if (j.code !== 0) return console.log('失败: ' + j.message);
  console.log(`# 评论 (共 ${j.data.page?.count ?? '?'} 条)`);
  for (const r of (j.data.replies || [])) {
    console.log(`- ${r.member.uname} (赞 ${r.like}) ${new Date(r.ctime * 1000).toISOString().slice(0, 16)}: ${r.content.message.replace(/\s+/g, ' ').slice(0, 160)}`);
  }
}

async function cmdUp(argv) {
  const mid = argv._[0];
  const n = Number(argOf(argv, '--n', 20));
  const j = await api(await signWbi('https://api.bilibili.com/x/space/wbi/arc/search', { mid, ps: Math.min(n, 50), pn: 1, order: 'pubdate' }));
  if (j.code !== 0) return console.log('失败: ' + j.message);
  const card = j.data?.card;
  if (card) console.log(`# ${card.name} (mid ${card.mid}) 粉丝 ${wan(card.fans)}`);
  printVideoList(j.data?.list?.vlist || [], '投稿（最新优先）');
}

async function cmdFeed(argv) {
  const n = Number(argOf(argv, '--n', 20));
  const c = await ensureBuvid();
  const j = await api(await signWbi('https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd', { ps: Math.min(n, 30), fresh_type: 3, feed_version: 'V8' }, { Cookie: cookieHeader(c) }));
  if (j.code !== 0) return console.log('失败: ' + j.message);
  printVideoList(j.data?.item || [], '首页推荐');
}

async function cmdDynamic(argv) {
  const n = Number(argOf(argv, '--n', 20));
  const j = await api('https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/all?type=video&page=1');
  if (j.code !== 0) return console.log('失败（需登录）: ' + j.message);
  const items = (j.data?.items || []).slice(0, n);
  console.log('# 关注动态');
  for (const it of items) {
    const m = it.modules || {};
    const a = m.module_author || {};
    const d = m.module_dynamic?.major?.archive || {};
    console.log(`- ${a.name ?? '?'} ${new Date((a.pub_ts ?? 0) * 1000).toISOString().slice(0, 16)} | ${d.title ?? ''} ${d.bvid ? `[${d.bvid}]` : ''} ${d.desc ? '| ' + d.desc.slice(0, 60) : ''}`);
  }
}

async function cmdHistory(argv) {
  const n = Number(argOf(argv, '--n', 20));
  const j = await api(`https://api.bilibili.com/x/web-interface/history/cursor?ps=${Math.min(n, 30)}&type=archive`);
  if (j.code !== 0) return console.log('失败（需登录）: ' + j.message);
  console.log('# 观看历史');
  for (const h of (j.data?.list || [])) {
    // bvid 在 history 子对象里，不在顶层（老代码读顶层，所以一直是 undefined）
    const hb = h.history?.bvid || h.bvid || '';
    console.log(`- ${new Date(h.view_at * 1000).toISOString().slice(0, 16)} ${h.title} ${hb ? `[${hb}]` : ''} 进度 ${dur(h.progress)} / ${dur(h.duration)}`);
  }
}

// ---------- 内容解析链：字幕轨 → AI 总结 → 弹幕 → 章节 ----------
// 抓取和校验逻辑都在 subtitle-resolver.mjs 里（那边知道 player/v2 会返回诱饵字幕轨），
// 这里只负责把结果打印成人能读的样子。
const asr = asrConfig(ROOT);
const speechOptions = asr && {
    ...asr, userAgent: UA,
    audioUrl: async ({bvid,cid}) => {
      const j = await api(await signWbi('https://api.bilibili.com/x/player/wbi/playurl', { bvid,cid,qn:64,fnval:16 }));
      return selectAudioUrl(j.data?.dash?.audio || []);
    },
};
const localSpeech = asr && ((meta,start)=>cachedSpeech(ROOT,meta,start,asr,()=>transcribeWindow(meta,start,speechOptions)));
const batchSpeech = asr && (async(meta,starts)=>(await transcribeBatch(meta,starts,speechOptions)).map(b=>storeSpeech(ROOT,meta,asr,b)));
const resolver = createResolver({readCookieHeader:()=>cookieHeader(loadCookies()),transcribe:localSpeech});

/** 主人自己改的那份过滤词表（面板里增删改的就是它），没有就内置默认。 */
const words = readWordsIn(DATA);

const SUBTITLE_MODES = new Set(['auto', 'transcript', 'summary', 'both']);
const SUBTITLE_SOURCES = new Set(['auto', 'asr', 'subtitle', 'conclusion', 'danmaku', 'chapters']);
/** 弹幕过滤档位：auto(默认, 去硬噪音+短句+重复) | strict(连口头禅也去) | off(不过滤) */
const DANMAKU_FILTERS = new Set(['auto', 'strict', 'off']);

/** 噪音类型 -> 中文标签（拼「过滤掉 N 条」的明细）。 */
const NOISE_LABEL = {
  empty: '空', symbol: '纯符号', laugh: '笑声', digits: '纯数字', ascii: '纯字母',
  emoticon: '表情', phrase: '口水词', reaction: '口头禅', short: '过短', dup: '重复',
  spam: '刷屏标记', repeatChar: '字符刷屏', laugh2: '笑声变体',
  custom: '我加的词', customReaction: '我加的口头禅',
};

/** 秒数 -> 00:29 这种对齐的时间戳（大纲、章节用；转写行用 dur() 的 m:ss）。 */
const clock = (s) => {
  const n = Number(s);
  const v = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  return String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0');
};

function sourceLabel(block) {
  if (block.kind === 'asr') return '本机语音转写（机器识别，可能有误）';
  if (block.kind === 'subtitle') return block.isAi ? '字幕轨（AI 自动生成）' : '字幕轨（UP 上传）';
  if (block.kind === 'danmaku') return '弹幕（观众评论，非视频口播）';
  if (block.kind === 'conclusion') return 'AI 总结';
  if (block.kind === 'chapters') return '章节';
  return '无';
}

function printHead(meta, labels) {
  console.log('# ' + (meta.title || '(无标题)'));
  console.log('bvid ' + meta.bvid + ' | UP ' + (meta.owner || '?') + ' | 时长 ' + dur(meta.duration || 0) + ' | 来源 ' + labels.join(' + '));
}

function printEmpty(meta, note) {
  console.log('# ' + (meta.title || '(无标题)'));
  console.log('bvid ' + meta.bvid + ' | UP ' + (meta.owner || '?') + ' | 时长 ' + dur(meta.duration || 0) + ' | 来源 无');
  console.log(note);
  if (meta.desc) console.log('简介: ' + meta.desc);
}

/** 打印带时间戳的文本行（转写、弹幕共用），超预算就截断。 */
function printTimed(lines, maxChars, unit) {
  let used = 0;
  for (const line of lines) {
    const row = '[' + dur(Math.floor(Number(line.from) || 0)) + '] ' + line.content;
    if (used + row.length > maxChars) { console.log('…（共 ' + lines.length + ' ' + unit + '，已截断）'); return; }
    console.log(row);
    used += row.length + 1;
  }
}

/** 弹幕被过滤掉多少、都是些什么类型的噪音。没过滤过就返回空串。 */
function danmakuNote(block) {
  if (!block || !block.rawCount) return '';
  const dropped = Number(block.dropped) || 0;
  if (!dropped) return '';
  const stats = block.filterStats || {};
  const parts = Object.entries(stats)
    .map(([k, v]) => (NOISE_LABEL[k] || k) + v)
    .join('、');
  return '（原始 ' + block.rawCount + ' 条，过滤掉 ' + dropped + ' 条' + (parts ? '：' + parts : '') + '）';
}

function printBlock(block, maxChars, skipLines, offset = 0, duration = 0) {
  if (block.kind === 'asr') {
    console.log('已识别 ' + clock(block.start) + '–' + clock(block.end) + ' / ' + clock(duration) + (block.cached?'；复用本地转写':'；本段耗时 ' + block.elapsed.toFixed(1) + ' 秒'));
    if (!block.lines.length) console.log('本段未识别到语音。');
    for (const line of block.lines) console.log('[' + clock(line.from) + '] ' + line.content);
    if (block.end < duration) console.log('续读：source=asr start=' + block.end + '（按本段速度估算剩余约 ' + block.eta + ' 秒）');
    return;
  }
  if (block.kind === 'subtitle') {
    console.log('字幕轨: ' + block.lan + '(' + (block.lanDoc || '') + ')');
    const text = (block.lines || []).map(subtitleRow).join('\n');
    console.log(text.slice(offset, offset + maxChars));
    if (offset + maxChars < text.length) console.log('续读：source=subtitle offset=' + (offset + maxChars));
    return;
  }
  if (block.kind === 'conclusion') {
    if (block.summary) console.log('AI 总结: ' + block.summary);
    if ((block.outline || []).length) {
      console.log('大纲:');
      for (const o of block.outline) console.log('- ' + clock(o.timestamp) + ' ' + (o.title || ''));
    }
    // AI 总结自带一份转写；已经有字幕轨了就别把同一段话打两遍。
    if (!skipLines && (block.lines || []).length) printTimed(block.lines, maxChars, '行');
    return;
  }
  if (block.kind === 'danmaku') {
    console.log('弹幕条数: ' + block.count + danmakuNote(block));
    printTimed(block.lines || [], maxChars, '条');
    return;
  }
  if (block.kind === 'chapters') {
    console.log('章节:');
    for (const c of (block.chapters || [])) console.log('- ' + clock(c.from) + '-' + clock(c.to) + ' ' + (c.content || ''));
  }
}

/** av 号换 bvid；其它原样返回。 */
async function resolveBvid(id) {
  if (/^av\d+$/i.test(id)) {
    const j = await api('https://api.bilibili.com/x/web-interface/view?aid=' + id.slice(2));
    return j?.data?.bvid || id;
  }
  return id;
}

/** 空结果时要说清是「这条链没取到」，别让人以为整个视频都没内容。 */
function emptyNote(mode, source) {
  if (source === 'danmaku') return '这个视频没有弹幕。';
  if (source === 'chapters') return '这个视频没有章节信息。';
  if (source === 'conclusion') return '服务端没有可用的 AI 总结（这个功能有账号级额度限制，也可能这个视频不支持）。';
  if (source === 'subtitle') return '服务端没有字幕轨（这个视频没配字幕，AI 字幕也没生成）。';
  if (mode === 'summary') return '服务端没有可用的 AI 总结（这个功能有账号级额度限制，也可能这个视频不支持）。';
  if (mode === 'transcript') return '服务端没有字幕轨（这个视频没配字幕，AI 字幕也没生成）。';
  return '服务端没有字幕轨，也没有弹幕或章节可用。';
}

async function cmdAnalyze(argv){
  let id=argv._[0];const mid=argOf(argv,'--mid','');
  if(mid){if(!/^\d+$/.test(mid))throw Error('UP 主 mid 应为数字');
    const j=await api(await signWbi('https://api.bilibili.com/x/space/wbi/arc/search',{mid,ps:5,pn:1,order:'pubdate'}));
    const newest=[...(j.data?.list?.vlist||[])].sort((a,b)=>Number(b.created)-Number(a.created))[0];
    if(j.code!==0||!newest?.bvid)throw Error('未找到该 UP 主可读取的最新投稿');id=newest.bvid;
  }
  const ref=await expandVideoRef(id),bvid=await resolveBvid(ref.id),resume=Number(argOf(argv,'--start',0));
  if(!Number.isSafeInteger(resume)||resume<0||resume%60!==0)throw Error('续读起点须照抄 next.start');
  const question=argOf(argv,'--question','').slice(0,500),mode=argOf(argv,'--mode','quick');
  console.log(JSON.stringify(await collectAnalysis({id:bvid,question,mode,start:resume,focus:ref.time}, {
    resolve:(id,start)=>resolver.resolve(id,{mode:'auto',start,words}),read:localSpeech,readBatch:batchSpeech,cached:(meta,t)=>lookupSpeech(ROOT,meta,t,asr),chapters:async(meta)=>(await resolver.tryChapters(meta))?.chapters||[],
    frameTimes:({bvid})=>{if(!framesEnabled(ROOT)||!/^BV[0-9A-Za-z]{10}$/.test(bvid))return [];try{return fs.readdirSync(path.join(ROOT,'data','frames',bvid)).filter(n=>/^\d+\.jpg$/.test(n)).map(n=>parseInt(n))}catch{return []}}
  })));
}

async function cmdSubtitle(argv) {
  const id = argv._[0];
  if (!id) return console.log('需要 bvid/av 号');
  const rawMode = argOf(argv, '--mode', 'auto');
  const rawSource = argOf(argv, '--source', 'auto');
  const mode = SUBTITLE_MODES.has(rawMode) ? rawMode : 'auto';
  const source = SUBTITLE_SOURCES.has(rawSource) ? rawSource : 'auto';
  const rawFilter = argOf(argv, '--filter', 'auto');
  const filter = DANMAKU_FILTERS.has(rawFilter) ? rawFilter : 'auto';
  const maxChars = Math.max(500, Math.min(Number(argOf(argv, '--chars', 8000)) || 8000, 20000));
  const maxTries = Math.max(1, Math.min(Number(argOf(argv, '--max-tries', 10)) || 10, 30));
  const ref=await expandVideoRef(id), bvid=await resolveBvid(ref.id);
  const start=Number(argOf(argv,'--start',ref.time));
  let offset = Math.max(0, Math.floor(Number(argOf(argv,'--offset',0)) || 0));
  const r = await resolver.resolve(bvid, { mode, source, maxTries, filter, words, start });
  if(start>0 && !offset){const sub=r.blocks.find(b=>b.kind==='subtitle');if(sub){for(const l of sub.lines){if((l.to??l.from)>=start)break;offset+=subtitleRow(l).length+1}}}
  const progress=readingPage(r,offset,maxChars);
  if(framesEnabled(ROOT)&&progress.range&&/^BV[0-9A-Za-z]{10}$/.test(bvid)){
    try{progress.cachedFrameTimes=fs.readdirSync(path.join(ROOT,'data','frames',bvid)).filter(n=>/^\d+\.jpg$/.test(n)).map(n=>parseInt(n)).filter(t=>t>=progress.range[0]&&t<=progress.range[1]).sort((a,b)=>a-b)}catch{progress.cachedFrameTimes=[]}
  }
  const finish=()=>{if(argOf(argv,'--format','')==='page')console.log('@bili-page '+JSON.stringify(progress))};
  const notes = [r.trackNote,r.asrNote].filter(Boolean);
  if (!r.ok) {
    if (!r.meta) {console.log('失败: ' + (r.reason || '取不到视频信息'));return finish()}
    printEmpty(r.meta, [...notes, source === 'asr' ? '没有取得本机转写。' : emptyNote(mode, source)].join('\n'));return finish();
  }
  printHead(r.meta, r.blocks.map(sourceLabel));
  for (const note of notes) console.log(note);
  const hasSubtitle = r.blocks.some((b) => b.kind === 'subtitle');
  for (const block of r.blocks) {
    if (r.blocks.length > 1) console.log('');
    printBlock(block, maxChars, hasSubtitle, offset, r.meta.duration);
  }
  finish();
}

async function cmdDanmaku(argv) {
  const id = argv._[0];
  if (!id) return console.log('需要 bvid/av 号');
  const n = Math.max(1, Math.min(Number(argOf(argv, '--n', 50)) || 50, 200));
  const segments = Math.max(1, Math.min(Number(argOf(argv, '--segments', 10)) || 10, 20));
  const rawFilter = argOf(argv, '--filter', 'auto');
  const filter = DANMAKU_FILTERS.has(rawFilter) ? rawFilter : 'auto';
  const bvid = await resolveBvid(id);
  const r = await resolver.resolve(bvid, { mode: 'auto', source: 'danmaku', segments, filter, words });
  if (!r.ok) {
    if (!r.meta) return console.log('失败: ' + (r.reason || '取不到视频信息'));
    return printEmpty(r.meta, '这个视频没有弹幕。');
  }
  const block = r.blocks[0];
  printHead(r.meta, [sourceLabel(block)]);
  console.log('弹幕条数: ' + block.count + danmakuNote(block));
  const all = block.lines || [];
  const shown = all.slice(0, n);
  for (const line of shown) console.log('[' + dur(Math.floor(Number(line.from) || 0)) + '] ' + line.content);
  if ((block.count || 0) > shown.length) console.log('…（共 ' + block.count + ' 条，已显示前 ' + shown.length + ' 条）');
}

async function cmdChapters(argv) {
  const id = argv._[0];
  if (!id) return console.log('需要 bvid/av 号');
  const bvid = await resolveBvid(id);
  const r = await resolver.resolve(bvid, { mode: 'auto', source: 'chapters' });
  if (!r.ok) {
    if (!r.meta) return console.log('失败: ' + (r.reason || '取不到视频信息'));
    return printEmpty(r.meta, '这个视频没有章节信息。');
  }
  printHead(r.meta, [sourceLabel(r.blocks[0])]);
  printBlock(r.blocks[0], 20000);
}


/** 弹幕过滤词表：面板、CLI、agent 工具共用这一份。 */
async function cmdWords(argv) {
  const action = String(argv._[0] || 'list');
  const tier = argOf(argv, '--tier', 'hard') === 'soft' ? 'soft' : 'hard';
  if (action === 'list') {
    const w = readWordsIn(DATA);
    console.log('# 弹幕过滤词表' + (w.builtIn ? '（内置默认，还没自定义过）' : '（自定义）'));
    console.log('文件: ' + path.join(DATA, 'danmaku-words.json') + (w.updatedAt ? ' | 更新于 ' + w.updatedAt : ''));
    console.log('生效中的硬噪音（任何档都丢）' + w.hard.length + ' 条：');
    for (const x of w.hard) console.log('  - ' + x + (w.custom.hard.includes(x) ? '  [我的]' : ''));
    console.log('生效中的口头禅（只有严格档丢）' + w.soft.length + ' 条：');
    for (const x of w.soft) console.log('  - ' + x + (w.custom.soft.includes(x) ? '  [我的]' : ''));
    if (w.removed.hard.length || w.removed.soft.length) {
      console.log('已屏蔽的内置词（不再丢）：' + w.removed.hard.concat(w.removed.soft).join('、'));
    }
    if (w.custom.hard.length || w.custom.soft.length) {
      console.log('我加的词（按包含匹配）：');
      for (const x of w.custom.hard.concat(w.custom.soft)) console.log('  * ' + x);
    }
    return;
  }
  if (action === 'reset') {
    const w = resetWordsIn(DATA);
    console.log('已恢复内置默认词表（硬噪音 ' + w.hard.length + ' 条，口头禅 ' + w.soft.length + ' 条）');
    return;
  }
  const current = readWordsIn(DATA);
  let next = current;
  if (action === 'add') {
    const word = String(argv._[1] || '').trim();
    if (word === '') return console.log('要加的词是空的');
    const lower = word.toLowerCase();
    const builtIn = defaultWords()[tier].some((x) => x.toLowerCase() === lower);
    const wasShielded = current.removed[tier].some((x) => x.toLowerCase() === lower);
    const wasMine = current.custom[tier].some((x) => x.toLowerCase() === lower);
    next = addWord(current, tier, word);
    if (wasShielded) console.log('已取消屏蔽（这个内置词又开始丢了）：' + word);
    else if (wasMine) console.log('已经在我的词里了：' + word);
    else if (builtIn) console.log('这是内置词，本来就丢：' + word);
    else console.log('已加入（' + tier + '，按包含匹配）：' + word);
  } else if (action === 'remove') {
    const word = String(argv._[1] || '').trim();
    if (word === '') return console.log('要删的词是空的');
    const lower = word.toLowerCase();
    const builtIn = defaultWords()[tier].some((x) => x.toLowerCase() === lower);
    const wasMine = current.custom[tier].some((x) => x.toLowerCase() === lower);
    next = removeWord(current, tier, word);
    if (builtIn) console.log('已屏蔽（内置词以后不再丢）：' + word);
    else if (wasMine) console.log('已删除：' + word);
    else console.log('本来就没有：' + word);
  } else if (action === 'edit') {
    const oldWord = String(argv._[1] || '').trim();
    const newWord = String(argv._[2] || '').trim();
    if (oldWord === '' || newWord === '') return console.log('要改成什么？用法：words edit <旧词> <新词> [--tier hard|soft]');
    const lowerOld = oldWord.toLowerCase();
    const wasBuiltIn = defaultWords()[tier].some((x) => x.toLowerCase() === lowerOld);
    next = replaceWord(current, oldWord, newWord, tier);
    if (wasBuiltIn) console.log('已改：' + oldWord + ' -> ' + newWord + '（内置词被换成你的词，旧的内置词已屏蔽）');
    else console.log('已改：' + oldWord + ' -> ' + newWord);
  } else {
    console.log('用法: words list | add <词> | remove <词> | edit <旧词> <新词> | reset   （--tier hard|soft）');
    return;
  }
  const saved = writeWordsIn(DATA, next);
  console.log('已保存（生效：硬噪音 ' + saved.hard.length + ' 条，口头禅 ' + saved.soft.length + ' 条；我加的 ' + saved.custom.hard.length + '/' + saved.custom.soft.length + ' 条）');
}
async function cmdFrames(argv) {
  const bv=argv._[0], list=argOf(argv,'--times',null), start=Number(argOf(argv,'--start',0));
  let meta,media;
  const load=async()=>{
    if(!media){
      meta??=await resolver.viewMeta(bv);
      const j=await api(await signWbi('https://api.bilibili.com/x/player/wbi/playurl',{bvid:bv,cid:meta.cid,qn:64,fnval:16}));
      const tracks=j.data?.dash?.video || [];const best=tracks.filter(v=>v.height<=720).sort((a,b)=>b.height-a.height)[0] || tracks[0];
      if(!best)throw Error('当前视频没有可读的 DASH 画面');
      media=frameMedia(selectAudioUrl(tracks.filter(v=>v.height===best.height)),UA);
    }return media;
  };
  const result=await capture(ROOT,bv,{start,purpose:argOf(argv,'--purpose',list===null?'diagram':'followup'),times:list===null?undefined:String(list).split(',').map(Number)}, {
    duration:async()=>{meta=await resolver.viewMeta(bv);return meta.duration},scan:async(...args)=>(await load()).scan(...args),shot:async(...args)=>(await load()).shot(...args)
  });console.log(JSON.stringify(result));
}
async function cmdPlayurl(argv) {
  const id = argv._[0];
  const qn = argOf(argv, '--qn', '80');
  const v = await api(`https://api.bilibili.com/x/web-interface/view?bvid=${id}`);
  if (v.code !== 0) return console.log('失败: ' + v.message);
  const j = await api(await signWbi('https://api.bilibili.com/x/player/wbi/playurl', { bvid: v.data.bvid, cid: v.data.cid, qn, fnval: 16, fourk: 1 }));
  if (j.code !== 0) return console.log('失败: ' + j.message);
  const d = j.data;
  const vq = d.dash?.video || [];
  console.log(`清晰度支持: ${(d.accept_quality || []).join(',')}`);
  for (const s of vq.slice(0, 4)) console.log(`  qn=${s.id} ${s.width}x${s.height} ${Math.round(s.bandwidth / 1000)}kbps`);
  if (vq[0]) console.log('示例地址: ' + vq[0].baseUrl.slice(0, 100) + '...');
}

function argOf(argv, name, dflt) {
  const raw = Array.isArray(argv?.raw) ? argv.raw : argv;
  const i = raw.indexOf(name);
  if (i >= 0 && raw[i + 1] !== undefined && !String(raw[i + 1]).startsWith('--')) return raw[i + 1];
  return dflt;
}

async function main() {
  const raw = process.argv.slice(2);
  const cmd = raw[0];
  const rest = raw.slice(1);
  const positional = rest.filter((a) => !a.startsWith('--'));
  const argv = { raw, _: positional, indexOf: (x) => raw.indexOf(x) };
  const table = { analyze:cmdAnalyze, frames: cmdFrames, login: cmdLogin, me: cmdMe, search: cmdSearch, info: cmdInfo, hot: cmdHot, rank: cmdRank, comments: cmdComments, up: cmdUp, feed: cmdFeed, dynamic: cmdDynamic, history: cmdHistory, subtitle: cmdSubtitle, danmaku: cmdDanmaku, chapters: cmdChapters, words: cmdWords, article: cmdArticle, playurl: cmdPlayurl };
  const fn = table[cmd];
  if (!fn) { console.log('commands: ' + Object.keys(table).join(', ')); process.exit(1); }
  await fn({ ...argv, _: positional, indexOf: (x) => raw.indexOf(x) });
}

main().catch((e) => { console.error('ERR ' + e.message); process.exit(1); });
