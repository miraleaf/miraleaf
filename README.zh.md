<p align="center"><img src="web/public/favicon.svg" width="64" alt="Miraleaf"></p>

<h1 align="center">Miraleaf</h1>

<p align="center"><b>开源、可自托管的 LaTeX 协同编辑器：内置 DeepSeek 研究 Agent，用本体图谱把论文、代码和实验连在一起。</b><br>
<a href="README.md">English</a> · <a href="docs/DESKTOP.md">桌面端</a> · <a href="docs/SELF_HOSTING.md">自托管</a> · <a href="docs/AGENT.md">Agent</a> · <a href="docs/ONTOLOGY.md">本体图谱</a> · <a href="docs/ARCHITECTURE.md">架构</a> · <a href="docs/ROADMAP.md">路线图</a></p>

![Miraleaf 工作台](docs/images/workspace.png)

Miraleaf 是一个 LaTeX 论文协同编辑器。你可以 `git clone` 后自己部署，也可以直接使用 **[lunemira.com](https://lunemira.com)** 的托管服务。在实时协同 LaTeX 之上，它多做了两件事：

1. **一个 Agent 贯穿写作心流。** 基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 Agent 能看到你正在看的东西——当前文件、选中的段落、最近的编译错误、评论和证据图谱——并通过项目工具工作。它从不偷偷改稿：每一处修改都是红绿 diff 提案，由你逐块接受或拒绝，并以三方合并写入正在协同编辑的文档，不会覆盖合作者的新改动。
2. **用本体（ontology）整理实验、代码与论文的对应关系。** 论文里的「声明」关联到支撑它的「结果」（表格、图、指标），结果关联到产生它的「运行」，运行再关联到所用的「代码提交」和「数据集版本」。训练脚本一行代码即可登记运行；Miraleaf 会标出没有证据的声明、与实验指标不一致的数字，并能导出 W3C PROV-O JSON-LD。

![可视化编辑](docs/images/visual.png)

**审稿人角色：** [模拟审稿](docs/REVIEWER.md) —— 三位审稿人与一位领域主席通读全文，把意见批注在原文上、给出评分和按优先级排序的修改计划；方法论内置（[出处](agent/reviewer/methodology.md)），运行时不联网。

**新增：** [审稿洞察与本地项目分析](docs/INSIGHTS.md) —— 从 OpenReview 对比相近论文中录用与被拒稿件的审稿意见；授权浏览器（或用 `miraleaf scan`）分析本地实验仓库，把代码、结果文件与论文表述连成图谱，只上传结构摘要，不上传源码。

## 功能

| | |
|---|---|
| **实时协同** | Yjs CRDT + WebSocket，实时光标与在线状态，所有者 / 编辑 / 只读三种角色，邀请链接 |
| **LaTeX** | 在你自己的电脑上由桌面端编译（服务器不跑 TeX；只保存成员共享给项目的最新一份 PDF，可按项目关闭）；`latexmk` 支持 pdfLaTeX / XeLaTeX / LuaLaTeX；结构化错误列表一键跳转；SyncTeX 正反向定位（双击 PDF ↔「定位到 PDF」）；`\ref` `\cite` `\input` 和宏补全 |
| **文件** | 文件树、拖拽上传、zip 导入导出、图片/PDF 插图、重命名、设置主文件 |
| **审阅** | 锚定在原文上的评论线程（随编辑自动跟随）；Agent 提案逐块审核，自动核对公式/数值/`\label`/`\ref`/`\cite` 是否被改动 |
| **历史** | 命名版本 + 自动快照，逐文件 diff，一键恢复，项目动态 |
| **可视化编辑** | 按 PDF 的版式排版（纸张、单/双栏、字体、缩进、图表大小，都从文档类、模板和 `.sty` 里读），正文直接点击编辑并无损写回；TikZ/算法由 LaTeX 本身渲染——见 [docs/VISUAL.md](docs/VISUAL.md) |
| **Agent** | DeepSeek Harness 运行时（锁定配置：无 shell、无文件系统），通过 MCP 调用 Miraleaf 工具；未安装时退回直连 DeepSeek API |
| **本体图谱** | 声明 ⇄ 结果 ⇄ 运行 ⇄ 代码/数据；可复现性检查、数值交叉核对、PROV-O 导出、命令行与 Python 记录器 |
| **两种运行方式** | 自托管：全部功能、没有任何限制；或使用 lunemira.com 的托管服务 |

## 快速开始

```bash
git clone https://github.com/miraleaf/miraleaf.git && cd miraleaf
cp .env.example .env            # 设置 MIRALEAF_PUBLIC_URL 和 DEEPSEEK_API_KEY
docker compose up -d --build
# 打开 http://localhost:3000，第一个注册的账号自动成为管理员
```

从源码运行需要 Node.js ≥ 22.13（使用 DeepSeek Harness Agent 需 ≥ 24.9，低版本自动改用直连 API）。服务器不需要 TeX：LaTeX 在每个用户自己的电脑上由[桌面端](docs/DESKTOP.md)（macOS / Windows）编译，它会自动找到已安装的 TeX Live / MacTeX / MiKTeX，或一键安装 TinyTeX。测试需要本机带 `latexmk` 的 TeX Live：

```bash
npm install && npm run build
DEEPSEEK_API_KEY=sk-... npm start
npm test                 # API、协同、编译、Agent（模拟模型）、CLI
npx playwright test      # 双浏览器端到端测试
```

## 从训练代码登记实验

在「账户 → 访问令牌」中创建 ontology 权限的令牌，然后：

```python
from miraleaf_logger import log_run   # python/miraleaf_logger.py，只依赖标准库

log_run("mae-vit6-r075", metrics={"acc_1shot": 0.684}, config={"mask_ratio": 0.75},
        datasets=[("miniImageNet", "v2-2024")],
        artifacts=[{"title": "Main table", "label": "tab:main", "metrics": {"ours": 68.4}}])
```

它会自动记录当前 git commit 和远程仓库地址。在编辑器里选中一句话 →「从选区登记声明」→ 关联到结果；或者直接让 Agent「抽取论文中的声明」。之后如果有人改了论文里的数字，图谱会提示它与实验记录不一致。

## 接入 Claude Code、Codex 等外部 Agent

外部 Agent 可以通过 MCP 阅读论文、评论、提出修改，使用权限为 `agent` 的访问令牌（账户 → 访问令牌）：

```bash
claude mcp add --transport http miraleaf https://your-miraleaf/api/sdk/projects/<project-id>/mcp --header "Authorization: Bearer ml_…"
```

它的修改以“修改建议”的形式出现在页面上，由你逐块接受或拒绝；每次调用都会把改动以 git diff 的形式返回给 Agent。另有单文件的 JavaScript 客户端和命令行（`sdk/miraleaf.mjs`）。详见 [docs/SDK.md](docs/SDK.md)。

## 托管服务

[lunemira.com](https://lunemira.com) 由作者运营 Miraleaf 的托管服务，适合不想自己维护服务器、配置外部 Agent 或安装桌面端的用户。自托管实例拥有本仓库的全部功能，没有任何限制。

## 许可证

Miraleaf 以 [GNU Affero 通用公共许可证 v3.0（仅此版本）](LICENSE)（`AGPL-3.0-only`）发布：你可以运行（包括部署在自己的服务器上）、研究、修改和分发它。若你让他人通过网络使用修改过的 Miraleaf，须按同一许可证向他们提供修改后的源码（应用中显示的源码链接由 `MIRALEAF_SOURCE_URL` 设置）。示例论文与模板为 [CC0](templates/LICENSE)：用它们写出的内容完全属于你。

**商业授权。** 如需将 Miraleaf 用于产品或服务而不承担 AGPL 的义务（例如不公开修改后的代码），可向版权所有者申请商业授权：support@lunemira.com。

**名称与标识。** “Miraleaf”名称与叶子标识代表本项目及其托管服务，AGPL 不授予对它们的任何权利。你修改后分发或为他人运行的版本，应使用自己的名称和标识。

**第三方软件。** Miraleaf 是从零独立实现的项目，不包含其他 LaTeX 编辑器的代码，也与它们没有关联。它基于宽松许可（MIT、BSD、ISC、Apache-2.0）的开源库和 SIL Open Font License 字体构建，清单及其声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。可选的 DeepSeek Harness SDK 仅在你主动安装时使用，适用其自身的许可证。文中提到的其他产品名称归其所有者所有。

欢迎贡献，贡献条款（含简短的贡献者许可协议）见 [CONTRIBUTING.md](CONTRIBUTING.md)。
