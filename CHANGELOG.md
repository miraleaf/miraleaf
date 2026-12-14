# Miraleaf release notes

## Community edition v0.1.0 · 2026-12-14

### Try it

[Edit a sample paper](https://miraleaf.lunemira.com/demo?lang=en&ref=github-changelog) without an account. Change **8.4** to **9.1** in the table, check the highlighted source line and download `planes.tex`. Reload to reset the sample.

### In a project

- **Write together.** [Import a LaTeX zip](docs/EXPORT.md#bringing-a-project-in-zip), invite a co-author and edit the same page in real time. Review suggestions one change at a time.
- **Bring your own agent.** [Connect an MCP client](docs/SDK.md#connecting-an-agent), ask for an edit and review the proposal on the page. [Export the AI use record](docs/SDK.md#the-process-record-and-the-pages-made-from-it) to document your decisions.
- **Check the paper.** [Cite from your library](docs/LIBRARY.md#citing-a-projects-bibliography), [trace claims to recorded runs](docs/ONTOLOGY.md#claims-checked-and-confirmed) and [check submission requirements](docs/SUBMISSION.md).

### Install or upgrade

[Start with Docker Compose](README.md#quick-start). Editing and collaboration need no AI key. For an existing instance, [back up the database and project data before upgrading](docs/SELF_HOSTING.md#backups-and-upgrades). Database migrations can prevent older builds from reading upgraded data.

### Companion apps

The desktop app and browser extension have their own versions. The [download page](https://miraleaf.lunemira.com/download/) lists the available builds.

| Component | Use it for | Where to start |
| --- | --- | --- |
| Desktop · macOS and Windows | Compile full papers locally and share the PDF with co-authors | [Desktop setup](docs/DESKTOP.md#download) · [0.1.4 release](https://github.com/miraleaf/miraleaf/releases/tag/desktop-v0.1.4) |
| Miraleaf Clipper | Save pages and selected passages to a collection | [Browser setup](docs/LIBRARY.md#browser-clipper-extension) |
| iPhone and iPad | Edit a project on the go | [Build from source with Xcode](docs/IOS.md) |
