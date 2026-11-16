# dsh-bilibili

给 [DeepSeek Harness](https://github.com/deepseek-ai) 的 agent 一双看 B 站的眼睛。**只读**：能搜索、看视频详情与评论、看首页推荐/热门/排行/关注动态/观看历史、看 UP 主投稿，以及**读视频内容**（字幕轨 → AI 总结 → 弹幕 → 章节 四级降级）——不点赞、不投币、不收藏、不转发、不留言、不发弹幕。

## 结构

```
bili.mjs              全部抓取逻辑（登录、搜索、详情、评论、feed、排行、历史、视频内容），命令行可直接跑
subtitle-resolver.mjs 视频内容解析链：字幕轨 → AI 总结 → 弹幕 → 章节（字幕轨按 id_str 交叉校验，防串台）
subtitle-research.md  AI 字幕能力的技术探索报告（覆盖率、命中判据、限制）
probe.mjs             接口连通性探针
probe-subtitle.mjs    字幕链路的 CLI 探针
vendor/qrcode.js      扫码登录用的二维码生成库（Kazuhiko Arase, MIT）
plugin/index.js       插件主体：注册只读工具 + 挂侧边栏接口 + 记足迹
plugin/client.js      左侧边栏「B站」图标与整页（无构建，浏览器直跑）
plugin/lib/api.js     侧边栏接口 /dsh-bilibili/api（命令白名单 + 回环校验）与 /dsh-bilibili/api/activity（足迹）
plugin/lib/activity.js  足迹：写读本机 activity.jsonl、把 bili.mjs 输出压成「看了什么」
plugin/cordis.patch.yml  插件在 bundle 里的注入补丁
plugin/README.md      插件安装与边界说明（详细）
test/activity.test.mjs  足迹解析/写读/接口自测（node test/activity.test.mjs）
test/tool.test.mjs      端到端自测：假 ctx 挂插件，真跑一次工具看足迹落盘
test/resolver.test.mjs  解析链自测（假 fetch，不联网）：防串台、降级规则、弹幕 protobuf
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
node D:\aboutAI\dsh-bilibili\bili.mjs chapters BV1xx411c7mD
```

两条重要规矩：

- **弹幕是观众留言，不是视频里的口播。** `--mode transcript` 不会拿弹幕冒充转写；自动降级时弹幕会被明确标成「弹幕（观众评论，非视频口播）」。
- **字幕轨会串台。** `/x/player/v2` 会随机返回别的视频的字幕轨，所以这里只接受「id_str 与本视频 `view.subtitle.list` 对得上」的那一条；列表为空时一条都不收。详见 [subtitle-research.md](subtitle-research.md)。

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

- 工具与侧边栏接口只暴露 GET 类读取命令：`search / info / comments / feed / dynamic / history / hot / rank / up / me / article / subtitle / danmaku / chapters`；
- 参数只接受字符串数组，逐项做字符白名单校验，防命令注入；
- 接口只信任回环/同源请求，挡掉跨站调用；
- 登录 cookie 只存在本机 `data/cookies.json`，不进仓库、不上报。

## 许可

MIT
