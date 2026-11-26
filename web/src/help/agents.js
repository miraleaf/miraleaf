/**
 * The help page on working with an agent of one's own (/help/agents), in both
 * languages. What an agent is told to do with each request below is in
 * agent/plugins/miraleaf/skills/, one folder per entry of `asks`, in the same order.
 * `code spans` are set in backticks.
 */
export const agentsHelp = {
  zh: {
    title: '用你自己的 Agent 写论文',
    lead: [
      'Claude Code、Codex 或任何支持 MCP 的 agent 都可以接入你的 Miraleaf 项目：读论文、搜索、评论、提出修改、从文献库里找文献并引用、模拟审稿。',
      '它提出的每一处修改都是“修改建议”：出现在页面上，由你逐块接受或拒绝。它不会直接改你的论文。',
    ],
    connect: {
      title: '连接',
      steps: [
        '打开项目，在 Agent 面板右上角点插头图标。',
        '选择 Claude Code、Codex 或 MCP，点“生成令牌”。令牌只属于这个项目，只显示这一次。',
        '把给出的命令粘贴到终端。Codex 给出的是几行配置，加到 `~/.codex/config.toml` 里。',
        '启动 agent，对它说下面任意一句。对话框里的圆点变绿，说明它已经连上。',
      ],
      pdfs: '勾选“本机 PDF”时给出的是另一组命令：它们把一个小文件 `miraleaf.mjs` 下载到你的电脑上运行（需要 Node 18 或更高版本），agent 因此还能在你文献库的 PDF 里全文搜索、阅读和导入。PDF 始终留在你的电脑上。',
    },
    asks: {
      title: '可以这样说',
      note: '每一句对应 agent 手里的一份工作流程。在 Claude Code 里输入 `/` 也能找到它们，例如 `/miraleaf:review`。',
      items: [
        ['润色一段', '把我在 Miraleaf 里选中的这段写得更简洁，不要改动数字。'],
        ['处理评论', '处理论文里交给 agent 的评论。'],
        ['找文献并引用', '方法一节提到原型分类器的地方，引用我文献库里讲这个的那篇。'],
        ['模拟审稿', '按 ICLR 的标准，模拟审一遍这篇论文。'],
        ['按审稿意见修回', '这是期刊的审稿意见：……。逐条修改，并起草回复信。'],
        ['投稿前检查', '检查这篇论文能不能投了。'],
        ['整理文献库', '给文献库里还没有标签的论文打上标签，再告诉我哪些常被引用的文献我还没有收。'],
        ['读一篇文献', '我文献库里那篇类均值嵌入的论文，训练时每个 episode 是怎么采样的？给出页码。'],
        ['接手应用里的请求', '处理我在 Miraleaf 里提的请求，然后继续等新的。'],
      ],
    },
    plugins: {
      title: '让它按你的方式做：插件',
      lead: [
        'agent 的做法全部来自插件，官方的也是一个插件：九份工作流程（playbook）、一组规则、审稿用的评审场所和三位审稿人。你可以加上自己的插件，按名称替换其中任何一部分、加上新的，或停用不需要的；`rules.md` 里的规则对你的所有 agent 一直有效（例如“用英式拼写”“括号引用用 `\\citep`”）。',
        '插件按层叠加：官方 → 服务器提供的 → 你自己的 → 本项目的（项目成员共用，离工作最近，所以最后生效）。插件只有文字，没有代码；修改仍然是修改建议，不管插件怎么写。',
      ],
      steps: [
        '在 Agent 面板点拼图图标打开“Agent 插件”，下载官方插件（一个 .zip）作为起点。',
        '改其中的文件：`skills/<名称>/SKILL.md` 是一份流程（开头的 `description` 写何时使用，`disabled: true` 表示停用同名的那份）；`venues/<名称>.md` 是一个评审场所（`name`、`rating` 写评分标准，正文写评审表要求）；`reviewers/rigor.md` 等替换一位审稿人；`rules.md` 是长期规则。',
        '把文件夹改个名字（不能叫 miraleaf），压缩成 .zip，选择导入到“我的”或“本项目”，点“导入”。单独一个 .md 文件也可以导入。',
        '切到“生效”查看最终组合，每一项都标明来自哪个插件。用开关停用或启用，随时可以删除；再次导入同名插件会替换旧的。',
      ],
      notes: [
        '文件夹的格式和 Claude Code、Codex 的插件一样，所以为它们写的 skills 可以直接导入这里，这里导出的也能装进它们。',
        '导入和修改只能由你本人在应用里做（或用权限为 `full` 的令牌）；本项目的插件需要编辑权限。agent 不能改写自己要遵守的规则。',
        '命令行：`node miraleaf.mjs plugin resolve` 显示生效的组合；`plugin import <git 地址>#<文件夹>` 从仓库导入（在你的电脑上获取，服务器不联网下载）；`plugin install claude` 或 `… codex` 把 Miraleaf 装成它们的插件。',
        '自部署的服务器可以用 `MIRALEAF_AGENT_PLUGINS` 给所有人加上自己的插件（例如实验室统一的规范）。',
      ],
    },
    results: {
      title: '结果出现在哪里',
      items: [
        '修改建议在页面上原位显示，逐块接受或拒绝；“审核”面板里有全部列表。',
        '评论和回复在评论线程里，带机器人图标。',
        '模拟审稿在“审稿”面板里，审稿人的批注在正文里。',
        '你在 Agent 面板里提的请求：服务器没有自带模型时，会等你的 agent 来接手，回答显示在面板里。',
        '对文献库的改动（标签、笔记、关联）立即生效，不需要接受。',
      ],
    },
    limits: {
      title: '它不会做什么',
      items: [
        '不会接受或拒绝修改，也不会删除文献。这两件事需要权限为 `full` 的令牌，在“账户”页创建。',
        '令牌只能访问这个项目和你自己的文献库，随时可以在对话框里或“账户”页撤销。',
        '模型由你的 agent 提供，不消耗这里的 AI 额度。',
      ],
    },
    trouble: {
      title: '遇到问题',
      items: [
        ['连接失败，提示 401', '令牌不对或已被撤销：重新生成一个，再粘贴一次。'],
        ['`codex exec` 里所有工具都被拒绝', '非交互运行时，在配置里给这个服务器加一行 `default_tools_approval_mode = "approve"`。'],
        ['Codex 说它不能修改', '不要用只读沙箱启动它。提出修改是对 Miraleaf 的调用，不是写你的磁盘。'],
        ['应用里的请求一直显示“等待外部 Agent”', '你的 agent 没有在运行，或者没有被告知去处理。对它说“处理我在 Miraleaf 里提的请求”。'],
        ['搜不到 PDF 里的内容', '需要用勾选“本机 PDF”的方式连接；读取 PDF 需要 `pdftotext`（poppler），或在 `miraleaf.mjs` 旁边安装 `pdfjs-dist`。'],
      ],
    },
  },
  en: {
    title: 'Write with your own agent',
    lead: [
      'Claude Code, Codex or any agent that speaks MCP can work on your Miraleaf project: read the paper, search it, comment, propose edits, find sources in your library and cite them, run a simulated review.',
      'Every edit it makes is a proposal: it shows on the page and you accept or reject it piece by piece. It does not change your paper by itself.',
    ],
    connect: {
      title: 'Connect',
      steps: [
        'Open the project and click the plug at the top of the Agent panel.',
        'Choose Claude Code, Codex or MCP and click “Create token”. The token is for this project only and is shown once.',
        'Paste the command into a terminal. For Codex it is a few lines to add to `~/.codex/config.toml`.',
        'Start the agent and say any of the lines below. The dot in the dialog turns green when it has connected.',
      ],
      pdfs: 'With “PDFs on this computer” ticked the commands are different: they download one small file, `miraleaf.mjs`, and run it on your computer (Node 18 or newer), so the agent can also search inside, read and import the PDFs of your library. The PDFs stay on your computer.',
    },
    asks: {
      title: 'Things to say',
      note: 'Each line goes with a way of working the agent is given. In Claude Code they are also under `/`, for example `/miraleaf:review`.',
      items: [
        ['Rework a passage', 'Tighten the paragraph I have selected in Miraleaf, and keep the numbers as they are.'],
        ['Answer comments', 'Answer the comment threads in the paper that are addressed to the agent.'],
        ['Find a source and cite it', 'Where the method section mentions the prototype classifier, cite the paper about it from my library.'],
        ['Simulated review', 'Review this paper as an ICLR panel would.'],
        ['Revise after reviews', 'Here are the journal\'s reviews: … Revise point by point and draft the response letter.'],
        ['Check before submitting', 'Check whether this paper is ready to submit.'],
        ['Tidy the library', 'Tag the papers in my library that have no tags, and tell me which often-cited works I have not saved.'],
        ['Read a saved paper', 'In the class-mean embeddings paper in my library, how are episodes sampled during training? Give the page.'],
        ['Take requests from the app', 'Handle what I asked in Miraleaf, then keep waiting for more.'],
      ],
    },
    plugins: {
      title: 'Make it work your way: plugins',
      lead: [
        'Everything the agent knows about how to work comes from plugins, the official one included: nine playbooks, a set of rules, the review venues and the three reviewers of a simulated review. A plugin of your own can replace any of these by name, add new ones, or switch off what you do not want; the rules in `rules.md` hold for all your agents all the time ("write British English", "use `\\citep` for a citation in parentheses").',
        'Plugins are laid in layers: the official one, then the server\'s, then yours, then the project\'s (shared by its members, closest to the work, so last). A plugin is text, never code, and an edit is still a proposal whatever a plugin says.',
      ],
      steps: [
        'Click the puzzle piece at the top of the Agent panel to open "Agent plugins", and download the official plugin (a .zip) as a start.',
        'Change its files: `skills/<name>/SKILL.md` is a playbook (the `description` in its header says when it applies; `disabled: true` switches off the one of that name); `venues/<name>.md` is a review venue (`name`, and `rating` for its scale; the text is what its form asks); `reviewers/rigor.md` and the others replace a reviewer; `rules.md` is standing rules.',
        'Give the folder a name of its own (not miraleaf), zip it, choose "Mine" or "This project", and click "Import". One .md file on its own can be imported too.',
        'Switch to "In force" to see the composition, each part with the plugin it came from. Turn a plugin off and on with its switch, or delete it; importing one of the same name again replaces it.',
      ],
      notes: [
        'The folder is laid out as Claude Code and Codex lay out their plugins, so skills written for them can be imported here, and what is exported here installs in them.',
        'Importing and changing are yours alone, in the app (or with a token of scope `full`); the project\'s need the editor role. An agent does not rewrite the rules it works under.',
        'Command line: `node miraleaf.mjs plugin resolve` shows what is in force; `plugin import <git address>#<folder>` imports from a repository (fetched on your computer: the server downloads nothing); `plugin install claude` or `… codex` installs Miraleaf as a plugin of theirs.',
        'A self-hosted server can give everyone plugins of its own (a lab\'s conventions, say) with `MIRALEAF_AGENT_PLUGINS`.',
      ],
    },
    results: {
      title: 'Where the results are',
      items: [
        'Proposed edits show in place on the page, accepted or rejected piece by piece; the Review panel lists them all.',
        'Comments and replies are in their threads, marked with a robot.',
        'A simulated review is in the Reviewer panel, with the reviewers\' comments in the text.',
        'What you ask in the Agent panel waits for your agent when the server has no model of its own; the answer shows in the panel.',
        'Changes to the library (tags, notes, links) take effect at once: there is nothing to accept.',
      ],
    },
    limits: {
      title: 'What it does not do',
      items: [
        'It does not accept or reject edits, and it does not delete library items. Those need a token of scope `full`, made on the Account page.',
        'The token reaches this project and your own library, nothing else, and can be revoked in the dialog or on the Account page at any time.',
        'The model is your agent\'s, so nothing is taken from the AI allowance here.',
      ],
    },
    trouble: {
      title: 'When something is wrong',
      items: [
        ['The connection fails with 401', 'The token is wrong or was revoked: create another and paste again.'],
        ['Every tool is refused in `codex exec`', 'For runs without a person at the prompt, add `default_tools_approval_mode = "approve"` to this server in the configuration.'],
        ['Codex says it may not edit', 'Do not start it in a read-only sandbox. Proposing an edit is a call to Miraleaf, not a write to your disk.'],
        ['A request in the app keeps saying “Waiting for an outside agent”', 'Your agent is not running, or was not told to look. Say “Handle what I asked in Miraleaf”.'],
        ['Nothing is found inside PDFs', 'Connect with “PDFs on this computer” ticked; reading PDFs needs `pdftotext` (poppler), or `pdfjs-dist` installed next to `miraleaf.mjs`.'],
      ],
    },
  },
}
