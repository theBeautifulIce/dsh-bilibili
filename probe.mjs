// Probe: which bilibili web APIs answer from this machine, anonymously.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function hit(name, url, headers = {}) {
  try {
    const r = await fetch(url, {
      headers: {
        'User-Agent': UA,
        'Referer': 'https://www.bilibili.com/',
        'Accept': 'application/json, text/plain, */*',
        ...headers,
      },
    });
    const text = await r.text();
    let code = null, msg = null, extra = '';
    try {
      const j = JSON.parse(text);
      code = j.code; msg = j.message ?? j.msg;
      if (j.data) extra = Object.keys(j.data).slice(0, 8).join(',');
    } catch { extra = text.slice(0, 80).replace(/\s+/g, ' '); }
    console.log(`${name.padEnd(22)} HTTP ${r.StatusCode ?? r.status} code=${code} msg=${msg} dataKeys=[${extra}]`);
    return { ok: r.ok, code, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  } catch (e) {
    console.log(`${name.padEnd(22)} ERR ${e.message}`);
    return { ok: false };
  }
}

const BV = 'BV1GJ411x7h7';
await hit('nav', 'https://api.bilibili.com/x/web-interface/nav');
await hit('view', `https://api.bilibili.com/x/web-interface/view?bvid=${BV}`);
await hit('popular', 'https://api.bilibili.com/x/web-interface/popular?ps=20&pn=1');
await hit('ranking', 'https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all');
await hit('reply', `https://api.bilibili.com/x/v2/reply?type=1&oid=170001&pn=1&ps=5&sort=1`);
await hit('search(no-wbi)', 'https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=%E7%BC%96%E7%A8%8B');
await hit('search(all)', 'https://api.bilibili.com/x/web-interface/wbi/search/all/v2?keyword=%E7%BC%96%E7%A8%8B');
await hit('online', 'https://api.bilibili.com/x/web-interface/online');
await hit('player.wbi.v2', `https://api.bilibili.com/x/player/wbi/v2?bvid=${BV}&cid=0`);
await hit('view.webpage', 'https://api.bilibili.com/x/web-interface/view/detail?bvid=' + BV);
