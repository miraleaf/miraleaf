# Word counts and submission checks

The **Submit** panel's *Checks* tab answers two questions before a paper goes to a journal: how long is it, counted the way the journal counts, and what in it does not meet the journal's rules. Both are computed on the server from the live text of every file (`shared/wordcount.js`, `shared/submission.js`), so the numbers follow the paper while people type, and an agent reads the same report through the `submission_check` tool.

## What is counted

The scan starts at the project's main file and follows `\input`, `\include`, `\subfile` and `\import`. It reports:

| Count | What it holds |
|---|---|
| Title | characters (spaces included) and words of `\title{…}` |
| Abstract | the `abstract` environment, `\abstract{…}`, a chapter or section titled *Abstract* / *Summary* / 摘要 (theses), or the text after a bold **摘要** lead-in (contest papers); words, and characters for journals that limit those |
| Main text | everything after the abstract and before the bibliography or `\appendix`, without the items below |
| Sections | main text per top-level section (the shallowest heading level the paper uses) |
| Headings, captions, footnotes, table cells | each on its own; none is part of the main text |
| Statements | end-matter statements (see below); not part of the main text |
| Appendix | text after `\appendix`, in an `appendices` environment, or after the bibliography |
| Figures, tables | floats (`figure`, `table`, their starred, wrapped and sideways forms), plus `longtable`s outside a float; sub-figures are not counted separately |
| Equations, inline math | displayed formulas (`equation`, `align`, `\[…\]`, `$$…$$`, …) and inline ones |
| References | distinct keys cited (with `\nocite{*}`: every entry of the bibliography files; with `thebibliography`: its `\bibitem`s) |
| Keywords | `\keywords{…}`, a `keywords` / `IEEEkeywords` / `keyword` environment, or a paragraph that starts with *Keywords:* / *Index Terms:* / 关键词： |

### What a word is

- Comments, commands, labels, math, `\ref` and `\cite` are not words. A command's text arguments are (`\textbf{fast}` is one word); arguments that are not text are skipped (`\includegraphics`, `\url`, `\vspace`, `\label`, definitions, …).
- A hyphenated or slashed compound is one word (`state-of-the-art`, `and/or`), and so is a number with separators (`10,000`, `61.2%`). Accents belong to their word (`caf\'e`).
- Macros defined in the preamble or in the project's own `.sty` are expanded before counting, so `\ours{}` defined as *Our Great Tool* counts three words.
- Chinese and Japanese are counted by character, punctuation marks included. That is what a word processor reports as 字数, and what Chinese journals and theses mean by a length limit. The tab also shows how many of the characters are punctuation. Latin words inside such a text count one each.
- Not text at all: `verbatim`, `lstlisting`, `minted`, TikZ pictures, `algorithmic` pseudo-code, AAAI's `links` block, the bibliography.
- `%TC:ignore` … `%TC:endignore` (texcount's convention) leaves a region out.

### Compared with texcount

The rules above are texcount's where it has one, and the test suite checks that the sample paper gives the same numbers (text 245, captions 15, 8 inline and 1 displayed formula) when texcount is installed. Where the two differ, on the papers they were compared on (texcount 3.1.1):

| | texcount | Miraleaf |
|---|---|---|
| `8,316`, `P/R/F1` | two and three words | one word each, as a word processor counts |
| pseudo-code in `algorithmic` | text | not text (a display item) |
| a *Keywords:* line | text | not text |
| the title | a header | on its own |
| footnotes | with the captions ("outside text") | on their own |
| Chinese punctuation (`-ch`) | 。 counts, ，；： do not | every mark counts |
| acknowledgements and other statements | text | statements |

On a 340-line two-column conference paper the main text came to 4,217 words against texcount's 4,277: 43 of the difference are one block of pseudo-code, the rest thousands separators, slashed terms and the links block.

## Statements

A statement is found by the title of a heading (`\section*{Data availability}`), a paragraph title, a bold lead-in at the start of a paragraph (`\textbf{Funding.} …`), a first-page footnote that starts with the title and a colon (`\thanks{基金项目：…}`), or a journal class's own command or environment (`\begin{acks}`, `\funding{…}`, `\conflictsofinterest{…}`, `\dataavailability{…}`, `\authorcontributions{…}`, `\begin{acknowledgments}`). Titles are matched in English and Chinese:

data availability · code availability · competing interests · author contributions · funding · ethics · acknowledgements · AI use

**AI use.** *Use of AI*, *Declaration of generative AI and AI-assisted technologies*, *LLM usage*, *AI 使用声明*, *人工智能使用说明* (and the commands `\aiuse`, `\aidisclosure`). Where agents' suggestions were accepted into the paper (the project's record of AI use, docs/SDK.md) and the paper has no such statement, the checks warn even when the profile does not require one; Submit → Export drafts it from the record (venue, 指南3.0 or Chinese-journal form).

A heading such as *Declarations* that only holds statements makes its sub-headings statements too.

## The profile

A project is checked against one profile, stored with the project (`project_meta`, key `submission`). Editors set it in the tab; viewers see it.

- **Limits**: abstract words, abstract characters, main-text words, abstract + main-text words, title characters, keywords (at least / at most), references, figures + tables, figures, tables, words per caption, pages. An empty limit is not checked. The page count is not read from the source: it is that of the last PDF a member compiled in the desktop app, so the check says when nothing was compiled yet and when the project was edited after that compile. A project made from a template starts with the template's word and page limits as guidelines (docs/TEMPLATES.md).
- **Required statements**: any of the seven above.
- **Figure files**: the formats the journal takes, the lowest resolution at printed size, the largest file.
- **Abstract headings**: for a structured abstract (*Background, Methods, Results, Conclusions*).
- **Anonymous submission**: the author block and the acknowledgements must be empty.

### Presets

A preset holds only what was read on the journal's own author guidelines, with the page and the day. Changing any value of a preset makes the profile *custom*. The tab links to the source next to the preset's name.

| Preset | What it sets | Source (read 2026-11-22) |
|---|---|---|
| PLOS ONE | abstract ≤ 300 words; title ≤ 250 characters; figure files TIFF or EPS, ≥ 300 dpi, ≤ 10 MB | [submission guidelines](https://journals.plos.org/plosone/s/submission-guidelines), [figures](https://journals.plos.org/plosone/s/figures) |
| Nature (Article) | title ≤ 75 characters; caption < 300 words; as the journal's typical figures (a warning, not an error): summary paragraph ≤ 200 words, summary + text ≤ 4,300 words, ≤ 50 references, ≤ 6 display items; statements: data availability, author contributions, competing interests | [formatting guide](https://www.nature.com/nature/for-authors/formatting-guide) |
| IEEE journals | abstract ≤ 250 words | [IEEE Author Center](https://journals.ieeeauthorcenter.ieee.org/create-your-ieee-journal-article/create-the-text-of-your-article/structure-your-article/) |
| Physical Review Letters | abstract ≤ 600 characters; body ≤ 3,750 words, as a lower bound: PRL also converts equations, figures and tables into words, which is not done here | [information for contributors](https://journals.aps.org/prl/info/infoL.html) |
| American Economic Review | abstract ≤ 100 words; anonymized manuscript | [submission guidelines](https://www.aeaweb.org/journals/aer/submissions) |

Left out on purpose: JAMA, Science and PNAS (their guideline pages refuse automated readers, so nothing could be confirmed), a keyword count for IEEE (the Author Center's "3–5 keywords" is about the abstract's wording, and societies differ), and Chinese journals (their limits vary by journal and were not read). PLOS ONE's funding, competing-interest and data statements go into its submission form, not the manuscript, so that preset requires none.

Limits change. The date in the tab is when the page was read; the journal's page is the authority.

## Findings

Each finding has a level, a label, a detail and, where it has one, a file and line; clicking it opens the place in the source.

| Level | Meaning |
|---|---|
| error | over a limit, a required statement missing, a reference to a label or citation of an entry that does not exist, a figure file that is missing or that the project's engine cannot include, an author named in an anonymous submission |
| warn | over a limit the journal calls typical; a float without a caption, without a label or never referred to; a label defined twice; a figure below the resolution or above the size the profile sets, or in another format than the journal takes; EPS under pdfLaTeX or LuaLaTeX; an SVG included with `\includesvg`; `TODO` / `FIXME` / `XXX` / `TBD`, `\todo{…}`, `\lipsum`, "Lorem ipsum" or `??` left in the text |
| info | a limit that is only partly counted (PRL's length) |
| ok | a rule of the profile that is met |

Without a profile only the checks that hold for any paper run: references, citations, floats, figure files, markers.

**Kept by the server, outside the text.** Findings that come from checks run on demand are added to the report for the text as it is now (`serverFindings` in `lib/agent/external-submission.mjs`): the bibliography audit (an entry whose DOI or arXiv id is another paper's: error; an entry that differs from its record or was not found: warn; the count of those that could not be looked up or changed since: info — docs/LIBRARY.md), citations checked against their sources (an unsupported citation whose comment is not resolved: warn; partly supported: info; the count of each verdict), and a file an agent's code generated that was edited by hand since it was accepted (warn: regenerate it, or confirm the edit).

**Figure resolution.** Pixel sizes and declared densities are read from the headers of PNG, JPEG (JFIF, else EXIF), TIFF, GIF and BMP files; EPS and SVG are vector and pass. A PDF passes as vector too, unless it is plainly one bitmap: one page holding one image of the page's own shape (a screenshot or a scan saved as PDF, a PNG converted for pdfLaTeX). Such a file is held to the resolution with the bitmap's pixels, and the finding says so. Recognised in what macOS (Quartz), Pillow, Ghostscript, pdfTeX and XeTeX write. The printed width comes from the `\includegraphics` options (`width=0.8\linewidth`, `width=8cm`, `height=…`, `scale=…`) and the document's layout (`shared/texdoc.js`: text and column width; `\linewidth` inside a `subfigure` or `minipage` is that box's width; a starred float spans the text width). Without a size option the image prints at its declared density (72 dpi when it declares none). A width the scan cannot read (`\dimexpr…`) is not judged.

**Which file a figure is.** As TeX does it: relative to the main file's folder, the `\graphicspath` folders and the including file's folder; without an extension, the first of the engine's own (`.pdf`, `.png`, `.jpg` for pdfLaTeX and LuaLaTeX; also `.eps` and `.bmp` for XeLaTeX).

## API and agent tool

- `GET /api/projects/:projectId/submission` → `{ fingerprint, engine, profile, presets, counts, findings }` for any member. With `?have=<fingerprint>` the answer is `{ fingerprint, unchanged: true }` while the files and the profile are what the caller last saw; the tab asks every few seconds while it is open and in view. Reports are cached by that fingerprint, figure headers by content hash.
- `PUT /api/projects/:projectId/submission/profile` (editors) stores the profile, normalized, and answers the new report.
- Both need a session or a `full` token.
- `submission_check` (`lib/agent/external-submission.mjs`): the same report in compact English for an agent: counts, the profile with its source, findings with file and line; `problems_only` (default true) leaves out what passed. It reads; it calls no model.

## Limits

- Counting is by rules, not by running TeX: a macro defined with `\def` patterns, conditionals or packages that build text (`\input` of a generated table, `\glsentrytext`) is counted as written. `\SI`, `\gls`, `\ce`, `\verb` count one word each.
- The page count is that of the last PDF compiled in the desktop app, not of the text as it is now (the server does not compile). PRL's and Nature's lengths in print are not estimated.
- A bitmap placed inside a drawing (a photograph in a plot, several images on one page) is not seen: only a PDF that is one bitmap filling its page is judged.
- An abstract written as a section is recognised by its title only (*Abstract*, *Summary*, 摘要, …). With two abstracts (a Chinese and an English one) each is held to the abstract limits, by the same number; the count shown at the top and "abstract + main text" use the first.
- Labels made by packages at compile time (`\externaldocument`, `label=` keys of boxes) may be reported as missing; `label=` in listings is read.
- Words inside `tabular` cells are reported, not judged: journals differ on whether tables count.

## Tests

`test/submission.test.mjs`: counting (the sample paper against texcount where installed, accents, macros, multi-file, `%TC:ignore`, a Chinese paper, abstracts written as chapters and lead-ins), every check firing and not firing, image headers, profiles and presets, the routes with roles and token scopes, the agent tool. `e2e/scratch/checks.mjs` drives the tab in Chromium and WebKit: counts, a limit that fails, the jump to the source, the fix clearing the finding, a preset, the Chinese interface, a Chinese paper.
