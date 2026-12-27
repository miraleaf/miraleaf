# Miraleaf release notes

## Community edition v0.3.0 · 2026-12-27

- Link a public or private GitHub repository to a paper project. Grant read access separately to selected agent connections. Revoke access in Miraleaf at any time.
- Share invitations and subscription previews in the intended language. Collaboration avatars now stay visible beside the language switch.
- Update Hono, a dependency of the MCP SDK, from 4.13.18 to 4.13.28 to address [GHSA-fchq-xxfc-3c5m](https://github.com/advisories/GHSA-fchq-xxfc-3c5m).

Back up the [server data](docs/SELF_HOSTING.md#backups-and-upgrades) before upgrading. If you enable [GitHub repositories](docs/SELF_HOSTING.md#github-repositories-for-paper-projects), preserve the encryption key alongside the data in a protected backup.

## Desktop v0.1.8 · 2026-12-27

- The desktop bundle includes the updated shared links. Update the server to v0.3.0 for GitHub repository access and the latest collaboration interface.
- Installers and signed update manifests are available for macOS, Windows and Linux on x64 and Arm64.

## Desktop v0.1.5 · 2026-12-16

- Local figure previews now work in papers that load `fontspec` or `unicode-math`. The preview renderer omits incompatible font setup while keeping TikZ and drawing commands. Full-paper compilation still uses the original document and engine.
- The desktop app refreshes cached figure previews after the update. Existing server and TeX settings stay in place.

## Community edition v0.2.0 · 2026-12-16

### From a research question to a citation

- **Set up a private research feed.** Describe your interests in one sentence, refine the schedule in conversation, then confirm. Check source update times, your time zone and estimated model usage before the first scan.
- **Read the shortlist.** Compare recommendations with their sources and available figures. The first scan screens up to 60 papers. Later scans skip previously screened versions, including rejected papers, unless a substantive change warrants another look.
- **Build a shared reading list.** Star privately or save selected papers to a collection. Preview folders and filenames before importing a batch. Return to the collection from a writing project to cite a paper with co-authors.

[Research feed setup guide (中文)](docs/SUBSCRIPTIONS.zh.md) · [Library and citations](docs/LIBRARY.md)

### Upgrading

[Back up your data](docs/SELF_HOSTING.md#backups-and-upgrades) before rebuilding the web application and server. The database adds tables for private feeds, scan history and figures. Model-assisted planning and screening use the server's configured AI provider. The desktop app and browser extension keep their own versions.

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
