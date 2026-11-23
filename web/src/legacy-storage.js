/**
 * Settings this browser kept under the names from before the project was renamed
 * Miraleaf (`superleaf.*`: language, pane sizes, the view, a project's tabs) are
 * carried over once, so nobody loses them. Imported first by main.jsx, before any
 * module reads its setting.
 */
try {
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (!key?.startsWith('superleaf.')) continue
    const now = `miraleaf.${key.slice('superleaf.'.length)}`
    if (localStorage.getItem(now) === null) localStorage.setItem(now, localStorage.getItem(key))
  }
} catch {
  // Storage disabled or full: the defaults apply.
}
