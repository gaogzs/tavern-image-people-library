// dsh-tavern-people-library 浏览器侧：
// 1) 每条已写完的助手消息下方加三个动作（tavernUi.registerMessageAction）：
//    「扫描人物入库」——扫描本段正文里的角色、写进人物库；
//    「扫描新衣装」——只给人物库里已有的角色补这段正文里出现的新衣装；
//    「同步人物库到本局」——把人物库当前保存项同步进这一局（清掉本局旧的角色覆盖）。
//    三者都被改造成 24px 的小图标按钮，摆进酒馆自带的正文操作栏那一排（复制 / 编辑 / 生图 右边）；
// 2) 为宿主挂在消息下的扫描 / 衣装 / 同步结果提示（自定义媒体项）提供显示方式。
// 这个文件由浏览器直接加载，不需要打包；load 的 id 必须和 package.json 的 name 一致。
window.__ModuleLoader__.load({
  id: 'dsh-tavern-people-library',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const SCAN_LABEL = '扫描人物入库'
    const OUTFIT_LABEL = '扫描新衣装'
    const SYNC_LABEL = '同步人物库到本局'
    const ACTIONS = [
      { id: 'scan', attr: 'scan', label: SCAN_LABEL, prefix: '扫描人物入库' },
      { id: 'outfit', attr: 'outfit', label: OUTFIT_LABEL, prefix: '扫描新衣装' },
      { id: 'sync', attr: 'sync', label: SYNC_LABEL, prefix: '同步人物库到本局' },
    ]
    const MARK = 'data-dsh-pl-action'
    const STYLE_ID = 'dsh-tavern-people-library-style'
    const ROW_SELECTOR = '.dsh-tavern-story-transcript-row'
    const BAR_SELECTOR = '.dsh-tavern-story-row-actions'
    const WRAPPER_SELECTOR = '.dsh-tavern-plugin-message-actions'
    const FOOTER_CLASS = 'dsh-tavern-story-turn-footer'
    const GAP = 5 // 和操作栏图标之间的 gap 一致
    const ICON_SIZE = 24

    // 人物剪影 + 加号（扫描入库）
    const SCAN_SVG = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'>"
      + "<circle cx='6' cy='4.9' r='2.5'/>"
      + "<path d='M1.7 13.3c0-2.4 1.9-4 4.3-4 1 0 1.9.2 2.6.7'/>"
      + "<path d='M11.9 9.3v4.3M9.75 11.45h4.3'/>"
      + "</svg>"
    // 连衣裙（扫描新衣装）
    const OUTFIT_SVG = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'>"
      + "<path d='M6 2.6h4l-.7 2.4 3.2 2.4-1.2 6H4.7l-1.2-6L6.7 5z'/>"
      + "<path d='M6.7 5h2.6'/>"
      + "</svg>"
    // 两个循环箭头（从人物库同步到本局）
    const SYNC_SVG = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'>"
      + "<path d='M13.3 6.3A5.6 5.6 0 0 0 3.5 4.7'/>"
      + "<path d='M2.7 9.7a5.6 5.6 0 0 0 9.8 1.6'/>"
      + "<path d='M13.5 3.1v3.3h-3.3'/>"
      + "<path d='M2.5 12.9v-3.3h3.3'/>"
      + "</svg>"
    const iconUrl = svg => "url(\"data:image/svg+xml," + encodeURIComponent(svg) + "\")"
    // 我们这一组图标的总宽：给操作栏末尾的「用量 / 时间」留出同样的位置
    const GROUP_WIDTH = ACTIONS.length * (ICON_SIZE + GAP)

    const CSS = [
      // 只有本插件按钮的容器：退出文档流，避免在正文下面多占一行；位移由脚本按下方操作栏计算
      WRAPPER_SELECTOR + ':has(> button[' + MARK + ']):not(:has(> button:not([' + MARK + ']))) {',
      '  position: absolute; margin: 0; padding: 0; display: flex; align-items: center; gap: ' + GAP + 'px;',
      '  width: auto; height: ' + ICON_SIZE + 'px; overflow: visible; pointer-events: none; z-index: 3;',
      '}',
      // 图标按钮本体：和 .dsh-tavern-story-row-action 一样的 24×24 小方块
      ROW_SELECTOR + ' button[' + MARK + '] {',
      '  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;',
      '  width: ' + ICON_SIZE + 'px; height: ' + ICON_SIZE + 'px; min-height: 0; padding: 0; margin: 0; border: 0; border-radius: 6px;',
      '  background: transparent; color: var(--dsw-alias-label-tertiary, #8a8f98);',
      '  font-size: 0; line-height: 0; letter-spacing: 0; cursor: pointer; pointer-events: auto; flex: 0 0 auto;',
      '  transition: opacity .15s ease, background .15s ease, color .15s ease;',
      '}',
      ROW_SELECTOR + ' button[' + MARK + '="scan"] { --dsh-pl-icon: var(--dsh-pl-scan-icon); }',
      ROW_SELECTOR + ' button[' + MARK + '="outfit"] { --dsh-pl-icon: var(--dsh-pl-outfit-icon); }',
      ROW_SELECTOR + ' button[' + MARK + '="sync"] { --dsh-pl-icon: var(--dsh-pl-sync-icon); }',
      ROW_SELECTOR + ' button[' + MARK + ']::before {',
      '  content: ""; display: block; width: 16px; height: 16px; background: currentColor;',
      '  -webkit-mask: var(--dsh-pl-icon) center / 16px 16px no-repeat;',
      '  mask: var(--dsh-pl-icon) center / 16px 16px no-repeat;',
      '}',
      ROW_SELECTOR + ' button[' + MARK + ']:hover:not(:disabled) {',
      '  background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.14)); color: var(--dsw-alias-label-primary, inherit);',
      '}',
      ROW_SELECTOR + ' button[' + MARK + ']:disabled { cursor: default; }',
      // 我们排在已有图标右边：给末尾的「用量 / 时间」留出这一组图标的位置，免得叠在它上面
      ROW_SELECTOR + ':has(button[' + MARK + ']) ' + BAR_SELECTOR + ' > .' + FOOTER_CLASS + ' { margin-left: ' + GROUP_WIDTH + 'px; }',
      // 显隐跟操作栏一致：悬停该条消息才出现；最新一条常显；触屏常显
      ROW_SELECTOR + ' button[' + MARK + '] { opacity: 0; }',
      ROW_SELECTOR + ':hover button[' + MARK + '],',
      ROW_SELECTOR + ':focus-within button[' + MARK + '],',
      ROW_SELECTOR + ':has(' + BAR_SELECTOR + '[data-story-latest-actions]) button[' + MARK + '] { opacity: 1; }',
      '@media (hover: none) { ' + ROW_SELECTOR + ' button[' + MARK + '] { opacity: 1; } }',
    ].join('\n')

    function ensureStyle() {
      try {
        let el = document.getElementById(STYLE_ID)
        if (!el) {
          el = document.createElement('style')
          el.id = STYLE_ID
          document.head.appendChild(el)
        }
        el.textContent = CSS
        const rootStyle = document.documentElement.style
        rootStyle.setProperty('--dsh-pl-scan-icon', iconUrl(SCAN_SVG))
        rootStyle.setProperty('--dsh-pl-outfit-icon', iconUrl(OUTFIT_SVG))
        rootStyle.setProperty('--dsh-pl-sync-icon', iconUrl(SYNC_SVG))
      } catch {}
    }

    /** 给本插件的消息按钮打标记（宿主渲染的按钮没有插件专属类名，只能按标签文字认）。返回这些按钮的外层容器。 */
    function markButtons() {
      const wraps = new Set()
      let buttons
      try { buttons = document.querySelectorAll(WRAPPER_SELECTOR + ' > button') } catch { return [] }
      for (const btn of buttons) {
        const text = String(btn.textContent || '').trim()
        let action = ACTIONS.find(item => btn.getAttribute(MARK) === item.attr)
        if (!action) action = ACTIONS.find(item => text.startsWith(item.prefix))
        if (!action) continue
        if (btn.getAttribute(MARK) !== action.attr) btn.setAttribute(MARK, action.attr)
        if (btn.getAttribute('title') !== action.label) btn.setAttribute('title', action.label)
        const wrap = btn.parentElement
        if (wrap && wrap.classList && wrap.classList.contains(WRAPPER_SELECTOR.slice(1))) wraps.add(wrap)
      }
      return [...wraps]
    }

    /** 把本插件这一组图标挪进同一条消息的操作栏：接在已有图标右边（最右一个图标之后），同一水平线。 */
    function placeGroup(wrap) {
      const row = wrap.closest(ROW_SELECTOR)
      const bar = row && row.querySelector(BAR_SELECTOR)
      if (!row || !bar) { wrap.style.transform = ''; return }
      wrap.style.transform = ''
      let lastIcon = null
      for (const el of bar.children) {
        if (el.classList && el.classList.contains(FOOTER_CLASS)) continue
        const cs = getComputedStyle(el)
        if (cs.display === 'none' || cs.visibility === 'hidden') continue
        const r = el.getBoundingClientRect()
        if (r.width > 0 && r.height > 0) lastIcon = el
      }
      if (!lastIcon) return
      // 用按钮本身的坐标量内容位置：容器即使被拉成整行宽（:has 样式没生效时），也照样能算对
      const ours = [...wrap.querySelectorAll('button[' + MARK + ']')]
      if (!ours.length) return
      const anchor = lastIcon.getBoundingClientRect()
      const ownFirst = ours[0].getBoundingClientRect()
      const ownLast = ours[ours.length - 1].getBoundingClientRect()
      const ownWidth = ownLast.right - ownFirst.left
      if (!ownWidth || !ownFirst.height) return
      const dx = (anchor.right + GAP) - ownFirst.left
      const dy = ((anchor.top + anchor.height / 2) - ownFirst.height / 2) - ownFirst.top
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
      wrap.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)'
    }

    function placeAll() {
      for (const wrap of markButtons()) {
        try { placeGroup(wrap) } catch {}
      }
    }

    /** 监听 DOM 变化 / 尺寸变化 / 滚动，重新摆位（合并到每帧一次）。 */
    function watchPlacement() {
      if (typeof document === 'undefined') return () => {}
      let scheduled = false
      const schedule = () => {
        if (scheduled) return
        scheduled = true
        const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn => setTimeout(fn, 16))
        raf(() => { scheduled = false; placeAll() })
      }
      let observer = null
      try {
        observer = new MutationObserver(schedule)
        observer.observe(document.body, { childList: true, subtree: true })
      } catch {}
      window.addEventListener('resize', schedule)
      window.addEventListener('scroll', schedule, true)
      schedule()
      return () => {
        try { observer && observer.disconnect() } catch {}
        window.removeEventListener('resize', schedule)
        window.removeEventListener('scroll', schedule, true)
      }
    }

    function scanNoteText(data) {
      const created = Array.isArray(data?.created) ? data.created : []
      const merged = Array.isArray(data?.merged) ? data.merged : []
      const failed = Array.isArray(data?.failed) ? data.failed : []
      const filled = merged.filter(item => (item?.filled ?? []).length > 0)
      const parts = []
      if (created.length) parts.push('新建 ' + created.join('、'))
      if (filled.length) parts.push('补全 ' + filled.map(item => item.name + '（' + item.filled.join('/') + '）').join('、'))
      if (!created.length && !filled.length) parts.push((data?.scanned ?? 0) > 0 ? '没有新的外观信息' : '没找到要入库的角色')
      if (failed.length) parts.push('失败 ' + failed.map(item => item?.name || '?').join('、'))
      return '人物库：' + parts.join('；')
    }

    function outfitNoteText(data) {
      const added = Array.isArray(data?.added) ? data.added : []
      const failed = Array.isArray(data?.failed) ? data.failed : []
      const parts = []
      if (added.length) parts.push('新衣装 ' + added.map(item => item.name + '（' + (item.outfits ?? []).join('、') + '）').join('；'))
      if (!added.length) parts.push((data?.scanned ?? 0) > 0 ? '没有找到新衣装' : '没找到已有角色')
      if (failed.length) parts.push('失败 ' + failed.map(item => item?.name || '?').join('、'))
      return '人物库衣装：' + parts.join('；')
    }

    function syncNoteText(data) {
      if (data?.ok === false) return '同步失败：' + (Array.isArray(data?.errors) && data.errors.length ? data.errors.join('；') : '未知原因')
      const count = Number(data?.count) || 0
      if (!count) return '人物库同步：人物库里没有可同步的角色'
      return '人物库已同步到本局：' + count + ' 名角色（本局旧的角色覆盖已清空，接下来出图按人物库当前保存项）'
    }

    function noteView({ item, text }) {
      const data = item?.data ?? {}
      const hasProblem = (Array.isArray(data?.failed) && data.failed.length > 0) || data?.ok === false
      return h('div', {
        style: {
          marginTop: 6, padding: '6px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.5,
          background: hasProblem ? 'rgba(200,64,64,.10)' : 'rgba(40,140,120,.10)',
          color: 'inherit', opacity: 0.92, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        },
        title: hasProblem && Array.isArray(data?.failed) && data.failed.length
          ? data.failed.map(f => (f?.name || '?') + '：' + (f?.errors ?? []).join('；')).join('\n')
          : undefined,
      }, text(data))
    }

    return {
      name: 'dsh-tavern-people-library',
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || !(ui.apiVersion >= 2)) return
        try {
          ui.registerMessageAction({
            id: 'scan-characters',
            label: SCAN_LABEL,
            when: ({ settled, text }) => settled === true && String(text ?? '').trim().length > 0,
            run: ({ gameId, turn }) => ui.callHost('dsh-tavern-people-library/scan', { gameId, turn }),
          })
          ui.registerMessageAction({
            id: 'scan-outfits',
            label: OUTFIT_LABEL,
            when: ({ settled, text }) => settled === true && String(text ?? '').trim().length > 0,
            run: ({ gameId, turn }) => ui.callHost('dsh-tavern-people-library/scan-outfits', { gameId, turn }),
          })
          ui.registerMessageAction({
            id: 'sync-characters',
            label: SYNC_LABEL,
            when: ({ settled, text }) => settled === true && String(text ?? '').trim().length > 0,
            run: ({ gameId, turn }) => ui.callHost('dsh-tavern-people-library/sync', { gameId, turn }),
          })
        } catch (error) {
          console.warn('[人物库插件] 注册消息按钮失败：' + (error?.message || error))
        }
        try {
          ensureStyle()
          const stop = watchPlacement()
          if (typeof ctx.effect === 'function') {
            try { ctx.effect(() => () => stop()) } catch { void stop }
          }
        } catch (error) {
          console.warn('[人物库插件] 图标按钮摆位失败：' + (error?.message || error))
        }
        try {
          if (typeof ui.registerMediaRenderer === 'function') {
            ui.registerMediaRenderer('dsh-tavern-people-library/scan-note', ({ item }) => noteView({ item, text: scanNoteText }))
            ui.registerMediaRenderer('dsh-tavern-people-library/outfit-note', ({ item }) => noteView({ item, text: outfitNoteText }))
            ui.registerMediaRenderer('dsh-tavern-people-library/sync-note', ({ item }) => noteView({ item, text: syncNoteText }))
          }
        } catch (error) {
          console.warn('[人物库插件] 注册结果提示失败：' + (error?.message || error))
        }
      },
    }
  },
})
