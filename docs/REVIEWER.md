# The reviewer role

Miraleaf's agent can act as a review panel before you submit: three simulated reviewers read the paper, anchor comments in the text and score it, and an area chair merges their reviews into an ordered revision plan.

Open the **Reviewer / 审稿** tab, pick the venue (a conference form: generic, AAAI, ICLR, NeurIPS; or a journal form by field, see [Journal mode](#journal-mode)), optionally say what the panel should focus on, and start a round.

| Role | Reads for | Typical comments |
| --- | --- | --- |
| **R1 Rigor / 严谨派** | claims and evidence, evaluation, soundness | a number in the abstract that no table backs; missing baseline, ablation or variance; leakage; a claim stronger than its data. Uses the project graph (`ontology_context`) to compare text against result files |
| **R2 Novelty / 新意派** | story, contribution, positioning | unclear gap; a listed contribution that is never delivered; no stated difference from the closest prior work |
| **R3 Clarity / 表达派** | presentation | undefined terms and symbols; figures never referred to; abstract, introduction and conclusion that disagree |
| **AC / 领域主席** | the three reviews | agreement and disagreement, the deciding reasons, and a plan sorted into *must / should / could*, each marked as rewriting or new experiment |

What you get:

- **Comments in the paper**, each anchored on the sentence it is about and tagged `【R1 Rigor · major · claims-evidence】`, with a suggested fix. They live in the ordinary Comments panel, follow the text as it is edited, and can be replied to and resolved.
- **A structured review per reviewer**: summary, strengths, weaknesses (major/minor, whether an experiment is needed), questions, and scores for soundness, presentation, contribution, overall rating on the venue's scale, and confidence.
- **A revision plan**, and a button that hands it to the writing agent, which proposes edits for what rewriting can fix and lists what needs new experiments.

Reviewers only read and comment. They cannot edit files or the graph, and each runs in its own one-off session, so your conversation with the agent is not affected.

The built-in reviewers can read up to eight short files together with `read_files`. Omitted and partial files are marked for follow-up with `read_file`. Each reviewer can submit several anchored notes together with `review_comments`, retry failed anchors and refer to successful notes by number in `submit_review.weakness_comments`. A repeated identical note in the same seat keeps its original number. The server expands the references before saving the report and sending it to the chair. The chair receives the full weaknesses even when the reviewer supplied only numbers.

The direct backend ends a role as soon as its structured report passes validation. The Harness backend also runs its closing response. Every model call goes through the same usage meter, including retries. The local replay in `test/agent-efficiency.test.mjs` checks the number of calls, their accounting and the saved results. Its mock model reports fixed usage, so measuring plan capacity requires real model usage and cache data.

## Journal mode

A journal does not score a paper from 1 to 10 against a page limit; referees recommend a decision and an editor takes it, and what referees check depends on the field. Pick one of the journal forms and the round changes accordingly:

| Venue key | Field family | R1 reads as | R2 reads as | R3 reads as |
| --- | --- | --- | --- | --- |
| `journal` | general (common ground only) | Methods | Subject | Presentation |
| `journal-biomed` | biomedicine and clinical research | Methods & statistics | Clinical | Reporting |
| `journal-lifesci` | laboratory life sciences | Experimental design | Subject | Reporting & data |
| `journal-econ` | economics, finance, quantitative social science | Analysis | Contribution | Exposition |
| `journal-math` | mathematics and theoretical physics | Proofs | Novelty & significance | Exposition |
| `journal-humanities` | humanities and qualitative social science | Evidence & method | Argument & scholarship | Readership |
| `journal-chem` | chemistry and materials | Characterisation | Subject | Experimental & SI |
| `journal-engineering` | engineering and computer-science journals | Evaluation | Contribution | Presentation |

These are generic forms per field family, not the forms of named journals.

- **Three referees and a handling editor.** The seats are the same three (`rigor`, `novelty`, `clarity`, so stored rounds and the panel work unchanged), but each reads as its field does: in a clinical manuscript the first referee names the design and holds the paper to its reporting guideline, registration and statistics; in a mathematics paper the first referee goes through the proofs and says what was and was not checked; in a humanities article the second weighs the argument against the scholarship. The fourth role is the **handling editor (ED / 责任编辑)** in place of the area chair.
- **A decision instead of a rating.** Each referee files `decision`: `accept`, `minor_revision`, `major_revision` or `reject` (engineering and computer-science journals also have `reject_resubmit`, which their own forms use). The 1–4 sub-scores stay, read as the criteria journals name themselves: soundness is validity or correctness, contribution is novelty and importance, presentation is clarity. No overall number is asked for or kept.
- **Essential points and suggestions.** A comment of severity *major* is an essential point, one the editor would require before accepting; *minor* is a suggestion the authors may decline. Referees are told to keep essential points few, to justify each, and to raise them all in this round, because a revision is judged against the report. The tag *needs new work* marks a point that rewriting cannot meet (data, analysis, experiments, sources, a repaired proof).
- **The editor's decision letter** takes the place of the meta-review: the decision, where the referees agree and disagree, and the plan sorted into *must* (required revisions), *should* (requested by the referees) and *could* (optional).
- Comments are tagged with the role as its field reads it, e.g. `【R1 Proofs · major · proof · needs new work】`.

In stored rounds the outcome is `review.decision` for each referee and `meta.review.decision` for the editor, where a conference round has `review.scores.rating`. A round played by an outside agent (`review_start` with a journal venue, see [SDK.md](SDK.md)) gets the same forms and instructions.

## Where the reviewers' judgement comes from

From [`agent/reviewer/methodology.md`](../agent/reviewer/methodology.md), which ships with Miraleaf and is placed in every reviewer's instructions. It condenses published large-scale analyses of public OpenReview reviews (what low-, mid- and high-rated papers are criticised and praised for, how often rejections rest on execution rather than the idea, how little rebuttals move scores) and the venues' own reviewer instructions (ICLR's four key questions, AAAI-26's review structure and criteria), with sources for every figure. **Nothing is fetched from OpenReview when a review runs.**

The same document has a section on *writing that holds up under review*; the writing agent consults it (`reviewer_methodology`) when asked to polish text for submission.

Journal rounds work from a different methodology, in [`agent/reviewer/journal/`](../agent/reviewer/journal/):

- [`common.md`](../agent/reviewer/journal/common.md), given to every journal round: what an editor needs from a referee, the recommendations and what each means, what a report contains, comments meant for the editor, what every referee checks (reporting standards, data and code, ethics, integrity, statistics), and the limits of a simulated referee.
- one supplement per field family, added after it: `biomed.md`, `lifesci.md`, `econ.md`, `math.md`, `humanities.md`, `chem.md`, `engineering.md`.
- `zh.md`, a short note for manuscripts headed to Chinese-language journals, added only when the review is written in Chinese.

They condense publishers', societies' and editors' own instructions to referees (ICMJE, the EQUATOR Network, ARRIVE, Nature Portfolio, PLOS, Elsevier, Wiley, IEEE, the American Economic Association, the Econometric Society, the International Mathematical Union, the European Mathematical Society, the American Physical Society, the Association of University Presses, the American Psychological Association, and others). Every rule and figure carries a tag that points to the list of sources at the end of its file, with the date the source was read; where a field's habits are not stated in a source, the file asks a question instead of stating a rule. The venue chooses the methodology: a conference round gets `methodology.md`, a journal round `common.md` plus its field's supplement, and nothing else. `reviewer_methodology` serves the same text to the writing agent and to outside agents: with `venue` for a named venue, without it for the venue of the project's latest round.

To adapt the reviewers to your field, edit these files — add your venue's form, your community's recurring objections — and restart the server. A new field family is a supplement in `agent/reviewer/journal/` and an entry in `FIELDS` in `lib/agent/reviewer.mjs` (its three role briefs and what the sub-scores mean); the venue `journal-<key>` follows from it.

## Documents that are not papers

A personal statement, a research proposal, a thesis, a modelling-contest paper, a CV or a cover letter is read by a panel of its own kind — an admissions committee, thesis examiners, contest judges, a hiring panel — chosen under *Other documents* in the venue list, and preselected for a project made from the matching template. The round works the same way (three seats, a chair, anchored comments, a revision plan); the seats, the rubric they read by and the meaning of the scores are those of the reader. The rubrics are in `agent/reviewer/readers/`, prepared ahead of time with their sources. See [TEMPLATES.md](TEMPLATES.md).

## Venues and reviewers of one's own

The conference venues (generic, ICLR, NeurIPS, AAAI) and the three reviewers are the official agent plugin's (`agent/plugins/miraleaf/venues/`, `reviewers/`), and a plugin of a person's or a project's can add a venue (`venues/<key>.md`: its name, its rating scale, what its form asks), switch one off, or put a reviewer of its own in a seat (`reviewers/rigor.md`, `novelty.md`, `clarity.md`: the reviewer's brief). The Reviewer panel offers the venues of the person's composition, and a round — the built-in agent's or one an outside agent plays — keeps the venue and reviewers it was started with. Journal forms and the readers of other documents keep their own. See "Agent plugins" in [SDK.md](SDK.md).

## What it is not

A simulated review is one reading of the draft, by a model that cannot check novelty against literature it does not know and that may miss what a domain expert would see. Real review outcomes are noisy as well. Use the scores to compare rounds of your own paper, and the comments as a list of things to check — not as a forecast of the decision.

In journal mode two limits weigh more. A simulated referee sees only the files of the project: it cannot look at a trial registry, raw data, original images, an archive, or supporting information that is not there, so on those points it asks instead of asserting. And it cannot certify a proof: the mathematics referee says which steps it followed and which it could not justify.

Checked with the real model (DeepSeek, direct backend, 2026-11-23, `e2e/scratch/journal-live.mjs`): a round of the engineering and computer science form on the sample paper took 273 s and about 258 thousand tokens. The three referees filed 11, 8 and 8 comments anchored in the text and each recommended a major revision, on grounds that are in the paper (single runs without uncertainty, an unnamed dataset and baseline, a masking ratio chosen on the reported split, a provenance claim the files do not bear out); where they could not know — an earlier version of the work — they asked rather than asserted. The handling editor's letter named where the referees agree and differ, gave its own decision (major revision) with the two points it rests on, and listed what is required and what is optional, marking what needs new material. The other seven forms were run with the mock model only.

The simulation is for authors, on their own manuscript, before they submit. It is not a tool for refereeing someone else's paper: journals forbid putting a manuscript under review into an AI tool, or require their permission first.

The optional *compare real OpenReview reviews* section at the bottom of the tab is separate: it queries OpenReview for papers close to yours and needs an OpenReview account on the server (see [INSIGHTS.md](INSIGHTS.md)). OpenReview holds reviews of machine-learning conferences, so it says nothing about a journal round.
