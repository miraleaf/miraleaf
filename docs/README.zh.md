<p align="center"><img src="../web/public/favicon.svg" width="64" alt="Miraleaf"></p>

<h1 align="center">Miraleaf</h1>

<p align="center">
<a href="https://github.com/miraleaf/miraleaf/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/miraleaf/miraleaf/actions/workflows/ci.yml/badge.svg?branch=main"></a>
<a href="https://github.com/miraleaf/miraleaf/releases"><img alt="Community release" src="https://img.shields.io/github/v/release/miraleaf/miraleaf?filter=v%2A"></a>
<a href="https://github.com/miraleaf/miraleaf/blob/main/LICENSE"><img alt="AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-3B3FA6"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/miraleaf/miraleaf"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/miraleaf/miraleaf/badge"></a>
</p>

<p align="center"><b>订阅新论文，从阅读到 LaTeX 协同写作。</b></p>

<p align="center">Miraleaf 是一个开源、可自托管的 AI 原生文献订阅、管理与 LaTeX 协同写作平台。创建主题订阅，追踪新论文，在文献库中阅读和管理文献，与合作者撰写 LaTeX 论文时直接插入引用。你也可以通过 MCP 让自己的 AI 智能体完成订阅、文献管理和协同写作流程。</p>

<p align="center">
<a href="https://miraleaf.org/?lang=zh&amp;ref=github-home-zh"><b>官网</b></a> ·
<a href="https://discord.gg/v3PNeea8Uh"><b>Discord 社区</b></a> ·
<a href="SDK.md#research-subscriptions-and-delivery"><b>通过 MCP 完成研究流程</b></a> ·
<a href="#快速开始"><b>用 Docker 部署</b></a> ·
<a href="https://miraleaf.org/download/">桌面端与插件</a> ·
<a href="#引用与分享">引用与分享</a> ·
<a href="#参与贡献">参与贡献</a> ·
<a href="../README.md">English</a>
</p>

## 从订阅新论文到写作引用

1. **订阅**研究主题，选择论文来源和推送频率，持续追踪新论文。
2. **阅读和管理**简报里的论文。查看摘要，打开可用的原文，将有用的论文存入[文献库](LIBRARY.md)，添加标签和笔记。
3. **写作和引用**。撰写 LaTeX 论文时，直接[从文献库插入引用](LIBRARY.md#citing-a-projects-bibliography)，文献信息会写入项目的 BibTeX 文件。

[![Miraleaf 演示：创建主题订阅、阅读和收藏论文、在 LaTeX 草稿中引用](images/demo/research-flow.zh.gif)](https://miraleaf.org/?lang=zh&ref=github-research-flow-zh#research-flow)

*界面演示动画，使用虚构示例。*

## 快速开始

用 Docker Compose 在本机启动。自托管版不限制人数和用量，写作与协作无需 AI 密钥。

```bash
git clone https://github.com/miraleaf/miraleaf.git
cd miraleaf
cp .env.example .env
docker compose up -d --build
```

打开[本地示例](http://localhost:3000/demo?lang=zh)，或[注册首个账号](http://localhost:3000/signup)成为管理员。整篇论文由[桌面端](DESKTOP.md)在本机编译。

[自托管指南](SELF_HOSTING.md) · [发布说明](../CHANGELOG.md)

## 在页面上一起写

直接修改正文、公式和表格单元格，实时看见合作者的光标。改动保存为标准 LaTeX 源码。

[![写作：实时协作、公式和表格就地改、建议模式](images/demo/write.zh.gif)](https://miraleaf.org/?lang=zh&ref=github-write-zh#write)

## 通过 MCP 使用 Miraleaf

[接入 Claude Code、Codex 或其他 MCP 客户端](SDK.md#connecting-an-agent)。让智能体创建或调整订阅、读取最新简报、收藏并整理文献，以及提出 LaTeX 修改和引用建议。有编辑权限的成员可以直接在论文页面上逐条审阅和采纳。

从 Zotero、EndNote、Mendeley 等工具迁移文献时，可以让智能体通过 MCP 导入导出文件或读取已配置的本机 Zotero 和 WebDAV 来源。[文献导入配置](SDK.md#importing-from-reference-managers)

[完整 MCP 工作流](SDK.md#research-subscriptions-and-delivery) · [MCP 接入指南](https://miraleaf.org/help/agents?lang=zh) · [Gemini CLI](SDK.md#gemini-cli)

[![AI 协作：选中交给 Agent、评论交给 AI、接入你自己的 Agent、投稿前先审一轮](images/demo/ai.zh.gif)](https://miraleaf.org/?lang=zh&ref=github-ai-zh#ai)

<details>
<summary>更多演示 · 文献管理、实验追溯、引用核查、投稿与本地编译</summary>

[文献库演示 · 整理订阅论文、回到原文证据、用 Agent 比较、加入项目参考文献](https://miraleaf.org/?lang=zh&ref=github-library-zh#library)

[![实验：训练代码里记一笔、声明连到结果、数字对不上会提醒](images/demo/evidence.zh.gif)](https://miraleaf.org/?lang=zh&ref=github-evidence-zh#evidence)

[![核查：核对参考文献、引用对照原文、数字由你确认、AI 使用留痕](images/demo/verify.zh.gif)](https://miraleaf.org/?lang=zh&ref=github-verify-zh#verify)

[![投稿：按期刊要求检查、逐条回复审稿意见、标记稿和回复信、导出 Word](images/demo/submit.zh.gif)](https://miraleaf.org/?lang=zh&ref=github-submit-zh#submit)

[![本地与开源：在本机编译、PDF 共享给成员、自己部署](images/demo/local.zh.gif)](https://miraleaf.org/?lang=zh&ref=github-local-zh#local)

</details>

## 参与贡献

欢迎[反馈排版问题](https://github.com/miraleaf/miraleaf/issues/new?template=bug.yml)、[制作模板](TEMPLATES.md)或[扩展 Agent](SDK.md#agent-plugins)。请用虚构示例复现问题，保护未发表的研究。

[贡献指南与 CLA](../.github/CONTRIBUTING.md) · [路线图](ROADMAP.md) · [架构](ARCHITECTURE.md)

<details>
<summary>MCP 目录与文档入口</summary>

[DeepWiki](https://deepwiki.com/miraleaf/miraleaf) · [官方 MCP 注册表](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.miraleaf%2Fmiraleaf) · [Glama](https://glama.ai/mcp/connectors/io.github.miraleaf/miraleaf) · [mcptry](https://mcptry.com/servers/io.github.miraleaf/miraleaf)

</details>

## 引用与分享

在 [GitHub 仓库首页](https://github.com/miraleaf/miraleaf)点击 **Cite this repository**，即可复制 BibTeX 或 APA 格式的[软件引用信息](../CITATION.cff)。

用 Miraleaf 写了论文？可以把这枚徽章添加到论文仓库的 README 中。

[![Written with Miraleaf](https://img.shields.io/badge/Written_with-Miraleaf-3B3FA6)](https://github.com/miraleaf/miraleaf)

```markdown
[![Written with Miraleaf](https://img.shields.io/badge/Written_with-Miraleaf-3B3FA6)](https://github.com/miraleaf/miraleaf)
```

## 许可证

[AGPL-3.0-only](../LICENSE) · [SDK 客户端 MIT](../sdk/LICENSE) · [示例与模板 CC0](../templates/LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)

商业授权请联系 [support@lunemira.com](mailto:support@lunemira.com)。项目名称与标识不在开源许可范围内。

Copyright © 2026 Miraleaf contributors.
