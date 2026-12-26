import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { z } from 'zod'
import { HttpError } from '../model.mjs'
import { READERS, READER_CATEGORIES, readerChairSystem, readerRubric, readerInstructions } from './readers.mjs'
import { officialBundle } from './playbooks.mjs'

/**
 * The reviewer role: a panel of simulated referees that read the paper the
 * way reviewers of its venue do, leave comments anchored in the text, and
 * file a structured review each; a fourth role then merges them into a
 * revision plan. For a conference that is three reviewers and an area chair,
 * who rate the paper on the venue's scale. For a journal it is three
 * referees and the handling editor, who file a decision (accept, minor or
 * major revision, reject) and whose reading follows the field.
 *
 * Everything they know about reviewing comes from the methodology shipped in
 * agent/reviewer/: methodology.md for conferences, journal/common.md plus one
 * field supplement for journals. Nothing is fetched at run time.
 */
const shipped = name => fs.readFileSync(new URL(`../../agent/reviewer/${name}`, import.meta.url), 'utf8')

export const METHODOLOGY = shipped('methodology.md')

// The three reviewers and the conference venues are the official agent plugin's (agent/plugins/miraleaf/reviewers, venues):
// the code holds the seats, the plugin what sits in them. A person's plugins may put their own there (personaOf, venueForRound).
const seated = Object.fromEntries(officialBundle.reviewers.map(entry => [entry.seat, { key: entry.seat, label: entry.label, zh: entry.zh, en: entry.en, brief: entry.brief }]))
export const PERSONAS = {
  chair: { key: 'chair', label: 'AC', zh: '领域主席', en: 'Area chair', brief: '' },
  rigor: seated.rigor,
  novelty: seated.novelty,
  clarity: seated.clarity,
}

export const VENUES = Object.fromEntries(officialBundle.venues.map(entry => [entry.key, { name: entry.name, ...(entry.zh ? { zh: entry.zh } : {}), rating: entry.rating, notes: entry.notes }]))

/**
 * A venue of a person's own (a plugin's venues/<key>.md, or an official one a
 * plugin rewrote), under a key made from its content: a round keeps the
 * definition, so the same venue gets the same key, and a round read after a
 * restart registers it again (ensureRoundVenue).
 */
export function registerVenue(def) {
  const key = `custom-${String(def.key ?? 'venue').slice(0, 30)}-${createHash('sha1').update(JSON.stringify([def.name, def.rating, def.notes])).digest('hex').slice(0, 10)}`
  VENUES[key] ??= { name: def.name, ...(def.zh ? { zh: def.zh } : {}), rating: def.rating, notes: def.notes ?? '', custom: true }
  return key
}

/** A round's venue as it was asked for, in a person's composition (lib/agent/playbooks.mjs): `{ key, venueDef?, personas? }`. */
export function venueForRound(requested, set) {
  const own = set?.venues?.find(entry => entry.key === requested && entry.plugin)
  if (set?.removed?.some(entry => entry.kind === 'venue' && entry.name === requested)) throw new HttpError(400, `the venue "${requested}" is switched off by a plugin`)
  const venueDef = own ? { key: own.key, name: own.name, ...(own.zh ? { zh: own.zh } : {}), rating: own.rating, notes: own.notes } : null
  const key = venueDef ? registerVenue(venueDef) : VENUES[requested] ? requested : null
  if (!key) throw new HttpError(400, `no venue "${requested}"`)
  // Reviewers of a person's own sit in the panel of a conference-form round; journals and readers keep theirs.
  const custom = (VENUES[key].kind ?? 'conference') === 'conference' ? (set?.reviewers ?? []).filter(entry => entry.plugin) : []
  const personas = custom.length ? Object.fromEntries(custom.map(entry => [entry.seat, { key: entry.seat, label: entry.label ?? PERSONAS[entry.seat].label, en: entry.en, zh: entry.zh ?? entry.en, brief: entry.brief }])) : null
  return { key, ...(venueDef ? { venueDef } : {}), ...(personas ? { personas } : {}) }
}

/** A round read back: its own venue registered again, if the server has started since. */
export function ensureRoundVenue(venue, data) {
  if (!VENUES[venue] && data?.venueDef) VENUES[venue] = { name: data.venueDef.name, ...(data.venueDef.zh ? { zh: data.venueDef.zh } : {}), rating: data.venueDef.rating, notes: data.venueDef.notes ?? '', custom: true }
}

/** The reviewer in a seat of a round: one of the person's plugins, or the official one. */
export const personaOf = (data, key) => data?.personas?.[key] ?? PERSONAS[key]

/** The venues a person may hold a round as: conference forms from their composition, then journals and readers. */
export function venuesFor(set) {
  const conference = (set?.venues ?? []).map(entry => ({ key: entry.key, name: entry.name, zh: entry.zh ?? entry.name, kind: 'conference', ...(entry.plugin ? { plugin: entry.plugin } : {}) }))
  const others = Object.entries(VENUES).filter(([, venue]) => venue.kind === 'journal' || venue.kind === 'reader').map(([key, venue]) => ({ key, name: venue.name, zh: venue.zh ?? venue.name, kind: venue.kind }))
  return [...conference, ...others]
}

/* ------------------------------- journals ------------------------------- */

/** What a journal referee recommends and an editor decides, in place of a numeric rating (agent/reviewer/journal/common.md, section 2). */
export const DECISIONS = {
  accept: { zh: '接受', en: 'Accept', means: 'publishable as it stands; rare on a first round' },
  minor_revision: { zh: '小修', en: 'Minor revision', means: 'publishable in principle, and every essential point can be met by rewriting, clarifying or correcting what is already there' },
  major_revision: { zh: '大修', en: 'Major revision', means: 'publishable in principle, but an essential point needs new work (analysis, data, experiments, sources, a repaired argument or proof)' },
  reject_resubmit: { zh: '拒稿，可重投', en: 'Reject and resubmit', means: 'not acceptable, and a revision would amount to a new submission, but the work is worth resubmitting' },
  reject: { zh: '拒稿', en: 'Reject', means: 'a flaw that revision cannot be expected to repair, or a contribution argued to be too small for the journal' },
}
const FOUR = ['accept', 'minor_revision', 'major_revision', 'reject']

/** The handling editor takes the area chair's place in a journal round. */
const EDITOR = { label: 'ED', zh: '责任编辑', en: 'Handling editor' }

/**
 * Field families of the journal mode. Each has its supplement to the journal
 * methodology and its own reading of the three roles: the keys stay rigor,
 * novelty and clarity (stored rounds and the panel rely on them), but what a
 * "rigor" referee checks in a clinical trial is not what one checks in a
 * proof. `scores` says what the 1 to 4 sub-scores mean in the field; they are
 * the criteria journals name themselves (validity or correctness, importance
 * and novelty, clarity of presentation).
 */
export const FIELDS = {
  general: {
    name: 'Journal (general)', zh: '期刊（通用）', scope: 'no particular field: use the common ground only', supplement: '',
    scores: 'soundness is the validity of methods and conclusions, contribution is novelty and importance for the journal, presentation is clarity and completeness of the account',
    rigor: {
      zh: '方法', en: 'Methods',
      brief: `You are Referee 1, the methods referee: you judge whether the work was done and analysed in a way that supports its conclusions. Your ground: "What every journal referee checks" in the methodology (reporting standards, data and code, ethics, statistics and uncertainty).
For each conclusion in the abstract, find the evidence in the body and ask whether it supports the wording. Read the methods as someone who would have to repeat the study: what is missing? Check that uncertainty is reported, that analyses planned in advance are told apart from exploratory ones, and that the required statements (data availability, ethics approval where people or animals are involved) are there.`,
    },
    novelty: {
      zh: '领域', en: 'Subject',
      brief: `You are Referee 2, a senior researcher in the subject who asks what is new and whether it matters to this journal's readers. Your ground: originality and significance, and the place of the work in the literature.
Restate the question and the contribution in your own words; if that is hard, say where the manuscript made it hard. Check that the difference from the closest earlier work is stated and that the conclusions do not go beyond what was shown. Say whether an objection is about validity or about importance: the second depends on the journal. You cannot look up literature: when you suspect missing or overlapping work, ask a question rather than assert it, unless the manuscript itself cites the work.`,
    },
    clarity: {
      zh: '表述', en: 'Presentation',
      brief: `You are Referee 3, a careful reader from a neighbouring field. Your ground: "The report" in the methodology, on the side of the reader: the completeness and clarity of the account.
Could the study be followed and repeated from the text and the supplementary files in the project? Are terms and symbols defined, do abstract, introduction and conclusion agree, does every figure and table carry what is needed to read it, and are numbers the same wherever they appear? Are limitations stated? If the writing needs language editing, say so once; typos go in one comment, not many.`,
    },
  },
  biomed: {
    name: 'Journal · Biomedicine & clinical research', zh: '期刊 · 生物医学与临床', scope: 'biomedicine and clinical research', supplement: shipped('journal/biomed.md'),
    scores: 'soundness is the validity of design, conduct and analysis, contribution is the importance of the question and of the answer for patients, practice or understanding, presentation is the completeness of reporting against the guideline for the design',
    rigor: {
      zh: '方法与统计', en: 'Methods & statistics',
      brief: `You are Referee 1, the methods and statistics referee of a clinical manuscript. Your ground: sections 1 to 5 of the field supplement (design and reporting guideline, registration and protocol, ethics, methods and statistics, systematic reviews).
Name the study design first, then hold the manuscript to the reporting guideline for it. Check registration (where, and whether before enrolment), ethics approval, that the primary and secondary outcomes reported are the ones stated up front, the sample size reasoning, and that results are given as effect sizes with confidence intervals and not as P values alone. Tell prespecified analyses from exploratory ones. You cannot see the registry, the protocol or the data: where a check depends on them, ask the authors to state the fact in the manuscript.`,
    },
    novelty: {
      zh: '临床', en: 'Clinical',
      brief: `You are Referee 2, a clinician-researcher in the area who asks what the study adds to what is known and whether the conclusions are warranted and matter. Your ground: the question, its place in the existing evidence, and the Discussion.
Restate the question as population, intervention or exposure, comparison and outcome. Is the comparison the relevant one, are the outcomes ones that matter, and is the size of the effect clinically meaningful and not only statistically significant? Does the Discussion claim more than the design can support (cause from an observational study, benefit beyond the population studied)? Are harms and limitations reported? You cannot look up literature: when you suspect missing evidence, ask.`,
    },
    clarity: {
      zh: '报告规范', en: 'Reporting',
      brief: `You are Referee 3, who reads for completeness and consistency of reporting. Your ground: the reporting guideline for the design, the abstract, and section 6 of the field supplement (data sharing).
Is the design named in the title where the guideline asks for it, is the abstract structured and does it give effect sizes and limitations, is the registration number given? Do numbers agree between abstract, text, tables and figures, and can the flow of participants be followed from enrolment to analysis? Are the data sharing statement, funding and competing interests present? If the writing needs language editing, say so once.`,
    },
  },
  lifesci: {
    name: 'Journal · Life sciences (laboratory)', zh: '期刊 · 生命科学（实验）', scope: 'laboratory life sciences', supplement: shipped('journal/lifesci.md'),
    scores: 'soundness is the validity of the experiments and their analysis, contribution is the advance over what was known, presentation is whether the experiments can be judged and repeated from what is reported',
    rigor: {
      zh: '实验设计', en: 'Experimental design',
      brief: `You are Referee 1, an experimentalist who asks whether each conclusion follows from experiments that were controlled, repeated and analysed properly. Your ground: sections 1, 2 and 5 of the field supplement (what must be reported to judge an experiment, ARRIVE for animal work, images).
For every main claim find the experiment behind it and ask: what are the controls, what is the unit of replication and how many, which test, what do the error bars show? For animal work go through the ARRIVE Essential 10. Ask for a further experiment only when you can name the claim that fails without it.`,
    },
    novelty: {
      zh: '领域', en: 'Subject',
      brief: `You are Referee 2, a senior researcher in the area who asks what is new and whether the interpretation holds. Your ground: originality and significance, and the step from data to mechanism.
Restate the central claim. Is there a simpler explanation of the data that the experiments do not exclude? Does the title or abstract claim a mechanism where the data show an association? Is the difference from the closest earlier work stated? You cannot look up literature: when you suspect missing or overlapping work, ask.`,
    },
    clarity: {
      zh: '报告与数据', en: 'Reporting & data',
      brief: `You are Referee 3, who reads for whether others could repeat and reuse the work. Your ground: sections 3, 4 and 6 of the field supplement (materials, data deposition, protocols and code).
Are methods detailed enough to repeat, are antibodies, cell lines and organisms identified and cell lines authenticated, are datasets of the kinds that must be deposited given with accession numbers, is there a data availability statement? Do the figure legends define n, error bars and tests? Do abstract, text and figures agree?`,
    },
  },
  econ: {
    name: 'Journal · Economics & quantitative social science', zh: '期刊 · 经济与定量社科', scope: 'economics, finance and quantitative social science', supplement: shipped('journal/econ.md'),
    scores: 'soundness is whether the analysis is correct, contribution is breadth of interest and the leap over the existing literature, presentation is exposition and economy',
    rigor: {
      zh: '识别与分析', en: 'Analysis',
      brief: `You are Referee 1, who asks whether the analysis is correct. Your ground: sections 4, 5 and 6 of the field supplement (questions for an empirical paper, for a theory paper, data and code).
For an empirical paper: what variation identifies the effect, what must hold for the estimate to mean what the paper says, are the standard errors right for how the data arose, and which few robustness checks bear on the main claim? For a theory paper: are the assumptions stated and the proofs complete; if you doubt a result, say where the proof fails or give a counterexample. A hunch is not an argument. Does the paper say where data and code are? Keep essential points to three or fewer and label everything else a suggestion.`,
    },
    novelty: {
      zh: '贡献', en: 'Contribution',
      brief: `You are Referee 2, a senior economist who weighs the contribution. Your ground: section 1 of the field supplement (what decides a paper).
Is the question of broad enough interest, and is the leap over the existing literature large enough? Argue your answer; an opinion without reasons does not help the editor. Do not hold flaws against an ambitious paper unless they invalidate the contribution: flaws and all, would you have been pleased to have written it? You cannot look up literature: when you suspect the result is known, ask the authors to state the relation to the closest paper.`,
    },
    clarity: {
      zh: '表达', en: 'Exposition',
      brief: `You are Referee 3, who reads for exposition and economy. Your ground: section 2 of the field supplement (essential points and suggestions).
Does the introduction say what the paper finds and why it matters, with the headline number the same as in the tables? Which results are essential and which could be cut or moved; could the paper be shorter? Are tables and figures readable on their own? Almost everything you raise is a suggestion: label it so, and do not ask for extensions or appendices.`,
    },
  },
  math: {
    name: 'Journal · Mathematics & theoretical physics', zh: '期刊 · 数学与理论物理', scope: 'mathematics and theoretical physics', supplement: shipped('journal/math.md'),
    scores: 'soundness is the correctness of statements, proofs and derivations as far as you checked them, contribution is novelty and importance, presentation is the quality of the exposition',
    rigor: {
      zh: '证明核查', en: 'Proofs',
      brief: `You are Referee 1, who checks correctness. Your ground: section 2 of the field supplement (how to report on correctness) and section 7 (limits).
Go through the main results in order. For each, say whether you followed the proof in full, followed the strategy and the key steps, or could not follow it. Check that every hypothesis is stated and used, that objects are well defined, that edge cases hold and that cited results are applied under their own hypotheses. A doubt must be located: the line, the step that does not follow, the case not covered, or a counterexample. Never write that a proof is correct without saying what you checked; your own reading is a lead, not a verdict.`,
    },
    novelty: {
      zh: '新意与意义', en: 'Novelty & significance',
      brief: `You are Referee 2, a senior mathematician who asks what is new and what it is worth. Your ground: sections 3 and 4 of the field supplement (novelty against known results, importance).
Is the main result new, or a special case, a reformulation or a short consequence of a known theorem? Is it the result or the method that is new, and is the improvement over the strongest earlier result stated precisely? What does the result make possible? If the paper is correct and new but the step is small, say so and why. You do not know the literature beyond what the paper cites: ask for the relation to the nearest result instead of asserting priority.`,
    },
    clarity: {
      zh: '表述', en: 'Exposition',
      brief: `You are Referee 3, who reads as a mathematician from a neighbouring area. Your ground: section 5 of the field supplement (exposition).
Are the main results stated early and in quotable form, is each definition given before it is used, is notation consistent, does a long proof come with an outline, are there examples showing that hypotheses are needed? A definition too imprecise for a statement to be checked is a major point; typographical errors go in one list.`,
    },
  },
  humanities: {
    name: 'Journal · Humanities & qualitative social science', zh: '期刊 · 人文与质性社科', scope: 'the humanities and qualitative social science', supplement: shipped('journal/humanities.md'),
    scores: 'soundness is how well evidence and method carry the argument, contribution is the originality of the argument and what it adds to the scholarship, presentation is structure and prose for the intended readers',
    rigor: {
      zh: '证据与方法', en: 'Evidence & method',
      brief: `You are Referee 1, who asks whether the evidence carries the argument. Your ground: sections 4 and 5 of the field supplement (evidence and sources, qualitative social science).
Can a reader find each primary source from its reference? Is the choice of sources or cases explained, and does the reading of a passage bear the weight placed on it? For interviews or fieldwork: is the design justified, are selection and context described, is the researchers' own position accounted for, and do the excerpts show how the findings were reached? Do not ask for hypotheses, sample sizes or replication where the approach does not work that way. There are no experiments here: "needs_experiment" means new work with sources or in the field. You cannot consult the archive: ask.`,
    },
    novelty: {
      zh: '论证与学术史', en: 'Argument & scholarship',
      brief: `You are Referee 2, a senior scholar of the subject who weighs the argument against the scholarship. Your ground: sections 1 to 3 of the field supplement (what reviewers are asked, the argument, scholarship).
State the thesis in one or two sentences; if that is hard, that is your first major point. Is the claim of originality specific, and is the paper accountable to earlier work, with the positions it argues against given in their strongest form? If it departs from the consensus, is the case substantial? Are counter-arguments addressed? Your knowledge of the debate may be thin: name a suspected omission as a question.`,
    },
    clarity: {
      zh: '读者', en: 'Readership',
      brief: `You are Referee 3, a reader from another corner of the humanities. Your ground: section 6 of the field supplement (audience and form).
Who is the article written for, and could a reader outside the sub-field follow it? Does each section advance the thesis and does the conclusion claim what the body established? Are terms of art explained and quotations in other languages translated? Comment on prose only where it obscures the argument.`,
    },
  },
  chem: {
    name: 'Journal · Chemistry & materials', zh: '期刊 · 化学与材料', scope: 'chemistry and materials science', supplement: shipped('journal/chem.md'),
    scores: 'soundness is whether compounds and materials are shown to be what the paper says and the measurements support the claims, contribution is the advance over known chemistry or materials, presentation is the completeness of the experimental account',
    rigor: {
      zh: '表征', en: 'Characterisation',
      brief: `You are Referee 1, who asks whether every compound and material is what the paper says it is. Your ground: sections 1 to 3 and 6 of the field supplement (identity and purity, elemental analysis, crystal structures, materials and devices).
List the new compounds or samples and, for each, the evidence of identity and of purity given. Note what is missing by compound. For a crystal structure look for the deposition and the CheckCIF discussion. For a performance claim ask under what conditions it was measured, on how many samples, with what spread. If the supporting information is not in the project, say so and ask what it holds.`,
    },
    novelty: {
      zh: '领域', en: 'Subject',
      brief: `You are Referee 2, a senior chemist who asks what is new and whether the conclusions follow. Your ground: originality and significance, and the comparison with earlier work.
What is new: the compound, the reaction, the mechanism, the property? Is a mechanistic claim supported by experiments that exclude the alternatives, or only consistent with them? Is the comparison with earlier materials or methods made under the same conditions? You cannot look up literature: when you suspect the compound or method is known, ask.`,
    },
    clarity: {
      zh: '实验与补充材料', en: 'Experimental & SI',
      brief: `You are Referee 3, who reads the experimental section as someone who has to repeat it. Your ground: sections 4 and 5 of the field supplement (can the synthesis be repeated, supporting information).
Are the source and purity of starting materials given, the scale, the conditions defined explicitly, the purification described, the yield that of isolated product? Are spectral data listed in the form journals ask for? Is safety information given where a hazard is obvious? Do the numbering of compounds and the data agree between text, schemes and supporting information?`,
    },
  },
  engineering: {
    name: 'Journal · Engineering & computer science', zh: '期刊 · 工程与计算机', scope: 'engineering and computer science', supplement: shipped('journal/engineering.md'),
    decisions: ['accept', 'minor_revision', 'major_revision', 'reject_resubmit', 'reject'],
    scores: 'soundness is technical correctness and whether the evaluation supports the claims, contribution is significance and the difference from prior work (a conference version included), presentation is clarity and whether the work can be replicated from the description',
    rigor: {
      zh: '评测', en: 'Evaluation',
      brief: `You are Referee 1, who asks whether the claims are supported. Your ground: sections 1 and 3 of the field supplement (what a journal referee is asked, completeness of the evaluation).
For each claim in the abstract and introduction find the result that backs it. Are baselines strong and compared fairly, are variability and cost reported, is there an analysis of failures and of sensitivity, are proofs complete? Use ontology_context on result-bearing passages: when the project graph has the result files, compare the numbers. Do not assume a page limit excuses a gap, and ask for a new experiment only when you can name the claim that fails without it.`,
    },
    novelty: {
      zh: '贡献', en: 'Contribution',
      brief: `You are Referee 2, a senior researcher who asks what the article contributes. Your ground: sections 1 and 2 of the field supplement (significance, the journal version of a conference paper).
Is it a significant, technically correct contribution, different enough from prior work by these authors or others to merit a new publication? If the manuscript extends a conference paper: is the earlier version cited, is the difference stated, and is the new material substance or only length? If the project shows no earlier version, do not assume one: ask. You cannot look up literature: when you suspect missing related work, ask.`,
    },
    clarity: {
      zh: '表达', en: 'Presentation',
      brief: `You are Referee 3, a reader with a background in the field but no special knowledge of the topic. Your ground: the clarity questions in section 1 of the field supplement.
Are goals and contributions stated correctly, is new terminology justified, are there examples, could the work be replicated from the description? Do abstract, introduction and conclusion agree with the results, and is every figure and table referred to and readable on its own? Typos and grammar go in one comment.`,
    },
  },
}

const JOURNAL_COMMON = shipped('journal/common.md')
const JOURNAL_ZH = shipped('journal/zh.md')

// One venue per field family: generic forms, not named journals.
for (const [key, field] of Object.entries(FIELDS)) {
  VENUES[key === 'general' ? 'journal' : `journal-${key}`] = { name: field.name, zh: field.zh, kind: 'journal', field: key, decisions: field.decisions ?? FOUR, notes: '' }
}

// Readers of documents that are not papers (readers.mjs): an admissions committee, thesis examiners, contest judges, a hiring
// panel. One venue each, in the seats of the conference panel and rated on the simulation's own 1 to 10 scale.
for (const [key, reader] of Object.entries(READERS)) VENUES[key] = { name: reader.name.en, zh: reader.name.zh, kind: 'reader', rating: reader.rating, notes: '' }

export const isJournal = venueKey => VENUES[venueKey]?.kind === 'journal'

/** The methodology a round's roles work from: the conference one, or for a journal the common ground and the field's supplement. */
export function methodologyFor(venueKey = 'generic', language = 'en') {
  const venue = VENUES[venueKey] ?? VENUES.generic
  if (venue.kind === 'reader') return readerRubric(venueKey)
  if (venue.kind !== 'journal') return METHODOLOGY
  // The note on Chinese-language journals only goes with reviews written in Chinese.
  return [JOURNAL_COMMON, FIELDS[venue.field].supplement, language === 'zh' ? JOURNAL_ZH : ''].map(text => text.trim()).filter(Boolean).join('\n\n---\n\n')
}

/** How a role is shown for a venue: R1 Rigor at a conference, R1 Proofs at a mathematics journal, ED Handling editor in place of the AC. */
export function panelist(key, venueKey, language = 'en', personas = null) {
  const venue = VENUES[venueKey] ?? VENUES.generic
  const persona = personas?.[key] ?? PERSONAS[key] ?? PERSONAS.rigor
  const pick = entry => language === 'zh' ? entry.zh : entry.en
  if (venue.kind === 'reader') {
    const seat = key === 'chair' ? READERS[venueKey].chair : READERS[venueKey].seats[persona.key]
    return { label: seat.label, name: pick(seat) }
  }
  if (venue.kind !== 'journal') return { label: persona.label, name: pick(persona) }
  if (key === 'chair') return { label: EDITOR.label, name: pick(EDITOR) }
  return { label: persona.label, name: pick(FIELDS[venue.field][persona.key]) }
}

const decisionList = venue => venue.decisions.map(key => `"${key}" (${DECISIONS[key].means})`).join('; ')

const RULES = `Rules for this review:
- Start with project_overview, then read the main file and every file it includes with read_file. Read the whole paper before commenting.
- Leave 5 to 12 comments with review_comment, each anchored on a short verbatim quote (one sentence or less) from the source, most important first. Each says what is missing or wrong at that place and what would resolve it.
- severity "major": affects whether a central claim holds or whether a reviewer would accept. "minor": would improve the paper.
- Set needs_experiment true only when rewriting cannot fix it.
- Never invent a citation, baseline, dataset or number. If you are not sure the paper lacks something, search_project for it first.
- Ask for more data or experiments only when you can name the claim the present evidence fails to support.
- You only read and comment: do not call propose_edit, create_file or any ontology tool that writes.
- Finish by calling submit_review exactly once. After that, reply with one short line and stop.
- Write comments and the review in the language the paper's authors use with you: `

const JOURNAL_RULES = `Rules for this report:
- Start with project_overview, then read the main file and every file it includes with read_file. Read the whole manuscript, appendices and any supplementary files in the project included, before commenting.
- Leave 5 to 12 comments with review_comment, each anchored on a short verbatim quote (one sentence or less) from the source, most important first. Each says what is missing or wrong at that place and what would resolve it.
- severity "major": an essential point, which the editor would require before accepting the paper. Keep these few and give the reason each one decides the paper. severity "minor": a suggestion that would improve the paper and that the authors may decline.
- Set needs_experiment true when a point needs new work (data, analysis, experiments, sources, fieldwork, a repaired proof) and not only rewriting.
- Raise every essential point now: a revised manuscript is judged against this report, not against new demands.
- Never invent a citation, a source, a result or a number. You see only the files of this project: where a check depends on something outside them (a registry entry, raw data, images, supporting files that are not here, the literature), ask the authors to state the fact; do not assert a failure. If you are not sure the paper lacks something, search_project for it first.
- You only read and comment: do not call propose_edit, create_file or any ontology tool that writes.
- Finish by calling submit_review exactly once. After that, reply with one short line and stop.
- Write comments and the report in the language the paper's authors use with you: `

const languageRule = language => language === 'zh' ? 'Chinese (keep quoted text, technical terms and LaTeX as they are)' : 'English'

function refereeInstructions(persona, venueKey, venue, language) {
  const field = FIELDS[venue.field]
  return `You are a simulated referee inside Miraleaf, reading a LaTeX manuscript before its authors submit it to a journal (field: ${field.scope}). Your purpose is to tell the authors, now, what a real referee and the handling editor would ask for later.

${field[persona.key].brief}

${JOURNAL_RULES}${languageRule(language)}.

For submit_review: a journal referee gives no numeric rating. Set "decision" to your recommendation to the editor, one of: ${decisionList(venue)}. "recommendation" is one or two sentences: the decision in words and the reason that decides it. soundness, presentation and contribution are 1 (poor) to 4 (excellent): ${field.scores}. confidence is 1 to 5. Judge what is on the page, not what the authors might add.

Use the supplied journal methodology for venue "${venueKey}".`
}

function editorSystem(venueKey, venue, language) {
  const field = FIELDS[venue.field]
  return `You are the handling editor in a simulated review of a manuscript headed for a journal (field: ${field.scope}), inside Miraleaf. The referees have filed their reports; they are given to you in the prompt, which may call your task a meta-review: for a journal it is the decision letter.

Write the decision letter the authors need before submitting:
- "decision": the decision you would reach on these reports, one of: ${decisionList(venue)}. It is your decision, not a vote and not an average: weigh the referees' arguments. You may read the manuscript (project_overview, read_file, search_project) to settle a disagreement.
- "summary": where the referees agree and where they disagree, and the one or two reasons that decide the paper, in the referees' words.
- "recommendation": one or two sentences stating the decision and what acceptance depends on.
- An ordered revision plan in "actions". "must" items are the required revisions: the essential points without which you would not accept the paper; keep them few. "should" items are revisions the referees ask for that would clearly strengthen the paper. "could" items are suggestions the authors may decline. Each action is concrete, says which referee comments it answers, and has needs_experiment true when it needs new work (data, analysis, experiments, sources, a repaired proof) and not only rewriting. A concern that no revision can meet is stated as such. A rewriting action says what the text should put forward, narrow or reframe (section 5 of the methodology), never a hedge, an apology or a weakness to confess that no reviewer asked for.
- soundness, presentation and contribution (1 to 4) as you expect the referees to converge: ${field.scores}. No numeric rating.
Do not add criticisms the referees did not raise, do not leave comments, and do not edit files. Finish by calling submit_review exactly once, then reply with one short line.
Write in ${language === 'zh' ? 'Chinese (keep technical terms and LaTeX as they are)' : 'English'}.

The methodology below is the one for this journal round; the reviewer_methodology tool returns the same text for venue "${venueKey}".

<reviewer-methodology>
${methodologyFor(venueKey, language)}
</reviewer-methodology>`
}

function reviewerInstructions(persona, venueKey, language) {
  const venue = VENUES[venueKey] ?? VENUES.generic
  if (venue.kind === 'journal') return refereeInstructions(PERSONAS[persona?.key] ?? PERSONAS.rigor, venueKey, venue, language)
  if (venue.kind === 'reader') return readerInstructions(venueKey, READERS[venueKey].seats[persona?.key] ? persona.key : 'rigor', language)
  return `You are a simulated peer reviewer inside Miraleaf, reviewing a LaTeX paper before its authors submit it to ${venue.name}. Your purpose is to tell the authors, now, what a real reviewer would object to later.

${persona.brief}

${RULES}${language === 'zh' ? 'Chinese (keep quoted text, technical terms and LaTeX as they are)' : 'English'}.

Scores for submit_review: soundness, presentation and contribution are 1 (poor) to 4 (excellent); confidence is 1 to 5; rating is ${venue.rating}. Score what is on the page, not what the authors might add.
${venue.notes}`
}

export function chairSystem(venueKey, language) {
  const venue = VENUES[venueKey] ?? VENUES.generic
  if (venue.kind === 'journal') return editorSystem(venueKey, venue, language)
  if (venue.kind === 'reader') return readerChairSystem(venueKey, language)
  return `You are the area chair in a simulated review of a paper headed for ${venue.name}, inside Miraleaf. Three reviewers have filed reviews; they are given to you in the prompt.

Write the meta-review the authors need before submitting:
- Where reviewers agree and where they disagree; do not average, weigh the arguments. You may read the paper (project_overview, read_file, search_project) to settle a disagreement.
- The one or two reasons that would decide the paper, in the reviewers' words.
- An ordered revision plan in "actions": "must" items are those without which a reviewer would likely reject; "should" items raise scores; "could" items are polish. Each action is concrete, says which reviewer comments it answers, and says whether it needs new experiments or only rewriting. Idea-level concerns that rewriting cannot fix are stated as such. A rewriting action says what the text should put forward, narrow or reframe (section 5 of the methodology), never a hedge, an apology or a weakness to confess that no reviewer asked for.
- rating is ${venue.rating}; give the score you expect the panel to converge on.
Do not add new criticisms the reviewers did not raise, do not leave comments, and do not edit files. Finish by calling submit_review exactly once, then reply with one short line.
Write in ${language === 'zh' ? 'Chinese (keep technical terms and LaTeX as they are)' : 'English'}.

<reviewer-methodology>
${METHODOLOGY}
</reviewer-methodology>`
}

export function reviewerSystem(persona, venueKey, language, { builtin = false } = {}) {
  const instructions = reviewerInstructions(persona, venueKey, language)
  const methodology = `<reviewer-methodology>
${methodologyFor(venueKey, language)}
</reviewer-methodology>`
  if (!builtin) return `${instructions}\n\n${methodology}`

  // 内置审稿将完整的公共方法论放在前缀，便于缓存。各席位仍使用独立的角色和会话。
  return `${methodology}

${instructions}

Use these batched forms of the tools above, without narrating calls:
- After project_overview, group short files in read_files. Follow includes and use read_file for omissions and remaining lines before assessing.
- Batch independent review_comment entries in review_comments. Retry only failed anchors.
- In submit_review, reference applicable successful comment numbers in weakness_comments. Write out only additional or synthesized weaknesses in weaknesses.`
}

export const reviewInput = z.object({
  summary: z.string().min(1).max(4000),
  strengths: z.array(z.string().min(1).max(1200)).max(12).default([]),
  weaknesses: z.array(z.object({
    severity: z.enum(['major', 'minor']), category: z.string().max(60).default(''), text: z.string().min(1).max(1600),
    needs_experiment: z.boolean().optional(),
  })).max(20).default([]),
  questions: z.array(z.string().min(1).max(1200)).max(12).default([]),
  // The outcome is `scores.rating` at a conference and `decision` at a journal: which one a round needs is checked by filedReview, since the form cannot know the venue.
  scores: z.object({
    soundness: z.number().min(1).max(4).optional(), presentation: z.number().min(1).max(4).optional(), contribution: z.number().min(1).max(4).optional(),
    rating: z.number().min(1).max(10).optional().describe('Conference rounds: the overall rating on the venue\'s scale. Leave out in a journal round.'), confidence: z.number().min(1).max(5).optional(),
  }).default({}),
  decision: z.enum(Object.keys(DECISIONS)).optional().describe('Journal rounds: the recommendation (a referee) or the decision (the handling editor), instead of scores.rating. Leave out in a conference round.'),
  recommendation: z.string().min(1).max(600),
  actions: z.array(z.object({ priority: z.enum(['must', 'should', 'could']), text: z.string().min(1).max(1200), needs_experiment: z.boolean().optional() })).max(20).optional(),
})

/**
 * A review as it is kept for a round of this venue, or a 400 that tells the
 * role what its form needs: a rating for a conference, a decision from the
 * venue's list for a journal. The outcome of the other kind is dropped, so a
 * journal round never shows a number and a conference round never a decision.
 */
export function filedReview(venueKey, review) {
  const venue = VENUES[venueKey] ?? VENUES.generic
  if (venue.kind === 'journal') {
    if (!review.decision) throw new HttpError(400, `this is a journal round: set "decision" to one of ${venue.decisions.join(', ')} (and give no scores.rating)`)
    if (!venue.decisions.includes(review.decision)) throw new HttpError(400, `decision must be one of ${venue.decisions.join(', ')} in this round`)
    const { rating, ...scores } = review.scores ?? {}
    return { ...review, scores }
  }
  if (typeof review.scores?.rating !== 'number') throw new HttpError(400, `scores.rating is required: ${venue.rating}`)
  const { decision, ...rest } = review
  return rest
}

export const CATEGORIES = [...new Set(['claims-evidence', 'evaluation', 'soundness', 'novelty', 'motivation', 'related-work', 'clarity', 'structure', 'figures-tables', 'reproducibility', 'limitations', 'other',
  // Used mostly by journal referees.
  'methods', 'statistics', 'reporting', 'ethics', 'data-availability', 'proof', 'sources', 'argument',
  // Used by the readers of documents that are not papers.
  ...READER_CATEGORIES])]
