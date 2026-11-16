# dsh-bilibili

给 [DeepSeek Harness](https://github.com/deepseek-ai) 的 agent 一双看 B 站的眼睛。**只读**：能搜索、看视频详情与评论、看首页推荐/热门/排行/关注动态/观看历史、看 UP 主投稿，以及**读视频内容**（字幕轨 → AI 总结 → 弹幕 → 章节 四级降级）——不点赞、不投币、不收藏、不转发、不留言、不发弹幕。

## 结构

```
bili.mjs              全部抓取逻辑（登录、搜索、详情、评论、feed、排行、历史、视频内容），命令行可直接跑
subtitle-resolver.mjs 视频内容解析链：字幕轨 → AI 总结 → 弹幕 → 章节（字幕轨按 id_str 交叉校验，防串台）
danmaku-filter.mjs    弹幕去噪：丢掉哈哈/问号/666 这类没信息量的弹幕（auto/strict/off 三档）
danmaku-words.mjs     过滤词表的存储层：内置词 / 我的词 / 已屏蔽三块，存 data/danmaku-words.json
subtitle-research.md  AI 字幕能力的技术探索报告（覆盖率、命中判据、限制）
probe.mjs             接口连通性探针
probe-subtitle.mjs    字幕链路的 CLI 探针
vendor/qrcode.js      扫码登录用的二维码生成库（Kazuhiko Arase, MIT）
plugin/index.js       插件主体：注册只读工具 + 挂侧边栏接口 + 记足迹
plugin/client.js      左侧边栏「B站」图标与整页（无构建，浏览器直跑）
plugin/lib/api.js     侧边栏接口 /dsh-bilibili/api（命令白名单 + 回环校验）、/dsh-bilibili/api/activity（足迹）、/dsh-bilibili/api/words（词表）
plugin/lib/activity.js  足迹：写读本机 activity.jsonl、把 bili.mjs 输出压成「看了什么」
plugin/lib/words.js    词表读写（面板用）：加/删/改/恢复默认
plugin/cordis.patch.yml  插件在 bundle 里的注入补丁
plugin/README.md      插件安装与边界说明（详细）
test/activity.test.mjs  足迹解析/写读/接口自测（node test/activity.test.mjs）
test/tool.test.mjs      端到端自测：假 ctx 挂插件，真跑一次工具看足迹落盘
test/resolver.test.mjs  解析链自测（假 fetch，不联网）：防串台、降级规则、弹幕 protobuf、弹幕过滤
test/danmaku-filter.test.mjs 弹幕去噪自测（不联网）：classify 判定、三档过滤、重复折叠、自定义词
test/words.test.mjs    过滤词表自测（不联网）：存储层、插件侧读写、/words 接口
test/panel.test.mjs    面板自测（不联网）：用 React 替身渲染「过滤词表」页签，验证增删改按钮都发出正确动作
test/panel-api.test.mjs 面板↔接口契约自测（不联网）：真起 HTTP 服务器挂真路由，用面板自己的 callWords/mutateWords 去打
live-accept.mjs      重启 DSH 后的一键验收脚本（打本机回环，验 /words 接口全部分支；旧代码时提示要重启）
data/                 登录态 cookies.json 与运行产物 activity.jsonl（.gitignore，不入库）
```

工具与侧边栏面板调用同一个 `bili.mjs`，两边看到的内容必然一致。

## 七七的足迹

主人能看见「我能看到什么」，也想看见「你都看了什么」。于是每次 agent 调用只读工具时，插件顺手把这一笔记到本机：

```
data/activity.jsonl     每行一条：时间、工具、动作、目标、标题、条目、耗时、成功与否
```

- 只有 **agent 的工具调用** 会入账；主人在面板里自己点的浏览不算（那不是「我看的」）。
- 面板多一个「七七的足迹」页签，按天分组，条目带 B 站链接。
- 只写本机文件，不碰 B 站账号，也不入库（`data/` 已 gitignore）。
- 改完插件要**重启 DSH** 才会生效（服务端代码与前端 bundle 都是启动时装载的）。

## 读视频内容（字幕 → AI 总结 → 弹幕 → 章节）

```powershell
node D:\aboutAI\dsh-bilibili\bili.mjs subtitle BV1xx411c7mD            # 自动降级
node D:\aboutAI\dsh-bilibili\bili.mjs subtitle BV1xx411c7mD --mode transcript   # 只认真转写，没有就说没有
node D:\aboutAI\dsh-bilibili\bili.mjs subtitle BV1xx411c7mD --mode both --chars 20000
node D:\aboutAI\dsh-bilibili\bili.mjs danmaku  BV1xx411c7mD --n 50
node D:\aboutAI\dsh-bilibili\bili.mjs danmaku  BV1xx411c7mD --filter strict   # 更狠
node D:\aboutAI\dsh-bilibili\bili.mjs danmaku  BV1xx411c7mD --filter off      # 原始全给
node D:\aboutAI\dsh-bilibili\bili.mjs chapters BV1xx411c7mD
```

两条重要规矩：

- **弹幕是观众留言，不是视频里的口播。** `--mode transcript` 不会拿弹幕冒充转写；自动降级时弹幕会被明确标成「弹幕（观众评论，非视频口播）」。
- **字幕轨会串台。** `/x/player/v2` 会随机返回别的视频的字幕轨，所以这里只接受「id_str 与本视频 `view.subtitle.list` 对得上」的那一条；列表为空时一条都不收。详见 [subtitle-research.md](subtitle-research.md)。

## 弹幕去噪（别把「哈哈」灌进上下文）

弹幕里一半是刷屏噪音。`danmaku-filter.mjs` 是一套纯规则过滤器，默认档位 `auto`：

| 丢掉的东西 | 判定 |
| --- | --- |
| 纯笑声 | 整条只由「哈呵嘻嘿吼嗷呜噢喔嗯哼嗨额呃唷噶咯啊阿呀哟哦」+ 标点拼成（「哈哈哈」「啊哈哈哈哈」） |
| 纯符号 / 纯数字 / 纯字母 / 纯表情 | 没有汉字字母数字，或只剩 `[笑哭]` `(doge)` 这类 token |
| 口水词 | 已缓存 / 前排 / 沙发 / 打卡 / 签到 / 已阅 / 一键三连 / 爷青回 / 泪目 / awsl / 6666 / 2333 … |
| 过短 | 少于 3 个字（「文明」「难说」「牛逼」） |
| 重复 | 同一句话只留最早的一条 |
| 口头禅（仅 `strict`） | 好家伙 / 离谱 / 绷不住了 / 笑死 / 绝了 / 太强了 … |

三档：

- `auto`（默认）：去硬噪音 + 短句 + 重复。实测 2296 条 → 1341 条（去掉 41%），有信息量的讨论全留着。
- `strict`：连口头禅和 4 字以内的短句一起去，2296 → 923 条。
- `off`：原始全给（要自己看刷屏就选它）。

不会误伤正文：像「这不是常规操作吗？哈哈哈哈哈哈」这种带内容的行不会被当成纯笑声丢掉。输出会写明「原始 N 条，过滤掉 M 条：笑声276、过短334…」。

## 过滤词表（主人自己增删改，0.4.0 起）

规则挡不住的词，主人可以自己加。侧边栏面板多了一个「过滤词表」页签，改一次，**面板看弹幕、agent 读弹幕、命令行读弹幕**三处都生效：

```
data/danmaku-words.json   { version:2, updatedAt, custom:{hard,soft}, removed:{hard,soft} }
```

词表分三块：

| 块 | 是什么 | 能做什么 |
| --- | --- | --- |
| 内置词 | 插件自带的硬噪音/口头禅 | 只能「屏蔽」（以后不再丢它），可以随时恢复 |
| 我的词 | 主人自己加的 | 增/改/删；按**包含**匹配（加了「忠诚」，「忠诚！」「忠诚啊」都会丢） |
| 已屏蔽 | 被屏蔽掉的内置词 | 点一下恢复 |

- 两档：`hard`＝任何过滤档都丢；`soft`＝只有严格档丢。
- 内置词仍是**精确**匹配，避免「好」这种短词误伤一片；我的词才按包含匹配。
- 判定顺序是「硬档自定义 → 硬档内置 → 软档自定义 → 软档内置」：硬档压过软档，一条本该在严格档丢的噪音不会因为被加进软档而变成只在严格档丢。
- 存在本机 `data/danmaku-words.json`，`data/` 已 gitignore，不入库；删掉文件就回到内置默认。

命令行也能改：

```powershell
node D:\aboutAI\dsh-bilibili\bili.mjs words list
node D:\aboutAI\dsh-bilibili\bili.mjs words add 忠诚 --tier hard
node D:\aboutAI\dsh-bilibili\bili.mjs words remove 忠诚 --tier hard
node D:\aboutAI\dsh-bilibili\bili.mjs words edit 旧词 新词 --tier soft
node D:\aboutAI\dsh-bilibili\bili.mjs words reset
```

agent 也有工具 `bili_danmaku_words`（action: list/add/remove/edit/reset）。

侧边栏面板改完立刻生效，不用重启 DSH（前端 bundle 按请求读盘）。
但 `plugin/index.js`（工具注册）、`plugin/lib/api.js`（路由）这类宿主侧模块是启动时加载的，改完要重启 DSH 才生效。


## 命令行

```powershell
node D:\aboutAI\dsh-bilibili\bili.mjs login      # 扫码登录（本地 8777 页面，过期自动换码）
node D:\aboutAI\dsh-bilibili\bili.mjs me
node D:\aboutAI\dsh-bilibili\bili.mjs feed --n 10
node D:\aboutAI\dsh-bilibili\bili.mjs search 影之刃零 --n 10
node D:\aboutAI\dsh-bilibili\bili.mjs info BV1xx411c7mD
```

在 DSH 的 pwsh 里跑必须先 `$env:NO_PROXY='*'`，否则请求会走系统代理失败。

## 安装插件

**不要手改 profile 的 `package.json`，不要往 `node_modules` 里建 junction，也不要在 DSH 运行时跑 `pnpm install`。**
2026-11-07 我就是这么干的：pnpm 先清空 `node_modules`，文件被运行中的 DSH 占着删不掉，清到一半失败，好几个 bundle 变成「未安装」，DSH 下次启动直接组装不起来。

正确做法：走插件市场的本地安装入口，和 dsh-memory-plugin 一样用 `link:` 挂进 profile，并且**在 DSH 停止时**安装，装完再启动。装好后左侧边栏会多一枚「B站」图标。

## 只读边界

- 工具与侧边栏接口暴露的读取命令：`search / info / comments / feed / dynamic / history / hot / rank / up / me / article / subtitle / danmaku / chapters`；
- 唯一的写入口是本机的弹幕过滤词表（`/dsh-bilibili/api/words` 与 `words` 命令），只改本机文件，不碰 B 站账号；
- 参数只接受字符串数组，逐项做字符白名单校验，防命令注入；
- 接口只信任回环/同源请求，挡掉跨站调用；
- 登录 cookie 只存在本机 `data/cookies.json`，不进仓库、不上报。

## 许可

MIT
