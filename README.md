<p align="center"><img src="web/public/favicon.svg" width="64" alt="Miraleaf"></p>

<h1 align="center">Miraleaf</h1>

<p align="center"><b>Write on the laid-out page. Together.</b></p>

<p align="center">Open-source AI collaborative LaTeX editor. Edit in place with collaborators and an AI agent, cite from your own paper library, and keep plain LaTeX source.</p>

<p align="center">
<a href="https://miraleaf.lunemira.com"><b>Home page</b></a> ·
<a href="https://miraleaf.lunemira.com/signup">Try it online</a> ·
<a href="docs/DESKTOP.md">Desktop app</a> ·
<a href="docs/SELF_HOSTING.md">Self-hosting</a> ·
<a href="docs/SDK.md">Your own agent</a> ·
<a href="#documentation">Docs</a> ·
<a href="docs/README.zh.md">中文</a>
</p>

<p align="center">
<a href="#writing">Writing</a> · <a href="#ai">AI</a> · <a href="#library">Library</a> · <a href="#experiments">Experiments</a> · <a href="#verify">Verify</a> · <a href="#submission">Submission</a> · <a href="#local-and-open">Local and open</a>
</p>

<a id="writing"></a>
## The page is the editor

[![Writing: live collaboration, formulas and tables edited in place, suggesting mode](docs/images/demo/write.en.gif)](https://miraleaf.lunemira.com/#write)

- **Live collaboration.** Co-authors' carets and selections are on the page, and every edit lands in one shared source. — [Architecture](docs/ARCHITECTURE.md#collaboration-model)
- **Formulas, in place.** Double-click a formula and edit its LaTeX; the page updates as you type. — [Editing on the page](docs/VISUAL.md#editing-on-the-page)
- **Tables, directly.** Click a cell and type, or select several and make them bold. No counting `&` and `\\`. — [The Visual view](docs/VISUAL.md)
- **Suggesting mode.** Your edits become a suggestion that a co-author accepts change by change. — [Comments and proposals](docs/VISUAL.md#comments-and-proposals-on-the-page)

<img src="docs/images/demo/templates.svg" width="100%" alt="Laid out by venue template: AAAI, NeurIPS, ICLR, ICML, ACL, EMNLP, CVPR, ICCV, IEEEtran, acmart, LNCS">

Pages are laid out by the venue's own template (AAAI, NeurIPS, ICLR, ICML, ACL, EMNLP, CVPR, ICCV, IEEEtran, acmart, LNCS) and your project's `.sty` / `.cls`, measured against TeX — [what "close to the PDF" means](docs/VISUAL.md#what-close-to-the-pdf-means). Start from a paper, thesis, CV or letter in the [template gallery](docs/TEMPLATES.md).

<a id="ai"></a>
## AI proposes, you decide

[![AI: select and ask, let AI handle a comment, bring your own agent, a review before you submit](docs/images/demo/ai.en.gif)](https://miraleaf.lunemira.com/#ai)

- **Select, then ask.** Hand a sentence to the agent; the change comes back as a diff you accept or reject, with formulas, numbers and citations checked. — [The research agent](docs/AGENT.md)
- **Let AI handle a comment.** It replies in the thread and attaches an edit. — [What the agent sees](docs/AGENT.md#what-the-agent-sees)
- **Bring your own agent.** Connect Claude Code, Codex or any MCP client — with nothing but the address, approved in your browser (OAuth), or with a token; it picks up what you ask in the panel, and its edits are proposals too. Teach it your group's way of working with [agent plugins](docs/SDK.md#agent-plugins). — [SDK](docs/SDK.md)
- **A review before you submit.** AI reviewers read the paper against the venue's form, score it and point at what to fix. — [Reviewer role](docs/REVIEWER.md)

<a id="library"></a>
## What you read, at hand as you write

[![Library: paste to save, read and ask, compare in one table, cite as you write](docs/images/demo/library.en.gif)](https://miraleaf.lunemira.com/#library)

- **Paste to save.** An arXiv id, a DOI or a link fills in the record; clip web pages with the [browser extension](docs/LIBRARY.md#browser-clipper-extension) or import from Zotero. — [Adding items](docs/LIBRARY.md#adding-items)
- **Read and ask.** Highlight and annotate in the reader; select a passage, let AI explain it, keep the answer. — [Reading](docs/LIBRARY.md#reading)
- **Compare in one table.** Each column is a question asked of every paper, answered from the full text with its quote. — [The comparison table](docs/LIBRARY.md#the-librarys-ontology-and-the-comparison-table)
- **Cite as you write.** Type `\cite{` on the page and your library answers; preprints are replaced by their published versions. — [Citing](docs/LIBRARY.md#citing-a-projects-bibliography)

<a id="experiments"></a>
## Every number points back to its run

[![Experiments: log runs from code, link claims to results, mismatches are flagged](docs/images/demo/evidence.en.gif)](https://miraleaf.lunemira.com/#evidence)

- **Log runs from code.** A few lines of Python record a run with its metrics, commit and dataset version. — [Logging runs from code](docs/ONTOLOGY.md#logging-runs-from-code)
- **Link claims to results.** A sentence links to its table, run and commit, so anyone can trace it back. — [The ontology](docs/ONTOLOGY.md)
- **Mismatches are flagged.** A number that no longer matches the logged metric, or a claim without evidence, is flagged. — [Checks](docs/ONTOLOGY.md#checks), [local project analysis](docs/INSIGHTS.md#analysing-a-local-project)

```python
from miraleaf_logger import log_run   # sdk/miraleaf_logger.py, standard library only

log_run("mpr-enc6-r075", metrics={"acc_5shot": 0.759}, config={"mask_ratio": 0.75},
        datasets=[("miniImageNet", "v2-2024")])   # records git HEAD and the remote too
```

<a id="verify"></a>
## Every reference and every number holds up

[![Verify: audit the references, citations against sources, numbers confirmed by you, AI use on the record](docs/images/demo/verify.en.gif)](https://miraleaf.lunemira.com/#verify)

- **Audit the references.** Every `.bib` entry, whoever wrote it, is looked up where its paper is recorded (Crossref, arXiv, DBLP, OpenReview); a wrong year or author is replaced from the record, an identifier that belongs to another paper is an error, and what cannot be found is flagged for you to confirm. — [The audit](docs/LIBRARY.md#the-audit-every-entry-held-to-its-record)
- **Citations against sources.** Your agent reads the cited paper and files the passage the sentence rests on, checked against the pages it read; a citation that does not hold becomes a comment for the authors. — [Citations checked](docs/LIBRARY.md#citations-checked-against-their-sources)
- **Numbers, confirmed by you.** An experiment loop's whole log (`results.tsv`, CSV, JSON Lines) goes in with one command; the agent checks every number of a claim against its runs, and only a person confirms it. Figures and tables your code made are offered as files you accept. — [Claims checked and confirmed](docs/ONTOLOGY.md#claims-checked-and-confirmed)
- **AI use on the record.** Every edit, comment and check an agent makes is filed under that agent (tool, version, model) with what you accepted; the AI-use statement venues and journals ask for is drafted from it. — [The record of AI use](docs/SDK.md#the-record-of-ai-use)

```bash
node miraleaf.mjs log-runs results.tsv         # in a checkout: miraleaf log-run --from results.tsv
node miraleaf.mjs audit                        # every .bib entry against its record
node miraleaf.mjs ai-use --style venue         # the AI-use statement, drafted from the record
```

<a id="submission"></a>
## From submission checks to the response letter

[![Submission: checks against the journal, answers to reviewers, marked manuscript, Word export](docs/images/demo/submit.en.gif)](https://miraleaf.lunemira.com/#submit)

- **Check against the journal.** Words, figures and references against the journal's limits; click an issue to jump to it. — [Submission checks](docs/SUBMISSION.md)
- **Answer reviewers point by point.** Paste the decision letter and it is split into points; answer each, link the change, or let the agent draft. — [Revision rounds](docs/REVISION.md)
- **Marked manuscript and letter.** The desktop app builds a manuscript with every change marked; the response letter exports in one click. — [The marked-up manuscript](docs/REVISION.md#the-marked-up-manuscript)
- **Export to Word.** A `.docx` made in the browser, with formulas, tables and references still editable. — [Export](docs/EXPORT.md)

<a id="local-and-open"></a>
## Built on your computer, kept in your hands

[![Local and open: compile on your machine, share the PDF, host it yourself](docs/images/demo/local.en.gif)](https://miraleaf.lunemira.com/#local)

- **Compile on your machine.** The [desktop app](docs/DESKTOP.md) ([download](https://github.com/miraleaf/miraleaf/releases/latest) for macOS and Windows) builds with the TeX on your computer, or installs TinyTeX, and fetches missing packages. No shared queue; the server runs no TeX.
- **Share the PDF.** The compiled PDF is uploaded for project members, so browser-only co-authors can preview and download it. — [Sharing the PDF](docs/DESKTOP.md#sharing-the-pdf)
- **Host it yourself.** AGPL-3.0, every feature and no limits. Run it with Docker on your own server; your papers and data stay with you. — [Self-hosting](docs/SELF_HOSTING.md)

## Quick start

```bash
git clone https://github.com/miraleaf/miraleaf.git && cd miraleaf
cp .env.example .env            # set MIRALEAF_PUBLIC_URL and DEEPSEEK_API_KEY
docker compose up -d --build
open http://localhost:3000      # the first account you create becomes admin
```

Papers are compiled on each author's computer: install the [desktop app](https://github.com/miraleaf/miraleaf/releases/latest) and give it your server's address. Everything else works in the browser alone.

TLS, a reverse proxy, a one-command deploy to an existing server and bare-metal installs are in [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md). From source (Node.js ≥ 22.13; ≥ 24.9 for the DeepSeek Harness agent):

```bash
npm install
npm run dev        # API + Vite dev server with hot reload
npm test           # API, collaboration, compile, agent (mock model), CLI
npm run build && npm start
```

## Use it from Claude Code or Codex

```bash
claude mcp add --transport http miraleaf https://your-miraleaf/api/sdk/projects/<project-id>/mcp --header "Authorization: Bearer ml_…"
```

The project's *Connect an agent* dialog writes this line for you. The agent reads the paper, comments and proposes edits you accept on the page, and gets each change back as a git diff. There is also a one-file JavaScript client and command line (`sdk/miraleaf.mjs`). — [docs/SDK.md](docs/SDK.md), [help page](https://miraleaf.lunemira.com/help/agents)

<a id="documentation"></a>
## Documentation

| | |
|---|---|
| [Visual view](docs/VISUAL.md) | editing on the laid-out page, layout measured against TeX, long documents and Chinese |
| [Agent](docs/AGENT.md) · [SDK](docs/SDK.md) | the built-in agent and its backends; outside agents over MCP, tokens, agent plugins |
| [Reviewer](docs/REVIEWER.md) | simulated peer review for conferences and journals, venues and reviewers of your own |
| [Library](docs/LIBRARY.md) | saving, reading, comparing and citing papers; the browser clipper; Zotero import |
| [Ontology](docs/ONTOLOGY.md) · [Insights](docs/INSIGHTS.md) | claims ⇄ results ⇄ runs ⇄ commits; review insights and local project analysis |
| [Submission](docs/SUBMISSION.md) · [Revision](docs/REVISION.md) · [Export](docs/EXPORT.md) | journal checks, reviewer responses and marked manuscripts, Word and zip export |
| [Templates](docs/TEMPLATES.md) | the gallery: papers, theses, CVs, statements, letters, and their readers |
| [Desktop app](docs/DESKTOP.md) | local LaTeX, SyncTeX, TinyTeX, library PDFs on your computer |
| [Self-hosting](docs/SELF_HOSTING.md) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md) | running your own instance; how it is built; what comes next |

## Hosted service

[miraleaf.lunemira.com](https://miraleaf.lunemira.com) runs Miraleaf as a service, run by the author, for people who would rather not keep a server, set up an outside agent or install the desktop app. A self-hosted instance has every feature this repository has, with no limits.

## License

Miraleaf is free software under the [GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`): you may run it — on your own server too — study it, change it and share it. If you let others use a modified Miraleaf over a network, you must offer them its source under the same licence (`MIRALEAF_SOURCE_URL` sets the link the app shows). The sample paper and the templates are [CC0](templates/LICENSE): what you write with them is yours. The client files in `sdk/` (the one-file JavaScript client and the Python run logger) are under the [MIT licence](sdk/LICENSE), so they can stand beside your own code whatever its licence.

Copyright © 2026 Yanjian Zhang and Miraleaf contributors.

**Commercial licence.** To build Miraleaf into a product or service without the AGPL's obligations (for example, keeping your changes closed), a commercial licence is available from the copyright holder: support@lunemira.com.

**Name and logo.** "Miraleaf" and the leaf mark identify this project and its hosted service; the AGPL grants no rights to them. A version you change and distribute, or run for others, should carry its own name and logo.

**Third-party software.** Miraleaf is an independent implementation written from scratch; it contains no code from other LaTeX editors and is not affiliated with any of them. It is built on libraries under permissive licences (MIT, BSD, ISC, Apache-2.0) and fonts under the SIL Open Font License, listed with their notices in [THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md). The DeepSeek Harness SDK is an optional dependency under its own licences, some of its parts under the MPL-2.0 or LGPL (an office kit, an image library); `npm ci --omit=optional` installs without it, and the built-in agent then talks to the model directly. Other product names belong to their owners.

Contributions are welcome under [CONTRIBUTING.md](.github/CONTRIBUTING.md), which includes a short contributor licence agreement.
