/*
 * Runs in the page the user is reading when they click the clipper (injected
 * with chrome.scripting, only on that click). Reads what the page already
 * shows — meta tags, JSON-LD, the visible text, and on X and Xiaohongshu the
 * post itself — and returns it. Sends nothing anywhere; the popup decides.
 */
(() => {
  const text = node => (node?.innerText ?? node?.textContent ?? '').replace(/ /g, ' ').trim()
  const metas = Object.create(null)
  let budget = 240_000
  for (const element of document.querySelectorAll('meta[name], meta[property], meta[itemprop]')) {
    const name = (element.getAttribute('name') || element.getAttribute('property') || element.getAttribute('itemprop') || '').toLowerCase()
    const content = element.getAttribute('content')
    if (!name || !content || name.length > 100 || content.length > 16000) continue
    if ((budget -= name.length + content.length) < 0) break
    const values = metas[name] ??= []
    values.push(content)
  }
  const jsonld = []
  budget = 500_000
  for (const element of document.querySelectorAll('script[type="application/ld+json"]')) {
    const json = element.textContent
    if (json.length > budget) continue
    budget -= json.length
    try { jsonld.push(JSON.parse(json)) } catch {}
  }
  const host = location.hostname.replace(/^(www|m|mobile)\./, '')
  const read = selector => text(document.querySelector(selector))
  // Prefer the source over the surrounding recommendations, navigation and comments.
  const layouts = {
    'mp.weixin.qq.com': ['#js_content', '#activity-name', '#js_name, #js_author_name', '#publish_time'],
    'zhihu.com': ['.AnswerItem .RichContent-inner', '.QuestionHeader-title', '.AnswerItem .AuthorInfo-name'],
    'zhuanlan.zhihu.com': ['.Post-RichTextContainer, .Post-RichText', '.Post-Title', '.AuthorInfo-name'],
    'github.com': ['#readme, .markdown-body', '', '[itemprop="author"]'],
    'huggingface.co': ['.model-card, .dataset-card, .prose', '', ''],
    'v2ex.com': ['.topic_content', '#Main .header h1', '#Main .header .gray a'],
    'linux.do': ['#post_1 .cooked', '#topic-title h1', '#post_1 .username'],
    'juejin.cn': ['#article-root, .article-content', '.article-title', '.author-info-block .username'],
    'youtube.com': ['#description-inline-expander, #description-inner', 'ytd-watch-metadata h1', '#owner #channel-name'],
    'bilibili.com': ['#v_desc, .video-desc-container', 'h1.video-title', '.up-name'],
    'reddit.com': ['shreddit-post [slot="text-body"]', 'shreddit-post h1', ''],
    'stackoverflow.com': ['#question .s-prose', '#question-header h1', '#question .owner .user-details a'],
  }
  const [body, headline, author, date] = layouts[host] ?? []
  const main = (body && document.querySelector(body)) || document.querySelector('article') || document.querySelector('main, [role="main"]')
  const selection = getSelection()
  const snapshot = {
    url: location.href, title: document.title, metas, jsonld,
    canonical: document.querySelector('link[rel~="canonical"]')?.href ?? '',
    selection: String(selection ?? '').trim().slice(0, 20001),
    headline: headline && read(headline), author: author && read(author), date: date && read(date),
    text: text(main || (!body && document.body)).slice(0, 8000), lang: document.documentElement.lang,
  }

  if (host === 'x.com' || host === 'twitter.com') {
    const id = location.pathname.match(/\/status(?:es)?\/(\d+)/)?.[1]
    const articles = [...document.querySelectorAll('article[data-testid="tweet"]')]
    // On a status page the post itself is the article whose timestamp links to that status.
    const selected = !selection?.isCollapsed && articles.find(node => node.contains(selection.anchorNode) && node.contains(selection.focusNode))
    const article = selected || articles.find(candidate => id && candidate.querySelector(`a[href*="/status/${id}"] time`))
    if (article) {
      const permalink = article.querySelector('time')?.closest('a')?.href
      if (permalink && new URL(permalink).origin === location.origin) snapshot.url = permalink
      const nameLines = text(article.querySelector('[data-testid="User-Name"]')).split('\n').map(line => line.trim()).filter(Boolean)
      const body = article.querySelector('[data-testid="tweetText"]')
      snapshot.x = {
        text: text(body), author: nameLines.find(line => !line.startsWith('@') && line !== '·') ?? '', handle: nameLines.find(line => line.startsWith('@')) ?? '',
        time: article.querySelector(`a[href*="/status/${id}"] time, time`)?.getAttribute('datetime') ?? '',
        images: [...article.querySelectorAll('[data-testid="tweetPhoto"] img')].map(image => image.src).filter(Boolean),
        links: [...(body?.querySelectorAll('a[href]') ?? [])].map(link => link.textContent.trim()).filter(value => /^(https?:\/\/)?[\w-]+(\.[\w-]+)+\//.test(value))
          .map(value => value.replace(/…$/, '')).map(value => /^https?:/.test(value) ? value : `https://${value}`),
      }
    }
  }

  if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com')) {
    const scope = document.querySelector('#noteContainer, .note-container, .note-detail-mask') ?? document
    snapshot.xhs = {
      title: text(scope.querySelector('#detail-title, .note-content .title, .title')),
      desc: text(scope.querySelector('#detail-desc, .note-content .desc, .desc')).replace(/\s*#[^#\s]+\[话题\]#?/g, ' ').trim(),
      author: text(scope.querySelector('.author-wrapper .username, .author-container .username, .author .name, .user-name')),
      date: text(scope.querySelector('.note-content .date, .bottom-container .date, .date')),
      tags: [...scope.querySelectorAll('#detail-desc a.tag, a#hash-tag, .note-content a.tag')].map(tag => text(tag).replace(/^#/, '')).filter(Boolean),
      images: [...scope.querySelectorAll('.swiper-slide img, .note-slider img, .media-container img, .img-container img')].map(image => image.src).filter(src => /^https?:/.test(src)),
    }
  }
  return snapshot
})()
