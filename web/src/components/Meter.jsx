/** A used amount against an optional limit: a bar when there is a limit, the number alone when there is none. */
export function Meter({ label, used, limit, format = value => value }) {
  const ratio = limit ? Math.min(1, used / limit) : 0
  return (
    <div className="meter">
      <div className="row between small"><span>{label}</span><span className="muted">{format(used)}{limit ? ` / ${format(limit)}` : ''}</span></div>
      {limit ? <div className="meter-bar"><div style={{ width: `${ratio * 100}%` }} className={ratio > 0.9 ? 'hot' : ''} /></div> : null}
    </div>
  )
}
