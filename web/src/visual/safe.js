/**
 * What the document's own text may become on the Visual page. A project's files are written by whoever edits it:
 * what they name things (\renewcommand{\figurename}{…}), how they number them and what they ask KaTeX for are
 * text, escaped here and never read as HTML or as an HTML extension.
 */
export const escapeHtml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** "Figure 3: ", or "Fig. 3. " where the class writes it so (IEEEtran, LNCS) and the document does not name its figures itself. */
export function captionHead({ type, label, number, short, named }) {
  return `${escapeHtml(short && type === 'figure' && !named ? 'Fig.' : label)} ${escapeHtml(number)}${short ? '. ' : ': '}`
}

/** "Algorithm 2" (algorithm.sty) or "Algorithm 2:" (algorithm2e), in bold. */
export const algorithmHead = (number, colon) => `<b>Algorithm ${escapeHtml(number)}${colon ? ':' : ''}</b> `

/** KaTeX's `trust`: no HTML extension of the document's own, only the small capitals the engine's \textsc writes (katexMacros in engine.js). */
export const katexTrust = context => context.command === '\\htmlClass' && context.class === 'sc'
