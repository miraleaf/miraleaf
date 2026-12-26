// 只有本机设置页或原生确认框可以发起安装。多个窗口共用下载和解压目录。
export function createTexSetup({ detect, install }) {
  let running, last
  const listeners = new Set()
  function send(notify) {
    // 通知途中窗口关闭，不能导致解压中断或错误地切换到另一个源。
    try { notify(last) } catch { listeners.delete(notify) }
  }

  function progress(fraction, message) {
    // 下载器按数据块上报，界面只需要显示已下载的 MB 数和安装阶段。
    if (last?.message === message) return
    last = { fraction, message }
    listeners.forEach(send)
  }

  async function join(notify) {
    if (!running) {
      running = Promise.resolve().then(() => install(progress)).finally(() => {
        running = last = null
      })
      progress(0, 'start')
    }
    listeners.add(notify)
    try {
      send(notify)
      await running
    } finally { listeners.delete(notify) }
  }

  return {
    get busy() { return Boolean(running) },
    fromSettings: join,
    async prepare(confirm, notify) {
      if (!running) {
        if (detect().found) return 'ready'
        if (!await confirm()) return 'cancelled'
        // 用户确认期间，可能有另一个窗口已经装好了。
        if (!running && detect().found) return 'ready'
      }
      await join(notify)
      return 'ready'
    },
  }
}
