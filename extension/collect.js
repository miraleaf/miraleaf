/*
 * Runs in the page the user is reading when they click the clipper (injected
 * with chrome.scripting, only on that click). Reads what the page already
 * shows — meta tags, JSON-LD, the visible text, and on X and Xiaohongshu the
 * post itself — and returns it. Sends nothing anywhere; the popup decides.
 */
(() => {
  const text = node => (node?.innerText ?? node?.textContent ?? '').replace(/ /g, ' ').trim()
  const metas = {}
  for (const element of document.querySelectorAll('meta[name], meta[property], meta[itemprop]')) {
    const name = (element.getAttribute('name') || element.getAttribute('property') || element.getAttribute('itemprop') || '').toLowerCase()
    const content = element.getAttribute('content')
    if (name && content) (metas[name] ??= []).push(content)
  }
  const jsonld = []
  for (const element of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { jsonld.push(JSON.parse(element.textContent)) } catch {}
  }
  const main = document.querySelector('article') || document.querySelector('main') || document.querySelector('[role="main"]') || document.body
  const snapshot = {
    url: location.href, title: document.title, metas, jsonld,
    canonical: document.querySelector('link[rel="canonical"]')?.href ?? '',
    selection: String(getSelection() ?? '').trim().slice(0, 4000),
    text: text(main).slice(0, 20000), lang: document.documentElement.lang,
  }

  const host = location.hostname.replace(/^(www|m|mobile)\./, '')
  if (host === 'x.com' || host === 'twitter.com') {
    const id = location.pathname.match(/\/status(?:es)?\/(\d+)/)?.[1]
    const articles = [...document.querySelectorAll('article[data-testid="tweet"]')]
    // On a status page the post itself is the article whose timestamp links to that status.
    const article = articles.find(candidate => id && candidate.querySelector(`a[href*="/status/${id}"] time`)) ?? articles[0]
    if (article) {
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

  if (host.endsWith('xiaohongshu.com')) {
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
