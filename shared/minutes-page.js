import {minuteReport} from './minutes.js'

// 用户稿只作为文字，使用的标签、图形、导航命令均由模板给出，禁止在纪要中运行脚本。
const esc = s => String(s ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icons = {
  date:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2 M3 10h18 M7 3v4 M17 3v4',
  clock:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18 M12 7v5l3 2',
  people:'M4 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2 M7 7a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0 M17 4a3.5 3.5 0 0 1 0 6 M18 13q4 1 4 6',
  summary:'M4 5h16 M4 12h16 M4 19h10',
  discussion:'M6 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 4z M7 9h10 M7 13h6',
  decision:'M21 11v1a9 9 0 1 1-5.4-8.2 M9 11l3 3 9-10',
  open:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18 M9.5 9a2.6 2.6 0 1 1 4 2.2q-1.5.8-1.5 2.1 M12 16h.01',
  actions:'M9 7h12 M9 17h12 M2 6l2 2 2-3 M2 16l2 2 2-3',
  source:'M6 3h9l4 4v14H5V3z M14 3v5h5 M9 12h6 M9 16h5',
  arrow:'M6 18 18 6 M6 6h12v12',
  play:'M7 5l11 7-11 7z',
  tick:'m5 12 5 5 9-10',
}
function icon(name) {
  return `<svg class="mn-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name] || icons.summary}"/></svg>`
}
const brand = `<svg width="22" height="22" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#3b3fa6"/><g transform="translate(33.5 30.5) rotate(-45)"><path d="M-26 0Q0-29 26 0Q0 29-26 0Z" fill="#fff"/><path d="M-32.5 0H-25" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/></g><g fill="none" stroke-width="3.6" stroke-linecap="round"><path d="M28.4 22.5H44.4M24.3 30.5H42.7" stroke="#3b3fa6"/><path d="M22.6 38.5H36.6" stroke="#e08000"/></g></svg>`

function chart(items) {
  const swatch = i=>'mn-color-'+i
  return `<figure class="mn-chart"><div aria-hidden="true">${items.map((x,i)=>`<span class="${swatch(i)}" style="width:${x.percent}%"></span>`).join('')}</div><figcaption>${items.map((x,i)=>`<span><i class="${swatch(i)}"></i>${esc(x.label)} <b>${x.percent}%</b></span>`).join('')}</figcaption></figure>`
}
const clip = (s,n)=>Array.from(s).length>n ? Array.from(s).slice(0,n-1).join('')+'…' : s

export function minutesMarkup(markdown,opts={}) {
  const zh = opts.language !== 'en'
  const say = (a,b)=>zh?a:b
  const name = say('会议纪要','Meeting minutes')
  const {info,sections,tasks} = minuteReport(markdown,{title:opts.title,date:opts.date,duration:opts.duration})
  const title = (info.title || name).replace(/ · [\da-f]{12}$/i,'')
  const people = info.people?.split(/[,、，;；]/).map(s=>s.trim()).filter(Boolean) || []
  const metadata = [['date',info.date],['clock',info.duration],['people',people.join(zh?'、':', ')]]
  const hero = sections.find(s=>s.kind==='summary')
  const first = hero || sections.find(s=>s.kind==='decision') || sections[0]
  const main = sections.filter(s=>s.kind!=='timeline')
  const cards = []
  // 概览优先显示真实的议题，缺少议题时回退到结论、待确认与待办。
  for (const s of main) {
    if (s.kind==='summary' || s.kind==='info') continue
    for (const r of s.rows) {
      const key = r.topic || s.title
      if (cards.some(c=>c.key===key)) continue
      cards.push({key,kind:s.kind,row:r})
    }
  }
  const done = tasks.filter(t=>t.done).length
  const count = `${done} / ${tasks.length}`
  const lead = first?.rows[0]
  const to = (line)=>`#minute-row-${line}`
  const source = opts.source && say('查看原始记录','View source notes')
  function stamp(row) {
    if (!row.stamp) return ''
    const body = esc(row.stamp)
    if (!source && !opts.audio) return `<span class="mn-time">${body}</span>`
    const seconds = row.stamp.split(':').reduce((a,b)=>60*a+Number(b),0)
    return `<a class="mn-time" href="miraleaf-minute://seek/${seconds}" aria-label="${say('定位至','Go to')} ${body}">${icon(opts.audio?'play':'source')}${body}</a>`
  }
  function showRow(row,kind) {
    const checkbox = row.done !== undefined
    const value = row.owner ? `<strong>${esc(row.owner)}</strong>${esc(row.text.slice(row.owner.length))}` : row.label ? `<strong>${esc(row.label)}</strong>${zh?'　':' · '}${esc(row.value)}` : esc(row.text)
    const toggle = checkbox ? `<a role="checkbox" aria-checked="${row.done}" aria-label="${esc(row.text)}" class="mn-check" ${opts.readOnly?'aria-disabled="true"':`href="miraleaf-minute://task/${row.line}"`}><span>${row.done?icon('tick'):''}</span></a>` : ''
    return `<li id="minute-row-${row.line}" class="mn-row${checkbox?' mn-task':''}${row.depth?' mn-nested':''}${row.done?' mn-done':''}">${toggle}<div><div class="mn-copy"><span>${value}</span>${stamp(row)}</div>${row.chart && kind!=='timeline' ? chart(row.chart):''}</div></li>`
  }
  function showSection(s) {
    const groups = []
    for (const r of s.rows) {
      if (!groups.length || r.topic!==groups.at(-1).title) groups.push({title:r.topic,rows:[]})
      groups.at(-1).rows.push(r)
    }
    const counter = s.kind==='actions' && tasks.length ? `<span class="mn-counter">${count}</span>`:''
    return `<section class="mn-part mn-${s.kind}"><h2>${icon(s.kind==='timeline'?'clock':s.kind)}${esc(s.title || say('记录','Notes'))}${counter}</h2>${groups.map(g=>`${g.title?`<h3>${esc(g.title)}</h3>`:''}<ul>${g.rows.map(r=>showRow(r,s.kind)).join('')}</ul>`).join('')}</section>`
  }
  const highlights = cards.slice(0,4)
  const grid = highlights.length<2?'':`<div class="mn-grid mn-cols-${highlights.length}">${highlights.map((c,i)=>`<a href="${to(c.row.line)}" class="mn-tile mn-tint-${i}"><b>${icon(c.kind)}${esc(c.key)}${icon('arrow')}</b>${c.row.chart?chart(c.row.chart):`<span>${esc(clip(c.row.text,zh?48:112))}</span>`}</a>`).join('')}</div>`
  const simple = hero && hero.rows.length<=4 && hero.rows.every(r=>!r.chart && !r.topic && r.done===undefined && r.text===clip(r.text,zh?110:235))
  const overview = simple ? hero.rows.map(r=>`<p><span>${esc(r.text)}</span>${stamp(r)}</p>`).join('') : ''
  const intro = lead && (grid || simple) ? `<aside class="mn-overview"><div class="mn-kicker">${say('会议概览','At a glance')}</div>${overview}${grid}</aside>`:''
  const body = sections.map(s=> {
    if (intro && s===hero && simple) return ''
    return showSection(s)
  }).join('')
  const reminder = say('根据记录整理，请对照原文核实决定、数字与待办。','Check decisions, figures and tasks against the original record.')
  return `<article class="mn-report" lang="${zh?'zh-Hans':'en'}">
    <header class="mn-head"><div class="mn-brand">${brand}<span>Miraleaf</span><i></i>${name}<small>${reminder}</small></div>
      <h1>${esc(title)}</h1>
      <div class="mn-meta">${metadata.filter(x=>x[1]).map(([key,v])=>`<span>${icon(key)}${esc(v)}</span>`).join('')}</div>
    </header>
    ${intro}${body}
    ${source?`<a class="mn-source" href="miraleaf-minute://source/0">${icon('source')}${source}${icon('arrow')}</a>`:''}
    <footer>${reminder}</footer>
  </article>`
}
