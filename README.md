<p align="center"><img src="web/public/favicon.svg" width="64" alt="Miraleaf"></p>

<h1 align="center">Miraleaf</h1>

<p align="center"><b>Write on the laid-out page. Together.</b></p>

<p align="center">Miraleaf is an open-source LaTeX editor you can host yourself. Write with co-authors in real time. Edit text, equations and tables directly on the page and keep standard LaTeX source.</p>

<p align="center">
<a href="https://miraleaf.lunemira.com/demo?lang=en&amp;ref=github-demo"><b>Try without signing up</b></a> ·
<a href="#quick-start"><b>Self-host with Docker</b></a> ·
<a href="https://miraleaf.lunemira.com/download/">Desktop &amp; Clipper</a> ·
<a href="#contribute">Contribute</a> ·
<a href="https://miraleaf.lunemira.com/?lang=en&amp;ref=github-home">Website</a> ·
<a href="docs/README.zh.md">中文</a>
</p>

[![Writing: live collaboration, formulas and tables edited in place, suggesting mode](docs/images/demo/write.en.gif)](https://miraleaf.lunemira.com/?lang=en&ref=github-write#write)

[Try the sample paper](https://miraleaf.lunemira.com/demo?lang=en&ref=github-demo). Change **8.4** to **9.1** in the table, watch the LaTeX source update and download your `.tex` file.

## Quick start

Self-host with Docker Compose without seat or usage limits. Writing and collaboration work without an AI key.

```bash
git clone https://github.com/miraleaf/miraleaf.git
cd miraleaf
cp .env.example .env
docker compose up -d --build
```

Open the [local demo](http://localhost:3000/demo) or [create the first account](http://localhost:3000/signup) to become the administrator. The [desktop app](docs/DESKTOP.md) compiles full papers on your computer.

[Self-hosting guide](docs/SELF_HOSTING.md) · [Release notes](CHANGELOG.md)

## Review AI edits on the page

[Connect Claude Code or Codex](docs/SDK.md#connecting-an-agent) over MCP. Ask for a shorter paragraph, compare the proposed edits with your draft and accept only the changes you want.

[![AI: select and ask, let AI handle a comment, bring your own agent, a review before you submit](docs/images/demo/ai.en.gif)](https://miraleaf.lunemira.com/?lang=en&ref=github-ai#ai)

## Cite as you write

Highlight a passage in a PDF, save a note and [cite the paper](docs/LIBRARY.md#citing-a-projects-bibliography) from the editor. The reference goes into your project’s BibTeX file.

[![Library: paste to save, read and ask, compare in one table, cite as you write](docs/images/demo/library.en.gif)](https://miraleaf.lunemira.com/?lang=en&ref=github-library#library)

<details>
<summary>More demos · Experiments, verification, submission and local compilation</summary>

[![Experiments: log runs from code, link claims to results, mismatches are flagged](docs/images/demo/evidence.en.gif)](https://miraleaf.lunemira.com/?lang=en&ref=github-evidence#evidence)

[![Verify: audit the references, citations against sources, numbers confirmed by you, AI use on the record](docs/images/demo/verify.en.gif)](https://miraleaf.lunemira.com/?lang=en&ref=github-verify#verify)

[![Submission: checks against the journal, answers to reviewers, marked manuscript, Word export](docs/images/demo/submit.en.gif)](https://miraleaf.lunemira.com/?lang=en&ref=github-submit#submit)

[![Local and open: compile on your machine, share the PDF, host it yourself](docs/images/demo/local.en.gif)](https://miraleaf.lunemira.com/?lang=en&ref=github-local#local)

</details>

## Contribute

[Report a layout issue](https://github.com/miraleaf/miraleaf/issues/new?template=bug.yml), [build a template](docs/TEMPLATES.md) or [extend an agent](docs/SDK.md#agent-plugins). Please use invented examples to keep unpublished research private.

[Contributing and CLA](.github/CONTRIBUTING.md) · [Roadmap](docs/ROADMAP.md) · [Architecture](docs/ARCHITECTURE.md)

## License

[AGPL-3.0-only](LICENSE) · [SDK clients under MIT](sdk/LICENSE) · [Sample and templates under CC0](templates/LICENSE) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md)

For commercial licensing, contact [support@lunemira.com](mailto:support@lunemira.com). The licence excludes the Miraleaf name and logo.

Copyright © 2026 Miraleaf contributors.
