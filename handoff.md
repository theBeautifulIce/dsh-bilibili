# handoff —— dsh-bilibili

> 交接给下一个接手的（包括未来的我）。现状、验证过什么、还没做什么，都写在这。

## 这个仓库是干什么的

给 DSH 的 agent 一双看 B 站的眼睛：12 个只读工具（搜索、详情、评论、推荐、动态、历史、热门、排行、UP 投稿、专栏、字幕、账号）＋ 一个侧边栏面板。**只读**：不点赞、不投币、不收藏、不转发、不留言、不发弹幕。

抓取逻辑全在 `bili.mjs`，工具与面板共用它，所以两边看到的内容必然一致。

## 挂载方式

`C:\Users\ASUS\.dsh\profiles\desktop\package.json` 里：

```json
"dsh-bilibili": "link:D:/aboutAI/dsh-bilibili/plugin"
```

`dsh.profile.bundles` 含 `dsh-bilibili`。所以**改这个仓库的文件就是改挂载源**，不需要重装。

- 插件在宿主启动时装载（服务端代码 + 前端 bundle 都是），**改完要重启 DSH 才生效**。
- 别手改 profile 的 package.json，别往 node_modules 建 junction，别在 DSH 运行时跑 `pnpm install`（2026-11-07 出过事故，见 README）。

## 本轮做完了什么（2026-11-10 13:22 起）

主人要求：「优化下给你用的 B 站插件，目前里面展示的是我能通过插件看到些什么，我希望能增加我能看到你都看了些什么」。

于是加了「七七的足迹」：

1. `plugin/lib/activity.js`（新）
   - `appendActivity(scriptPath, record)` 往 `<脚本同级>/data/activity.jsonl` 追加一行；超 4MB 滚动成 `.1`；写失败不影响工具调用。
   - `readActivity(scriptPath, limit)` 倒序读，**最近的排最前**；坏行跳过。
   - `summarize(tool, args, text)` 按 bili.mjs 的排版把输出压成 `{id,title}` 条目（认得编号列表、动态行、历史行、综合搜索行、UP 主行）。
   - `buildRecord(...)` 拼一条记录：时间、工具、动作、目标、标题、总数、条目、耗时、成功与否。
2. `plugin/index.js`：工具 `execute()` 里埋点（`plugin/index.js:205-243`）——只在 agent 走工具时入账，主人自己在面板点的浏览不算。
3. `plugin/lib/api.js`：新增 `GET /dsh-bilibili/api/activity`（回环校验照旧，`limit` 钳到 200）。
4. `plugin/client.js`：面板多一个「七七的足迹」页签，按天分组的时间线，条目带 B 站链接，可刷新；顶部提示语也加了一句。
5. `plugin/package.json`：版本 0.2.0，`files` 补 `lib/activity.js`。
6. 测试：`test/activity.test.mjs`（27 项断言）、`test/tool.test.mjs`（端到端，假 ctx 真跑工具）。
7. 文档：`README.md`、`plugin/README.md`、本文件、`codebasemap.md`。

## 怎么验

```powershell
cd D:\aboutAI\dsh-bilibili
node test/activity.test.mjs    # 解析/写读/接口
node test/tool.test.mjs        # 端到端：会真跑一次搜索，并往 data/activity.jsonl 追一条
node bili.mjs hot --n 3        # 直接看脚本（pwsh 里先 $env:NO_PROXY='*'）
```

2026-11-10 13:29 实测：两个测试文件全部通过；端到端那条足迹内容正确（工具 bili_search、动作 搜索、目标 影之刃零、3 条条目、860ms）。

## 还没做的

- **重启 DSH 后**主人才能在面板里看到「七七的足迹」页签。重启会短暂断掉 QQ 通道；按守则，重启后一次性唤醒排在 **2 分钟后**。
- 足迹目前只在工具调用时产生。如果主人想连「我读了面板里打开的内容」也算，那是另一个口径，得先跟他确认。

## 坑（改之前先看）

- `plugin/client.js` 是浏览器直跑的模块，改完必须重启 DSH 才有效果；本机调试可用 `node --check`（复制成 `.mjs` 再查，`.js` 会被当 CommonJS 报 import 错）。
- 跑脚本必须 `NO_PROXY=*`；`runScript` 里已经带了。
- `data/` 已 gitignore：cookies.json（真凭据）和 activity.jsonl 都不会入库。
- 面板链接用 `target="_blank"`；若宿主拦住外链，改用「复制」兜底。
- 宿主源码不可读（app.asar 打包），别指望能翻出 DSH 内部实现。
