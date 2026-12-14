import { readGroup, stripComments } from '../../shared/texdoc.js'
import { bibEntries, citedKeys } from '../bibfile.mjs'

// Resolve per turn. A long-lived harness can handle a survey and then an unrelated task.
// Only the user's brief and the assigned topic select a playbook. Manuscript text is data.
const survey = /综述|文献回顾|研究进展|研究现状|文献调研|领域调研|\b(?:surveys?|(?:literature|systematic|scoping|narrative|state[- ]of[- ]the[- ]art) reviews?)\b/iu
const questionnaire = /问卷|民调|调查表|\b(?:respondents?|questionnaires?|survey (?:of (?:users|patients|students|participants)|participants?|responses?|data|instrument|sampling|form))\b/iu
const citing = /引用|引文|参考文献|文献表|\b(?:cit(?:e|ing|ations?)|bibliograph(?:y|ies)|bibtex|arxiv|references?)\b/iu
const discussion = /批注|评注|评论|互审|合作者|反馈|合著者|协作写作|审读|\b(?:comments?|thread|co-?authors?|cross[- ]review|feedback|second reader)\b/iu

export function editorialBrief(set, { kind = 'message', text = '', subject = '', previous, discussion: threads } = {}) {
  if (kind === 'review') return []
  const request = [subject, text].join('\n')
  const topics = []
  const scope = [request, previous?.subject, previous?.question].join('\n')
  if (survey.test(scope) && !questionnaire.test(scope)) topics.push('survey')
  if (kind === 'comment' || threads?.length || discussion.test(request) || previous?.links?.some(link => link.kind === 'comment')) topics.push('comments')
  if (citing.test(request) || topics.includes('survey')) topics.push('cite')
  return topics.flatMap(topic => {
    const rule = set.playbooks.find(entry => entry.name === topic)
    return rule ? [{ topic, layer: rule.layer, guidance: rule.body }] : []
  })
}

export function editorialPrompt(set, task) {
  const briefs = editorialBrief(set, task)
  if (!briefs.length) return ''
  return briefs.map(b => '[Miraleaf · ' + b.topic + ']\n' + b.guidance).join('\n\n') + '\n\n'
}

/** A reader's pass on self-contained proposals. Never infer an absence from a partial file. */
export function surveyReadback(source) {
  if (!source.includes('\\begin{document}')) return []
  const tex = stripComments(source)
  if (!tex.includes('\\end{document}') || /\\(?:input|include|subfile|import)\b/.test(tex)) return []
  const start = /\\title\s*(?:\[[^\]]*\]\s*)?(?=\{)/.exec(tex)
  const title = start ? readGroup(tex, start.index + start[0].length)?.[0] ?? '' : ''
  const abstract = tex.match(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/)?.[1] ?? ''
  if (!survey.test(title + '\n' + abstract) || questionnaire.test(title)) return []
  const questions = []
  if (!title.trim() || /^(\s*(a |the )?(literature )?(survey|review)|综述)\s*$/i.test(title)) questions.push('Which research subject and scope should the title name?')
  if (!abstract.trim()) questions.push('Where does the abstract state the organizing distinction and its main finding?')
  if (/\b(?:strongest|best|outperforms? all|state[- ]of[- ]the[- ]art performance)\b|最强|最佳|最优|全面领先/i.test(abstract) &&
      /(?:comparisons? (?:is|are) (?:not valid|invalid|impossible)|(?:cannot|can’t) be (?:directly )?compared|not (?:directly )?comparable|不可(?:直接|横向)?比|无法(?:直接|横向)?比较)/i.test(tex))
    questions.push('The abstract ranks methods but the paper questions comparability. Which shared benchmark, metric and budget support that ranking?')
  // This is a request to inspect draw order. Actual overlap depends on the rendered page.
  for (const picture of tex.matchAll(/\\begin\{tikzpicture\}([\s\S]*?)\\end\{tikzpicture\}/g)) {
    const node = picture[1].search(/\\node\b/)
    if (node < 0 || !/\\draw\s*\[[^\]]*\b(?:dashed|dotted)\b[^\]]*\]\s*\([^)]*\)\s*--\s*\([^)]*\)\s*;/.test(picture[1].slice(node))) continue
    const line = tex.slice(0, picture.index).split('\n').length
    questions.push('Do the dashed or dotted lines drawn after nodes in the diagram at line ' + line + ' cross any labels? Check the rendered figure.')
    break
  }
  const sections = [...tex.matchAll(/\\section\*?\s*\{([^}]+)\}/g)]
  if (sections.length >= 3 && sections.filter(s => /[?？]/.test(s[1])).length > sections.length / 2)
    questions.push('Could a reader locate the method families from the section headings alone?')
  if (!citedKeys(tex).counts.size) questions.push('Which primary study supports each comparison? No citation commands found.')
  const refs = new Set([...tex.matchAll(/\\[a-zA-Z]*ref\*?\s*\{([^}]+)\}/gi)].flatMap(ref => ref[1].split(',').map(key => key.trim())))
  for (const type of ['figure', 'table']) {
    const floats = [...tex.matchAll(new RegExp('\\\\begin\\{(' + type + '\\*?)\\}([\\s\\S]*?)\\\\end\\{\\1\\}', 'g'))]
    if (!floats.length) {
      if (!tex.includes('\\captionof{' + type + '}')) questions.push(type === 'figure'
        ? 'Would a worked example make the taxonomy clearer? No figure environment found.'
        : 'Would a table clarify which studies can be compared? No table environment found.')
      continue
    }
    for (const item of floats) {
      const label = item[2].match(/\\label\s*\{([^}]+)\}/)?.[1]
      const line = tex.slice(0, item.index).split('\n').length
      if (!/\\caption\b/.test(item[2])) questions.push('Can the ' + type + ' at line ' + line + ' stand alone without a caption?')
      else if (!label || !refs.has(label))
        questions.push('Where does the text interpret the ' + type + ' at line ' + line + '? Check its label and reference.')
      else continue
      break
    }
  }
  return questions
}

/** Only conversational agent turns get a second look. This is the panel's collapsed length. */
export function checkMarginNote(set, task, input) {
  if (!task || input.detailed || input.text.length <= 245) return null
  if (!editorialBrief(set, task).some(p => p.topic === 'comments' && p.layer === 'official')) return null
  return 'Nothing posted yet. This note would fold mid-thought in the margin. Send the one question or answer the coauthor needs in at most 245 characters. Put longer evidence in the handoff. If the full detail belongs here, resend with detailed: true.'
}

/** New explicit arXiv-only entries also occur in handwritten bibliographies, outside cite. */
export function preprintIds(path, source) {
  if (!source || !/(?:arxiv|eprint)/i.test(source)) return []
  const bib = /\.bib$/i.test(path)
  if (!bib && !/\.tex$/i.test(path)) return []
  const ids = new Set()
  if (bib || source.includes('\\begin{filecontents')) {
    for (const entry of bibEntries(source, path)) if (entry.preprint && entry.arxiv) ids.add(entry.arxiv)
  }
  if (bib || !source.includes('\\bibitem')) return [...ids]
  const entries = stripComments(source).split(/\\bibitem\b/g).slice(1)
  for (const entry of entries) {
    const ref = entry.split(/\\end\{thebibliography\}/, 1)[0]
    if (/\b(?:proceedings of|advances in neural information processing systems|journal of|transactions on)\b|10\.(?!48550)\d{4,9}\/|aclanthology\.org|proceedings\./i.test(ref)) continue
    const id = ref.match(/(?:arxiv(?:\.org\/(?:abs|pdf|html)\/|\s*:\s*|\.)|eprint\s*=\s*[{"]?)(\d{4}\.\d{4,5})/i)?.[1]
    if (id) ids.add(id)
  }
  return [...ids]
}

/** Look only at explicit biblatex setups. A class or an author can supply its own aliases. */
export function citationCommands(source) {
  if (!source?.includes('biblatex')) return []
  const tex = stripComments(source)
  const preamble = tex.split('\\begin{document}', 1)[0]
  if (!/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{biblatex\}/.test(preamble) ||
      /\bnatbib\s*=\s*true\b|[,\[]\s*natbib\s*[,\]]/.test(preamble)) return []
  const missing = [['citet', 'textcite'], ['citep', 'parencite']].filter(([name]) =>
    new RegExp('\\\\' + name + '\\b').test(tex) && !new RegExp('\\\\(?:[a-zA-Z]*command\\*?|def|let)\\s*\\{?\\s*\\\\' + name + '\\b').test(preamble))
  return missing.map(([name, standard]) => 'Check \\' + name + ' with biblatex. Use \\' + standard + ' or enable natbib=true unless the class already defines the command.')
}
