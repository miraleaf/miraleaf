# Miraleaf release notes

## Community edition v0.7.0 · 2026-12-30

- Search recent arXiv metadata in a local index and retry temporary source failures when fetching subscriptions.
- Set up assistants from the project sidebar and see which project an agent can access before granting permission.
- Improve connection recovery and keep editing sessions responsive when a notification channel drops.

## Desktop v0.1.12 · 2026-12-30

Use with Miraleaf Server 0.7.0 for the updated Agent sidebar.

- Choose and reorder assistants, including Codex, Claude Code, Gemini CLI, Qwen Code and Kimi Code.
- Configure supported model providers on this computer and stream replies in the project.
- Send selected passages to the current assistant and review project and folder access before sharing.

### 中文

请配合 Miraleaf Server 0.7.0 使用新版助手侧栏。

- 在项目内添加、切换和排列 Codex、Claude Code、Gemini CLI、Qwen Code 和 Kimi Code 等助手。
- 在本机配置支持的模型服务，在项目内查看逐步生成的回复。
- 将选中文段交给当前助手，并在共享前核对项目和文件夹权限。

## Community edition v0.6.0 · 2026-12-29

- Link a collection, folder or selected subscriptions to a project. Check citations in place and open the source in the project reader.
- In the Chinese interface, translate a paper page by page. Translation sends selected text segments to the configured model and keeps the PDF on your device.
- Review related edits together, undo eligible acceptances and verify edits with a local build. Follow changes since your last visit to a project.
- Show when a document or a notification connection has been lost. Compatible JSON handlers can now be updated independently while the same process keeps the document and event connections open.

## Desktop v0.1.11 · 2026-12-29

Use with Miraleaf Server 0.6.0 or the corresponding hosted update for the new review, comparison and project library controls.

- Keep the last PDF visible if a local build fails and produces no new preview.
- Compare the two most recent available previews at the same reading position.
- Open a paper from a project in its own window with the project context intact.

### 中文

请配合 Miraleaf Server 0.6.0 或对应的官网更新使用新版审阅、PDF 对比和项目文献库功能。

- 本地编译失败且没有生成新预览时，保留上次的 PDF。
- 在相同阅读位置对比最近两份可用的 PDF 预览。
- 从项目打开独立阅读窗口时，保留论文所属的项目。

## Community edition v0.5.0 · 2026-12-28

- Connect Codex from the account or project setup dialog. Review the scope of a connection and inspect token details before sharing a command.
- Set read-only access or restrict the tools available to agents on a self-hosted server. OAuth clients must use a matching redirect address.
- Keep the paper selection controls available when the library switches to a narrow window. Check deployment readiness before passing new connections to a replacement server.

## Desktop v0.1.10 · 2026-12-28

For the updated connection dialogs and library controls, use this desktop release with Miraleaf Server 0.5.0 or the updated hosted service.

- Check which account or project an agent can access before connecting it.
- Find the Codex setup and sign-in steps together.
- Adjust the selected papers in a narrow library window after reloading.

### 中文

请配合新版官网或 0.5.0 及以上的自托管服务使用，连接设置和文献库界面由服务端提供。

- 连接智能体前，可以核对授权范围是整个账号还是指定项目。
- 在同一个窗口查看 Codex 配置命令和登录步骤。
- 文献库刷新后切换到窄窗口，仍可调整提问时选中的论文。

## Community edition v0.4.0 · 2026-12-28

- Inspect individual changes and preview or restore saved versions from project history. Earlier text versions share storage through reverse deltas.
- Keep signed-in sessions active during foreground use. Reconnect collaborative documents after interruptions and choose the right file when opening a project.
- Show account and project MCP clients the guides available to their connection.

**Before upgrading, [back up the data directory](docs/SELF_HOSTING.md#backups-and-upgrades).** This release converts saved versions in place. To return to an earlier server, restore the matching pre-upgrade backup.

## Desktop v0.1.9 · 2026-12-28

Update if you use Miraleaf regularly or start the app before your network is ready. For session renewal and project history, update self-hosted servers to v0.4.0 as well.

- The app retries startup when the server is briefly unavailable. Active sessions can renew without signing in again.
- Review release notes before restarting and return to your project after the update.

### 中文

如果你经常使用 Miraleaf，或开机时网络尚未就绪，建议升级。自托管用户请同时将服务端更新至 v0.4.0，以使用登录续期和项目历史功能。

- 启动时若暂时无法连接服务器，应用会自动重试。日常使用时可自动续期登录状态。
- 重启前可查看更新说明，升级完成后可返回之前打开的项目。

### Downloads

Installers and signed update manifests are available for macOS, Windows and Linux on x64 and Arm64.

## Community edition v0.3.0 · 2026-12-27

- Link a public or private GitHub repository to a paper project. Grant read access separately to selected agent connections. Revoke access in Miraleaf at any time.
- Share invitations and subscription previews in the intended language. Collaboration avatars now stay visible beside the language switch.
- Update Hono, a dependency of the MCP SDK, from 4.13.18 to 4.13.28 to address [GHSA-fchq-xxfc-3c5m](https://github.com/advisories/GHSA-fchq-xxfc-3c5m).

Back up the [server data](docs/SELF_HOSTING.md#backups-and-upgrades) before upgrading. If you enable [GitHub repositories](docs/SELF_HOSTING.md#github-repositories-for-paper-projects), preserve the encryption key alongside the data in a protected backup.

## Desktop v0.1.8 · 2026-12-27

Update if shared links open in the wrong language. If you self-host, update your server to v0.3.0 as well.

- The desktop app includes the updated links for invitations and subscription previews. They open in the language selected when sharing.
- On server v0.3.0, collaborator avatars stay visible beside the language switch. You can also link GitHub repositories to projects.

### 中文

如果分享链接打开后语言不对，建议升级。自托管用户还需将服务器更新至 v0.3.0。

- 桌面端已更新分享链接，邀请页和订阅预览会按分享时选定的语言打开。
- 服务器升级后，语言切换按钮不再遮挡协作者头像。写作项目还可以关联 GitHub 仓库。

### Downloads

Installers and signed update manifests are available for macOS, Windows and Linux on x64 and Arm64.

## Desktop v0.1.5 · 2026-12-16

If figures fail to preview in papers that use custom fonts, this update is for you.

- Local figure previews now work in papers that load `fontspec` or `unicode-math`. The preview renderer omits incompatible font setup while keeping TikZ and drawing commands. Full-paper compilation still uses the original document and engine.
- The desktop app refreshes cached figure previews after the update. Existing server and TeX settings stay in place.

### 中文

如果使用自定义字体的论文无法预览插图，建议升级。

- 修复了加载 `fontspec` 或 `unicode-math` 后本地插图预览失败的问题。整篇论文仍使用原文档和原编译引擎。
- 升级后会刷新插图预览缓存，保留原有服务器和 TeX 设置。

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
