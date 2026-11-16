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
    const { useState, useEffect, useCallback } = React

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
      .bl-search { display:flex; gap:8px }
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

    function BiliPage() {
      const [tab, setTab] = useState('feed')
      const [query, setQuery] = useState('')
      const [stype, setStype] = useState('video')
      const [openId, setOpenId] = useState('')
      const [text, setText] = useState('')
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [copied, setCopied] = useState(false)
      const [activity, setActivity] = useState([])
      const [activityLoading, setActivityLoading] = useState(false)
      const [activityError, setActivityError] = useState('')
      // 弹幕过滤档位：auto(默认) / strict / off
      const [dmFilter, setDmFilter] = useState('auto')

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

      const run = useCallback(async (args) => {
        setLoading(true)
        setError('')
        try {
          const value = await call(args)
          setText(String(value?.text ?? ''))
        } catch (problem) {
          setError(String(problem?.message ?? problem))
          setText('')
        } finally {
          setLoading(false)
        }
      }, [])

      const pick = useCallback((next) => {
        setTab(next)
        const found = TABS.find((item) => item.id === next)
        if (found === undefined) return
        if (found.activity === true) {
          loadActivity()
          return
        }
        run(found.args())
      }, [run, loadActivity])

      useEffect(() => {
        run(TABS[0].args())
      }, [run])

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
            h('div', { className: 'bl-title' }, 'B站'),
            h('div', { className: 'bl-hint' }, '只读：推荐/动态/历史/热门/排行、视频与专栏搜索、专栏正文、视频字幕、弹幕、评论。不会留言、不会点赞。「七七的足迹」能看到我看过什么。')),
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
          h('div', { className: 'bl-search' },
            h('input', {
              className: 'bl-input',
              placeholder: '粘贴 cv 号看专栏正文，或 BV 号看字幕',
              value: openId,
              onChange: (event) => setOpenId(event.target.value),
              onKeyDown: (event) => { if (event.key === 'Enter') open(/^\s*(cv)?\d{5,}/i.test(openId) ? 'article' : 'subtitle') },
            }),
            h('button', { type: 'button', className: 'bl-btn', disabled: loading || openId.trim() === '', onClick: () => open('article') }, '看专栏'),
            h('button', { type: 'button', className: 'bl-btn', disabled: loading || openId.trim() === '', onClick: () => open('subtitle') }, '看字幕'),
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
          error !== '' ? h('div', { className: 'bl-out bl-err' }, error) : null,
          tab === 'activity'
            ? h(ActivityView, {
              items: activity,
              loading: activityLoading,
              error: activityError,
              onRefresh: loadActivity,
            })
            : h('div', { className: 'bl-out' }, loading ? '正在取…' : (text === '' ? '（还没有内容）' : text))))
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
      __internals: { BiliPage, BiliIcon, PANEL_ID, call },
    }
  },
})
