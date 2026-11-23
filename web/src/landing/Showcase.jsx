import { useEffect, useMemo, useRef, useState } from 'react'

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const resolve = (value, text) => (typeof value === 'function' ? value(text) : value) ?? {}

/**
 * One demo window of the home page: a stage that replays its scenes in turn while it is on
 * screen, under a heading for its category, with a tab per scene. `children` draws the stage
 * from the state the running script has reached.
 */
export function Showcase({ id, tone = 'dark', reveal = false, base, scenes, words, text, children }) {
  const [scene, setScene] = useState(0)
  const [run, setRun] = useState(0)
  const [state, setState] = useState(base)
  const [inView, setInView] = useState(false)
  const [fit, setFit] = useState({ scale: 1, compact: false })
  const frame = useRef(null)
  const stage = useRef(null)
  const scaleRef = useRef(1)
  const reduced = useMemo(reducedMotion, [])
  const width = fit.compact ? 660 : 1080

  useEffect(() => {
    const node = frame.current
    const measure = () => {
      const compact = node.clientWidth < 720
      const scale = Math.min(1, node.clientWidth / (compact ? 660 : 1080))
      scaleRef.current = scale
      setFit({ scale, compact })
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(node)
    const seen = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.2 })
    seen.observe(node)
    return () => { resize.disconnect(); seen.disconnect() }
  }, [])

  useEffect(() => {
    const now = scenes[scene]
    const opening = { ...base, ...resolve(now.start, text) }
    if (reduced) { setState({ ...opening, ...resolve(now.final, text) }); return }
    if (!inView) return
    let cancelled = false
    const timers = new Set()
    const set = patch => { if (!cancelled) setState(current => ({ ...current, ...patch })) }
    const sleep = ms => new Promise((done, fail) => {
      const timer = setTimeout(() => { timers.delete(timer); cancelled ? fail(new Error('cancelled')) : done() }, ms)
      timers.add(timer)
    })
    const type = async (key, value, ms, from = '') => {
      let typed = from
      for (const char of value) { typed += char; set({ [key]: typed }); await sleep(ms) }
    }
    const point = async name => {
      const target = stage.current?.querySelector(`[data-t="${name}"]`)
      if (!target) return
      const box = target.getBoundingClientRect()
      const origin = stage.current.getBoundingClientRect()
      set({ pointer: true, px: (box.left + box.width / 2 - origin.left) / scaleRef.current, py: (box.top + box.height / 2 - origin.top) / scaleRef.current })
      await sleep(820)
    }
    const click = async times => {
      for (let n = 0; n < times; n++) { setState(current => ({ ...current, clicks: current.clicks + 1 })); await sleep(170) }
      await sleep(200)
    }
    setState(opening)
    setRun(count => count + 1)
    const started = Date.now()
    ;(async () => {
      await sleep(350)
      await now.run({ set, sleep, type, point, click, text })
      await sleep(Math.max(1200, now.duration - (Date.now() - started)))
      setScene(current => (current + 1) % scenes.length)
    })().catch(() => {})
    return () => { cancelled = true; for (const timer of timers) clearTimeout(timer) }
  }, [scene, inView, reduced, text, base, scenes])

  const show = index => {
    setScene(index)
    setInView(true)
    frame.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
  }

  return (
    <section className={`lp-demo ${tone}${reveal ? ' lp-reveal' : ''}`} id={id}>
      <header className="lp-demo-head">
        <p>{words.label}</p>
        <h2 className="serif">{words.title}</h2>
      </header>
      <div className="lp-frame" ref={frame} style={{ height: 600 * fit.scale }}>
        <div className={`lp-stage${fit.compact ? ' compact' : ''} at-${scenes[scene].key}`} ref={stage} style={{ width, transform: `scale(${fit.scale})` }} aria-hidden="true">
          {children(state, { compact: fit.compact, scene: scenes[scene].key })}
          {state.pointer && (
            <div className={`lp-pointer ${state.pwho}`} style={{ transform: `translate(${state.px}px, ${state.py}px)` }}>
              {state.clicks > 0 && <span className="lp-ripple" key={state.clicks} />}
              <svg width="18" height="20" viewBox="0 0 18 20"><path d="M2 1.5v15l4.2-3.6 2.7 5.6 2.6-1.2-2.7-5.5h5.7z" fill="currentColor" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" /></svg>
              <b>{state.pwho === 'maya' ? 'Maya' : text.ui.you}</b>
            </div>
          )}
        </div>
      </div>
      <div className={`lp-scenes n${scenes.length}`} role="tablist">
        {words.scenes.map(([title, body], index) => (
          <button key={title} type="button" role="tab" aria-selected={index === scene} className={index === scene ? 'on' : ''} onClick={() => show(index)}>
            <span className="lp-progress">{index === scene && !reduced && inView && <i key={run} style={{ animationDuration: `${scenes[index].duration}ms` }} />}</span>
            <strong>{title}</strong>
            <span>{body}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
