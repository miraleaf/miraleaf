import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n.js'
import { copy, primaryShowcases } from './copy.js'
import { WINDOWS } from './scenes.js'
import { Pointer, usePlayer } from './Showcase.jsx'
import { Stage } from './stages.jsx'
import '../landing.css'

/** The room kept under the window for the scene's name and line (with the gap above it), in pixels. */
const CAPTION = 112

/**
 * The home page's demo windows beside the sign-in form: the home page's line, then one window after another
 * without end — each plays its scenes, then the next takes over — scaled to the room there is, with a tab per
 * window and the scene being played named underneath.
 */
export function ShowReel() {
  const { t, lang } = useI18n()
  const text = copy[lang] ?? copy.en
  const [index, setIndex] = useState(0)
  const id = primaryShowcases[index]
  return (
    <div className="lp lp-reel">
      <div className="lp-reel-head">
        <p>{text.eyebrow}</p>
        <h2 className="serif"><span>{text.h1a}</span><span>{text.h1b}</span></h2>
      </div>
      <div className="lp-reel-tabs" role="tablist">
        {primaryShowcases.map((key, i) => (
          <button key={key} type="button" role="tab" aria-selected={i === index} className={i === index ? 'on' : ''} onClick={() => setIndex(i)}>{text.windows[key].nav}</button>
        ))}
      </div>
      <Reel key={id} id={id} text={text} t={t} onCycle={() => setIndex(current => (current + 1) % primaryShowcases.length)} />
    </div>
  )
}

function Reel({ id, text, t, onCycle }) {
  const room = useRef(null)
  const [fit, setFit] = useState({ scale: null, compact: false })
  const [inView, setInView] = useState(false)
  const { base, scenes } = WINDOWS[id]
  const { scene, run, state, stage, scaleRef, reduced } = usePlayer({ base, scenes, text, active: inView, onCycle })
  const width = fit.compact ? 660 : 1080

  useEffect(() => {
    const node = room.current
    const measure = () => {
      // The caption under the window keeps its room (CAPTION), the window gets the rest.
      const compact = node.clientWidth < 760
      const scale = Math.max(0, Math.min(1, node.clientWidth / (compact ? 660 : 1080), (node.clientHeight - CAPTION) / 600))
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

  const words = text.windows[id]
  const [title, body] = words.scenes[scene] ?? []
  return (
    <div className="lp-reel-room" ref={room}>
      <div className={fit.scale == null ? 'lp-frame lp-reel-frame pending' : 'lp-frame lp-reel-frame'} style={fit.scale == null ? undefined : { width: width * fit.scale, height: 600 * fit.scale }}>
        <div className={`lp-stage${fit.compact ? ' compact' : ''} at-${scenes[scene].key}`} ref={stage} style={fit.scale == null ? undefined : { width, transform: `scale(${fit.scale})` }} aria-hidden="true">
          <Stage id={id} s={state} at={scenes[scene].key} text={text} t={t} />
          <Pointer state={state} text={text} />
        </div>
      </div>
      <div className={fit.scale == null ? 'lp-reel-caption pending' : 'lp-reel-caption'} style={fit.scale == null ? undefined : { width: width * fit.scale }}>
        <span className="lp-progress">{!reduced && inView && <i key={run} style={{ animationDuration: `${scenes[scene].duration}ms` }} />}</span>
        <strong>{words.label}<em>·</em>{title}</strong>
        <span>{body}</span>
      </div>
    </div>
  )
}
