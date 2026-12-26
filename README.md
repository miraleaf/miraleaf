<p align="center"><img src="web/public/favicon.svg" width="64" alt="Miraleaf"></p>

<h1 align="center">Miraleaf</h1>

<p align="center">
<a href="https://github.com/miraleaf/miraleaf/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/miraleaf/miraleaf/actions/workflows/ci.yml/badge.svg?branch=main"></a>
<a href="https://github.com/miraleaf/miraleaf/releases"><img alt="Community release" src="https://img.shields.io/github/v/release/miraleaf/miraleaf?filter=v%2A"></a>
<a href="https://github.com/miraleaf/miraleaf/blob/main/LICENSE"><img alt="AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-3B3FA6"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/miraleaf/miraleaf"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/miraleaf/miraleaf/badge"></a>
</p>

<p align="center"><b>Follow new papers. Cite them as you write.</b></p>

<p align="center">Miraleaf is an open-source, self-hostable, AI-native platform for paper subscriptions, reference management, and collaborative LaTeX writing. Create topic subscriptions to follow new papers, read and organize them in your library, and insert citations directly as you write together in LaTeX. Connect your own AI agent over MCP to work across subscriptions, your library, and LaTeX projects.</p>

<p align="center">
<a href="https://miraleaf.org/?lang=en&amp;ref=github-home"><b>Website</b></a> ·
<a href="https://discord.gg/v3PNeea8Uh"><b>Discord</b></a> ·
<a href="docs/SDK.md#research-subscriptions-and-delivery"><b>Research through MCP</b></a> ·
<a href="#quick-start"><b>Self-host with Docker</b></a> ·
<a href="https://miraleaf.org/download/">Desktop &amp; Clipper</a> ·
<a href="#cite-and-share">Cite &amp; share</a> ·
<a href="#contribute">Contribute</a> ·
<a href="docs/README.zh.md">中文</a>
</p>

## From new papers to citations

1. **Subscribe** to a research topic, choose your sources, and set a delivery schedule for new papers.
2. **Read and organize** papers from your briefs. Read the abstract or open the full text when available, then save, tag, and annotate papers in [your library](docs/LIBRARY.md).
3. **Write and cite** in LaTeX. [Insert a citation from the library](docs/LIBRARY.md#citing-a-projects-bibliography) as you write. Miraleaf adds the reference to your project’s BibTeX file.

[![Miraleaf demo: set up a topic subscription, read and save a paper, then cite it in a LaTeX draft](docs/images/demo/research-flow.en.gif)](https://miraleaf.org/?lang=en&ref=github-research-flow#research-flow)

*Scripted UI demo with invented examples.*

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

## Write together on the page

Edit text, equations and table cells in place, with your co-authors' cursors visible as they write. Changes are saved as standard LaTeX source.

[![Writing: live collaboration, formulas and tables edited in place, suggesting mode](docs/images/demo/write.en.gif)](https://miraleaf.org/?lang=en&ref=github-write#write)

## Work across Miraleaf through MCP

[Connect Claude Code, Codex, or another MCP client](docs/SDK.md#connecting-an-agent). Ask it to set up or update subscriptions, read new issues, save and organize references, then propose LaTeX edits and citations. Project editors can review each proposed change on the paper and choose which ones to accept.

[End-to-end MCP workflow](docs/SDK.md#research-subscriptions-and-delivery) · [MCP setup guide](https://miraleaf.org/help/agents) · [Gemini CLI](docs/SDK.md#gemini-cli)

[![AI: select and ask, let AI handle a comment, bring your own agent, a review before you submit](docs/images/demo/ai.en.gif)](https://miraleaf.org/?lang=en&ref=github-ai#ai)

<details>
<summary>More demos · Library, experiments, verification, submission and local compilation</summary>

[Library demo · Organize saved papers, trace PDF evidence, compare papers with an agent, and add project references](https://miraleaf.org/?lang=en&ref=github-library#library)

[![Experiments: log runs from code, link claims to results, mismatches are flagged](docs/images/demo/evidence.en.gif)](https://miraleaf.org/?lang=en&ref=github-evidence#evidence)

[![Verify: audit the references, citations against sources, numbers confirmed by you, AI use on the record](docs/images/demo/verify.en.gif)](https://miraleaf.org/?lang=en&ref=github-verify#verify)

[![Submission: checks against the journal, answers to reviewers, marked manuscript, Word export](docs/images/demo/submit.en.gif)](https://miraleaf.org/?lang=en&ref=github-submit#submit)

[![Local and open: compile on your machine, share the PDF, host it yourself](docs/images/demo/local.en.gif)](https://miraleaf.org/?lang=en&ref=github-local#local)

</details>

## Contribute

[Report a layout issue](https://github.com/miraleaf/miraleaf/issues/new?template=bug.yml), [build a template](docs/TEMPLATES.md) or [extend an agent](docs/SDK.md#agent-plugins). Please use invented examples to keep unpublished research private.

[Contributing and CLA](.github/CONTRIBUTING.md) · [Roadmap](docs/ROADMAP.md) · [Architecture](docs/ARCHITECTURE.md)

<details>
<summary>MCP directories and documentation</summary>

[DeepWiki](https://deepwiki.com/miraleaf/miraleaf) · [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.miraleaf%2Fmiraleaf) · [Glama](https://glama.ai/mcp/connectors/io.github.miraleaf/miraleaf) · [mcptry](https://mcptry.com/servers/io.github.miraleaf/miraleaf)

</details>

## Cite and share

On [GitHub](https://github.com/miraleaf/miraleaf), select **Cite this repository** to copy the [software citation](CITATION.cff) in BibTeX or APA format.

Wrote your paper in Miraleaf? You can add this badge to your paper’s README.

[![Written with Miraleaf](https://img.shields.io/badge/Written_with-Miraleaf-3B3FA6)](https://github.com/miraleaf/miraleaf)

```markdown
[![Written with Miraleaf](https://img.shields.io/badge/Written_with-Miraleaf-3B3FA6)](https://github.com/miraleaf/miraleaf)
```

## License

[AGPL-3.0-only](LICENSE) · [SDK clients under MIT](sdk/LICENSE) · [Sample and templates under CC0](templates/LICENSE) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md)

For commercial licensing, contact [support@lunemira.com](mailto:support@lunemira.com). The licence excludes the Miraleaf name and logo.

Copyright © 2026 Miraleaf contributors.
