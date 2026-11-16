# handoff —— dsh-bilibili

> 交接给下一个接手的（包括未来的我）。现状、验证过什么、还没做什么，都写在这。

## 这个仓库是干什么的

给 DSH 的 agent 一双看 B 站的眼睛：14 个只读工具（搜索、详情、评论、推荐、动态、历史、热门、排行、UP 投稿、专栏、字幕、弹幕、过滤词表、账号）＋ 一个侧边栏面板。**对 B 站只读**：不点赞、不投币、不收藏、不转发、不留言、不发弹幕；唯一的写入口是本机的弹幕过滤词表（data/danmaku-words.json）。

抓取逻辑全在 `bili.mjs`，工具与面板共用它，所以两边看到的内容必然一致。

## 挂载方式

`C:\Users\ASUS\.dsh\profiles\desktop\package.json` 里：

```json
"dsh-bilibili": "link:D:/aboutAI/dsh-bilibili/plugin"
```

`dsh.profile.bundles` 含 `dsh-bilibili`。所以**改这个仓库的文件就是改挂载源**，不需要重装。

- 宿主侧模块（`plugin/index.js`、`plugin/lib/api.js`、`plugin/lib/words.js`）是**启动时 import 的，改完要重启 DSH 才生效**；前端 bundle（`plugin/client.js`）与 CLI（`bili.mjs` 等）每次请求/每次 spawn 都读盘，改完立刻生效。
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

## 本轮做完了什么（2026-11-16 AI 字幕链路）

主人要求：「做下技术探索……如果是视频没有配字幕的话，你无法正常获取视频内容，现在 B 站有 AI 字幕功能，你看能否从这里进行功能上的补充」→「那就一并优化掉吧」。

于是把探索结论整个落进实现：

1. **`subtitle-resolver.mjs`（新）** —— 视频内容解析链，四级降级：
   - `trySubtitle`：先取 `/x/web-interface/view` 的 `subtitle.list`（权威 id_str），再轮询 `/x/player/v2`，**只接受 id_str 对得上且 subtitle_url 非空的那条**。
   - `tryConclusion`：wbi 签名调 `/x/web-interface/view/conclusion/get`（AI 总结 + 大纲 + 转写）。
   - `tryDanmaku`：`/x/v2/dm/web/seg.so` 分段拉 protobuf（**content 是第 7 号字段**）。
   - `tryChapters`：`/x/player/v2` 的 `view_points`。
   - `resolve(bvid, {mode, source, maxTries, segments})` 返回 `blocks[]`，每个块带 `kind`，由 bili.mjs 决定排版。
   - **铁律**：view 的字幕轨列表为空时，player/v2 返回的轨一条都不许收（100% 是诱饵）。
2. **`bili.mjs`** —— 新增 `subtitle`（--chars/--mode/--source/--max-tries）、`danmaku`（--n/--segments）、`chapters` 三个命令；修了 `cmdHistory` 的老 bug（bvid 其实在 `h.history.bvid`，原来恒为 undefined）。
3. **`plugin/`** —— 工具 12→13（新增 `bili_danmaku`），`bili_subtitle` 加 mode/source 参数；api.js 白名单加 danmaku/chapters；activity.js 加动作与新排版解析；client.js 加「看弹幕」按钮。
4. **`subtitle-research.md`（新）** —— 完整探索报告：覆盖率、AI 字幕命中率、串台实测、四级链设计、限制。

### 实测（2026-11-16）

- `BV1FTW56MEUe`：字幕轨 ai-zh 316 行（731ms）；弹幕 1876 条；无章节。
- `BV1E7wtzaEdq`（服务端确实没字幕轨）：auto 模式兜底到弹幕 3052 条。
- AI 总结接口：未签名 -403；wbi 签名后 code=0 但内容为空（账号级额度退化）→ **只能当加分项，不能当主路径**。
- 字幕轨覆盖率 67.7%；含弹幕的内容覆盖 95.4%。

### 上线验收（2026-11-16 17:36，DSH 重启后）

- GUI 端口从 57895 变为 **63401**（重启会换端口，脚本里别写死）。
- 侧边栏 API（新版白名单已含 danmaku/chapters）：
  `POST http://127.0.0.1:63401/dsh-bilibili/api {"args":["danmaku","BV1FTW56MEUe","--n","3"]}` -> 200，1877 条弹幕，排版含「来源 弹幕（观众评论，非视频口播）」。
- agent 工具层：`bili_danmaku` / `bili_subtitle` 都返回新排版；足迹自动记 `{tool:"bili_danmaku",action:"读弹幕",total:1877}`。
- 前端 bundle 已换新：`GET /plugins/??dsh-bilibili/client.js&rev=<rev>` 返回的 18187 字节里含「看弹幕」按钮（`onClick: () => open('danmaku')`）。
- **查前端 bundle 的办法**（不用开 GUI）：Electron 渲染进程走 `dsh-app://app/plugins/??<pkg>/client.js&rev=<rev>`，rev 是内容哈希；可以从 `C:\Users\ASUS\AppData\Roaming\@deepseek-ai\dsh-desktop\Code Cache\js\*` 里 grep 出最近一次 rev，再用上面那条 URL 取回来比对。

## 本轮做完了什么（2026-11-16 弹幕去噪）

主人提了两件事：① BV19uW76YE7B 能不能拿到字幕；② 弹幕里一堆「哈哈」这种没意义的，得过滤掉，别灌进上下文。

**① 这个视频服务端真没字幕**（重测过，2026-11-16）：

- /x/web-interface/view 的 data.subtitle.list = []（连 AI 字幕都没有）；
- /x/player/v2 的 subtitle.subtitles = 0；
- /x/web-interface/view/conclusion/get（wbi 签名）返回 data.code=1，summary 为空、subtitle=null、outline=null；
- 章节也空（view_points 没有）。
- => **只能拿到弹幕**。这类视频（多为转载搬运）服务端就没生成字幕，只能靠弹幕兜底，所以过滤弹幕反而更重要。

**② 加了弹幕去噪**：

1. **danmaku-filter.mjs（新）** —— 纯规则，不联网：
   - classify(text) → null（不是噪音）或 {tag}；标签：empty / symbol / laugh / digits / ascii / emoticon / phrase / reaction / short / dup。
   - filterDanmaku(lines, {level, minLen, maxDupes}) → {kept, dropped, total, stats}。
   - 三档：auto（默认：硬噪音 + 短句<3字 + 重复）/ strict（连口头禅和<6字短句一起去）/ off（不过滤）。
   - 「这不是常规操作吗？哈哈哈哈哈哈」这种带正文的行不会被当纯笑声丢掉。
2. **subtitle-resolver.mjs** —— tryDanmaku(meta, maxSeg, filterLevel) 改成先按时间排序（服务端返回不按时间排，2296 条里 1082 处逆序），再过滤；块里带 rawCount/dropped/filterLevel/filterStats。resolve() 新增 filter 选项（auto/strict/off，乱值回落 auto）。
3. **bili.mjs** —— subtitle 与 danmaku 命令都支持 --filter auto|strict|off（不在白名单里就回落 auto）；弹幕行改成「弹幕条数: 1341（原始 2296 条，过滤掉 955 条：过短334、笑声276…）」。
4. **plugin/index.js** —— bili_subtitle 与 bili_danmaku 都加 filter 参数（白名单校验）；工具描述写明弹幕会过滤。
5. **plugin/client.js** —— 「看弹幕」旁多一个下拉：弹幕：过滤 / 弹幕：严格 / 弹幕：原始。
6. **plugin/lib/activity.js** —— summarize() 认「弹幕条数: N」来记 total（过滤后条数比「共 N 条」准）。
7. **测试**：test/danmaku-filter.test.mjs（新建）；test/resolver.test.mjs 补过滤用例 + 改用可拼装的多条弹幕 protobuf；test/activity.test.mjs 补过滤后条数用例。

### 实测（BV19uW76YE7B，原始 2296 条）

| 档位 | 留下 | 丢掉 |
| --- | --- | --- |
| auto | 1341 | 955（过短334、笑声276、纯符号57、纯字母23、重复213、纯数字43、口水词7、表情2） |
| strict | 923 | 1373（另加口头禅19、更多短句） |
| off | 2296 | 0 |

有信息量的讨论都留着：「人少地小钱多就是好啊」「我懂，领导的缺点就是工作太努力，不注意身体」「不愧是华人国家」「1800 可以接受的数字」。

## 本轮做完了什么（2026-11-16 过滤词表自助管理页面）

主人要「自己增加修改删除弹幕要过滤的字段」。做法：面板加一个「过滤词表」页签，词表存在本机 `data/danmaku-words.json`，**面板 / agent / 命令行三处共用同一份**。

### 词表模型（v2 格式）

```
data/danmaku-words.json   { version:2, updatedAt, custom:{hard,soft}, removed:{hard,soft} }
```

| 块 | 是什么 | 语义 |
| --- | --- | --- |
| 内置词 | `danmaku-filter.mjs` 的 `HARD_PHRASES` / `SOFT_PHRASES` | 精确匹配；**不能真删**，删＝进 `removed`（屏蔽） |
| 我的词 `custom` | 主人自己加的 | **按包含匹配**（加「忠诚」能挡「忠诚！」「忠诚啊」） |
| 已屏蔽 `removed` | 被屏蔽掉的内置词 | 再 add 一次＝取消屏蔽 |

生效词表 =（内置 − 已屏蔽）+ 我的词。`readWordsIn` 返回 `{hard,soft,custom,removed,builtIn,updatedAt}`。

### 三条入口

| 入口 | 怎么用 |
| --- | --- |
| 面板 | 侧边栏「过滤词表」页签：我的词（增/改/删）+ 内置词（屏蔽）+ 已屏蔽（恢复） |
| 命令行 | `node bili.mjs words list\|add\|remove\|edit\|reset`（`--tier hard\|soft`） |
| agent | 工具 `bili_danmaku_words`（action: list/add/remove/edit/reset，tier, word, next） |

### 接口

`GET /dsh-bilibili/api/words` 读；`POST /dsh-bilibili/api/words` 改（body `{action,tier,word,next}`）。
这是插件**唯一的写入口**：只改本机文件，不碰 B 站账号。仍走 `isTrustedRequest` 回环校验，非法 action → 400 `bad_action`，空词 → 400 `bad_word`，非 GET/POST → 405。

### 关键文件

| 文件 | 作用 |
| --- | --- |
| `danmaku-words.mjs` | 存储层：读/写/归一化/reset（reset 把文件改名成 `.bak`）+ add/remove/replaceWord |
| `plugin/lib/words.js` | 插件侧读写（面板用），`wordsDir(scriptPath)` = `<脚本同级>/data` |
| `plugin/lib/api.js` | `WORDS_PATH` + `handleWords`（GET 读 / POST 改） |
| `plugin/client.js` | `callWords` / `mutateWords` / `packWords` / `WordsView` 组件 + 「过滤词表」页签 |
| `plugin/index.js` | agent 工具 `bili_danmaku_words`（工具数 13→14） |
| `plugin/lib/activity.js` | `ACTIONS` 加 `bili_danmaku_words: '管过滤词表'` |

### 实测（2026-11-16）

- `node bili.mjs words add 忠诚 --tier hard` → 我的词 +1；实跑 `node bili.mjs danmaku BV19uW76YE7B --n 5 --segments 2` 输出「原始 1031 条，过滤掉 466 条：我加的词20、…」——「我加的词」确实在统计里生效。
- 七个测试 exit=0：danmaku-filter / words / panel / panel-api / resolver / activity / tool。
- `test/panel-api.test.mjs`（新）：真起 HTTP 服务器挂上真的 `plugin/lib/api.js` 路由，再用**面板自己的** `callWords` / `mutateWords` 去打它 —— 证明面板那侧的 fetch 形状跟接口那侧对得上（`packWords` 也导出到 `__internals` 供测试）。
- `live-accept.mjs`（新）：重启 DSH 后的一键验收脚本（自动找 GUI 端口，验 /words 全部分支；端口上还是旧代码时提示「需要重启 DSH」并退出码 2）。
- CLI 三个子命令都验过：add / remove / list，remove 对内置词＝屏蔽。

### 坑

- 在 `run_code` 里内联多层引号写 JS 补丁脚本会炸（`Expected comma got string literal`）。**批量改文件改用 `tools.edit` 逐条替换**，或把补丁写成独立 `.mjs` 落盘再 `node` 跑。
- `tools.edit` 传相同的 old/new 会报 `old_string and new_string must differ`。
- 改 `plugin/client.js` 的大块组件（WordsView）时括号很容易不配对，**改完必须 `node --check plugin/client.js`**（`.js` 会被当 CommonJS，需用 `node --check` 或复制成 `.mjs`）。
## 怎么验

```powershell
cd D:\aboutAI\dsh-bilibili
node test/resolver.test.mjs         # 解析链（假 fetch，不联网）
node test/danmaku-filter.test.mjs   # 弹幕去噪（不联网）
node test/words.test.mjs            # 过滤词表：存储层 + 插件侧 + /words 接口 + /api 通道（不联网）
node test/panel.test.mjs            # 面板词表页签冒烟（node:vm + React 替身，不联网）
node test/panel-api.test.mjs        # 面板↔接口契约（真 HTTP + 真路由，不联网）
node test/activity.test.mjs         # 足迹
node test/tool.test.mjs             # 端到端（真联网跑一次搜索）
node bili.mjs subtitle BV1FTW56MEUe --chars 500
node bili.mjs danmaku BV19uW76YE7B --n 20 --segments 20
node bili.mjs words list
```

### 插件层验收（要重启 DSH 之后）

改插件代码**必须重启 DSH**（前端 bundle 是按请求读的，服务端 api.js / 工具注册是启动时加载的）。
重启后 GUI 端口会变，先找出来：

```powershell
Get-NetTCPConnection -State Listen | Where-Object { $_.OwningProcess -in (Get-Process 'DeepSeek Harness' -ErrorAction SilentlyContinue).Id }
```

或者直接跑仓库里的一键验收脚本（自动找端口，打完会把自己加的临时词删掉）：

```powershell
cd D:\aboutAI\dsh-bilibili
node live-accept.mjs          # 自动找 DSH 的 GUI 端口
node live-accept.mjs 65155    # 或指定端口
```

它验的东西：`GET /words` 200 且 `ok=true`、POST add 200、POST 空词 400 `bad_word`、非法 action 400 `bad_action`、非 GET/POST 405、跨站 403、非回环 Host 403、`POST /dsh-bilibili/api {"args":["words","list"]}` 200。
端口上还是旧代码时它会直接告诉你「需要重启 DSH」并退出码 2。

手动来也行：

```powershell
# 读词表
Invoke-WebRequest 'http://127.0.0.1:<端口>/dsh-bilibili/api/words' -UseBasicParsing
# 加一个词
Invoke-WebRequest 'http://127.0.0.1:<端口>/dsh-bilibili/api/words' -Method POST -ContentType 'application/json' -Body '{"action":"add","tier":"hard","word":"测试词"}' -UseBasicParsing
# agent 工具（14 个，含 bili_danmaku_words）
node test/tool.test.mjs
# 前端 bundle 里确认有新页签（rev 自己算，见下面「算 rev」；不用重启）
Invoke-WebRequest 'http://127.0.0.1:<端口>/plugins/??dsh-bilibili/client.js&rev=<rev>' -UseBasicParsing
```

### 算 rev（前端 bundle 的版本号）

前端 bundle 按请求读盘，不用重启；rev 是 `plugin/client.js` 自己的 artifact 哈希：
`rev = sha1("plugin-artifact\0" + "<字节数>:<mtimeMs>" + "<字节数>:<ctimeMs>" + "<字节数>:<size>")` 的 hex 前 12 位。
在 Node 里按文件 mtime/ctime/size 算最准（Code Cache 里 grep 到的 rev 是浏览器上次加载过的旧值，会 404）。

### 改代码要不要重启

| 改哪儿 | 要重启吗 |
| --- | --- |
| `plugin/index.js`（工具注册）、`plugin/lib/api.js`（路由）、`plugin/lib/words.js` | **要**（启动时 import 的模块） |
| `bili.mjs` / `danmaku-filter.mjs` / `danmaku-words.mjs` | 不要（每次 spawn 都读盘） |
| `plugin/client.js`（前端面板） | 不要（bundle 按请求读盘） |

热重载对 `link:` 软链的外部插件目录无效（`dsh-hmr` 只对 loader 认识的 module subtree 生效，profile 也没启用 hmr bundle）。

## 怎么验（旧）

2026-11-10 13:29 实测：activity/tool 两个测试文件全部通过。

## 暂停点（2026-11-16 18:19，用户喊停在这里）——**已续做完成**

弹幕去噪**主体已经做完并提交**（commit 12ab638），四个测试全绿，CLI 三档实跑通过。
剩下的是「再补几条规则，把漏网的笑声变体也挡掉」，规则候选已经用真实语料量化过。
**这些规则后来已经写进代码（A/B/C 三条，见上面的「过滤词表」一节与 `danmaku-filter.mjs` 的 `isLaughVariant`/`isCharSpam`/`isSpamMark`），本节留作当时的决策记录。**

### 已完成并验证

- node bili.mjs danmaku BV19uW76YE7B --n 45 --segments 20 --filter auto|strict|off 三档输出都对：auto 留 1341 / 丢 955；strict 留 923 / 丢 1373；off 留 2296。
- 四个测试 exit=0：danmaku-filter / resolver / activity / tool。
- **插件侧还没生效**：DSH 主进程 PID 3020 启动于 17:34:19，早于本轮改动（index.js 18:05、client.js 18:03、activity.js 18:03、bili.mjs 17:58），所以 tools.bili_danmaku({filter:strict}) 现在返回的还是 auto 结果。**要重启 DSH 才验得到 filter 参数**（GUI 端口也会换，上次 63401）。
- 顺带确认：/x/web-interface/view 的 subtitle.list 为空 = 服务端真没生成字幕，不是解析器的锅。同话题别的视频（BV1a2xU6xEqe 有 6 条 ai-* 轨、BV16f42117fC 有 1 条 ai-zh）用 resolver 实测能正常取到转写，说明解析链本身是好的。

### 待补的规则候选（都在 BV19uW76YE7B 的 2296 条真实语料上量化过，基准是 auto kept=1341）

| 候选规则 | auto 上新增命中 | 全量命中 | 误伤检查 |
| --- | --- | --- | --- |
| A 扩展 laugh：剥掉数字/表情/填充字后整条仍是笑声（「和哈哈哈哈…」「6666哈哈哈哈哈」「诶嘿？」） | 3 | 279（unique 28） | 带正文的「这不是常规操作吗？哈哈哈哈哈哈」不判 laugh，通过 |
| B 单字符重复 >=4（「喂喂喂喂喂」「诶诶诶诶诶」） | 2 | 218（unique 26） | 只在整条同一字符时命中，通过 |
| C 复合刷屏标记（打卡观看/慕名而来/前排出售/沙发预定/缓存警告/正在缓存/开始缓存/一键三连/点赞投币 等） | 3 | 5 | 只认长标记词；短词「打卡」不单列，避免误伤「他每天打卡健身」 |
| D UP 名 + 问候词（马督工/老马 + 加油/支持/精彩/欢迎/恭喜 等） | 8 | 308（unique 41） | **有误伤风险**（「来了来了」「精彩」「支持」这类），要收窄再用 |

### 调 minLen 的代价（供取舍）

| 档位 | 留下 | 新增丢弃 |
| --- | --- | --- |
| auto minLen=3（现状） | 1341 | — |
| auto minLen=4 | 1226 | 多丢 184 条 |
| auto minLen=5 | 1058 | 多丢 283 条，会误伤「太直接了？」「遥遥领先！」「记录在案！」「懂你意思。」「钱从哪来？」 |

=> 提高 minLen 能省上下文，但会砍掉有信息量的短句，**建议别动 minLen，靠 A/B/C 三条规则补**。

### 继续时的做法（已完成）

1. ✅ 在 danmaku-filter.mjs 里加 A/B/C 三条规则（新增噪音标签 laugh2 / repeatChar / spam，bili.mjs 的 NOISE_LABEL 加了中文标签：笑声变体 / 字符刷屏 / 刷屏标记）。
2. ✅ test/danmaku-filter.test.mjs 补断言（三条规则各自的正例 + 不误伤的反例）。
3. ✅ 实跑过 danmaku 确认规则生效；条数因语料与规则变化与当时的数字不同，以当前实测为准。
4. ✅ 提交后重启 DSH 验证（插件层 filter 与词表页面）。

## 还没做的

- 足迹目前只在工具调用时产生。如果主人想连「我读了面板里打开的内容」也算，那是另一个口径，得先跟他确认。
- AI 总结（conclusion）接口目前拿不到内容（账号级额度退化），代码路径已就绪但没验证过成功形态。
- 弹幕 protobuf 解析只覆盖了 `content` 与 `progress`；颜色/字号等字段没读。
- 弹幕过滤是纯字面规则，没做语义判断：「不是常规操作吗？哈哈哈哈哈哈」这类混着正文的多余笑声会整条留下（宁可多留也不误伤）。
- 过滤只对弹幕生效；字幕轨本身不会有「哈哈」这种噪音。

## 坑（改之前先看）

- `plugin/client.js` 是浏览器直跑的模块，改完必须重启 DSH 才有效果；本机调试可用 `node --check`（复制成 `.mjs` 再查，`.js` 会被当 CommonJS 报 import 错）。
- 跑脚本必须 `NO_PROXY=*`；`runScript` 里已经带了。
- `data/` 已 gitignore：cookies.json（真凭据）和 activity.jsonl 都不会入库。
- 面板链接用 `target="_blank"`；若宿主拦住外链，改用「复制」兜底。
- 宿主源码在 app.asar 里，但**可以自己解**：头 16 字节，`headerSize = readUInt32LE(12)`，header JSON 在偏移 16，数据偏移 = 16 + headerSize + entry.offset，目录树在 `header.files` 递归（scoped 路径用 `/` 分隔）。已用它读过 `dsh-client-modules/lib/index.js`（前端 bundle 的 rev 算法）与 `dsh-desktop-host/lib/index.js`。
- **`/x/player/wbi/v2` 硬封 -412**，任何签名/header 变体都失败，只能走无签名 `/x/player/v2`。
- **`/x/player/v2` 返回跨视频共享的诱饵字幕轨**：同一视频连着请求会返回不同轨、不同内容（实测 6 次 5 错 1 对）。这不是缓存问题，加参数破坏缓存没用。
- **弹幕 protobuf 的 content 是第 7 号字段**，按第 4 号解析会得到 0 条。
- **AI 总结有账号级额度**，密集调用后静默退化成空内容，等 45s 不恢复。
- 新排版首行固定是 `# 标题`，footprint 解析器（`plugin/lib/activity.js`）靠这个取标题；改排版要同步改它。
