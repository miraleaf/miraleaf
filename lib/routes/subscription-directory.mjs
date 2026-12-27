import { languageGlobe, localizedPath, officialSubscriptionsPath, publicLanguage, subscriptionDirectoryPath } from '../../shared/public-pages.js'
import { sourceNames } from '../../shared/subscription-sources.js'
import { officialTopics } from '../subscription-shares.mjs'

const copy = {
  zh: { title:'研究订阅', intro:'关注 Miraleaf 团队和社区整理的研究主题，在订阅收件箱接收新论文。',
    official:'Miraleaf 官方订阅', community:'社区订阅', empty:'目前还没有社区公开订阅。',
    action:'查看并关注', unavailable:'暂未开放关注', paused:'已暂停更新', home:'返回 Miraleaf', language:'English',
    mine:'我的订阅', create:'创建订阅', previous:'上一页', next:'下一页', pagination:'社区订阅分页',
    sharing:'创建订阅时选择公开，即可将主题分享给社区。' },
  en: { title:'Research subscriptions', intro:'Follow topics curated by Miraleaf and the community to get new papers in your subscription inbox.',
    official:'Official Miraleaf subscriptions', community:'Community subscriptions', empty:'No community subscriptions have been published yet.',
    action:'Preview and follow', unavailable:'Following is unavailable', paused:'Updates paused', home:'Back to Miraleaf', language:'中文',
    mine:'My subscriptions', create:'Create a subscription', previous:'Previous', next:'Next', pagination:'Community subscription pages',
    sharing:'Choose Public when creating a subscription to share the topic with the community.' },
}
const escape = text => String(text).replace(/[&<>"]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' })[char])

export function mountSubscriptionDirectory(app, {config, subscriptions}) {
  app.get([subscriptionDirectoryPath,officialSubscriptionsPath], (req,res)=>{
    const official = subscriptions.sharing.official(config.env?.MIRALEAF_OFFICIAL_SUBSCRIPTIONS,config.env?.MIRALEAF_ACTIVITY_SHARE)
    const page = /^[1-9]\d{0,7}$/.test(req.query.page || '') ? Number(req.query.page) : 1
    const community = subscriptions.sharing.community(official,page)
    res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})
      .type('html').send(subscriptionDirectory(official,community,req.query.lang,page,config.directoryNotice))
  })
}

function subscriptionDirectory(official, community, requestedLanguage, page, notice) {
  const lang = publicLanguage(requestedLanguage)
  const opposite = lang === 'zh' ? 'en' : 'zh'
  const text = copy[lang]
  const officialCards = [...official, ...officialTopics.filter(({topic})=>!official.some(item=>item.topic===topic))]
  const pageLink = (number,language=lang) => localizedPath(subscriptionDirectoryPath,language)+(number>1 ? '&page='+number+'#community' : '')
  const follow = (token,title) => token
    ? `<a class="follow" href="${localizedPath('/s/'+token,lang)}" aria-label="${escape(text.action+' · '+title)}">${text.action} <span aria-hidden="true">→</span></a>`
    : `<small class="unavailable">${text.unavailable}</small>`
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${text.title}</title><meta name="description" content="${escape(text.intro)}">
<link rel="stylesheet" href="/site-fonts.css">
<style>
  :root{background:#f8f7f3;color:#222735;font:16px/1.6 'Instrument Sans',system-ui,sans-serif;--ink:#222735;--muted:#4f586b;--leaf:#3b3fa6;--line:#dcdde6}
  body{margin:0} main,header{max-width:70rem;margin:auto;padding-inline:clamp(1.1rem,5vw,3rem)}
  header{display:flex;justify-content:space-between;align-items:center;gap:1rem;padding-block:1.25rem;border-bottom:1px solid var(--line)}
  header a[hreflang]{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
  header nav,.intro nav,.pagination{display:flex;flex-wrap:wrap;align-items:center;gap:.7rem 1.25rem}
  a{color:var(--leaf);text-underline-offset:.2em} a:focus-visible{outline:2px solid var(--leaf);outline-offset:4px}
  .brand{color:var(--ink);font:1.75rem/1 'Instrument Serif',Georgia,serif;text-decoration:none}
  main{padding-block:clamp(2.25rem,6vw,4.7rem)}
  h1{font:clamp(2.3rem,6vw,4.8rem)/1.02 'Instrument Serif',Georgia,serif;letter-spacing:-.025em;margin:0 0 1.15rem}
  .intro{max-width:45rem} .intro p{color:var(--muted);margin:0 0 .85rem} .intro nav{margin-top:1.25rem}
  section{margin-top:clamp(2rem,5vw,3.65rem)} .section-title{margin:0 0 1rem;font:clamp(1.8rem,3vw,2.5rem)/1.1 'Instrument Serif',Georgia,serif}
  ul{padding:0;list-style:none;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,20rem),1fr));gap:1.2rem}
  .official{grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))}
  article{height:100%;box-sizing:border-box;background:#fff;border:1px solid var(--line);border-radius:.85rem;padding:clamp(1.15rem,3vw,1.85rem);display:flex;flex-direction:column;align-items:flex-start}
  .topic{font:clamp(1.2rem,3vw,1.5rem)/1.3 'Instrument Sans',system-ui,sans-serif;font-weight:650;margin:0;overflow-wrap:anywhere}
  article p{color:var(--muted);margin:.65rem 0 1.35rem} article small{color:var(--muted)}
  .unavailable{margin-top:auto}.pagination{margin-top:1.25rem}
  .follow{margin-top:auto;color:#fff;background:var(--leaf);border-radius:.45rem;padding:.5rem .85rem;text-decoration:none;font-weight:600} .follow:hover{background:#2c3087}
  .create{display:inline-block}.community .follow{color:var(--leaf);background:#f0f0fb} .community .follow:hover{background:#e4e5f8}
  @media(max-width:32rem){main{padding-top:2.35rem} header{padding-block:1rem}}
</style></head>
<body><header><a class="brand" href="${localizedPath('/', lang)}" aria-label="${text.home}">Miraleaf</a>
<nav><a href="${localizedPath('/subscriptions',lang)}">${text.mine}</a>
<a href="${pageLink(page,opposite)}" hreflang="${opposite}" lang="${opposite}">${languageGlobe}${text.language}</a></nav></header>
<main><div class="intro"><h1>${text.title}</h1><p>${text.intro}</p><p>${escape(notice?.[lang] || text.sharing)}</p>
<nav><a class="follow create" href="${localizedPath('/subscriptions',lang)}&new=1">${text.create} <span aria-hidden="true">→</span></a></nav></div>
<section aria-labelledby="official"><h2 class="section-title" id="official">${text.official}</h2>
<ul class="official">${officialCards.map(({token,title,description}) => `<li><article>
  <h3 class="topic">${escape(title[lang])}</h3><p>${escape(description[lang])}</p>${follow(token,title[lang])}
</article></li>`).join('')}</ul></section>
<section id="community" aria-labelledby="community-title"><h2 class="section-title" id="community-title">${text.community}</h2>
${community.topics.length ? `<ul class="community">${community.topics.map(({token,name,sources,enabled}) => `<li><article>
  <h3 class="topic">${escape(name)}</h3><p>${escape([...sources.map(key=>sourceNames[key]).filter(Boolean),...(!enabled?[text.paused]:[])].join(' · '))}</p>${follow(token,name)}
</article></li>`).join('')}</ul>` : `<p>${text.empty}</p>`}
${page>1 || community.more ? `<nav class="pagination" aria-label="${text.pagination}">
${page>1 ? `<a href="${pageLink(page-1)}">← ${text.previous}</a>` : ''}${community.more ? `<a href="${pageLink(page+1)}">${text.next} →</a>` : ''}</nav>` : ''}</section>
</main></body></html>`
}
