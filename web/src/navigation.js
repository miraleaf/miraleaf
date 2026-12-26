// 导航独立于浏览器入口，服务端也能加载同一套页面组件。
export function navigate(path, state = null) {
  history.pushState(state, '', path)
  dispatchEvent(new PopStateEvent('popstate'))
}

export function replacePath(path) {
  history.replaceState(null, '', path)
  dispatchEvent(new PopStateEvent('popstate'))
}
