/**
 * dsh-bilibili 的客户端面板（左侧边栏一枚图标 + 整页）。
 *
 * 无构建步骤：整个文件是浏览器直接执行的模块，只依赖宿主注入的 `react`。
 * 数据全部来自宿主接口 `/dsh-bilibili/api`，与模型工具共用同一个 `bili.mjs`；
 * 面板本身只读 —— 没有任何点赞/评论/收藏入口。
 */
window.__ModuleLoader__.load({
  id: 'dsh-bilibili',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useState, useCallback } = React

    const PANEL_ID = 'bilibili'
    const STYLE_ID = 'dsh-bilibili-style'
    const API_PATH = '/dsh-bilibili/api'

    // ------------------------------------------------------------- 接口通道 --

    function apiCandidates(path = API_PATH) {
      const list = []
      {
        try {
          list.push(new URL(path, window.location.origin).toString())
        } catch {
          /* 忽略 */
        }
        try {
          if (document.baseURI) list.push(new URL(path.replace(/^\//, ''), document.baseURI).toString())
        } catch {
          /* 忽略 */
        }
        const streamBase = globalThis.__DSH_TRANSPORT__?.streamBaseUrl
        if (typeof streamBase === 'string' && streamBase !== '') {
          try {
            list.push(new URL(path, streamBase).toString())
          } catch {
            /* 忽略 */
          }
        }
      }
      return [...new Set(list)]
    }

    async function call(args) {
      let lastError
      for (const url of apiCandidates()) {
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ args }),
          })
          const payload = await response.json().catch(() => ({}))
          if (payload && payload.ok === true) return payload.value ?? {}
          if (payload?.error?.message) throw new Error(payload.error.message)
          throw new Error(`接口 ${response.status}`)
        } catch (error) {
          lastError = error
        }
      }
      throw lastError ?? new Error('接口不可用')
    }

    /** 读「七七的足迹」：只读本机日志，不调 B 站。 */
    async function callActivity(limit = 80) {
      let lastError
      for (const url of apiCandidates(`${API_PATH}/activity?limit=${limit}`)) {
        try {
          const response = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } })
          const payload = await response.json().catch(() => ({}))
          if (payload && payload.ok === true) return payload.value ?? {}
          if (payload?.error?.message) throw new Error(payload.error.message)
          throw new Error(`接口 ${response.status}`)
        } catch (error) {
          lastError = error
        }
      }
      throw lastError ?? new Error('足迹接口不可用')
    }

    /** 词表接口没上线时给出人话：宿主侧路由是启动时加载的，得重启 DSH。 */
    function wordsError(status, payload) {
      if (status === 405 || status === 404) {
        return '词表接口还没上线（' + status + '）。宿主侧的路由是 DSH 启动时加载的，重启 DSH 后就能用了。'
      }
      if (payload?.error?.message) return String(payload.error.message)
      return '接口 ' + status
    }

    /** 读弹幕过滤词表（本机文件，不调 B 站）。 */
    async function callWords() {
      let lastError
      for (const url of apiCandidates(`${API_PATH}/words`)) {
        try {
          const response = await fetch(url, { method: 'GET', headers: { accept: 'application/json' } })
          const payload = await response.json().catch(() => ({}))
          if (payload && payload.ok === true) return payload.value ?? {}
          throw new Error(wordsError(response.status, payload))
        } catch (error) {
          lastError = error
        }
      }
      throw lastError ?? new Error('词表接口不可用')
    }

    /** 改词表：add / remove / edit / reset。 */
    async function mutateWords(body) {
      let lastError
      for (const url of apiCandidates(`${API_PATH}/words`)) {
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const payload = await response.json().catch(() => ({}))
          if (payload && payload.ok === true) return payload.value ?? {}
          throw new Error(wordsError(response.status, payload))
        } catch (error) {
          lastError = error
        }
      }
      throw lastError ?? new Error('词表接口不可用')
    }

    /** 把接口返回的词表规整成面板要用的形状（缺字段就补空，别让页面炸）。 */
    function packWords(value) {
      const list = (input) => (Array.isArray(input) ? input.filter((one) => typeof one === 'string') : [])
      const custom = value?.custom ?? {}
      const removed = value?.removed ?? {}
      return {
        hard: list(value?.hard),
        soft: list(value?.soft),
        custom: { hard: list(custom.hard), soft: list(custom.soft) },
        removed: { hard: list(removed.hard), soft: list(removed.soft) },
        builtIn: value?.builtIn === true,
        updatedAt: String(value?.updatedAt ?? ''),
      }
    }

    // --------------------------------------------------------------- 样式 --

    function installStyles(ctx) {
      const css = `
      .bl-page { height:100%; min-height:0; overflow-y:auto; box-sizing:border-box; padding:20px 24px }
      .bl-wrap { max-width:1080px; margin:0 auto; display:flex; flex-direction:column; gap:12px }
      .bl-head { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap }
      .bl-title { font-size:16px; font-weight:650 }
      .bl-hint { font-size:12px; color:var(--dsw-alias-label-secondary,#57606a) }
      .bl-tabs { display:flex; gap:6px; flex-wrap:wrap }
      .bl-tab { border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,.12)); background:transparent;
        border-radius:999px; padding:3px 12px; font-size:12px; cursor:pointer; color:inherit }
      .bl-tab.is-on { background:#fb7299; border-color:#fb7299; color:#fff }
      .bl-tab:disabled { opacity:.55; cursor:default }
      .bl-search { display:flex; gap:8px; flex-wrap:wrap }
      .bl-search input.bl-input { flex:1 1 200px }
        .bl-type { flex:0 0 92px; cursor:pointer }
      .bl-input { flex:1 1 auto; min-width:0; border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,.14));
        border-radius:8px; padding:6px 10px; font-size:13px; background:transparent; color:inherit }
      .bl-btn { border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,.14)); border-radius:8px;
        padding:6px 12px; font-size:12px; cursor:pointer; background:transparent; color:inherit }
      .bl-btn.is-primary { background:#fb7299; border-color:#fb7299; color:#fff }
      .bl-btn:disabled { opacity:.55; cursor:default }
      .bl-out { border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,.12)); border-radius:10px;
        padding:10px 12px; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
        font-size:12px; line-height:1.7; white-space:pre-wrap; word-break:break-word;
        background:var(--dsw-alias-bg-layer-2,rgba(15,23,42,.03)); min-height:160px }
      .bl-reading { display:grid; gap:10px }
      .bl-result-head { font-family:system-ui,sans-serif; border-bottom:1px solid var(--dsw-alias-border-l2,#ccc); margin-bottom:10px; padding-bottom:8px; white-space:normal }
      .bl-result-head strong { font-size:15px }
      .bl-source { display:inline-block; margin-inline-start:8px; padding:1px 8px; border:1px solid currentColor; border-radius:12px; font-size:11px }
      .bl-err { color:#cf222e }
      .bl-icon { display:flex; align-items:center; justify-content:center; width:100%; height:100%; font-size:13px; font-weight:700 }
      .bl-act { display:flex; flex-direction:column; gap:10px }
      .bl-act-bar { display:flex; align-items:center; justify-content:space-between; gap:8px }
      .bl-act-count { font-size:12px; color:var(--dsw-alias-label-secondary,#57606a) }
      .bl-act-day { display:flex; flex-direction:column; gap:6px }
      .bl-act-dayname { font-size:12px; font-weight:650; color:var(--dsw-alias-label-secondary,#57606a); padding-top:4px }
      .bl-act-row { display:flex; gap:10px; border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,.1));
        border-radius:10px; padding:8px 10px; background:var(--dsw-alias-bg-layer-2,rgba(15,23,42,.03)) }
      .bl-act-time { flex:0 0 64px; font-size:11px; color:var(--dsw-alias-label-secondary,#57606a);
        font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace }
      .bl-act-body { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:2px }
      .bl-act-line { display:flex; gap:8px; align-items:baseline; flex-wrap:wrap; font-size:12px }
      .bl-act-action { font-weight:650 }
      .bl-act-target { color:var(--dsw-alias-label-secondary,#57606a) }
      .bl-act-meta { margin-left:auto; font-size:11px; color:var(--dsw-alias-label-secondary,#57606a) }
      .bl-act-title { font-size:13px; line-height:1.5 }
      .bl-act-items { display:flex; flex-direction:column; gap:2px; margin-top:2px }
      .bl-act-item { font-size:12px; line-height:1.5 }
      .bl-act-item a, .bl-act-title a { color:#fb7299; text-decoration:none }
      .bl-act-item a:hover, .bl-act-title a:hover { text-decoration:underline }
      .bl-act-more { font-size:11px; color:var(--dsw-alias-label-secondary,#57606a); margin-top:2px }
      .bl-act-empty { font-size:12px; color:var(--dsw-alias-label-secondary,#57606a) }
      .bl-w { display:flex; flex-direction:column; gap:12px }
      .bl-w-sec { display:flex; flex-direction:column; gap:6px }
      .bl-w-name { font-size:12px; font-weight:650; color:var(--dsw-alias-label-secondary,#57606a) }
      .bl-w-row { display:flex; gap:6px; align-items:center }
      .bl-w-input { flex:1 1 auto; min-width:0; padding:4px 8px; font-size:12px }
      .bl-w-add { display:flex; gap:6px; align-items:center }
      .bl-w-msg { font-size:12px; color:var(--dsw-alias-label-secondary,#57606a) }
      .bl-w-list { display:flex; flex-direction:column; gap:4px }
      .bl-w-text { flex:1 1 auto; min-width:0; font-size:12px; word-break:break-all }
      .bl-w-tabs { display:flex; gap:6px; flex-wrap:wrap }
      .bl-w-chips { display:flex; gap:4px; flex-wrap:wrap }
      .bl-w-chip { display:inline-flex; align-items:center; gap:2px; padding:1px 4px 1px 7px; font-size:11px; border:1px solid var(--dsw-alias-border,#d0d7de); border-radius:10px }
      .bl-w-x { border:0; background:transparent; cursor:pointer; font-size:12px; line-height:1; color:var(--dsw-alias-label-secondary,#57606a); padding:0 2px }
      `
      const existing = typeof document !== 'undefined' ? document.getElementById(STYLE_ID) : null
      if (existing !== null) existing.remove()
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = css
      document.head.appendChild(style)
      if (typeof ctx?.effect === 'function') {
        ctx.effect(() => () => {
          const node = document.getElementById(STYLE_ID)
          if (node !== null) node.remove()
        }, 'bilibili:style')
      }
    }

    // -------------------------------------------------------------- 组件 --

    const TABS = [
      { id: 'feed', label: '推荐', args: () => ['feed', '--n', '15'] },
      { id: 'dynamic', label: '动态', args: () => ['dynamic', '--n', '15'] },
      { id: 'history', label: '历史', args: () => ['history', '--n', '15'] },
      { id: 'hot', label: '热门', args: () => ['hot', '--n', '15'] },
      { id: 'rank', label: '排行', args: () => ['rank', '--rid', '0', '--n', '15'] },
      { id: 'me', label: '账号', args: () => ['me'] },
      { id: 'activity', label: '七七的足迹', activity: true },
      { id: 'words', label: '过滤词表', words: true },
    ]

    // ------------------------------------------------------------ 足迹视图 --

    function linkOf(id) {
      const key = String(id ?? '')
      if (key.startsWith('BV')) return `https://www.bilibili.com/video/${key}`
      if (key.startsWith('cv')) return `https://www.bilibili.com/read/${key}`
      if (key.startsWith('mid:')) return `https://space.bilibili.com/${key.slice(4)}`
      return ''
    }

    function clockOf(ts) {
      const date = new Date(ts)
      if (Number.isNaN(date.getTime())) return '--:--'
      return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    }

    function sameDay(a, b) {
      return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
    }

    function dayLabel(ts) {
      const date = new Date(ts)
      if (Number.isNaN(date.getTime())) return '未知时间'
      const today = new Date()
      if (sameDay(date, today)) return '今天'
      const yesterday = new Date(today.getTime() - 86400000)
      if (sameDay(date, yesterday)) return '昨天'
      return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
    }

    function targetNode(item) {
      const target = String(item?.target ?? '')
      if (target === '') return null
      if (item.tool === 'bili_search') return `「${target}」`
      const url = linkOf(target)
      if (url === '') return target
      return h('a', { href: url, target: '_blank', rel: 'noreferrer' }, target)
    }

    function ActivityView(props) {
      const { items, loading, error, onRefresh } = props
      const groups = []
      const index = new Map()
      for (const item of items) {
        const day = dayLabel(item.ts)
        if (!index.has(day)) {
          index.set(day, { day, rows: [] })
          groups.push(index.get(day))
        }
        index.get(day).rows.push(item)
      }
      return h('div', { className: 'bl-act' },
        h('div', { className: 'bl-act-bar' },
          h('div', { className: 'bl-act-count' },
            loading ? '正在读足迹…' : `共 ${items.length} 条足迹（最近的在前）`),
          h('button', { type: 'button', className: 'bl-btn', disabled: loading, onClick: onRefresh }, '刷新')),
        error !== '' ? h('div', { className: 'bl-out bl-err' }, error) : null,
        items.length === 0 && !loading
          ? h('div', { className: 'bl-act-empty' }, '还没有足迹。等我看过 B 站之后，这里就会有记录。')
          : null,
        ...groups.map((group) => h('div', { className: 'bl-act-day', key: group.day },
          h('div', { className: 'bl-act-dayname' }, group.day),
          ...group.rows.map((item, index2) => h('div', { className: 'bl-act-row', key: `${item.ts}-${index2}` },
            h('div', { className: 'bl-act-time' }, clockOf(item.ts)),
            h('div', { className: 'bl-act-body' },
              h('div', { className: 'bl-act-line' },
                h('span', { className: 'bl-act-action' }, item.action ?? item.tool),
                targetNode(item) === null ? null : h('span', { className: 'bl-act-target' }, targetNode(item)),
                h('span', { className: 'bl-act-meta' },
                  `${((item.ms ?? 0) / 1000).toFixed(1)}s${item.ok === false ? ' · 失败' : ''}`)),
              item.title !== '' && item.title !== undefined
                ? h('div', { className: 'bl-act-title' }, item.title)
                : null,
              Array.isArray(item.items) && item.items.length > 0
                ? h('div', { className: 'bl-act-items' },
                  ...item.items.slice(0, 6).map((one, i) => {
                    const url = linkOf(one.id)
                    const text = String(one.title ?? '')
                    return h('div', { className: 'bl-act-item', key: `${one.id}-${i}` },
                      url === '' ? text : h('a', { href: url, target: '_blank', rel: 'noreferrer' }, text))
                  }))
                : null,
              Array.isArray(item.items) && item.items.length > 6
                ? h('div', { className: 'bl-act-more' }, `还有 ${item.items.length - 6} 条…`)
                : null))))))
    }

    // ---------------------------------------------------------- 词表视图 --

    function WordsView(props) {
      const { state, onChange, onAction } = props
      const { words, loading, error, msg, tier, newHard, newSoft, editOld, editNew } = state

      const custom = words.custom || { hard: [], soft: [] }
      const removed = words.removed || { hard: [], soft: [] }

      // 生效词表里含内置词 + 我的词；去掉我的词，剩下的就是内置词。
      const builtInOf = (tierName) => {
        const mine = tierName === 'soft' ? custom.soft : custom.hard
        const all = tierName === 'soft' ? words.soft : words.hard
        return all.filter((w) => !mine.includes(w))
      }

      const editValue = (word) => (editOld === word ? editNew : '')
      const editDisabled = (word) => loading || (editOld === word ? editNew.trim() === '' : true)

      // 我加的词：可加、可改、可删
      const renderMine = (tierName, title, hint) => {
        const mine = tierName === 'soft' ? custom.soft : custom.hard
        const value = tierName === 'soft' ? newSoft : newHard
        const setValue = tierName === 'soft' ? 'newSoft' : 'newHard'
        return h('div', { className: 'bl-w-sec' },
          h('div', { className: 'bl-w-name' }, title + '（' + mine.length + ' 条）'),
          h('div', { className: 'bl-w-msg' }, hint),
          h('div', { className: 'bl-w-add' },
            h('input', {
              className: 'bl-input bl-w-input',
              placeholder: tierName === 'soft' ? '新词（只有严格档才丢）' : '新词（任何档都丢）',
              value,
              onChange: (event) => onChange({ [setValue]: event.target.value }),
              onKeyDown: (event) => { if (event.key === 'Enter') onAction('add', tierName, value) },
            }),
            h('button', {
              type: 'button',
              className: 'bl-btn is-primary',
              disabled: loading || String(value).trim() === '',
              onClick: () => onAction('add', tierName, value),
            }, '加上')),
          mine.length === 0
            ? h('div', { className: 'bl-act-empty' }, '（还没加过）')
            : h('div', { className: 'bl-w-list' },
              ...mine.map((word) =>
                h('div', { className: 'bl-w-row', key: word },
                  h('span', { className: 'bl-w-text' }, word),
                  h('input', {
                    className: 'bl-input bl-w-input',
                    placeholder: '改成…',
                    value: editValue(word),
                    onChange: (event) => onChange({ editOld: word, editNew: event.target.value }),
                    onKeyDown: (event) => { if (event.key === 'Enter') onAction('edit', tierName, word) },
                  }),
                  h('button', {
                    type: 'button',
                    className: 'bl-btn',
                    disabled: editDisabled(word),
                    onClick: () => onAction('edit', tierName, word),
                  }, '改'),
                  h('button', {
                    type: 'button',
                    className: 'bl-btn',
                    disabled: loading,
                    onClick: () => onAction('remove', tierName, word),
                  }, '删')))))
      }

      // 内置词：只能屏蔽（屏蔽后不再丢）
      const renderBuiltIn = () => {
        const list = builtInOf(tier)
        return h('div', { className: 'bl-w-sec' },
          h('div', { className: 'bl-w-name' }, '内置词（' + list.length + ' 条生效）'),
          h('div', { className: 'bl-w-msg' }, '内置词是插件自带的。点「屏蔽」就不再丢它了，屏蔽过的词可以随时恢复。'),
          h('div', { className: 'bl-w-tabs' },
            h('button', {
              type: 'button',
              className: 'bl-btn' + (tier === 'hard' ? ' is-primary' : ''),
              onClick: () => onChange({ tier: 'hard' }),
            }, '硬噪音（任何档都丢）'),
            h('button', {
              type: 'button',
              className: 'bl-btn' + (tier === 'soft' ? ' is-primary' : ''),
              onClick: () => onChange({ tier: 'soft' }),
            }, '口头禅（严格档才丢）')),
          list.length === 0
            ? h('div', { className: 'bl-act-empty' }, '（这一档没有内置词了）')
            : h('div', { className: 'bl-w-chips' },
              ...list.map((word) =>
                h('span', { className: 'bl-w-chip', key: word },
                  word,
                  h('button', {
                    type: 'button',
                    className: 'bl-w-x',
                    title: '屏蔽这个词',
                    disabled: loading,
                    onClick: () => onAction('remove', tier, word),
                  }, '×')))))
      }

      // 已屏蔽的内置词：可以恢复（按档分开，免得同一个词两档都屏蔽时恢复错档）
      const renderRemoved = (tierName, title) => {
        const list = tierName === 'soft' ? removed.soft : removed.hard
        if (list.length === 0) return null
        return h('div', { className: 'bl-w-sec' },
          h('div', { className: 'bl-w-name' }, title + '（' + list.length + ' 条）'),
          h('div', { className: 'bl-w-msg' }, '这些内置词不再被过滤了，点 ↺ 恢复。'),
          h('div', { className: 'bl-w-chips' },
            ...list.map((word) =>
              h('span', { className: 'bl-w-chip', key: tierName + ':' + word },
                word,
                h('button', {
                  type: 'button',
                  className: 'bl-w-x',
                  title: '恢复这个词',
                  disabled: loading,
                  onClick: () => onAction('restore', tierName, word),
                }, '↺')))))
      }

      return h('div', { className: 'bl-w' },
        h('div', { className: 'bl-act-bar' },
          h('div', { className: 'bl-act-count' },
            loading
              ? '正在读词表…'
              : '我加的 ' + (custom.hard.length + custom.soft.length) + ' 条 · 内置生效 ' + (words.hard.length + words.soft.length) + ' 条 · 已屏蔽 ' + (removed.hard.length + removed.soft.length) + ' 条'),
          h('button', { type: 'button', className: 'bl-btn', disabled: loading, onClick: () => onAction('reload') }, '刷新'),
          h('button', { type: 'button', className: 'bl-btn', disabled: loading, onClick: () => onAction('reset') }, '恢复默认')),
        h('div', { className: 'bl-w-msg' }, '这里改的词立刻生效：面板看弹幕、agent 读弹幕、命令行读弹幕，用的都是这一份。存在本机 data/danmaku-words.json，不入库。'),
        error !== '' ? h('div', { className: 'bl-out bl-err' }, error) : null,
        msg !== '' ? h('div', { className: 'bl-out' }, msg) : null,
        renderMine('hard', '我加的硬噪音词（任何档都丢）', '按「包含」匹配：加了「忠诚」，「忠诚！」「忠诚啊」都会丢。'),
        renderMine('soft', '我加的口头禅词（只有严格档才丢）', '按「包含」匹配。'),
        renderBuiltIn(),
        renderRemoved('hard', '已屏蔽的硬噪音（不再丢）'),
        renderRemoved('soft', '已屏蔽的口头禅（不再丢）'),
      )
    }

    function readingSections(text) {
      return text.split(/\n\n(?=# [^\n]+\nbvid )/).map(section => {
        const m = /^# ([^\n]+)\nbvid ([^\n]+?) \| 来源 ([^\n]+)\n?([\s\S]*)$/.exec(section)
        return m ? {title:m[1], meta:m[2], source:m[3], body:m[4]} : {body:section}
      })
    }

    function ReadingResult({text}) {
      return h('div', {className:'bl-reading'}, readingSections(text).map((part,i) =>
        h('section', {className:'bl-out', key:i}, part.title ? h('header', {className:'bl-result-head'},
          h('strong', null, part.title), h('span', {className:'bl-source'}, part.source),
          h('div', {className:'bl-hint'}, part.meta)) : null, part.body)))
    }

    function continuation(id, text) {
      const last = text.trimEnd().split('\n').pop()
      const m = /^续读：source=(asr start|subtitle offset)=(\d+)(?:（[^\n]*）)?$/.exec(last)
      if (!m) return null
      const [source, key] = m[1].split(' ')
      return ['subtitle', id, '--source', source, '--' + key, m[2]]
    }

    function TranscriptCache(){
      const [stats,setStats]=useState(null),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false)
      const act=async(clear=false)=>{setBusy(true);try{let value;for(const url of apiCandidates(API_PATH+'/transcripts')){try{const res=await fetch(url,clear?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'clear'})}:{});const v=await res.json();if(v.ok){value=v.value;break}}catch{}}if(!value)throw Error('缓存接口不可用');setStats(value);setMsg(clear?'已清理本机转写文本':'')}catch(e){setMsg(e.message)}finally{setBusy(false)}}
      return h('div',{className:'bl-hint'},h('button',{className:'bl-btn',disabled:busy,onClick:()=>act(false)},'查看转写缓存'),stats?' '+stats.entries+' 段 · '+(stats.bytes/1024).toFixed(1)+' KB ':'',stats?.entries?h('button',{className:'bl-btn',disabled:busy,onClick:()=>act(true)},'清空转写文本（不删截图）'):null,msg)
    }

    function FrameSwitch() {
      const [enabled,setEnabled]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
      const request=async next=>{
        let last
        for(const url of apiCandidates(API_PATH+'/frame-settings')){
          try{const r=await fetch(url,next===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:next})});
            const v=await r.json();if(!v.ok||typeof v.value?.enabled!=='boolean')throw Error('需重启 DSH 以加载设置接口');return v.value.enabled
          }catch(e){last=e}
        }throw last
      }
      React.useEffect(()=>{let active=true;request().then(v=>{if(active)setEnabled(v)}).catch(()=>{if(active)setError('无法读取开关，请重启 DSH 后刷新。')});return ()=>{active=false}},[])
      const toggle=async()=>{setBusy(true);setError('');try{setEnabled(await request(!enabled))}catch{setError('保存失败，请刷新后重试。')}finally{setBusy(false)}}
      return h('div',{className:'bl-hint'},h('label',null,h('input',{type:'checkbox',checked:enabled===true,disabled:enabled===null||busy,onChange:toggle}),' 允许按需读取关键帧'), ' · 每次最多 3 张，每视频累计 8 张。选中的图片可能发给当前会话的模型服务商。',error?h('span',{role:'status'},' '+error):null)
    }

    function BiliPage() {
      const [tab, setTab] = useState('subtitle')
      const [query, setQuery] = useState('')
      const [stype, setStype] = useState('video')
      const [openId, setOpenId] = useState('')
      const [text, setText] = useState('')
      const [nextArgs, setNextArgs] = useState(null)
      const [coverage,setCoverage]=useState('')
      const [control]=useState(()=>({stop:false,from:null,wholeStart:false}))
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [copied, setCopied] = useState(false)
      const [activity, setActivity] = useState([])
      const [activityLoading, setActivityLoading] = useState(false)
      const [activityError, setActivityError] = useState('')
      // 弹幕过滤档位：auto(默认) / strict / off
      const [dmFilter, setDmFilter] = useState('auto')
      // 过滤词表（面板里增删改的那一份）
      const [words, setWords] = useState({ hard: [], soft: [], custom: { hard: [], soft: [] }, removed: { hard: [], soft: [] }, builtIn: true, updatedAt: '' })
      const [wordsLoading, setWordsLoading] = useState(false)
      const [wordsError, setWordsError] = useState('')
      const [wordsMsg, setWordsMsg] = useState('')
      const [wordsTier, setWordsTier] = useState('hard')
      const [wordsNewHard, setWordsNewHard] = useState('')
      const [wordsNewSoft, setWordsNewSoft] = useState('')
      const [wordsEditOld, setWordsEditOld] = useState('')
      const [wordsEditNew, setWordsEditNew] = useState('')

      const loadActivity = useCallback(async () => {
        setActivityLoading(true)
        setActivityError('')
        try {
          const value = await callActivity(80)
          setActivity(Array.isArray(value?.items) ? value.items : [])
        } catch (problem) {
          setActivityError(String(problem?.message ?? problem))
        } finally {
          setActivityLoading(false)
        }
      }, [])

      const run = useCallback(async (initial, append=false, full=false) => {
        control.stop=false;setNextArgs(null);setLoading(true);setError('');if(!append){setCoverage('');control.from=null;control.wholeStart=false}let args=initial,adding=append,from=control.from;
        try{do{
          const value=await call(args),part=String(value?.text??''),join=adding;
          setText(prev=>join?prev+'\n\n'+part:part);adding=true;
          if(args[0]!=='subtitle')break;
          const p=value.progress;let next=null;
          if(p){const n=p.next;if(n)next=['subtitle',n.bvid,'--source',n.source,...(n.source==='asr'?['--start',String(n.start)]:['--offset',String(n.offset)])];
            if(args===initial&&!append)control.wholeStart=p.fromBeginning===true;
            if(from==null)from=p.range?.[0];control.from=from;const range=p.range?String(from??p.range[0])+'–'+p.range[1]+' 秒':'';
            setCoverage(p.status==='clues'?'仅站内线索，未取得口播':(p.whole||control.wholeStart&&!n?'已读完本次请求的正文':n?'部分阅读，尚未读完':'已到末页')+(p.subtitleGaps?.length?'（仅字幕轨；有 '+p.subtitleGaps.length+' 处时间缺口未核实）':'')+' · '+range+' · '+p.source+(p.cached?'（缓存）':'')+'；画面未在此阅读操作中核对'+(p.cachedFrameTimes?.length?'；本段已有截图：'+p.cachedFrameTimes.join('、')+' 秒':'' ));
          }else next=continuation(args[1],part);
          setNextArgs(next);if(!full||!next||control.stop)break;
          if(JSON.stringify(args)===JSON.stringify(next))throw Error('续读游标未推进，已停止');args=next;
        }while(true)}catch(problem){setError(String(problem?.message??problem));if(adding)setNextArgs(args);else setText('')}finally{setLoading(false)}
      }, [control])

      const loadWords = useCallback(async () => {
        setWordsLoading(true)
        setWordsError('')
        try {
          const value = await callWords()
          setWords(packWords(value))
        } catch (problem) {
          setWordsError(String(problem?.message ?? problem))
        } finally {
          setWordsLoading(false)
        }
      }, [])

      const wordsAction = useCallback(async (action, tier, word) => {
        setWordsLoading(true)
        setWordsError('')
        setWordsMsg('')
        try {
          let value
          if (action === 'reload') {
            value = await callWords()
            setWordsMsg('已刷新。')
          } else if (action === 'reset') {
            value = await mutateWords({ action: 'reset' })
            setWordsMsg(String(value?.message ?? '已恢复默认。'))
          } else if (action === 'add') {
            value = await mutateWords({ action: 'add', tier, word: String(word ?? '').trim() })
            if (tier === 'soft') setWordsNewSoft('')
            else setWordsNewHard('')
            setWordsMsg(String(value?.message ?? '已加入。'))
          } else if (action === 'remove') {
            value = await mutateWords({ action: 'remove', tier, word: String(word ?? '').trim() })
            setWordsMsg(String(value?.message ?? '已删除。'))
          } else if (action === 'restore') {
            value = await mutateWords({ action: 'add', tier, word: String(word ?? '').trim() })
            setWordsMsg(String(value?.message ?? '已恢复。'))
          } else if (action === 'edit') {
            value = await mutateWords({ action: 'edit', tier, word: String(word ?? '').trim(), next: String(wordsEditNew ?? '').trim() })
            setWordsEditOld('')
            setWordsEditNew('')
            setWordsMsg(String(value?.message ?? '已改。'))
          } else {
            setWordsError('不认识的操作：' + action)
            return
          }
          setWords(packWords(value))
        } catch (problem) {
          setWordsError(String(problem?.message ?? problem))
        } finally {
          setWordsLoading(false)
        }
      }, [wordsEditOld, wordsEditNew])

      const pick = useCallback((next) => {
        setTab(next)
        const found = TABS.find((item) => item.id === next)
        if (found === undefined) return
        if (found.activity === true) {
          loadActivity()
          return
        }
        if (found.words === true) {
          loadWords()
          return
        }
        run(found.args())
      }, [run, loadActivity, loadWords])


      const search = useCallback(() => {
        const q = query.trim()
        if (q === '') return
        setTab('search')
        const args = ['search', q, '--n', '15']
        if (stype !== 'video') args.push('--type', stype)
        run(args)
      }, [query, stype, run])

      const open = useCallback((kind) => {
        const id = openId.trim()
        if (id === '') return
        setTab(kind)
        if (kind === 'article') run(['article', id, '--chars', '6000'])
        else if (kind === 'danmaku') run(['danmaku', id, '--n', '50', '--filter', dmFilter])
        else run(['subtitle', id, '--chars', '8000'])
      }, [openId, dmFilter, run])

      const copy = useCallback(async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          setCopied(false)
        }
      }, [text])

      return h('div', { className: 'bl-page' },
        h('div', { className: 'bl-wrap' },
          h('div', { className: 'bl-head' },
            h('div', { className: 'bl-title' }, 'B站 · 视频阅读'),
            h('div', { className: 'bl-hint' }, '先读字幕；没有字幕时，已配置的本机模型会试读一分钟。摘要、章节和观众弹幕单独标注，不当作口播。')),
          h('div', { className: 'bl-search' },
            h('input', {
              className: 'bl-input',
              placeholder: '粘贴 B 站视频链接或 BV 号（也支持 cv 号读专栏）',
              value: openId,
              onChange: (event) => setOpenId(event.target.value),
              onKeyDown: (event) => { if (event.key === 'Enter') open(/^\s*(cv)?\d{5,}/i.test(openId) ? 'article' : 'subtitle') },
            }),
            h('button', { type: 'button', className: 'bl-btn is-primary', disabled: loading || openId.trim() === '', onClick: () => open('subtitle') }, '读视频'),
            h('button', { type: 'button', className: 'bl-btn', disabled: loading || openId.trim() === '', onClick: () => open('article') }, '看专栏'),
            h('button', { type: 'button', className: 'bl-btn', disabled: loading || openId.trim() === '', onClick: () => open('danmaku') }, '看弹幕'),
            h('select', {
              className: 'bl-input bl-type',
              title: '弹幕过滤：丢掉哈哈、问号、666 这类没信息量的弹幕',
              value: dmFilter,
              onChange: (event) => setDmFilter(event.target.value),
            },
              h('option', { value: 'auto' }, '弹幕：过滤'),
              h('option', { value: 'strict' }, '弹幕：严格'),
              h('option', { value: 'off' }, '弹幕：原始'))),
          h(FrameSwitch), h(TranscriptCache),
          h('div', { className: 'bl-tabs' },
            TABS.map((item) => h('button', {
              key: item.id,
              type: 'button',
              className: `bl-tab${tab === item.id ? ' is-on' : ''}`,
              disabled: loading,
              onClick: () => pick(item.id),
            }, item.label))),
          h('div', { className: 'bl-search' },
            h('select', {
              className: 'bl-input bl-type',
              value: stype,
              onChange: (event) => setStype(event.target.value),
            },
              h('option', { value: 'video' }, '视频'),
              h('option', { value: 'article' }, '专栏'),
              h('option', { value: 'user' }, 'UP主'),
              h('option', { value: 'all' }, '综合')),
            h('input', {
              className: 'bl-input',
              placeholder: '搜关键词，回车即可',
              value: query,
              onChange: (event) => setQuery(event.target.value),
              onKeyDown: (event) => { if (event.key === 'Enter') search() },
            }),
            h('button', { type: 'button', className: 'bl-btn is-primary', disabled: loading, onClick: search },
              loading ? '查询中…' : '搜索'),
            h('button', { type: 'button', className: 'bl-btn', disabled: text === '' , onClick: copy },
              copied ? '已复制' : '复制结果')),
          tab==='subtitle' ? h('div',{className:'bl-hint'},coverage,' ',h('button',{type:'button',className:'bl-btn',disabled:loading||!openId.trim(),onClick:()=>run(['subtitle',openId.trim()],false,true)},'连续读完'),loading?h('button',{type:'button',className:'bl-btn',onClick:()=>{control.stop=true}},'本段后停止'):null):null,
          tab === 'subtitle' && nextArgs ? h('button', {type:'button', className:'bl-btn', disabled:loading, onClick:()=>run(nextArgs,true)}, '接着读下一段') : null,
          error !== '' ? h('div', { className: 'bl-out bl-err' }, error) : null,
          tab === 'activity'
            ? h(ActivityView, {
              items: activity,
              loading: activityLoading,
              error: activityError,
              onRefresh: loadActivity,
            })
            : tab === 'words'
              ? h(WordsView, {
                state: {
                  words,
                  loading: wordsLoading,
                  error: wordsError,
                  msg: wordsMsg,
                  tier: wordsTier,
                  newHard: wordsNewHard,
                  newSoft: wordsNewSoft,
                  editOld: wordsEditOld,
                  editNew: wordsEditNew,
                },
                onChange: (patch) => {
                  if (patch.newHard !== undefined) setWordsNewHard(patch.newHard)
                  if (patch.newSoft !== undefined) setWordsNewSoft(patch.newSoft)
                  if (patch.tier !== undefined) setWordsTier(patch.tier)
                  if (patch.editOld !== undefined) setWordsEditOld(patch.editOld)
                  if (patch.editNew !== undefined) setWordsEditNew(patch.editNew)
                },
                onAction: wordsAction,
              })
              : tab === 'subtitle' && text ? h(ReadingResult, {text})
              : h('div', { className: 'bl-out' }, loading ? '正在取…' : (text === '' ? '粘贴视频链接后点「读视频」，结果会注明内容来源。' : text))))
    }

    function BiliIcon() {
      return h('div', { className: 'bl-icon', title: 'B站' }, 'B')
    }

    function label() {
      const nav = typeof navigator !== 'undefined' && typeof navigator.language === 'string' ? navigator.language : ''
      return nav.toLowerCase().startsWith('zh') ? 'B站' : 'Bilibili'
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        installStyles(ctx)
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          label: () => label(),
        }, BiliIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
        }, BiliPage))
      },
      __internals: { readingSections, continuation, BiliPage, BiliIcon, PANEL_ID, call, callWords, mutateWords, packWords, WordsView },
    }
  },
})
