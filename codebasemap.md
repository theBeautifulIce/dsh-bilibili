# dsh-bilibili 代码图谱

> 维护约定：改完代码同步更新本图；同一仓库只留这一份。行号会随改动漂移，以文件为准。

## 一句话

给 DSH 的 agent 一双看 B 站的眼睛（只读），并把 agent 看过的记成「七七的足迹」给主人看。

## 目录

```
bili.mjs                抓取与打印的唯一真相源（Node ESM，命令行可直接跑）
subtitle-resolver.mjs    视频内容解析链：字幕轨→AI 总结→弹幕→章节（防串台校验）
danmaku-filter.mjs      弹幕去噪规则（auto/strict/off 三档，纯规则不联网）
danmaku-words.mjs       过滤词表存储层（内置词/我的词/已屏蔽，v2 格式）
subtitle-research.md     AI 字幕技术探索报告（覆盖率/命中判据/限制）
probe.mjs               接口连通性探针
probe-subtitle.mjs      字幕链路 CLI 探针
vendor/qrcode.js        扫码登录用的二维码生成（Kazuhiko Arase, MIT）
plugin/index.js         插件主体：注册 14 个只读工具 + 挂侧边栏接口 + 记足迹
plugin/client.js        侧边栏面板（无构建，浏览器直跑）
plugin/lib/api.js       HTTP 接口（命令白名单 + 回环校验）
plugin/lib/activity.js  足迹模块（写读 jsonl + 解析 bili.mjs 输出）
plugin/lib/words.js     过滤词表读写（add/remove/edit/reset）
plugin/cordis.patch.yml bundle 注入补丁
plugin/package.json     插件清单（files 必须列全 lib/*.js）
test/activity.test.mjs  足迹解析/写读/接口自测
test/tool.test.mjs      端到端：假 ctx 挂插件，真跑一次工具
test/resolver.test.mjs  解析链自测（假 fetch，不联网）
test/danmaku-filter.test.mjs 弹幕去噪自测（不联网）
test/words.test.mjs    过滤词表自测（不联网）：存储层 + 插件侧 + /words 接口
test/panel.test.mjs    面板自测（不联网）：React 替身渲染「过滤词表」页签
test/panel-api.test.mjs 面板↔接口契约自测（不联网）：真 HTTP + 真路由 + 面板自己的 callWords/mutateWords
live-accept.mjs      重启 DSH 后的一键验收脚本（打本机回环）
data/                   登录态 cookies.json + 足迹 activity.jsonl（gitignore）
```

## 两条入口，一条脚本

```
agent 工具调用 ─┐
                ├─→ plugin/index.js ─→ spawn node bili.mjs ─→ stdout ─┐
侧边栏面板 ─────┘        │                                             │
                         ├─→ appendActivity() ─→ data/activity.jsonl    │
                         └─→ mountApi() /dsh-bilibili/api ─────────────┘
```

- 工具与面板**共用同一个 `bili.mjs`**，所以两边看到的内容必然一致。
- 面板的浏览**不入足迹**；只有 agent 的工具调用入账（埋点只在 `plugin/index.js` 的 `execute()` 里）。

## 关键位置

| 位置 | 作用 |
| --- | --- |
| `plugin/index.js:32` | `READONLY_TOOLS`：14 个工具，每个含 `parameters`（模型看得到的 schema）与 `build(args)`（拼 CLI 参数） |
| `plugin/index.js:234` | `apply(ctx, config)`：注册工具、挂接口、装 effect 清理 |
| `plugin/index.js:263-300` | 工具包装：`build → 串行 steps → runScript → 拼 parts → buildRecord → appendActivity` |
| `plugin/index.js:353` | `runScript`：spawn `process.execPath` + `ELECTRON_RUN_AS_NODE=1` + `NO_PROXY=*` |
| `plugin/lib/api.js:17` | `API_PATH = '/dsh-bilibili/api'`（prefix 路由） |
| `plugin/lib/api.js:19` | `ACTIVITY_PATH = '/dsh-bilibili/api/activity'`（GET，读本机足迹） |
| `plugin/lib/api.js:21` | `WORDS_PATH = '/dsh-bilibili/api/words'`（GET 读 / POST 改，本机词表） |
| `plugin/lib/api.js:78` | `handleWords`：回环校验 → GET 读词表 / POST 改词表；非 POST 且非 GET → 405 |
| `plugin/lib/api.js:61` | `handleActivity`：回环校验 → limit 钳位 → `readActivity` |
| `plugin/lib/api.js:113` | `handle`：POST + args 数组 + `ALLOWED` 白名单（15 条：14 条只读 + `words` 只改本机词表）+ `ARG_PATTERN` 校验 |
| `plugin/lib/api.js:150` | `isTrustedRequest`：只信回环；`sec-fetch-site: cross-site` 一律拒 |
| `plugin/lib/activity.js:15` | `ACTIONS`：工具 → 人话动作（搜索/看详情/读评论…） |
| `plugin/lib/activity.js:32` | `activityFile(scriptPath)` → `<脚本同级>/data/activity.jsonl` |
| `plugin/lib/activity.js:36` | `appendActivity`：追加一行 JSON；超 4MB 滚动为 `.1` |
| `plugin/lib/activity.js:50` | `readActivity`：倒序读，**最近的排最前**；坏行跳过 |
| `plugin/lib/activity.js:77` | `summarize`：按 bili.mjs 的几种排版抽出 `{id,title}` 条目；字幕/弹幕/章节取首行 `# 标题` |
| `plugin/lib/activity.js:144` | `buildRecord`：拼一条足迹记录 |
| `plugin/client.js:21` | `apiCandidates(path)`：origin / baseURI / `__DSH_TRANSPORT__.streamBaseUrl` 三处兜底 |
| `plugin/client.js:46` | `call(args)`：POST `{args}` |
| `plugin/client.js:67` | `callActivity(limit)`：GET 足迹 |
| `plugin/client.js:84` | `callWords()`：GET 词表 |
| `plugin/client.js:101` | `mutateWords(body)`：POST 词表 |
| `plugin/client.js:215` | `TABS`：推荐/动态/历史/热门/排行/账号 + 「七七的足迹」+「过滤词表」 |
| `plugin/client.js:122` | `packWords`：把 `/words` 返回值规整成面板要的形状 |
| `plugin/client.js:315` | `WordsView`：我的词（增/改/删）+ 内置词（屏蔽）+ 已屏蔽（恢复） |
| `plugin/client.js:265` | `ActivityView`：按天分组的时间线，条目带 B 站链接 |
| `plugin/client.js:451` | `BiliPage`：面板主组件 |

## bili.mjs 的排版（解析器认的就是这些）

| 命令 | 输出形状 |
| --- | --- |
| `me` | `已登录: 名字 (mid 123) 等级 6 硬币 3631.7 会员 1` |
| `hot/rank/feed/up/search(视频)` | `# 标题` + `  1. BV1xx  12.3万  33:34  2026-11-08  UP  |  标题` |
| `search --type article` | `# 标题` + `  1. cv53684301  1.2万阅读  500赞  ...  作者  |  标题` |
| `search --type user` | `名字  [mid 123]  10万粉  20作` |
| `search --type all` | `## video` + `  标题  [BV1xx]` |
| `info` | 首行标题，次行 `bvid BVxx \| av… \| UP (mid) \| 分区 … \| 时长 \| 日期` |
| `article` | 首行标题，次行 `作者 … 专栏 cv123`，随后 `---` 与正文 |
| `comments` | `# 评论 (共 N 条)` + `- 用户 (赞 n) 时间: 内容` |
| `dynamic` | `# 关注动态` + `- 名称 时间 \| 标题 [BVxx] \| 简介` |
| `history` | `# 观看历史` + `- 时间 标题 [BVxx] 进度 x / y` |
| `subtitle` | `# 标题` + `bvid … | 来源 …` + `字幕轨: lan(文档)` + 时间轴行 |
| `danmaku` | `# 标题` + `弹幕条数: N（原始 M 条，过滤掉 K 条：笑声276、过短334…）` + 时间轴行 |
| `chapters` | `# 标题` + `章节:` + `- mm:ss-mm:ss 内容` |
| `words` | `# 弹幕过滤词表（自定义）` + `生效中的硬噪音 N 条：` + `- 词  [我的]` + `已屏蔽的内置词：…` + `我加的词（按包含匹配）：` |

## 约束（改代码前先看）

- **对 B 站只读**：不注册任何写 B 站的工具；`ALLOWED` 里除 `words` 外全是读取类命令，`words` 只改本机词表文件。
- **安全**：接口只信回环/同源；参数走字符白名单；日志与足迹只落本机，`data/` 不入库。
- **宿主可以自己解**：`D:\aboutAI\deepseekharness-desktop\resources\app.asar` 是 213MB 打包文件，但能自己解：头 16 字节，`headerSize = readUInt32LE(12)`，header JSON 在偏移 16，数据偏移 = 16 + headerSize + entry.offset，目录树在 `header.files` 递归（scoped 路径用 `/` 分隔）。已用它读过 `dsh/node_modules/@deepseek-ai/dsh-client-modules/lib/index.js`（前端 bundle rev 算法）和 `dsh-desktop-host/lib/index.js`。
- **改代码分两种**：宿主侧（`plugin/index.js` 工具注册、`plugin/lib/api.js` 路由、`plugin/lib/words.js` 挂载）是启动时 import 的模块，**改完必须重启 DSH**；CLI 侧（`bili.mjs` / `danmaku-filter.mjs` / `danmaku-words.mjs`）每次 spawn 都读盘，改完立刻生效。热重载对 `link:` 软链的外部插件目录无效（`dsh-hmr` 只对 loader 认识的 module subtree 生效，profile 也没启用 hmr bundle）。
- **前端 bundle 不用重启**：`GET /plugins/??dsh-bilibili/client.js&rev=<rev>` 是按请求读盘的。rev ＝ `sha1("plugin-artifact\0" + "<字节数>:<mtimeMs>" + "<字节数>:<ctimeMs>" + "<字节数>:<size>")` 的 hex 前 12 位；自己按 client.js 的 mtime/ctime/size 算最准（Code Cache 里 grep 到的 rev 是浏览器上次加载过的旧值，会 404）。
- **运行脚本要 `NO_PROXY=*`**，否则请求走系统代理失败。
- **字幕轨会串台**：`/x/player/v2` 会随机返回别的视频的字幕轨。只接受 id_str 与 `view.subtitle.list` 对得上的轨；列表为空时一条都不收（详见 `subtitle-research.md`）。
- **弹幕不是口播**：弹幕是观众留言。解析链在 `--mode transcript` 下不允许拿弹幕兜底。
- **弹幕默认去噪**：`danmaku-filter.mjs` 丢掉纯笑声/纯符号/纯数字/纯字母/纯表情/口水词/过短/重复；三档 `auto`（默认）/`strict`/`off`，由 `--filter` 或工具参数 `filter` 控制。服务端返回的弹幕不按时间排，`tryDanmaku` 会先按时间排序再过滤（重复留最早那条）。
- **词表是唯一的写入口**：`/dsh-bilibili/api/words` 只改本机 `data/danmaku-words.json`，不碰 B 站账号。内置词＝精确匹配；「我的词」＝包含匹配。删内置词＝屏蔽（进 `removed`），再加回来＝取消屏蔽。判定顺序：硬档自定义 → 硬档内置 → 软档自定义 → 软档内置（硬档压过软档）。
