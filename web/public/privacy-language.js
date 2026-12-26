// Retain the original language bookmarks as well as the site's ?lang= links.
function selectPolicy() {
  const zh = location.hash === '#zh' || (location.hash !== '#english' && new URLSearchParams(location.search).get('lang') === 'zh')
  document.documentElement.lang = zh ? 'zh-CN' : 'en'
  document.title = zh ? '隐私政策 · Miraleaf' : 'Privacy Policy · Miraleaf'
  document.querySelector('.brand').href = zh ? '/?lang=zh' : '/'
}
selectPolicy()
window.addEventListener('hashchange', selectPolicy)
