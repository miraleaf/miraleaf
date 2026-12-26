import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, BookOpen, Bot, ChevronDown, Download, Globe, Menu, PenLine, Rss, X } from 'lucide-react'
import { downloadLink, localizedPath, subscriptionDirectoryPath } from '@shared/public-pages.js'
import { useI18n } from '../i18n.js'
import { navigate } from '../navigation.js'
import { copy, extraShowcases, primaryShowcases, projectSections } from '../landing/copy.js'
import { WINDOWS } from '../landing/scenes.js'
import { Showcase } from '../landing/Showcase.jsx'
import { Stage } from '../landing/stages.jsx'
import '../landing.css'

/**
 * The page a signed-out visitor sees: a headline, then one scripted demo window per kind of
 * work (subscriptions, writing, AI, library, experiments, checks, submission, local compile and self-hosting).
 * The windows are built from DOM rather than video (web/src/landing/): each replays a few
 * scenes of what the app does, and its tabs name them.
 */

const ICONS = { 'research-flow': Rss, library: BookOpen, write: PenLine, ai: Bot }
const SECTIONS = [...primaryShowcases, ...extraShowcases, 'about', 'join-us', 'collaboration']

function Navigation({ text, lang, discord }) {
  const [menu, setMenu] = useState(false)
  const [features, setFeatures] = useState(false)
  const container = useRef(null)
  const toggle = useRef(null)
  const trigger = useRef(null)
  function close() { setMenu(false); setFeatures(false) }
  useEffect(() => {
    if (!menu && !features) return
    const outside = event => { if (!container.current?.contains(event.target)) close() }
    // Safari 点击按钮时可能不会把焦点移进导航栏。
    function escape(event) {
      if (event.key !== 'Escape') return
      if (features) { setFeatures(false); trigger.current.focus() }
      else if (menu) { close(); toggle.current.focus() }
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [menu, features])
  return (
    <nav className="lp-navigation" ref={container} aria-label={text.menu}>
      <button className="ghost lp-toggle" ref={toggle} aria-label={text.menu} aria-expanded={menu} aria-controls="lp-links"
        onClick={() => menu ? close() : setMenu(true)}>{menu ? <X size={20} /> : <Menu size={20} />}</button>
      <div id="lp-links" className={`lp-links${menu ? ' open' : ''}`} onClick={event => { if (event.target.closest('a')) close() }}>
        <div className="lp-features">
          <button className="ghost" ref={trigger} aria-expanded={features} aria-controls="lp-features"
            onClick={() => setFeatures(!features)}>{text.features}<ChevronDown size={14} /></button>
          <div id="lp-features" hidden={!features}>
            {primaryShowcases.map(id => {
              const Icon = ICONS[id]
              return <a key={id} href={`#${id}`}><Icon size={16} />{text.windows[id].nav}</a>
            })}
          </div>
        </div>
        <a href={localizedPath(subscriptionDirectoryPath, lang)}>{text.subscriptions}</a>
        <a href={localizedPath('/help/agents', lang)}>{text.agentGuide}</a>
        <a href="#about">{text.about}</a>
        <a href="#join-us">{text.join}</a>
        {discord && <a href={discord} target="_blank" rel="noreferrer">{text.discord}</a>}
      </div>
    </nav>
  )
}

export function Landing({ config }) {
  const { t, lang, setLang } = useI18n()
  const text = copy[lang] ?? copy.en
  const more = useRef(null)
  const download = downloadLink(config.desktopDownload, lang)
  const discord = config.links?.discord
  const go = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(event.currentTarget.getAttribute('href'))
  }
  const startPath = localizedPath('/login', lang)

  useEffect(() => {
    document.documentElement.classList.add('lp-html')
    // A link to one window (the README's demos link to /#verify and the like): the page is drawn after the browser
    // looked for that anchor, so it is brought into view here, at once rather than smoothly — and kept there while the
    // page settles (the web fonts arriving make it shorter, and Chromium does not hold the place), until the reader
    // scrolls or after a few seconds.
    const wanted = SECTIONS.includes(location.hash.slice(1)) && document.getElementById(location.hash.slice(1))
    let settle = () => {}
    if (wanted) {
      if (more.current?.contains(wanted)) more.current.open = true
      let holding = true
      const bring = () => { if (!holding) return; wanted.scrollIntoView({ block: 'start', behavior: 'instant' }) }
      const resized = new ResizeObserver(() => requestAnimationFrame(bring))
      // A frame already asked for must not pull the reader back once they move: `holding` is read when it runs.
      const done = () => { holding = false; resized.disconnect(); clearTimeout(timer); for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.removeEventListener(type, done) }
      const timer = setTimeout(done, 4000)
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.addEventListener(type, done, { passive: true })
      requestAnimationFrame(bring)
      resized.observe(document.body)
      settle = done
    }
    return () => { settle(); document.documentElement.classList.remove('lp-html') }
  }, [lang])

  const showcase = (id, index) => (
    <Showcase key={lang + id} id={id} tone={index % 2 ? 'dark' : 'light'} {...WINDOWS[id]} words={text.windows[id]} text={text}>
      {(state, { scene }) => <Stage id={id} s={state} at={scene} text={text} t={t} />}
    </Showcase>
  )

  return (
    <div className="lp">
      <header className="lp-nav">
        <a className="brand-row" href={localizedPath('/', lang)}><span className="brand-mark" /><span className="brand-name serif">Miraleaf</span></a>
        <Navigation text={text} lang={lang} discord={discord} />
        <div className="lp-nav-end">
          <button type="button" className="ghost small lp-language" aria-label={t('language')} onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>
            <Globe size={15} /><span>{t('language')}</span><span>{lang === 'zh' ? 'EN' : 'ZH'}</span>
          </button>
          <a className="button lp-cta small" href={startPath} onClick={go}>{text.signIn}</a>
        </div>
      </header>

      <section className="lp-hero">
        <p className="lp-eyebrow">{text.eyebrow}</p>
        <h1 className="serif"><span>{text.h1a}</span><span>{text.h1b}</span></h1>
        <p className="lp-sub">{text.sub}</p>
        <div className="lp-hero-cta">
          <a className="button lp-cta" href={startPath} onClick={go}>{text.loginCta}<ArrowRight size={16} /></a>
        </div>
      </section>

      <main className="lp-showcase">
        {primaryShowcases.map(showcase)}
        <details className="lp-more-showcases" ref={more}>
          <summary>{text.moreFeatures}<ChevronDown size={17} /></summary>
          <div>{extraShowcases.map(showcase)}</div>
        </details>
        <div className="lp-project-info">
          {projectSections(text).map(({ id, title, body, links }) =>
            <section key={id} id={id} tabIndex={-1}>
              <h2 className="serif">{title}</h2>
              <div>
                <p>{body}</p>
                <div className="lp-project-links">
                  {links.map(([label, href]) =>
                    <a key={label} href={href} target="_blank" rel="noreferrer">{label}<ArrowUpRight size={16} /></a>)}
                </div>
              </div>
            </section>)}
          <section id="collaboration">
            <h2 className="serif">{lang === 'zh' ? '一起写论文' : 'Writing together'}</h2>
            <div>
              {config.collaborationNote?.[lang] && <p>{config.collaborationNote[lang]}</p>}
              <p>{lang === 'zh'
                ? '所有者可以通过链接或邮件邀请成员，并选择可编辑或只读权限。有编辑权限的成员可以在版本历史中比较改动，恢复整个项目的文件。恢复前会保存当前版本。'
                : 'The owner can invite people by link or email and choose editing or read-only access. Editors can compare versions and restore the files of the entire project. Miraleaf saves the current version before restoring.'}</p>
              <div className="lp-project-links">
                <a href={lang === 'zh' ? 'https://lunemira.com/miraleaf/' : 'https://lunemira.com/en/miraleaf/'}>
                  {lang === 'zh' ? '了解订阅、阅读与写作流程' : 'How to follow papers, read and write'}<ArrowUpRight size={16} />
                </a>
              </div>
            </div>
          </section>
        </div>
      </main>

      <section className="lp-final">
        <h2 className="serif">{text.ctaH}</h2>
        <div className="lp-hero-cta">
          <a className="button lp-cta light" href={startPath} onClick={go}>{text.getStarted}<ArrowRight size={16} /></a>
          {download && <a className="button lp-quiet dark" href={download}><Download size={15} />{text.desktop}</a>}
        </div>
      </section>

      <footer className="lp-footer">
        <span className="brand-row"><span className="brand-mark small" />Miraleaf · {text.footer}</span>
        <a href={localizedPath('/help/agents', lang)}>{text.agentGuide}</a>
        {discord && <a href={discord} target="_blank" rel="noreferrer">{text.discord}</a>}
        <a href={lang === 'zh' ? '/?lang=en' : '/?lang=zh'} hrefLang={lang === 'zh' ? 'en' : 'zh-Hans'}>{t('language')}</a>
        <a href={config.source} target="_blank" rel="noreferrer">{t('sourceCode')} · AGPL-3.0</a>
      </footer>
    </div>
  )
}
