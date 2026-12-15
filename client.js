// dsh-tavern-people-library 浏览器侧：
// 1) 每条已写完的助手消息下方加一个「扫描人物入库」按钮，点击后让宿主侧读这一轮正文、
//    用这局的后台模型挑出角色外观并写进生图插件的人物库；
// 2) 为宿主挂在消息下的扫描结果提示（自定义媒体项）提供显示方式。
// 这个文件由浏览器直接加载，不需要打包；load 的 id 必须和 package.json 的 name 一致。
window.__ModuleLoader__.load({
  id: 'dsh-tavern-people-library',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const NON_EMPTY = (value) => String(value ?? '').trim().length > 0

    function noteText(data) {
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

    return {
      name: 'dsh-tavern-people-library',
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || !(ui.apiVersion >= 2)) return
        try {
          ui.registerMessageAction({
            id: 'scan-characters',
            label: '扫描人物入库',
            when: ({ settled, text }) => settled === true && NON_EMPTY(text),
            run: ({ gameId, turn }) => ui.callHost('dsh-tavern-people-library/scan', { gameId, turn }),
          })
        } catch (error) {
          console.warn('[人物库插件] 注册消息按钮失败：' + (error?.message || error))
        }
        try {
          if (typeof ui.registerMediaRenderer === 'function') {
            ui.registerMediaRenderer('dsh-tavern-people-library/scan-note', ({ item }) => {
              const data = item?.data ?? {}
              const hasProblem = Array.isArray(data?.failed) && data.failed.length > 0
              return h('div', {
                style: {
                  marginTop: 6, padding: '6px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.5,
                  background: hasProblem ? 'rgba(200,64,64,.10)' : 'rgba(40,140,120,.10)',
                  color: 'inherit', opacity: 0.92, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                },
                title: hasProblem ? (data.failed ?? []).map(f => (f?.name || '?') + '：' + (f?.errors ?? []).join('；')).join('\n') : undefined,
              }, noteText(data))
            })
          }
        } catch (error) {
          console.warn('[人物库插件] 注册扫描结果提示失败：' + (error?.message || error))
        }
      },
    }
  },
})
