/**
 * The help page on working with an agent of one's own (/help/agents), in both
 * languages. What an agent is told to do with each request below is in
 * agent/plugins/miraleaf/skills/, one folder per entry of `asks`, in the same order.
 * `code spans` are set in backticks.
 */
export const agentsHelp = {
  zh: {
    title: '用 MCP 订阅、管理文献与写作',
    lead: [
      '将 Claude Code、Codex、Gemini CLI 或其他 MCP 客户端接入 Miraleaf。用自己的 AI 智能体创建订阅、读简报、整理文献、添加引用或修改 LaTeX 论文。',
      '写作和引用改动以建议形式显示在论文页面上，由有编辑权限的成员审阅。',
    ],
    remote: {
      title: '从 Claude 添加连接器',
      steps: [
        '在 Claude 的连接器设置中添加自定义连接器，填入复制的 Miraleaf 地址。',
        '登录 Miraleaf，在授权页选定要处理的论文项目，使用默认的 agent 权限。',
        '先请 Claude 列出论文章节，再让它建议一个措辞修改。打开 Miraleaf 查看页面上的待审建议。',
      ],
      scope: '允许访问后，连接的客户端可以读取你有权访问的论文和文献资料。修改建议由合作者在页面上审阅，批注会直接进入共享讨论。你可以在 Miraleaf 的账户页撤销连接。',
      privacy: '隐私政策',
    },
    connect: {
      title: '将助手连接到项目',
      steps: [
        '在桌面端打开可编辑的论文，从 Agent 侧边栏顶部选择助手，直接在论文旁对话。点击「管理助手」可添加、移除、拖动排序或恢复默认布局。',
        '要在外部助手中访问 Miraleaf，切到「项目」，点击 Agent 面板的插头图标，按提示添加服务并授权。已配置当前项目时可直接在助手中提问，接收指派任务是可选的。',
        '只有手动配置或读取本机 PDF 时才需要点“生成令牌”。项目令牌只显示一次。请按界面提示保存配置，切勿将令牌发到聊天框。',
        '要核对实验代码，点击项目 Agent 面板的 GitHub 图标，绑定仓库并勾选允许读取的连接。私有仓库也可绑定，协作者不会继承授权。',
        '要从面板指派任务，请对助手说“处理我在 Miraleaf 里提的请求，然后继续等新的。”助手开始查询本项目的任务后，名字旁的圆点会变绿。',
      ],
      pdfs: '勾选“本机 PDF”时给出的是另一组命令：它们把一个小文件 `miraleaf.mjs` 下载到你的电脑上运行（需要 Node 18 或更高版本），agent 因此还能在你文献库的 PDF 里全文搜索、阅读和导入。PDF 始终留在你的电脑上。',
    },
    asks: {
      title: '示例提示词',
      note: '每一句对应 agent 手里的一份工作流程。在 Claude Code 里输入 `/` 也能找到它们，例如 `/miraleaf:review`。',
      items: [
        ['定时追踪研究', '我想要世界模型相关的内容。先给我计划，等我确认再开启。之后帮我看核心图，选中的论文先存入文献库。'],
        ['读一篇文献', '我文献库里那篇类均值嵌入的论文，训练时每个 episode 是怎么采样的？给出页码。'],
        ['整理文献库', '给文献库里还没有标签的论文打上标签，再告诉我哪些常被引用的文献我还没有收。'],
        ['找文献并引用', '方法一节提到原型分类器的地方，引用我文献库里讲这个的那篇。'],
        ['协作写作与导出', '找到之前存下的世界模型论文，给相关工作提出修改和引用建议。我接受后再编译并导出 PDF。'],
        ['润色一段', '把我在 Miraleaf 里选中的这段写得更简洁，不要改动数字。'],
        ['处理评论', '处理论文里交给 agent 的评论。'],
        ['模拟审稿', '按 ICLR 的标准，模拟审一遍这篇论文。'],
        ['按审稿意见修回', '这是期刊的审稿意见：……。逐条修改，并起草回复信。'],
        ['投稿前检查', '检查这篇论文能不能投了。'],
        ['接手应用里的请求', '处理我在 Miraleaf 里提的请求，然后继续等新的。'],
      ],
    },
    plugins: {
      title: '自定义插件',
      lead: [
        'agent 的做法全部来自插件，官方的也是一个插件：工作流程（playbook）、一组规则、审稿用的评审场所和三位审稿人。你可以加上自己的插件，按名称替换其中任何一部分、加上新的，或停用不需要的；`rules.md` 里的规则对你的所有 agent 一直有效（例如“用英式拼写”“括号引用用 `\\citep`”）。',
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
        'Agent 面板默认使用 Miraleaf AI。你也可以指派给在线的外部助手。服务器没有内置模型时，未指定助手的请求会等待任一可用助手领取。',
        '对文献库的改动（标签、笔记、关联）立即生效，不需要接受。',
      ],
    },
    limits: {
      title: '它不会做什么',
      items: [
        '文稿改动由你或有编辑权限的合作者在“审阅”中逐段接受或拒绝。`full` 令牌也不能代为决定。删除文献需要未绑定项目的 `full` 权限。',
        '令牌可访问这个项目、你的文献库和研究订阅。你可以随时在连接对话框或账户页撤销。',
        '模型由你的 agent 提供，不消耗这里的 AI 额度。',
      ],
    },
    trouble: {
      title: '遇到问题',
      items: [
        ['连接失败，提示 401', '首次连接时，助手可能先收到 401 再打开授权页。若已连接，无需撤销。若持续提示凭证无效，先核对项目地址并重新打开助手会话。Codex 已添加正确地址、仍需登录且没有待确认的授权页时，再运行一次 `codex mcp login miraleaf`。若手动配置的令牌已撤销，请在原配置中替换令牌。'],
        ['`codex exec` 里所有工具都被拒绝', '非交互运行时，在配置里给这个服务器加一行 `default_tools_approval_mode = "approve"`。'],
        ['在写作页使用本机 CLI 和实验文件夹', '在终端安装并登录 CLI。在「管理助手」里添加 Codex、Claude Code、Gemini CLI、Qwen Code 或 Kimi Code v2。点击“添加文件夹”，选择可供读取的实验目录。默认每次确认，也可以在系统弹窗允许本次对话继续访问，空闲 15 分钟后授权失效。模型服务商可能收到读取的数据。点击文件夹旁的 × 可移除授权，离开项目会清空本机对话和授权。'],
        ['用自己的 API Key 写作', '在「管理助手」添加 DeepSeek、通义千问、Kimi、豆包、智谱 GLM、MiniMax 或腾讯混元。点击钥匙图标，在本机窗口填写密钥和支持工具调用的模型 ID。豆包也可填写接入点 ID。费用由服务商收取，获准读取的内容可能发送给服务商。密钥默认仅本次使用，可选择在本机加密保存。移除助手会保留密钥，需在配置窗口单独删除。'],
        ['Codex 说它不能修改', '确认你有项目编辑权限，要求 Codex 用 `propose_edit` 提交改稿。修改论文无需授予本机磁盘写入权限。'],
        ['应用里的请求一直显示“等待外部 Agent”', '你的 agent 没有在运行，或者没有被告知去处理。对它说“处理我在 Miraleaf 里提的请求”。'],
        ['搜不到 PDF 里的内容', '需要用勾选“本机 PDF”的方式连接；读取 PDF 需要 `pdftotext`（poppler），或在 `miraleaf.mjs` 旁边安装 `pdfjs-dist`。'],
      ],
    },
  },
  en: {
    title: 'Use Miraleaf with your own AI agent',
    lead: [
      'Connect Claude Code, Codex, Gemini CLI or another MCP client to Miraleaf. Use your own AI agent to set up subscriptions, read issues, organize papers, add citations, and edit LaTeX drafts.',
      'Edits and citations appear as proposals on the page for project editors to review.',
    ],
    remote: {
      title: 'Add Miraleaf as a Claude connector',
      steps: [
        'In Claude’s connector settings, add a custom connector and paste the Miraleaf URL you copied.',
        'Sign in to Miraleaf, select the manuscript project, and use the default agent access on the consent screen.',
        'Ask Claude to list the manuscript sections and propose one wording change. Open Miraleaf to inspect the pending suggestion on the page.',
      ],
      scope: 'The connected client can read authorized manuscript and library content. Collaborators review edit proposals on the page, and comments appear immediately in shared threads. Revoke the connection from your Miraleaf account.',
      privacy: 'Privacy policy',
    },
    connect: {
      title: 'Connect an assistant to a project',
      steps: [
        'On desktop, open a paper you can edit. Choose an assistant at the top of the Agent sidebar to chat beside your paper. Use Manage assistants to add, remove, drag to reorder or reset shortcuts.',
        'To use Miraleaf from an external assistant, switch to Project on desktop and click the plug in the Agent panel. Add the service and approve in your browser. If already configured, ask in your assistant. Receiving tasks is optional.',
        'Choose “Create token” only for manual setup or to read local PDFs. The project token is shown once. Save it as instructed and keep it out of chat.',
        'To check experiment code, click the GitHub icon in the project Agent panel. Link a repository and select the connections allowed to read it. Private repositories are supported. Collaborators do not inherit access.',
        'To assign tasks from the panel, tell your agent “Handle what I asked in Miraleaf, then keep waiting for more.” Its dot turns green when it checks this project for work.',
      ],
      pdfs: 'With “PDFs on this computer” ticked the commands are different: they download one small file, `miraleaf.mjs`, and run it on your computer (Node 18 or newer), so the agent can also search inside, read and import the PDFs of your library. The PDFs stay on your computer.',
    },
    asks: {
      title: 'Example prompts',
      note: 'Try a prompt in your agent. In Claude Code, you can also find these workflows under `/`, for example `/miraleaf:review`.',
      items: [
        ['Follow research', 'Follow world models. Show me the plan before scheduling. Help me read the figures and save selected papers for later.'],
        ['Read a saved paper', 'In the class-mean embeddings paper in my library, how are episodes sampled during training? Give the page.'],
        ['Tidy the library', 'Tag the papers in my library that have no tags, and tell me which often-cited works I have not saved.'],
        ['Find a source and cite it', 'Where the method section mentions the prototype classifier, cite the paper about it from my library.'],
        ['Collaborate and export', 'Find my saved world model paper and propose a related work edit with a citation. Compile and export the PDF once I accept.'],
        ['Rework a passage', 'Tighten the paragraph I have selected in Miraleaf, and keep the numbers as they are.'],
        ['Answer comments', 'Answer the comment threads in the paper that are addressed to the agent.'],
        ['Simulated review', 'Review this paper as an ICLR panel would.'],
        ['Revise after reviews', 'Here are the journal\'s reviews: … Revise point by point and draft the response letter.'],
        ['Check before submitting', 'Check whether this paper is ready to submit.'],
        ['Take requests from the app', 'Handle what I asked in Miraleaf, then keep waiting for more.'],
      ],
    },
    plugins: {
      title: 'Customize your plugins',
      lead: [
        'Everything the agent knows about how to work comes from plugins, the official one included: playbooks, a set of rules, the review venues and the three reviewers of a simulated review. A plugin of your own can replace any of these by name, add new ones, or switch off what you do not want; the rules in `rules.md` hold for all your agents all the time ("write British English", "use `\\citep` for a citation in parentheses").',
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
        'The Agent panel defaults to Miraleaf AI when available. You can choose an online agent instead. Without a built-in model, unassigned requests wait for any of your agents to pick them up.',
        'Changes to the library (tags, notes, links) take effect at once: there is nothing to accept.',
      ],
    },
    limits: {
      title: 'What it does not do',
      items: [
        'You or another editor accept or reject each passage in Review. Even a `full` token cannot decide. Deleting library items requires an unbound `full` token.',
        'The token can access this project, your library and your research feeds. Revoke it in the dialog or on the Account page.',
        'The model is your agent\'s, so nothing is taken from the AI allowance here.',
      ],
    },
    trouble: {
      title: 'Troubleshooting',
      items: [
        ['The connection fails with 401', 'An initial 401 can start browser sign-in. If connected, keep the current grant. If invalid credentials persist, verify the project URL and reopen your session. Only run `codex mcp login miraleaf` once if Codex has the correct URL, sign-in is required and no approval is pending. For a revoked manual token, replace it in the existing configuration.'],
        ['Every tool is refused in `codex exec`', 'For runs without a person at the prompt, add `default_tools_approval_mode = "approve"` to this server in the configuration.'],
        ['Use a local CLI and experiment folders in the editor', 'Install and sign in to the CLI in your terminal. Use Manage assistants to add Codex, Claude Code, Gemini CLI, Qwen Code or Kimi Code v2. Use Add folder for read-only access. Confirm each turn or allow follow-ups in the native dialog until idle for 15 minutes. The provider may receive data the CLI reads. Remove a folder with ×. Leaving the project clears local chats and folder access.'],
        ['Write with your own API key', 'Use Manage assistants to add DeepSeek, Qwen, Kimi, Doubao, GLM, MiniMax or Hunyuan. Click the key icon and enter your key and a tool-capable model ID in the local window. Doubao also accepts an endpoint ID. Your provider may receive shared content and charge for usage. Keys stay in memory unless you opt into encrypted local storage. Use Delete key separately to remove credentials.'],
        ['Codex says it may not edit', 'Check that you can edit the project and ask Codex to use `propose_edit`. Proposing edits requires no write access to your disk.'],
        ['A request in the app keeps saying “Waiting for an outside agent”', 'Your agent is not running, or was not told to look. Say “Handle what I asked in Miraleaf”.'],
        ['Nothing is found inside PDFs', 'Connect with “PDFs on this computer” ticked; reading PDFs needs `pdftotext` (poppler), or `pdfjs-dist` installed next to `miraleaf.mjs`.'],
      ],
    },
  },
}
