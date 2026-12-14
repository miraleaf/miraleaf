import { useEffect, useRef } from 'react'
import { ArrowRight, Download } from 'lucide-react'
import { SourceLink } from './Demo.jsx'
import { useI18n } from '../i18n.js'
import { navigate } from '../main.jsx'
import { copy } from '../landing/copy.js'
import { WINDOWS } from '../landing/scenes.js'
import { Showcase } from '../landing/Showcase.jsx'
import { Stage } from '../landing/stages.jsx'
import '../landing.css'

/**
 * The page a signed-out visitor sees: a headline, then one scripted demo window per kind of
 * work (writing, AI, the library, experiments, submission, local compile and self-hosting).
 * The windows are built from DOM rather than video (web/src/landing/): each replays a few
 * scenes of what the app does, and its tabs name them.
 */

const TEMPLATES = ['AAAI', 'NeurIPS', 'ICLR', 'ICML', 'ACL', 'EMNLP', 'CVPR', 'ICCV', 'IEEEtran', 'acmart', 'LNCS']
const ORDER = ['write', 'ai', 'library', 'evidence', 'verify', 'submit', 'local']

export function Landing({ config }) {
  const { t, lang, setLang } = useI18n()
  const text = copy[lang] ?? copy.en
  const root = useRef(null)
  const canRegister = config.registration === 'open'
  const go = path => event => { event.preventDefault(); navigate(path) }
  const startPath = canRegister ? '/signup' : '/login'

  useEffect(() => {
    document.documentElement.classList.add('lp-html')
    const nodes = root.current.querySelectorAll('.lp-reveal')
    const seen = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add('in'); seen.unobserve(entry.target) }
    }, { threshold: 0.08 })
    nodes.forEach(node => seen.observe(node))
    // A link to one window (the README's demos link to /#verify and the like): the page is drawn after the browser
    // looked for that anchor, so it is brought into view here, at once rather than smoothly — and kept there while the
    // page settles (the web fonts arriving make it shorter, and Chromium does not hold the place), until the reader
    // scrolls or after a few seconds.
    const wanted = ORDER.includes(location.hash.slice(1)) && document.getElementById(location.hash.slice(1))
    let settle = () => {}
    if (wanted) {
      let holding = true
      const bring = () => { if (!holding) return; wanted.classList.add('in'); wanted.scrollIntoView({ block: 'start', behavior: 'instant' }) }
      const resized = new ResizeObserver(() => requestAnimationFrame(bring))
      // A frame already asked for must not pull the reader back once they move: `holding` is read when it runs.
      const done = () => { holding = false; resized.disconnect(); clearTimeout(timer); for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.removeEventListener(type, done) }
      const timer = setTimeout(done, 4000)
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.addEventListener(type, done, { passive: true })
      requestAnimationFrame(bring)
      resized.observe(document.body)
      settle = done
    }
    return () => { settle(); seen.disconnect(); document.documentElement.classList.remove('lp-html') }
  }, [])

  const showcase = (id, index) => (
    <Showcase key={id} id={id} tone={index % 2 ? 'light' : 'dark'} reveal={index > 0} base={WINDOWS[id].base} scenes={WINDOWS[id].scenes} words={text.windows[id]} text={text}>
      {(state, { scene }) => <Stage id={id} s={state} at={scene} text={text} t={t} />}
    </Showcase>
  )

  return (
    <div className="lp" ref={root}>
      <header className="lp-nav">
        <a className="brand-row" href="/" onClick={go('/')}><span className="brand-mark" /><span className="brand-name serif">Miraleaf</span></a>
        <nav>{ORDER.map(id => <a key={id} href={`#${id}`}>{text.windows[id].nav}</a>)}</nav>
        <div className="lp-nav-end">
          <button type="button" className="ghost small" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>{t('language')}</button>
          <a className="button ghost small" href="/login" onClick={go('/login')}>{text.signIn}</a>
          <a className="button lp-cta small" href={startPath} onClick={go(startPath)}>{text.start}</a>
        </div>
      </header>

      <section className="lp-hero">
        <p className="lp-eyebrow">{text.eyebrow}</p>
        <h1 className="serif"><span>{text.h1a}</span><span>{text.h1b}</span></h1>
        <p className="lp-sub">{text.sub}</p>
        <div className="lp-hero-cta">
          <a className="button lp-cta" href="/demo" onClick={go('/demo')}>{text.demo}<ArrowRight size={16} /></a>
          <SourceLink config={config} />
          {config.desktopDownload && <a className="button lp-quiet" href={config.desktopDownload}><Download size={15} />{text.desktop}</a>}
        </div>
      </section>

      <main className="lp-showcase">
        {showcase(ORDER[0], 0)}
        <section className="lp-templates lp-reveal">
          <p>{text.templates}</p>
          <div className="lp-marquee"><div>{[...TEMPLATES, ...TEMPLATES].map((name, index) => <span key={index}>{name}</span>)}</div></div>
          <p className="muted">{text.templatesMore}</p>
        </section>
        {ORDER.slice(1).map((id, index) => showcase(id, index + 1))}
      </main>

      <section className="lp-final lp-reveal">
        <h2 className="serif">{text.ctaH}</h2>
        <div className="lp-hero-cta">
          <a className="button lp-cta light" href={startPath} onClick={go(startPath)}>{text.start}<ArrowRight size={16} /></a>
          {config.desktopDownload && <a className="button lp-quiet dark" href={config.desktopDownload}><Download size={15} />{text.desktop}</a>}
        </div>
      </section>

      <footer className="lp-footer">
        <span className="brand-row"><span className="brand-mark small" />Miraleaf · {text.footer}</span>
        <a href={`/help/agents?lang=${lang}`}>{t('agentHelpTitle')}</a>
        <a href={lang === 'zh' ? '/?lang=en' : '/?lang=zh'} hrefLang={lang === 'zh' ? 'en' : 'zh-Hans'}>{t('language')}</a>
        <a href={config.source} target="_blank" rel="noreferrer">{t('sourceCode')} · AGPL-3.0</a>
      </footer>
    </div>
  )
}
