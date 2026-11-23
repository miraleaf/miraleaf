import { useEffect, useState } from 'react'
import { onTexProgress } from './desktop.js'

/**
 * What a compile (`what`: 'compile') or a marked build ('marked') of this
 * project is waiting for in the desktop app: null, or a short label such as
 * "Installing fandol 4/5". A first build with a fresh TinyTeX fetches packages
 * and fonts for minutes; the button says so instead of "Compiling…".
 * `title` lists every package of the batch.
 */
export function useTexProgress(projectId, what, active, t) {
  const [info, setInfo] = useState(null)
  useEffect(() => {
    if (!active) { setInfo(null); return undefined }
    return onTexProgress(next => { if (next.projectId === projectId && next.what === what) setInfo(next.stage === 'run' ? null : next) })
  }, [projectId, what, active])
  if (!info) return null
  if (info.stage === 'find') return { label: t('texFinding'), title: (info.files ?? []).join(', ') }
  const packages = info.packages ?? []
  const name = info.name ?? packages[0] ?? ''
  const count = info.total > 1 ? ` ${info.index}/${info.total}` : !info.name && packages.length > 1 ? ` +${packages.length - 1}` : ''
  return { label: t('texInstalling').replace('{name}', name) + count, title: packages.join(', ') }
}
