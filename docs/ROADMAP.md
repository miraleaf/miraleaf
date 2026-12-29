# Roadmap

Miraleaf brings paper subscriptions, reference management, and collaborative LaTeX writing into one open-source, self-hostable, AI-native platform. Researchers can follow new papers, manage and cite what they read, and work with their own agents through MCP.

## Feature status

| Area | Status |
|---|---|
| Paper subscriptions | ✓ topic-based feeds, scheduled issues, reading and saving papers, and subscription management via MCP ([guide](SUBSCRIPTIONS.zh.md), [MCP workflow](SDK.md#research-subscriptions-and-delivery)) |
| Real-time collaborative editing, cursors | ✓ (Yjs) |
| pdfLaTeX / XeLaTeX / LuaLaTeX, latexmk | ✓ |
| PDF preview, SyncTeX both directions | ✓ |
| Error list with jump-to-line | ✓ |
| File tree, upload, zip import/export | ✓ |
| Sharing by link, roles | ✓ (owner / editor / viewer) |
| Comments | ✓ (anchored threads, agent can reply; shown, written and answered on the Visual page; `@agent` in a reply hands the thread to the agent, and accepting its proposal resolves the thread) |
| History & labelled versions | ✓ (snapshots + named versions; no per-keystroke timeline yet) |
| Autocomplete for refs/cites | ✓ |
| Project chat | — (the agent panel and comments cover most uses; planned) |
| Rich-text (visual) editing | ✓ PDF-like pages, in-place editing of prose, headings, captions, list items (tables/TikZ in Source) |
| Spell check | — browser spell check only; planned |
| Track changes | agent edits are proposals with per-hunk review, shown word by word on the Visual page and in the review panel; people suggest edits the same way (suggesting mode on the Visual page and in the source editor) |
| Templates gallery | ✓ by group on the project list: sample paper; application (personal statement, research proposal, academic CV); thesis (English, Chinese); contest (MCM/ICM, CUMCM); career (résumé, Europass sections, cover letter). Each names the panel that reads it: admissions, thesis examiners, contest judges, hiring (docs/TEMPLATES.md) |
| Password reset by email | ✓ One-time email code with SMTP, administrator reset from the command line |
| Word count, submission checks | ✓ Submit → Checks: words by part (CJK characters counted), limits and required statements by journal profile, figure files, undefined references (docs/SUBMISSION.md). Dark mode: planned |
| Revision after peer review | ✓ Submit → Revision: a decision letter split into reviewer points, each a thread; the agent proposes and drafts responses; the response letter (LaTeX, Markdown, text, Word) quotes what was accepted; the marked-up manuscript built by the desktop app with latexdiff, word by word for CJK (docs/REVISION.md) |
| Word export | ✓ Submit → Export: the paper as .docx made in the browser — Word equations, tables, figures, footnotes, citations and reference list (docs/EXPORT.md) |
| Journal review | ✓ the simulated review has journal forms by field (accept / minor / major / reject, a handling editor's decision letter) with methodology shipped per field (docs/REVIEWER.md) |
| Long documents, Chinese | ✓ Visual view: chapters and parts, footnotes at the page foot, biblatex citations, CJK typesetting, GB/T 7714 reference lists (docs/VISUAL.md) |
| Admin panel | basic (users, disable) |
| AI agent with project tools | ✓ DeepSeek Harness over MCP |
| Experiment / code / paper ontology | ✓ with PROV-O export and checks; an experiment loop's log (results.tsv, CSV, JSON Lines) in at once; claims checked by agents and confirmed by people (docs/ONTOLOGY.md) |
| Reference audit, citation support | ✓ every .bib entry held to its record (Crossref, arXiv, DBLP, OpenReview); cited works checked against the sentences citing them by an agent that reads them (docs/LIBRARY.md) |
| AI-use disclosure | ✓ a record of what each agent did and what was accepted; the statement drafted from it for venues, the Chinese guideline and Chinese journals (docs/SDK.md) |
| Outside agents | ✓ MCP, HTTP, command line; OAuth on the MCP endpoint; `connect` and `doctor` in the one-file client; agent plugins (docs/SDK.md) |
| Reference library, browser clipper | ✓ papers, blogs, X and 小红书 posts saved from Chrome / Safari; collections shared as metadata; PDFs only on the desktop (synced folder or WebDAV); reader with shared highlights and AI help; concept graph; projects share collections, folders and subscriptions and import references on demand (docs/LIBRARY.md) |

## Next

1. **Project chat** on the existing event bus, with an "ask the agent" mention.
2. **Suggesting mode, next steps**: a reviewer role (comment and suggest, not edit), editing on top of one's own open suggestion, suggestions shown as marks in the source editor.
3. **Visual view**: TeX-like float placement, footnotes split across pages and per-column in two-column text, more template presets.
4. **Git sync** of a project with a repository branch, and linking `commit` nodes to file permalinks automatically.
5. **Experiment trackers** (W&B, MLflow): their own MCP servers give an agent the runs, which it logs with `ontology_log_run` (the `results` playbook); a connector of Miraleaf's own only if that proves too loose.
6. **Sign-in providers** including GitHub or ORCID.
7. **Compile workers** behind a queue for the hosted service; per-project TeX Live images.
8. **Per-keystroke history** from Yjs snapshots.
