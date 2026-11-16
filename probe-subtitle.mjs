// probe-subtitle.mjs — 复现探针：跑一遍 B 站字幕四级解析链，打印每一级拿到了什么
// 用法：node probe-subtitle.mjs BV1h3W76wEem [maxTries]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createResolver } from './subtitle-resolver.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const bvid = process.argv[2] || 'BV1h3W76wEem';
const maxTries = Number(process.argv[3] || 10);

function readCookieHeader() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cookies.json'), 'utf8'));
    const c = raw.cookies || raw;
    return Object.entries(c).map(([k, v]) => k + '=' + v).join('; ');
  } catch (e) {
    console.error('读不到 data/cookies.json，先跑 node bili.mjs login 扫码登录');
    process.exit(1);
  }
}

const R = createResolver({ readCookieHeader });
console.log('解析', bvid, '(maxTries=' + maxTries + ') ...');
const t0 = Date.now();
const r = await R.resolve(bvid, {
  maxTries,
  onProgress: (p) => console.log('   · 进度:', JSON.stringify(p)),
});
console.log('\n=== 结果 ===');
console.log('  标题      :', r.title);
console.log('  UP        :', r.owner, '| 时长', r.duration + 's');
console.log('  来源      :', r.source, '| isAi =', r.isAi, '| lan =', r.lan);
console.log('  字幕轨元数据:', r.tracks?.length ? JSON.stringify(r.tracks) : '（服务端无字幕轨）');
if (r.summary) console.log('  AI 总结   :', String(r.summary).slice(0, 200));
if (r.outline?.length) {
  console.log('  大纲      :');
  for (const o of r.outline) console.log('    -', o.title, '@', o.timestamp + 's');
}
if (r.chapters?.length) {
  console.log('  章节      :');
  for (const c of r.chapters) console.log('    -', c.from + '-' + c.to + 's', c.content);
}
if (r.lines?.length) {
  console.log('  内容行数  :', r.lines.length);
  for (const l of r.lines.slice(0, 20)) {
    console.log('    [' + Math.floor(l.from) + 's] ' + l.content);
  }
  if (r.lines.length > 20) console.log('    ...（共 ' + r.lines.length + ' 行）');
}
console.log('  耗时      :', (Date.now() - t0) + 'ms');
if (!r.ok) console.log('  失败原因  :', r.reason);
