# Templates and readers

Miraleaf started as an editor for research papers. The same three things — pages you edit in place without knowing LaTeX, a simulated panel that reads the draft before the real one does, and suggestions from a second person — fit other documents that have a prescribed form and a reader who decides something: an application, a thesis, a contest paper, a CV. This page describes the templates for them and the panels that read them.

## The gallery

The project list offers the templates by group; a click shows the template's pages as TeX sets them (one to three, images made beforehand, see below) with what it is for, and asks for a name (`GET /api/templates`, `GET /api/templates/:key/preview/:page.webp`, `POST /api/projects { template }`). The templates written in Chinese (`zh-article`, `thesis-zh`, `cumcm`) are offered in the Chinese interface only.

| Group | Template | What it is | Engine | Reader |
|---|---|---|---|---|
| Paper | `paper` | the sample paper, linked to its experiments | pdfLaTeX | conference or journal reviewers |
| | `zh-article` | Chinese journal article: abstract, keywords, footnotes, GB/T 7714 references | XeLaTeX | conference or journal reviewers |
| Application | `statement` | personal statement / statement of purpose, one to two pages | pdfLaTeX | admissions |
| | `research-proposal` | proposal for a PhD or research master's, with references and a work plan | pdfLaTeX | admissions |
| | `academic-cv` | academic CV; the publication list is generated from `publications.bib` | pdfLaTeX | admissions |
| Thesis | `thesis` | thesis in chapters with front matter, contents, appendix and references | pdfLaTeX | thesis |
| | `thesis-zh` | Chinese thesis: cover, abstracts in two languages, chapters, GB/T 7714 references | XeLaTeX | thesis |
| Contest | `mcm` | MCM/ICM paper with the summary sheet as page 1 and the team number in the header | pdfLaTeX | contest |
| | `cumcm` | paper for China's undergraduate modelling contest, abstract page first | XeLaTeX | contest |
| Career | `resume` | one-page résumé in one column | pdfLaTeX | hiring |
| | `cv-europass` | CV in the sections of the Europass CV, with the language self-assessment grid (not the official Europass template) | pdfLaTeX | hiring |
| | `cover-letter` | one-page cover letter | pdfLaTeX | hiring |

The sample text is written the way the rubric of its reader asks (a result with the writer's own part in it, a fit paragraph that names what it needs), with notes in comments saying what each paragraph is for. The people and institutions in it are invented. The contest templates follow the format rules cited in `agent/reviewer/readers/contest.md`; the comment at the top of each says for which year. `cv-europass` is a plain LaTeX layout of the Europass sections, not the official Europass design.

## A template on disk

One directory per template under `templates/`, with a `main.tex` and a `template.json` that is read by `lib/templates.mjs` and never copied into a project:

```json
{
  "group": "contest",
  "order": 1,
  "name": { "zh": "美赛论文", "en": "MCM/ICM paper" },
  "about": { "zh": "…", "en": "…" },
  "engine": "pdflatex",
  "reader": "contest",
  "limits": { "pages": 25 },
  "preview": [1, 3, 4]
}
```

`group` is one of `paper`, `application`, `thesis`, `contest`, `career`; `engine` (default `pdflatex`) is the engine of projects made from the template; `reader` names the panel that judges such a document; `limits` (`words`, `pages`) are what the template is written to, and what a project made from it is checked against (below); `lang` (`zh` or `en`) marks a template that only users of that interface language would pick, and the gallery offers it in that language alone; `preview` lists the pages shown when the template is picked (default the first three, at most four; `[]` for none). A directory without a `template.json` can still be used by its key but is not shown in the gallery. `test/templates.test.mjs` compiles every listed template with its engine when a TeX distribution is installed, and holds the sample text to the page limit.

The pages shown are images in the template's `preview/` folder (`<page>.webp`, 600 px wide), which a project made from it does not get. `node bin/template-previews.mjs [key …]` makes them: it compiles the template with latexmk and its engine and draws those pages with pdftoppm and cwebp; run it again after changing a template's text.

To add one: write the directory, list it in the table above, run `node bin/template-previews.mjs <key>`, run the test (it asks for the images).

### Limits in the Submit panel

A project made from a template with `limits` starts with them as its submission requirements (Submit → Checks, docs/SUBMISSION.md): `words` against the words of the main text, `pages` against the page count of the last compiled PDF. Both can be changed or removed there like any other limit.

They are set as guidelines: going over is a warning, not an error. A programme sets its own length, and a contest's page rule leaves out pages that the PDF has — the MCM/ICM's report on AI use, the appendix and the abstract page of a CUMCM paper — so the count can be over while the paper is within the rule. Make the limit a hard one in the tab's settings if the count and the rule are the same thing for you.

The page count comes from the desktop app's compile (the server compiles nothing). Before a first compile the check says the count is unknown; after an edit it says the count is that of the PDF compiled before the edit.

### Written to be edited on the page

The Visual view is where these documents are edited, so the templates use constructs it shows as text: paragraphs, `\section*`, lists, `\textbf`, `\hfill`, `tabular`. They define no macros for entries (`\cventry{…}{…}{…}`): a macro call is one chip on the page and can only be edited as source. What the Visual view does for them (`shared/texdoc.js`, `web/src/visual/engine.js`):

- `\begin{center}` and `\begin{flushright}` around text, lists or a table are ordinary paragraphs and tables, centred or flush right, edited in place. Around a picture they are drawn as before.
- `\hfill` pushes what follows it on the line to the right edge: `\textbf{Engineer}, Example Corp \hfill 2024 -- present`.
- `titlesec`: `\titleformat{\section}{…}…[\titlerule]` gives the heading its size, shape, a rule under it and capitals (`\MakeUppercase`); `\titlespacing` gives the space around it.
- `{\LARGE \textbf{Name}}`: every switch a group starts with counts, and the sizes above `\normalsize` are shown.
- `\today` shows the date.
- `\nocite{*}` on a line of its own lists every entry of the project's `.bib` files in the reference list, in the order of the files, and `\renewcommand{\refname}{Publications}` names that list: the publication list of the academic CV. Mount a library collection of your own papers in the project and write `\bibliography{library}` to have the CV follow the collection.
- A line that starts with `\noindent` and holds only a few short words is text (it used to be taken for a layout command and dropped).

## Readers

A reader is a review venue of its own kind (`lib/agent/readers.mjs`, registered in `lib/agent/reviewer.mjs`): three seats and a chair, like the conference panel, so a round, its anchored comments and its reviews are stored and shown the same way. Start one like any round, with the reader as the venue (`POST /api/projects/:id/reviews { venue: "admissions" }`, or `review_start` for an outside agent).

| Reader | Seats | Chair | Rubric |
|---|---|---|---|
| `admissions` | faculty (preparation, research question, feasibility) · programme fit · first reader (structure, length, consistency) | committee chair | `agent/reviewer/readers/admissions.md` |
| `thesis` | methods and evidence · topic and contribution · writing and format | chair of examiners | `agent/reviewer/readers/thesis.md` |
| `contest` | modelling (assumptions, model, results, testing) · triage (summary, all parts answered, format rules) · clarity | head judge | `agent/reviewer/readers/contest.md` |
| `hiring` | hiring manager (evidence of impact, relevance) · recruiter (first pass, length, conventions) · parsing and format | hiring lead | `agent/reviewer/readers/hiring.md` |

Each rubric was prepared ahead of time from public guidance (admissions offices, university examination rules and the Chinese sampling-inspection measures, the contests' instructions and judges' commentary, career centres, an applicant-tracking vendor, the Europass site) and lists its sources with the date they were read. A round never looks anything up: the rubric is part of the prompt. Rules that change by year (a contest's page limit, an application's character limit) carry their year in the rubric, and a limit the writer states takes precedence.

What a reader files is the review form of the conference panel, read differently: the three sub-scores are evidence, writing and strength of the case (each reader's prompt says which is which); `needs_experiment` on a comment means the writer needs something that is not on the page, not a rewording; the rating is an integer from 1 to 10 on a scale of the simulation's own, which no admissions office, contest or employer publishes — the prompt says so and the bands are in `readers.mjs`. A document that is still the template's sample text is reported as such, not judged.

To add a reader: an entry in `READERS` with its seats and categories, and a rubric file of the same name with a `## Criteria` and a `## Sources` section.

Limits: the readers see the LaTeX source, not the compiled PDF, so a page count or what a parser would extract from the PDF is outside what they can check — the triage judge and the parsing reader are told to say so. The contest and length rules are those of the year named in the rubric and have to be revisited when the rules change.
