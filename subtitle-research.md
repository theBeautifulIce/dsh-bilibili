# B 站 AI 字幕能力探查（技术探索报告）

> 2026-11-16 产出。目的：解决「视频没有配字幕时插件拿不到内容」，并修掉字幕链路上更严重的**串台**缺陷。
> 所有结论都来自对当前登录账号（mid 4331083）的实测，探针脚本见 第 9 节 与 附录。

## 一、结论速览

1. **能补，但要有条件。** B 站 AI 字幕确实存在，覆盖率约 **67%**（117 个样本视频中 78 个有 AI 字幕轨），当前插件拿不到它不是因为接口变了，而是因为**取轨方式错了**。
2. **当前 `bili.mjs` 的字幕功能有一个 P0 级缺陷：会把别的视频的字幕当成这个视频的返回。** 实测 `node bili.mjs subtitle BV1GJ411x7h7`（Rick Astley MV）返回的是一段贵阳街边美食的转写。
3. **拿不到内容的视频分两类**：
   - 有 AI 字幕轨但插件没取到（占多数）→ **可以完全解决**。
   - 服务端确实没有字幕轨（约 33%，多为转载/搬运）→ **无法凭空生成**，但可以用**弹幕**和**章节**兜底。
4. **不存在按需生成字幕的公开接口**（所有 apply/submit 类端点均 404），所以第 2 类只能做「降级呈现」，不能做「补全」。

## 二、问题定位

### 2.1 现状调用链

```text
plugin/index.js  bili_subtitle 工具
  → build() → ['subtitle', bvid, '--chars', N]
  → spawn node bili.mjs subtitle <bvid> --chars N
  → bili.mjs:430-454 cmdSubtitle()
      1. signWbi('https://api.bilibili.com/x/player/wbi/v2', {bvid, cid})   ← 永远失败
      2. 回退 api('https://api.bilibili.com/x/player/v2?bvid=&cid=&aid=')  ← 返回随机 decoy
      3. const subs = j.data?.subtitle?.subtitles || []
      4. 取 subs[0] 的 subtitle_url 直接下载                                ← 不做任何校验
```

### 2.2 三个缺陷

**缺陷 1：`x/player/wbi/v2` 被硬封（-412）。**
签名本身是好的（`x/web-interface/wbi/search/all/v2` 签名后 code 0 正常返回 12 条）。但 **`/x/player/wbi/v2` 任何签名请求都返回**：

```json
{"code":-412,"message":"request was banned","ttl":1}
```

试过：加 `fnval/fnver/fourk`、加 `Origin/Sec-Fetch-*/X-Requested-With/X-Bili-Buvid-Fp`、换 Referer、加 `b_nut=100`、加 no-cache 头 —— 全部 -412。
尝试获取 `bili_ticket`（`bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket`）以绕过风控：20 组合枚举全部失败（带 csrf 报 `-400 empty `ts` field`，不带报 `-111`）。
**结论：`/x/player/wbi/v2` 不可用，`bili.mjs` 100% 落到无签名回退路径。**

**缺陷 2：`/x/player/v2` 返回的是「诱饵字幕轨」（P0，可串台）。**
同一视频连续 6 次请求，返回的字幕轨**每次都不同**，内容来自一个跨视频共享的诱饵池。`BV1m2LG6WEdH`（Claude Code 修复教程）6 次里 5 次是错的：

```text
call0 → "很多父母和孩子沟通更像是在驯化动物"
call1 → (no url)
call2 → "♪ 音乐 ♪"
call3 → "魔镜魔镜"
call4 → "可以保护别人啊"
call5 → "苹果是因为被制裁了"
call6 → "如果你的cloud code配置的是第三方API"   ← 唯一正确
```

加缓存破坏参数（`&_=Date.now()`）无效；响应头 `x-cache-webcdn: BYPASS`（未走 CDN 缓存），说明是上游随机池。
12 轨 CC 合集（type=0）出现时是**稳定且正确**的；AI 轨（`lan=ai-zh, type=1`）才是随机的。
**现有代码取 `subs[0]` 而不校验，所以会返回另一个视频的内容。**

**缺陷 3：`view.subtitle.list` 为空就彻底放弃。**
`/x/web-interface/view?bvid=` 的 `data.subtitle.list[]` 里带 `lan/lan_doc/type/ai_type/ai_status/id_str/is_lock`，但 **`subtitle_url` 永远是空字符串**——真正的下载 URL 只在 `player/v2` 里给。
旧代码不读这个列表，导致：**有字幕的视频**只能靠抽签，**没字幕的视频**直接打印「该视频没有字幕轨」。

## 三、B 站字幕相关数据源实测

| 数据源 | 接口 | 需 wbi 签名 | 稳定性 | 能拿 AI 字幕 | 结论 |
| --- | --- | --- | --- | --- | --- |
| 字幕轨元数据 | `/x/web-interface/view` → `data.subtitle.list[]` | 否 | 稳定 | ✅（`lan=ai-zh, ai_status=2`） | **权威判据**（有 id_str，无 URL） |
| 字幕轨 + URL | `/x/player/v2` | 否 | ❌ 随机诱饵 | ✅ | 必须用 id_str 交叉校验 |
| 字幕轨（风控版） | `/x/player/wbi/v2` | 是 | — | — | ❌ 恒 -412 |
| AI 总结 + 转写 | `/x/web-interface/view/conclusion/get` | ✅ 必须 | 稳定但**有账号额度** | ✅ | 有则最省事，无则跳过 |
| 弹幕 | `/x/v2/dm/web/seg.so` (protobuf) | 否 | 稳定 | — | 无字幕时的真实内容信号 |
| 章节 | `/x/player/v2` → `data.view_points[]` | 否 | 稳定（8/8 一致） | — | 覆盖率低（8/52），仅作点缀 |
| 视频页 HTML | `www.bilibili.com/video/BVxxx` | — | 稳定 | — | `__INITIAL_STATE__` 只有 id_str，`__playinfo__` 无字幕数组 |

其它端点全部 404：`app.bilibili.com/x/v2/view/subtitle`、`api/x/v2/view/subtitle`、`api/x/v2/subtitle`、`api/x/v2/player/wbi/v2`、`x/v2/player`、`x/web-interface/player`。

## 四、根因与判别式：`id_str`

`/x/web-interface/view` 给出的每条字幕轨都有一个 `id_str`（如 `2019783497027332608`）。`player/v2` 返回的诱饵轨**也有 id_str**，但属于一个跨视频共享的池子（`1599965963908904192`、`1606676723649415168`、`1594481965803976960` 在很多不同视频里都出现）。

**判别规则：只接受 `player/v2` 返回的、且 `id_str` 出现在本视频 `view.subtitle.list` 里的轨。**

验证：
- `BV1m2LG6WEdH` 的 view 列表只有 1 条（`lan=ai-zh`, `type=1`, `ai_status=2`, `id_str=2019783497027332608`）→ 只有它的那次请求是对的。
- `BV1GJ411x7h7` 的 view 列表有 12 条 CC（`zh-CN/zh-Hans/zh-Hant/zh-HK/en-US/ja/ko/de-DE/ru/iw/ca/ase`）→ player/v2 吐出的 12 轨合集 id_str 完全对应且内容正确。

**命中率实验（同一参数组合下，轮询次数越多越稳）：**

| 参数组合 | 命中率 |
| --- | --- |
| `bvid+cid+aid` | 25/75 = 33.3% |
| `aid+cid` | 25/75 = 33.3% |
| `bvid+cid` | 19/74 = 25.7% |
| `bvid+cid+fnval` | 23/75 = 30.7% |
| `bvid` 单独（无 cid） | 75/75 空 —— **cid 是必需参数** |
| `+fnval+fnver+fourk` | 7/15 = 47% |
| `+player_version` | 6/15 = 40% |
| 裸请求 | 3/15 = 20% |

**轮询间隔**：不等待最优（`delay 0ms → 7/20 命中，1.9s`）；150ms→15%、500ms→21%、1500ms→32%。**不要加 sleep，收到就重试。**

## 五、AI 总结接口 `conclusion/get`

- 必须 wbi 签名，不签名返回 `code -403 访问权限不足`。
- 结构：`data.code`（0=完整 / 1=部分 / -1=无）、`data.model_result = {result_type, summary, outline[{title,timestamp,part_outline[{timestamp,content}]}], subtitle[{title,part_subtitle[{start_timestamp,end_timestamp,content}]}]}`。
- `result_type`：2=完整，1/0=部分。
- **它的 `model_result.subtitle` 是完整的带时间戳转写**，与 id_str 校验后的字幕轨**逐行一致（11/11 视频精确匹配）**。
- ⚠️ **有账号级额度**：本轮密集调用后，同一批视频从 `inner=0`（完整，1368 行转写）退化为 `inner=1`（空），且对**从未请求过的新视频**也返回 `inner=1`。等 45s 也不恢复；改参数、加 header、预热 playurl 均无效。
  **结论：不能作为主路径，只能当「有就用、没有就跳过」的加分项。**

## 六、弹幕兜底

- 接口：`GET https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=<cid>&segment_index=<n>`，分段数 = `ceil(duration/360)`，返回 protobuf。
- **protobuf 字段：`DanmakuElem{1:id, 2:progress(ms), 3:mode, 4:fontsize, 5:color, 6:midHash, 7:content}` —— `content` 是**第 7 号字段**（之前误按第 4 号解析导致 0 结果）。
- 实测：`BV1tS4y167Z1`（5214s 纪录片）2008 条、`BV1E7wtzaEdq` 3052 条、`BV1M94ZeTE7N` 300 条、`BV1iRYP6oEJd` 3 条。
- 性质：**这是观众对视频的评论，不是视频里说的话**。用于「视频在讲什么」的辅助线索，不能当转写。

## 七、章节（`view_points`）

- 来自 `player/v2` 的 `data.view_points[]`，元素形如 `{type,from,to,content,imgUrl}`。
- **稳定性好**：8 次连续请求签名完全一致，`need_outline` / `sp` 参数不影响。
- 例（`BV1h3W76wEem`，10 段）：引言 → 接入国产模型 → 基础使用 → UI进阶 → 会话管理 → 记忆系统 → 自动化 → Claude Design → Artifact → Skills 连接器。
- **覆盖率低**：52 个样本里只有 8 个有章节，其中「无字幕轨」的视频里只有 2/18 有。

## 八、建议方案：四级内容解析链

```text
resolve(bvid):
  1) view(bvid) → data.subtitle.list[]        ← 权威：拿到 id_str / lan / ai_status
     若 list 非空：
       循环最多 N 次（建议 10）不带间隔地请求 player/v2?bvid&cid&aid
       每次只接受 id_str ∈ view 列表 且 subtitle_url 非空 的轨
       命中即下载该 URL → 完整转写（CC 或 AI 字幕），结束
  2) conclusion/get（wbi 签名）→ 若有 summary/part_subtitle 则用   ← 额度允许就用，免费
  3) danmaku seg.so → 弹幕（标注为「观众评论」，非转写）
  4) player/v2 view_points → 章节
  5) 都没有 → 明确回报「服务端无字幕轨」，并给出标题/简介/UP/封面
```

**铁律：`view.subtitle.list` 为空时，绝不接受任何 `player/v2` 返回的轨。**（那 100% 是诱饵。）

### 实测结果（65 个视频，15 个关键词采样）

| 来源 | 命中 | 占比 |
| --- | --- | --- |
| 字幕轨（id_str 校验） | 44 | **67.7%** |
| AI 总结内嵌转写 | 0（本轮额度已耗尽） | — |
| 弹幕兜底 | 18 | 27.7% |
| 无任何内容 | 3 | 4.6% |
| **转写命中率** | 44 | **67.7%** |
| **含弹幕的内容覆盖率** | 62 | **95.4%** |

性能：平均 **3.25 次轮询 / 660ms** 拿到转写。

### 原本 9 个「彻底拿不到」的视频（view 列表为空）

| BV | 标题 | 新结果 |
| --- | --- | --- |
| BV1iRYP6oEJd | Cursor 3.0完整入门教程 | 弹幕 3 条 |
| BV1fZ4G6KEpx | 400 亿 Token 多机互联 | 弹幕 19 条 |
| BV1sUsw6yEzo | 大摩闭门会 | **仍无内容**（无弹幕） |
| BV119Hg6aEUT | Claude Code作者亲授 | **仍无内容**（无弹幕） |
| BV1tS4y167Z1 | 美食纪录片《下饭菜》 | 弹幕 2008 条 |
| BV1M94ZeTE7N | 【微缩】别扔纸板 | 弹幕 300 条 |
| BV1zvWB6KEPg | 花球 | 弹幕 1 条 |
| BV1HqFTz3E6i | 花球（另一版） | 弹幕 368 条 |
| BV1fRx76UEPU | 2026 超级科学晚会 | 弹幕 79 条 |

（`BV1sUsw6yEzo` / `BV119Hg6aEUT` 是纯搬运片，服务端与客户端都没有任何可用文本，只能返回元信息。）

## 九、实现建议（改动清单）

> **状态：2026-11-16 已全部落地。** 实际落地形态与本节初稿略有出入，以落地版为准：
> - 解析链独立成 `subtitle-resolver.mjs`，导出 `createResolver()`，主入口 `resolve(bvid, {mode, source, maxTries, segments})` 返回 `blocks[]`（每个块带 `kind`，由调用方决定排版），而不是本节写的 `resolveContent` 单对象。
> - 排版统一为「首行 `# 标题`」+「第二行 `bvid … | UP … | 时长 … | 来源 …`」，footprint 解析器依赖这个形状。
> - 测试落在 `test/resolver.test.mjs`（假 fetch，不联网），断言点与 9.3 一致。

### 9.1 `bili.mjs`

- **新增** `resolveContent(bvid, opts)`：实现上面四级链，输出统一结构 `{source, lan, isAi, lines:[{from,to,content}], summary?, outline?, chapters?, tracks}`。
- **改造** `cmdSubtitle()`（现 `bili.mjs:430-454`）：删掉「取 `subs[0]`」逻辑，改走 `resolveContent`；打印时区分来源：
  - `字幕轨: ai-zh(中文（自动生成）)` + `[mm:ss] 行`
  - `AI 总结`（`summary` + `outline`）单独一段
  - `弹幕（观众评论，非转写）` 明确标注
  - `章节` 单独一段
  - 无内容时**不要**只说「没有字幕轨」，要把 desc / UP / 时长 一并给出。
- **修复** `cmdHistory()`（现 `bili.mjs:420-428`）：打印的是 `h.bvid`，但 BV 实际在 `h.history.bvid`，当前永远打印 undefined。
- 建议新增参数：`--source=auto|subtitle|danmaku|chapters`、`--mode=summary|transcript|both`、`--max-tries=N`。

### 9.2 `plugin/index.js`

- `bili_subtitle` 工具（现 `plugin/index.js:155-167`）参数扩展：加 `mode`（`transcript|summary|both|auto`，默认 auto）、`source`（可选偏好来源）。
- 可选新增 `bili_danmaku` 工具：把弹幕单独暴露，便于「观众在讨论什么」这类查询。
- `plugin/lib/api.js` 的 `ALLOWED` 集合需要跟着加新的命令名（现为 `search, info, comments, feed, dynamic, history, hot, rank, up, me, article, subtitle`）。

### 9.3 测试

- `test/tool.test.mjs` 现有端到端用例保留；新增「字幕解析链」单测：喂假 `player/v2` 返回（含诱饵轨 + 正确轨），断言只取 id_str 匹配的那条；断言 `view` 列表为空时绝不返回诱饵内容。
- `test/activity.test.mjs` 若新增 `bili_danmaku` 工具，`summarize()` 的格式识别要跟上。

### 9.4 参考实现

- `subtitle-resolver.mjs`：本报告对应的可移植实现（`createResolver()`），可直接搬进 `bili.mjs`。
- `probe-subtitle.mjs`：复现探针，`node probe-subtitle.mjs BV1h3W76wEem` 看整条链路的每一级。

## 十、已知限制与未解问题

1. **`conclusion/get` 的账号额度机制不明**：用着用着就整体退化为 `inner=1`，等 45s 不恢复，未找到官方说明或恢复手段。作为「加分项」使用，不能作为主路径。
2. **`player/v2` 的诱饵行为无法根治**，只能靠 id_str 交叉校验规避。轮询上限建议 10 次（约 3s）。
3. **无按需生成字幕的接口**：`x/v2/ai/subtitle/apply`、`x/ai/subtitle/apply`、`x/v2/ai/subtitle/submit`、`x/player/ai/subtitle`、`x/v2/ai/subtitle`、`x/v2/subtitle/status` 全部 404。B 站客户端里的「AI 字幕」开关在网页端没有对应的开放接口。
4. **服务端真无字幕的视频（约 33%，多为转载/搬运）**：拿不到逐字稿。可用替代：弹幕、章节、标题简介；再进一步只能自己跑 ASR（需要下载音轨，超出「只读插件」边界，且要处理 `x/player/playurl` 的 DASH 取流）。
5. `copyright` 字段（1=自制/2=转载/3=短片）**不能**预测字幕是否存在——实测三种取值都有带字幕的例子。

## 附录：关键 id_str 样本

| 视频 | 视图里的字幕轨 |
| --- | --- |
| BV1m2LG6WEdH | ai-zh, type=1, ai_status=2, id_str=2019783497027332608 |
| BV1GJ411x7h7 | 12 条 CC: zh-CN=42553898841407491, zh-Hans=35979932100722693, zh-Hant=46341217015300099, zh-HK=50776433779305472, en-US=36583660892717063, ja=47460123925939200, ko=49952098114650624, de-DE=50660429477774848, ru=45667599594291205, iw=50034242197965312, ca=1872627710828784896, ase=1874290156480228352 |

AI 字幕 URL 形如：
`https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/<hash>?auth_key=<ts>-<hex>-0-<hex>`
（`auth_key` 含过期时间戳；文件本身 CDN 稳定，`x-cache: HIT`、`max-age=31536000`，改 UA / 加随机参数 / 换 Referer 都返回同一份正确内容 —— **要修的是「拿到哪个 URL」，不是「怎么下载」。**）
