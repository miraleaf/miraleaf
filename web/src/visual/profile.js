// Exact layout profiles for the Visual view: what TeX itself sets for the project's preamble (shared/layout-profile.js).
//
// The page is first laid out from what the browser can work out alone (presets, the class's rule, the project's style
// files). Then TeX is asked once — the desktop app's, or the server's fragment sandbox — and the page is laid out again
// with its numbers. The answer depends only on the preamble and the style files, so it is kept under their hash, in
// memory and in the browser's storage: opening the project again, or editing its text, asks nothing.
import { PROFILE_VERSION, preambleHash, probeEngine, profileKey } from '@shared/layout-profile.js'
import { layoutProfile } from '../desktop.js'

const STORE = 'miraleaf.layout.'
const INDEX = 'miraleaf.layout.index'
const KEEP = 24
/** How long after the last change of the preamble TeX is asked: typing in a preamble does not ask once a keystroke. */
const SETTLE_MS = 700
/** A preamble TeX could not set up is asked about again after this long (a package may have been installed meanwhile). */
const RETRY_MS = 120_000

function stored(key) {
  try {
    const kept = JSON.parse(localStorage.getItem(STORE + key) ?? 'null')
    return kept?.v === PROFILE_VERSION ? kept : null
  } catch { return null }
}

function store(key, profile) {
  try {
    localStorage.setItem(STORE + key, JSON.stringify(profile))
    const index = [key, ...JSON.parse(localStorage.getItem(INDEX) ?? '[]').filter(item => item !== key)]
    for (const old of index.slice(KEEP)) localStorage.removeItem(STORE + old)
    localStorage.setItem(INDEX, JSON.stringify(index.slice(0, KEEP)))
  } catch { /* storage is full or off: the profile lives for this page only */ }
}

/**
 * @param {object} options
 * @param {string} options.projectId
 * @param {() => void} options.onReady  called when the profile that `lookup` last asked about has changed: lay out again
 */
export function createProfiles({ projectId, onReady }) {
  const known = new Map()    // key → profile
  const failed = new Map()   // key → when TeX could not say
  const mismatched = new Map() // key → answers that were about another preamble (asked once more, then given up)
  let unavailable = false    // neither the desktop app nor the server measures layouts
  let waiting = null         // { key, timer } — the key TeX is being asked about
  let last = null            // the profile the page was last laid out with
  let disposed = false

  async function ask(key, preamble) {
    let result = null
    try { result = await layoutProfile(projectId) } catch { result = { ok: false } }
    if (disposed) return
    if (result === null) unavailable = true
    // An answer about another preamble (the files changed while TeX ran) is not this page's: the next render asks again.
    const mine = result?.ok && result.preamble === preamble && result.profile?.v === PROFILE_VERSION
    if (mine) { known.set(key, result.profile); store(key, result.profile) }
    else if (result?.preamble && result.preamble !== preamble && (mismatched.get(key) ?? 0) < 1) mismatched.set(key, 1)
    else failed.set(key, Date.now())
    if (waiting?.key !== key) return
    waiting = null
    // With an answer the page takes the new numbers; without one it must stop showing the previous preamble's.
    if (mine || last) { if (!mine) last = null; onReady() }
  }

  /**
   * The exact profile for these sources, or null while it is not known. Until TeX has answered for a changed preamble,
   * the profile of the previous one is kept on the page: most edits of a preamble do not move anything.
   */
  function lookup(texts, main) {
    const source = texts?.[main]
    if (typeof source !== 'string' || !source.includes('\\begin{document}')) return null
    const key = profileKey(source, texts, probeEngine(source))
    const profile = known.get(key) ?? stored(key)
    if (profile) {
      known.set(key, profile)
      if (waiting) { clearTimeout(waiting.timer); waiting = null }
      last = profile
      return profile
    }
    if (unavailable || Date.now() - (failed.get(key) ?? 0) < RETRY_MS) { last = null; return null }
    if (waiting?.key !== key) {
      if (waiting) clearTimeout(waiting.timer)
      const preamble = preambleHash(source)
      waiting = { key, timer: setTimeout(() => ask(key, preamble), SETTLE_MS) }
    }
    return last
  }

  return { lookup, dispose() { disposed = true; if (waiting) clearTimeout(waiting.timer) } }
}
