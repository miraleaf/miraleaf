import { normalizeArxiv, normalizePmcid } from './capture.js'

// 只读取已存文献的固定归档与出版方直链。阅读器和服务端使用同一份版本映射。
export function documentLinks({ item, version }) {
  const arxiv=normalizeArxiv(item.ids?.arxiv || '')
  if(arxiv && arxiv===item.ids.arxiv && Number.isSafeInteger(version) && version>0) {
    const key=arxiv+'v'+version
    return {pdf:'https://arxiv.org/pdf/'+key,html:'https://arxiv.org/html/'+key}
  }
  const pmc=normalizePmcid(item.ids?.pmcid)
  if(pmc && pmc===item.ids.pmcid) return {
    pdf:'https://europepmc.org/articles/'+pmc+'?pdf=render',
    html:'https://pmc.ncbi.nlm.nih.gov/articles/'+pmc+'/',
  }
  const url=item.pdfUrl
  if (typeof url!=='string') return {}
  // 不接受任意网址、跳转服务、非标准端口或含路径穿越的地址。
  if (/^https:\/\/arxiv\.org\/pdf\/\d{4}\.\d{4,5}(?:v\d+)?(?:\.pdf)?$/.test(url) ||
      /^https:\/\/openreview\.net\/pdf\?id=[\w-]+$/.test(url) ||
      /^https:\/\/(?:aclanthology\.org|proceedings\.mlr\.press|openaccess\.thecvf\.com|proceedings\.neurips\.cc)\/(?:[\w.-]+\/)*[\w.-]+\.pdf$/.test(url) &&
      (typeof URL === 'undefined' ? !/\/\.{1,2}\//.test(url) : new URL(url).href === url)) return {pdf:url}
  return {}
}

export function editions(article) {
  const { pdf, html } = documentLinks(article)
  return { source: article.item.url, pdf: pdf || article.item.pdfUrl, html }
}
