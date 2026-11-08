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

    function apiCandidates() {
      const list = []
      for (const path of [API_PATH]) {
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
    ]

    function BiliPage() {
      const [tab, setTab] = useState('feed')
      const [query, setQuery] = useState('')
      const [stype, setStype] = useState('video')
      const [openId, setOpenId] = useState('')
      const [text, setText] = useState('')
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [copied, setCopied] = useState(false)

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
        if (found !== undefined) run(found.args())
      }, [run])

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
        run(kind === 'article'
          ? ['article', id, '--chars', '6000']
          : ['subtitle', id, '--chars', '8000'])
      }, [openId, run])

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
            h('div', { className: 'bl-hint' }, '只读：推荐/动态/历史/热门/排行、视频与专栏搜索、专栏正文、视频字幕、评论。不会留言、不会点赞。')),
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
            h('button', { type: 'button', className: 'bl-btn', disabled: loading || openId.trim() === '', onClick: () => open('subtitle') }, '看字幕')),
          error !== '' ? h('div', { className: 'bl-out bl-err' }, error) : null,
          h('div', { className: 'bl-out' }, loading ? '正在取…' : (text === '' ? '（还没有内容）' : text))))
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
