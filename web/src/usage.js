// 可选部署插件的入口，普通安装不缓存、不发送任何数据。
let observer
export function observeUsage(handler) {
  observer = handler
  return () => { if (observer === handler) observer = undefined }
}

export function usage(action, result='ok', ms, link) {
  observer?.(action, result, ms, link)
}
