/** UI strings of what research agents need on the paper's side: the AI-use record, the reference audit, citation and claim checks, files offered, and OAuth consent. */
export default {
  zh: {
    oauthAccountStart: '授权后，请回到助手中提出任务，例如“列出我的研究订阅”。当前连接可使用文献库和订阅。要协作写作，请选择具体项目，或创建项目后从项目内连接。',
    // AI use
    aiUseFormat: '将上面的命令绑定到 UserPromptSubmit 和 Stop，替换为实际绝对路径。Claude Code 使用 --agent claude。可用 --usage 和 --section 标明固定用途和章节。历史 JSON 示例',
    aiUseImport: '接入外部 AI 或导入历史问答', aiUseInvalid: 'JSON 格式有误，请检查文件。', aiUseUpload: '选择并上传 JSON',
    aiUseHook: 'Codex 和 Claude Code 可按 SDK 文档配置 ai-hook，自动回传本项目的提示词和最终回答。历史记录按下方格式导入，每条使用唯一编号。选择文件即上传至当前项目，请先移除敏感信息。问答原文仅本人可导出。',
    aiUse: 'AI 使用', aiUseNone: '还没有 AI 使用记录', aiUseAccepted: '接受', aiUseRejected: '拒绝', aiUseWords: '字', aiUseComments: '评论',
    aiUseStyle_venue: '会议 / 期刊', aiUseStyle_guide: '指南 3.0', aiUseStyle_journal: '中文期刊', aiUseStyle_thesis: '学位论文', aiUseCopy: '复制声明', aiUseCopied: '已复制',
    aiUseUrl: '官方网址', aiUseParams: '参数设置（未调整写“默认设置”）', aiUseElsewhere: '在 Miraleaf 之外用过的 AI（没有写“无”）', aiUseSave: '保存',
    aiUsePage_record: '过程记录', aiUsePage_thesis: '学位论文材料', aiUsePage_dossier: '会议审查材料',
    // reference audit
    auditRun: '核对', auditRunning: '核对中…', auditAgain: '重新核对', auditConfirm: '确认无误', auditUnconfirm: '取消确认', auditFix: '用记录替换',
    audit_verified: '已核实', audit_mismatch: '与记录不符', audit_hijacked: '标识符属于他文', 'audit_not-found': '查不到', audit_unverifiable: '无法自动核对', audit_confirmed: '已人工确认', audit_unchecked: '未核对',
    // files offered
    fileOffer: '文件', fileNew: '新文件', fileReplaces: '替换现有文件', fileRun: '运行', fileAccept: '接受', fileReject: '拒绝', fileCurrent: '现在', fileOffered: '提议',
    // claims
    claimConfirm: '确认', claimConfirmed: '已确认', claimChecked: 'Agent 已核查', claimUnconfirm: '撤销确认', claimHideDropped: '隐藏丢弃的运行', claimDropped: '丢弃 / 崩溃',
    claimOutcome_consistent: '一致', claimOutcome_inconsistent: '不一致', claimOutcome_unbacked: '无证据',
    // OAuth
    oauthTitle: '授权 Agent', oauthAsks: '想访问你的 Miraleaf', oauthScope_agent: '阅读、评论、提议修改（修改要你接受）', oauthScope_full: '扩展项目管理权限，文稿修改仍需人工审阅', oauthChooseProject: '选择项目…', oauthRemote: '这个 Agent 在另一个网站上运行。只有当你是从那个网站发起的，才允许。',
    oauthProject: '项目', oauthAnyProject: '不限定项目（所有可访问项目）', oauthAllow: '允许', oauthDeny: '拒绝', oauthReturns: '完成后回到', oauthDone: '已授权，可以关闭这个页面', agentOAuth: '浏览器授权，无需令牌',
    oauthRecentGrant: '此项目已有同名助手的授权或待完成的登录。若已连接，可在重复登录的终端按 Ctrl+C 并关闭本页，原授权会保留。若要连接另一台设备或上次未完成，可单独授权。',
    oauthSeparateGrant: '仍要单独授权',
  },
  en: {
    oauthAccountStart: 'After authorizing, ask your assistant to do something like “List my research subscriptions.” This connection supports the library and subscriptions. For writing, select a project or create one and connect from it.',
    aiUseFormat: 'Bind this command to UserPromptSubmit and Stop with actual absolute paths. Use --agent claude for Claude Code. Optional --usage and --section specify a fixed purpose and section. Example history JSON',
    aiUseImport: 'Connect external AI or import messages', aiUseInvalid: 'Invalid JSON file.', aiUseUpload: 'Select and upload JSON',
    aiUseHook: 'Configure ai-hook as described in the SDK docs for Codex or Claude Code to send prompts and final replies for this project. For history, use the format below with unique IDs. Remove sensitive information before selecting a file. Selection uploads it immediately. Only you can export your messages.',
    aiUse: 'AI use', aiUseNone: 'No AI use recorded yet', aiUseAccepted: 'accepted', aiUseRejected: 'rejected', aiUseWords: 'words', aiUseComments: 'comments',
    aiUseStyle_venue: 'Venue', aiUseStyle_guide: 'Guide 3.0', aiUseStyle_journal: 'CN journal', aiUseStyle_thesis: 'Thesis (CN)', aiUseCopy: 'Copy statement', aiUseCopied: 'Copied',
    aiUseUrl: 'Official address', aiUseParams: 'Settings (“default” if unchanged)', aiUseElsewhere: 'AI used outside Miraleaf (“none” if none)', aiUseSave: 'Save',
    aiUsePage_record: 'Record', aiUsePage_thesis: 'Thesis pack', aiUsePage_dossier: 'Venue dossier',
    auditRun: 'Audit', auditRunning: 'Auditing…', auditAgain: 'Audit again', auditConfirm: 'Confirm', auditUnconfirm: 'Unconfirm', auditFix: 'Use record',
    audit_verified: 'Verified', audit_mismatch: 'Differs from record', audit_hijacked: 'Identifier is another paper\'s', 'audit_not-found': 'Not found', audit_unverifiable: 'Cannot be looked up', audit_confirmed: 'Confirmed by hand', audit_unchecked: 'Not checked',
    fileOffer: 'File', fileNew: 'New file', fileReplaces: 'Replaces the file', fileRun: 'Run', fileAccept: 'Accept', fileReject: 'Reject', fileCurrent: 'Now', fileOffered: 'Offered',
    claimConfirm: 'Confirm', claimConfirmed: 'Confirmed', claimChecked: 'Checked by agent', claimUnconfirm: 'Unconfirm', claimHideDropped: 'Hide discarded runs', claimDropped: 'discarded / crashed',
    claimOutcome_consistent: 'consistent', claimOutcome_inconsistent: 'inconsistent', claimOutcome_unbacked: 'unbacked',
    oauthTitle: 'Authorise an agent', oauthAsks: 'wants to reach your Miraleaf', oauthScope_agent: 'Read, comment, propose edits (you accept them)', oauthScope_full: 'Manage one project. People review all manuscript changes.', oauthChooseProject: 'Choose a project…', oauthRemote: 'This agent runs on another site. Allow it only if you started this there.',
    oauthProject: 'Project', oauthAnyProject: 'Unrestricted (all accessible projects)', oauthAllow: 'Allow', oauthDeny: 'Deny', oauthReturns: 'Returns to', oauthDone: 'Authorised: you can close this page', agentOAuth: 'sign in in the browser, no token',
    oauthRecentGrant: 'This project already has a grant or pending sign-in for an assistant with this name. If connected, press Ctrl+C in the duplicate sign-in terminal and close this page. Your original access stays active. Authorize separately for another device or if setup did not finish.',
    oauthSeparateGrant: 'Authorize separately',
  },
}
