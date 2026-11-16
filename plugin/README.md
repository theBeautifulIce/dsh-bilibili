# dsh-bilibili

给管家一双看 B 站的眼睛。**只读**：能搜索、看视频详情与评论、看首页推荐/热门/排行/关注动态/观看历史、读视频内容（字幕/AI 总结/弹幕/章节），不点赞、不投币、不收藏、不转发、不留言、不发弹幕。

## 结构

```
bili.mjs              实体都在这里：登录、抓取、打印（命令行可直接跑）
subtitle-resolver.mjs  视频内容解析链：字幕轨 → AI 总结 → 弹幕 → 章节（防串台校验在这里）
danmaku-filter.mjs    弹幕去噪：丢掉哈哈/问号/666 这类没信息量的弹幕
danmaku-words.mjs     过滤词表存储层（内置词/我的词/已屏蔽），存 data/danmaku-words.json
plugin/index.js       插件主体：注册只读工具 + 挂侧边栏接口 + 记足迹
plugin/client.js      左侧边栏的「B站」图标和整页（无构建，浏览器直跑）
plugin/lib/api.js     侧边栏接口 /dsh-bilibili/api（命令白名单 + 回环校验）、/dsh-bilibili/api/activity（足迹）、/dsh-bilibili/api/words（词表）
plugin/lib/activity.js  足迹模块：写读 activity.jsonl、解析 bili.mjs 输出
plugin/lib/words.js     过滤词表读写（面板用）：加/删/改/恢复默认
plugin/cordis.patch.yml
data/cookies.json     登录态（扫码后写入，插件只读复用）
data/activity.jsonl   足迹日志（agent 看过什么；.gitignore，不入库）
```

工具与侧边栏面板调用的是同一个 `bili.mjs`，所以两边看到的内容一定一致。

## 七七的足迹（0.2.0 起）

面板多了一个「七七的足迹」页签：agent 每调用一次只读工具，就往 `data/activity.jsonl` 追一条（时间、动作、目标、标题、条目、耗时）。主人打开面板就能看见「我都看了些什么」，条目带 B 站链接，可点开。

- 只有 agent 的工具调用入账；主人在面板里自己点的浏览不算。
- 只写本机文件，不碰账号，不入库；超过 4MB 自动滚动一份旧的。
- 改插件要重启 DSH 才生效（服务端代码与前端 bundle 都是启动时装载）。

## 读视频内容（0.3.0 起）

工具 `bili_subtitle` 按 **字幕轨 → AI 总结 → 弹幕 → 章节** 降级取内容；`bili_danmaku` 单独读弹幕。弹幕是观众留言不是口播，脚本会标明，agent 也不该把它当视频里说的话。

## 弹幕去噪（0.3.1 起）

弹幕里一半是刷屏噪音（哈哈、？？、666、已缓存、前排…），全灌进上下文会挤掉真正有信息量的讨论。现在弹幕默认过一遍规则过滤：

- 工具参数 `filter`：`auto`（默认）/ `strict` / `off`；
- 面板「看弹幕」旁边多一个下拉：弹幕：过滤 / 弹幕：严格 / 弹幕：原始；
- 输出会写明「原始 N 条，过滤掉 M 条：笑声276、过短334…」，agent 一眼知道丢了多少；
- 被丢的只是没信息量的噪音，带正文的行（「这不是常规操作吗？哈哈哈哈哈哈」）不会被误伤。

实测（BV19uW76YE7B，2296 条原始弹幕）：`auto` 留 1341 条，`strict` 留 923 条，`off` 全给。

## 过滤词表（0.4.0 起）

规则挡不住的词，主人可以自己加。面板多一个「过滤词表」页签：

- **我加的词**：按「包含」匹配，加了「忠诚」，「忠诚！」「忠诚啊」都会丢。可增/改/删；分两档 —— `hard`（任何过滤档都丢）/ `soft`（只有严格档丢）。
- **内置词**：插件自带的，可「屏蔽」（以后不再丢它），随时能恢复。内置词是精确匹配，避免短词误伤。
- 改一次，**面板看弹幕、agent 读弹幕、命令行读弹幕**三处都生效。
- 存在本机 `data/danmaku-words.json`（`data/` 已 gitignore，不入库）；删掉文件就回到内置默认。
- 命令行：`node bili.mjs words list|add|remove|edit|reset`；agent 工具：`bili_danmaku_words`。

这是插件唯一的写入口，只动本机文件，不碰 B 站账号。

改完什么时候生效：`plugin/client.js`（面板）不用重启，bundle 按请求读盘；`plugin/index.js`（工具注册）和 `plugin/lib/api.js`（路由）是启动时加载的模块，改完要重启 DSH。

## 命令行

```
node D:\aboutAI\dsh-bilibili\bili.mjs login      # 扫码登录（起本地 8777 页面，过期自动换码）
node D:\aboutAI\dsh-bilibili\bili.mjs me
node D:\aboutAI\dsh-bilibili\bili.mjs feed --n 10
node D:\aboutAI\dsh-bilibili\bili.mjs search 影之刃零 --n 10
node D:\aboutAI\dsh-bilibili\bili.mjs info BV1xx411c7mD
node D:\aboutAI\dsh-bilibili\bili.mjs subtitle BV1xx411c7mD   # 字幕→AI总结→弹幕→章节
node D:\aboutAI\dsh-bilibili\bili.mjs danmaku BV1xx411c7mD --n 50
node D:\aboutAI\dsh-bilibili\bili.mjs danmaku BV1xx411c7mD --n 50 --filter strict
```

在 DSH 的 pwsh 里跑必须先 `$env:NO_PROXY='*'`，否则请求会走代理失败。

## 安装（重要）

**不要手改 profile 的 `package.json`，不要往 `node_modules` 里建 junction，也不要在 DSH 运行时跑 `pnpm install`。**
2026-11-07 我就是这么干的：pnpm 先清空 `node_modules`，文件被运行中的 DSH 占着删不掉，清到一半失败，好几个 bundle 变成「未安装」，DSH 下次启动直接组装不起来。

正确做法：走插件市场的本地安装入口（和 dsh-memory-plugin 一样用 `link:` 挂进来），并且**在 DSH 停止时**安装，装完再启动。装好后左侧边栏会多一枚「B站」图标。

## 只读边界

- 插件注册的工具与侧边栏接口暴露的读取命令：`search/info/comments/feed/dynamic/history/hot/rank/up/me/article/subtitle/danmaku/chapters`；另有 `words` 命令，只改本机词表文件，不碰 B 站；
- 参数只接受字符串数组，且逐项做字符白名单校验，防命令注入；
- 接口只信任回环/同源请求，挡掉跨站调用。
