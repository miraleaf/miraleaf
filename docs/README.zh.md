<p align="center"><img src="../web/public/favicon.svg" width="64" alt="Miraleaf"></p>

<h1 align="center">Miraleaf</h1>

<p align="center"><b>在排好版的页面上一起写，保存的仍是 LaTeX。</b></p>

<p align="center">Miraleaf 是可自托管的开源 LaTeX 编辑器。和合作者实时改同一篇论文，逐条审阅 AI 提出的修改，也能通过 MCP 接入自己的 Agent。</p>

<p align="center">
<a href="https://miraleaf.lunemira.com/?ref=github-home-zh"><b>主页</b></a> ·
<a href="https://miraleaf.lunemira.com/demo?lang=zh&amp;ref=github-demo-zh"><b>免登录试写</b></a> ·
<a href="#快速开始">本地运行</a> ·
<a href="DESKTOP.md">桌面端</a> ·
<a href="SDK.md">接入自己的 Agent</a> ·
<a href="#文档">文档</a> ·
<a href="../README.md">English</a>
</p>

<p align="center">
<a href="#写作">写作</a> · <a href="#ai">AI</a> · <a href="#文献">文献</a> · <a href="#实验">实验</a> · <a href="#核查">核查</a> · <a href="#投稿">投稿</a> · <a href="#本地与开源">本地与开源</a>
</p>

<a id="写作"></a>
## 页面就是编辑器

[打开示例论文](https://miraleaf.lunemira.com/demo?lang=zh&ref=github-demo-zh)，把表格里的 **8.4** 改成 **9.1**，看看 `planes.tex` 的哪一行跟着变了。再双击公式改一改，下载编辑后的文件。示例在浏览器中运行，刷新页面会重置。

[![写作：实时协作、公式和表格就地改、建议模式](images/demo/write.zh.gif)](https://miraleaf.lunemira.com/#write)

已有论文？[在线创建项目](https://miraleaf.lunemira.com/signup?ref=github-project-zh)或[在本地运行](#快速开始)，然后[上传 LaTeX 压缩包](EXPORT.md#bringing-a-project-in-zip)。导入后请核对主文件和跳过的文件。

- **实时协作。** 合作者的光标和选区就在页面上，所有改动合并进同一份源码。——[架构](ARCHITECTURE.md#collaboration-model)
- **公式就地改。** 双击公式，改它的 LaTeX，页面上的结果随输入更新。——[在页面上编辑](VISUAL.md#editing-on-the-page)
- **表格直接改。** 点进单元格就能输入，多选后一键加粗，不用去数 `&` 和 `\\`。——[可视化视图](VISUAL.md)
- **建议模式。** 切到“建议”，改动不写进文件，而是成为一条建议，由合作者逐处接受。——[评论与修改建议](VISUAL.md#comments-and-proposals-on-the-page)

<img src="images/demo/templates.svg" width="100%" alt="按会议模板排版：AAAI、NeurIPS、ICLR、ICML、ACL、EMNLP、CVPR、ICCV、IEEEtran、acmart、LNCS">

页面按会议模板排版（AAAI、NeurIPS、ICLR、ICML、ACL、EMNLP、CVPR、ICCV、IEEEtran、acmart、LNCS），也读取项目自带的 `.sty` / `.cls`，版面与 TeX 对照测量——[“接近 PDF”指什么](VISUAL.md#what-close-to-the-pdf-means)。论文、学位论文、简历、个人陈述和信件都可以从[模板库](TEMPLATES.md)开始。

<a id="ai"></a>
## AI 提修改，你来定

[![AI 协作：选中交给 Agent、评论交给 AI、接入你自己的 Agent、投稿前先审一轮](images/demo/ai.zh.gif)](https://miraleaf.lunemira.com/#ai)

- **选中，交给 Agent。** 修改以差异形式出现，逐条接受或拒绝，公式、数值和引用都会核对。——[研究 Agent](AGENT.md)
- **评论交给 AI 处理。** 它在评论里回复，并附上一处修改。——[Agent 看到什么](AGENT.md#what-the-agent-sees)
- **接入你自己的 Agent。** Claude Code、Codex 或任何 MCP 客户端都能接进项目——只要地址、在浏览器里授权（OAuth），或者用令牌；它接手你在面板里提的请求，改动同样是提议；用 [Agent 插件](SDK.md#agent-plugins)教它按你们组的方式工作。——[SDK](SDK.md)
- **投稿前先审一轮。** 几位 AI 审稿人按会议的审稿表通读全文，给出评分，并指出问题在哪。——[模拟审稿](REVIEWER.md)

<a id="文献"></a>
## 读过的文献，写的时候就在手边

[![文献：一贴就收藏、边读边问、一张表横向比较、边写边引用](images/demo/library.zh.gif)](https://miraleaf.lunemira.com/#library)

- **一贴就收藏。** 粘贴 arXiv 编号或 DOI 可查询题录，普通链接按粘贴的内容保存。网页用[浏览器插件](LIBRARY.md#browser-clipper-extension)收藏，旧库可以从 Zotero 导入。——[添加条目](LIBRARY.md#adding-items)
- **边读边问。** 在阅读器里高亮、做标注，选中一段让 AI 解释，回答可以存下来。——[阅读](LIBRARY.md#reading)
- **一张表横向比较。** 每列向不同文献提出同一个问题。AI 从你提供的 PDF 中提取答案并附上原文。没有 PDF 时，依据摘要作答。——[比较表](LIBRARY.md#the-librarys-ontology-and-the-comparison-table)
- **边写边引用。** 在参考文献面板点“引用”即可导入并引用文献。在正文中输入 `\cite{` 可检索项目的参考文献。导入预印本时，匹配到正式发表的版本就会采用。——[引用](LIBRARY.md#citing-a-projects-bibliography)

<a id="实验"></a>
## 每个数字都能追到那次运行

[![实验：训练代码里记一笔、声明连到结果、数字对不上会提醒](images/demo/evidence.zh.gif)](https://miraleaf.lunemira.com/#evidence)

- **训练代码里记一笔。** 几行 Python 就把一次运行连同指标、提交和数据版本记进项目。——[从代码记录运行](ONTOLOGY.md#logging-runs-from-code)
- **声明连到结果。** 论文里的一句话连到表格、运行和提交，谁都能顺着查回去。——[本体图谱](ONTOLOGY.md)
- **数字对不上会提醒。** 正文里的数字和记录的指标不一致，或者声明没有证据，都会被标出来。——[检查](ONTOLOGY.md#checks)、[本地项目分析](INSIGHTS.md#analysing-a-local-project)

```python
from miraleaf_logger import log_run   # sdk/miraleaf_logger.py，只依赖标准库

log_run("mpr-enc6-r075", metrics={"acc_5shot": 0.759}, config={"mask_ratio": 0.75},
        datasets=[("miniImageNet", "v2-2024")])   # 同时记录 git commit 和远程仓库地址
```

<a id="核查"></a>
## 核对文献，追溯改动

[![核查：核对参考文献、引用对照原文、数字由你确认、AI 使用留痕](images/demo/verify.zh.gif)](https://miraleaf.lunemira.com/#verify)

- **核对参考文献。** 每条 `.bib` 条目，不管是谁写的，都去它的出处查（Crossref、arXiv、DBLP、OpenReview）：年份、作者对不上的，换成记录里的样子；标识符属于另一篇论文的，记为错误；查不到的标出来，由你确认。中文文献不在这些服务里，由你人工确认。——[参考文献核对](LIBRARY.md#the-audit-every-entry-held-to-its-record)
- **引用对照原文。** 你的 Agent 读被引论文的原文，提交正文所依据的那段话，并对照它读过的页面核实；撑不起正文说法的引用，变成评论交给作者。——[引用核查](LIBRARY.md#citations-checked-against-their-sources)
- **数字由你确认。** 实验循环的整份日志（`results.tsv`、CSV、JSON Lines）一条命令导入；Agent 把声明里的每个数字对回运行，只有人能确认。代码生成的图表作为文件提交，由你接受。——[声明的核查与确认](ONTOLOGY.md#claims-checked-and-confirmed)
- **回看 AI 使用过程。** 导出在 Miraleaf 中的提问和回复、Agent 工具调用、修改建议和采纳记录，用于起草 AI 使用声明。外部 Agent 自己收到的提示词、从别处粘贴的内容来源无法追溯。——[记录范围](SDK.md#the-process-record-and-the-pages-made-from-it)

```bash
node miraleaf.mjs log-runs results.tsv         # 在仓库里：miraleaf log-run --from results.tsv
node miraleaf.mjs audit                        # 每条 .bib 条目对照出处
node miraleaf.mjs ai-use --style guide         # 按指南 3.0 生成 AI 使用声明
```

<a id="投稿"></a>
## 从投稿检查到回复审稿人

[![投稿：按期刊要求检查、逐条回复审稿意见、标记稿和回复信、导出 Word](images/demo/submit.zh.gif)](https://miraleaf.lunemira.com/#submit)

- **按期刊要求检查。** 选好期刊，字数、图表、参考文献逐项核对，超限的一条点一下就定位到原文。——[投稿检查](SUBMISSION.md)
- **逐条回复审稿意见。** 粘贴决定信，自动拆成一条条意见；每条写回复、关联修改，也可以让 Agent 起草。——[修回](REVISION.md)
- **标记稿和回复信。** 桌面端生成标出每处改动的标记稿，回复信一键导出。——[标记稿](REVISION.md#the-marked-up-manuscript)
- **导出 Word。** 在浏览器里直接导出 `.docx`，公式、表格和参考文献仍可编辑。——[导出](EXPORT.md)

<a id="本地与开源"></a>
## 在你的电脑上编译，数据留在你手里

[![本地与开源：在本机编译、PDF 共享给成员、自己部署](images/demo/local.zh.gif)](https://miraleaf.lunemira.com/#local)

- **在本机编译。** [桌面端](DESKTOP.md)（macOS、Windows，[下载](https://github.com/miraleaf/miraleaf/releases/latest)）用你电脑上的 TeX 编译，或一键安装 TinyTeX，缺少的宏包自动补齐。服务器可以渲染单个 TikZ 图等片段，整篇论文由桌面端编译。
- **PDF 共享给成员。** 编译出的 PDF 上传给项目成员，只用浏览器的合作者也能预览和下载。——[共享 PDF](DESKTOP.md#sharing-the-pdf)
- **自己部署。** AGPL-3.0 开源，全部功能、没有限制；用 Docker 部署在自己的服务器上，论文和实验数据留在你手里。——[自己部署](SELF_HOSTING.md)

## 快速开始

用 Docker Compose 在本机启动。编辑与协作无需 AI 密钥。

```bash
git clone https://github.com/miraleaf/miraleaf.git
cd miraleaf
cp .env.example .env
docker compose up -d --build
```

打开 [localhost:3000/demo](http://localhost:3000/demo?lang=zh) 试写。要保存项目，请[注册账号](http://localhost:3000/signup)，第一个账号自动成为管理员。

- **编译整篇论文**时，用[桌面端](DESKTOP.md#download)连接自己的服务器。合作者可在浏览器中查看共享的 PDF。
- **使用内置 Agent** 时，在 `.env` 中填写 `DEEPSEEK_API_KEY`，再运行一次 `docker compose up -d`。
- **给课题组部署**时，按[自托管指南](SELF_HOSTING.md)配置 `MIRALEAF_PUBLIC_URL`、注册方式和 TLS。

### 从源码开发

需要 Node.js ≥ 22.13，DeepSeek Harness Agent 需要 ≥ 24.9。

```bash
npm ci
npm run dev        # API 端口 3000，网页端口 5173
```

测试方法见[贡献指南](../.github/CONTRIBUTING.md)，后续计划见[路线图](ROADMAP.md)。遇到排版问题，欢迎用能复现问题的最小虚构 TeX 示例[提交反馈](https://github.com/miraleaf/miraleaf/issues/new?template=bug.yml)。请勿在公开问题中附上未发表的论文。

## 接入 Claude Code、Codex

在项目里打开 **Agent → 连接 Agent**，复制对应客户端的命令，按提示在浏览器中授权。可以先用示例论文试试这句话。

> 请把第一段改得更简洁，保留所有数字、公式和引用，在评论中解释修改理由。

在页面上逐条审阅修改建议。[SDK 指南](SDK.md#connecting-an-agent)介绍了 MCP、单文件客户端和令牌权限。[连接帮助](https://miraleaf.lunemira.com/help/agents)无需登录即可查看。

<a id="文档"></a>
## 文档

| | |
|---|---|
| [可视化视图](VISUAL.md) | 在排版好的页面上编辑，版面与 TeX 对照测量，长文档与中文 |
| [Agent](AGENT.md) · [SDK](SDK.md) | 内置 Agent 及其后端；外部 Agent 通过 MCP 接入、访问令牌、Agent 插件 |
| [模拟审稿](REVIEWER.md) | 会议和期刊的模拟同行评审，自定义评审场所和审稿人 |
| [文献库](LIBRARY.md) | 收藏、阅读、比较和引用文献；浏览器插件；Zotero 导入 |
| [本体图谱](ONTOLOGY.md) · [洞察](INSIGHTS.md) | 声明 ⇄ 结果 ⇄ 运行 ⇄ 提交；审稿洞察与本地项目分析 |
| [投稿检查](SUBMISSION.md) · [修回](REVISION.md) · [导出](EXPORT.md) | 期刊检查、审稿回复与标记稿、Word 和 zip 导出 |
| [模板](TEMPLATES.md) | 模板库：论文、学位论文、简历、个人陈述、信件，以及对应的读者 |
| [桌面端](DESKTOP.md) | 本机 LaTeX、SyncTeX、TinyTeX、存在本机的文献 PDF |
| [自己部署](SELF_HOSTING.md) · [架构](ARCHITECTURE.md) · [路线图](ROADMAP.md) | 运行自己的实例；系统如何构成；接下来做什么 |

文档目前为英文。

## 托管服务

[miraleaf.lunemira.com](https://miraleaf.lunemira.com) 由作者运营 Miraleaf 的托管服务，适合不想自己维护服务器、配置外部 Agent 或安装桌面端的用户。自托管实例拥有本仓库的全部功能，没有任何限制。

## 许可证

Miraleaf 以 [GNU Affero 通用公共许可证 v3.0（仅此版本）](../LICENSE)（`AGPL-3.0-only`）发布：你可以运行（包括部署在自己的服务器上）、研究、修改和分发它。若你让他人通过网络使用修改过的 Miraleaf，须按同一许可证向他们提供修改后的源码（应用中显示的源码链接由 `MIRALEAF_SOURCE_URL` 设置）。示例论文与模板为 [CC0](../templates/LICENSE)：用它们写出的内容完全属于你。`sdk/` 里的客户端文件（单文件 JavaScript 客户端和 Python 实验记录器）采用 [MIT 许可证](../sdk/LICENSE)，可以放在你自己的代码旁边，不受其许可证影响。

Copyright © 2026 Yanjian Zhang and Miraleaf contributors.

**商业授权。** 如需将 Miraleaf 用于产品或服务而不承担 AGPL 的义务（例如不公开修改后的代码），可向版权所有者申请商业授权：support@lunemira.com。

**名称与标识。** “Miraleaf”名称与叶子标识代表本项目及其托管服务，AGPL 不授予对它们的任何权利。你修改后分发或为他人运行的版本，应使用自己的名称和标识。

**第三方软件。** Miraleaf 是从零独立实现的项目，不包含其他 LaTeX 编辑器的代码，也与它们没有关联。它基于宽松许可（MIT、BSD、ISC、Apache-2.0）的开源库和 SIL Open Font License 字体构建，清单及其声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。DeepSeek Harness SDK 是可选依赖，适用其自身的许可证，其中部分组件为 MPL-2.0 或 LGPL（办公文档组件、图像库）；`npm ci --omit=optional` 可以不安装它，内置 Agent 此时直接调用模型。文中提到的其他产品名称归其所有者所有。

欢迎贡献，贡献条款（含简短的贡献者许可协议）见 [CONTRIBUTING.md](../.github/CONTRIBUTING.md)。
