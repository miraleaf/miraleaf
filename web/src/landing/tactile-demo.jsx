// 同一篇虚构论文贯穿简报、原文和引用演示。
export const papers = [
  'Tracking Slip with Fingertip Pressure Maps',
  'Learning to Grasp by Touch',
  'Soft Sensors for Robotic Hands',
]
export const authors = 'J. Vale, N. Lin'
export const abstract = 'We track changes in the contact area on a robot fingertip as an object begins to slip.'

export function PressureMaps() {
  return (
    <div className="lp-pressure">
      {['t₀', 't₁', 't₂'].map((time, frame) => (
        <div key={time} style={{ '--shift': `${frame * 12}%` }}>
          <span /><i>{time}</i>
        </div>
      ))}
    </div>
  )
}
