<p align="center"><img src="../web/public/favicon.svg" width="64" alt="Miraleaf"></p>

<h1 align="center">Miraleaf</h1>

<p align="center">
<a href="https://github.com/miraleaf/miraleaf/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/miraleaf/miraleaf/actions/workflows/ci.yml/badge.svg?branch=main"></a>
<a href="https://github.com/miraleaf/miraleaf/releases"><img alt="Community release" src="https://img.shields.io/github/v/release/miraleaf/miraleaf?filter=v%2A"></a>
<a href="https://github.com/miraleaf/miraleaf/blob/main/LICENSE"><img alt="AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-3B3FA6"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/miraleaf/miraleaf"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/miraleaf/miraleaf/badge"></a>
<br>
<a href="https://deepwiki.com/miraleaf/miraleaf"><img alt="Ask DeepWiki" src="https://img.shields.io/badge/Ask-DeepWiki-3B3FA6"></a>
<a href="https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.miraleaf%2Fmiraleaf"><img alt="Official MCP Registry" src="https://img.shields.io/badge/MCP-Registry-3b3fa6?logo=modelcontextprotocol"></a>
<a href="https://glama.ai/mcp/connectors/io.github.miraleaf/miraleaf"><img alt="Glama Connector" src="https://img.shields.io/badge/Glama-Connector-3B3FA6"></a>
<a href="https://mcptry.com/servers/io.github.miraleaf/miraleaf"><img alt="mcptry" src="https://mcptry.com/badge/io.github.miraleaf/miraleaf"></a>
</p>

<p align="center"><b>在排版好的页面上，一起把论文写完。</b></p>

<p align="center">Miraleaf 是可自托管的开源 LaTeX 编辑器。和合作者直接在页面上实时修改正文、公式和表格，保留标准 LaTeX 源码。</p>

<p align="center">
<a href="https://miraleaf.lunemira.com/?lang=zh&amp;ref=github-home-zh"><b>官网</b></a> ·
<a href="https://discord.gg/v3PNeea8Uh"><b>Discord 社区</b></a> ·
<a href="#快速开始"><b>用 Docker 部署</b></a> ·
<a href="https://miraleaf.lunemira.com/download/">桌面端与插件</a> ·
<a href="#引用与分享">引用与分享</a> ·
<a href="#参与贡献">参与贡献</a> ·
<a href="../README.md">English</a>
</p>

[![写作：实时协作、公式和表格就地改、建议模式](images/demo/write.zh.gif)](https://miraleaf.lunemira.com/?lang=zh&ref=github-write-zh#write)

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

## 逐条审阅 AI 的修改

通过 MCP [接入 Claude Code 或 Codex](SDK.md#connecting-an-agent)，让它精简一段文字。在论文页面上对照原文，逐条决定是否采纳。

[MCP 接入指南](https://miraleaf.lunemira.com/help/agents) · [Gemini CLI](SDK.md#gemini-cli)

[![AI 协作：选中交给 Agent、评论交给 AI、接入你自己的 Agent、投稿前先审一轮](images/demo/ai.zh.gif)](https://miraleaf.lunemira.com/?lang=zh&ref=github-ai-zh#ai)

## 从阅读到引用

在 PDF 里高亮原文、记下笔记，回到编辑器就能[插入引用](LIBRARY.md#citing-a-projects-bibliography)。文献信息会写入项目的 BibTeX 文件。

[![文献：一贴就收藏、边读边问、一张表横向比较、边写边引用](images/demo/library.zh.gif)](https://miraleaf.lunemira.com/?lang=zh&ref=github-library-zh#library)

<details>
<summary>更多演示 · 实验追溯、引用核查、投稿与本地编译</summary>

[![实验：训练代码里记一笔、声明连到结果、数字对不上会提醒](images/demo/evidence.zh.gif)](https://miraleaf.lunemira.com/?lang=zh&ref=github-evidence-zh#evidence)

[![核查：核对参考文献、引用对照原文、数字由你确认、AI 使用留痕](images/demo/verify.zh.gif)](https://miraleaf.lunemira.com/?lang=zh&ref=github-verify-zh#verify)

[![投稿：按期刊要求检查、逐条回复审稿意见、标记稿和回复信、导出 Word](images/demo/submit.zh.gif)](https://miraleaf.lunemira.com/?lang=zh&ref=github-submit-zh#submit)

[![本地与开源：在本机编译、PDF 共享给成员、自己部署](images/demo/local.zh.gif)](https://miraleaf.lunemira.com/?lang=zh&ref=github-local-zh#local)

</details>

## 参与贡献

欢迎[反馈排版问题](https://github.com/miraleaf/miraleaf/issues/new?template=bug.yml)、[制作模板](TEMPLATES.md)或[扩展 Agent](SDK.md#agent-plugins)。请用虚构示例复现问题，保护未发表的研究。

[贡献指南与 CLA](../.github/CONTRIBUTING.md) · [路线图](ROADMAP.md) · [架构](ARCHITECTURE.md)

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
