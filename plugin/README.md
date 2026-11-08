# dsh-bilibili

给管家一双看 B 站的眼睛。**只读**：能搜索、看视频详情与评论、看首页推荐/热门/排行/关注动态/观看历史，不点赞、不投币、不收藏、不转发、不留言、不发弹幕。

## 结构

```
bili.mjs              实体都在这里：登录、抓取、打印（命令行可直接跑）
plugin/index.js       插件主体：注册只读工具 + 挂侧边栏接口
plugin/client.js      左侧边栏的「B站」图标和整页（无构建，浏览器直跑）
plugin/lib/api.js     侧边栏接口 /dsh-bilibili/api（命令白名单 + 回环校验）
plugin/cordis.patch.yml
data/cookies.json     登录态（扫码后写入，插件只读复用）
```

工具与侧边栏面板调用的是同一个 `bili.mjs`，所以两边看到的内容一定一致。

## 命令行

```
node D:\aboutAI\dsh-bilibili\bili.mjs login      # 扫码登录（起本地 8777 页面，过期自动换码）
node D:\aboutAI\dsh-bilibili\bili.mjs me
node D:\aboutAI\dsh-bilibili\bili.mjs feed --n 10
node D:\aboutAI\dsh-bilibili\bili.mjs search 影之刃零 --n 10
node D:\aboutAI\dsh-bilibili\bili.mjs info BV1xx411c7mD
```

在 DSH 的 pwsh 里跑必须先 `$env:NO_PROXY='*'`，否则请求会走代理失败。

## 安装（重要）

**不要手改 profile 的 `package.json`，不要往 `node_modules` 里建 junction，也不要在 DSH 运行时跑 `pnpm install`。**
2026-11-07 我就是这么干的：pnpm 先清空 `node_modules`，文件被运行中的 DSH 占着删不掉，清到一半失败，好几个 bundle 变成「未安装」，DSH 下次启动直接组装不起来。

正确做法：走插件市场的本地安装入口（和 dsh-memory-plugin 一样用 `link:` 挂进来），并且**在 DSH 停止时**安装，装完再启动。装好后左侧边栏会多一枚「B站」图标。

## 只读边界

- 插件注册的工具与侧边栏接口都只暴露 GET 类读取命令（`search/info/comments/feed/dynamic/history/hot/rank/up/me`）；
- 参数只接受字符串数组，且逐项做字符白名单校验，防命令注入；
- 接口只信任回环/同源请求，挡掉跨站调用。
