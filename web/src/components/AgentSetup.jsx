import { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useI18n } from '../i18n.js'
import { usage } from '../usage.js'
import './agent-setup.css'

// 本地 PDF 需要先下载客户端。其他连接依次给出终端命令、配置文件或 MCP 字段。
// 连接配置和对话示例独立生成，连接凭据绝不能拼入聊天内容。
function setupSteps({ agent, name, pdfs, tokenMode, snippets, L }) {
  const terminal = L('复制命令', 'Copy command')
  const copyConfig = L('复制配置', 'Copy settings')
  const address = L('复制地址', 'Copy URL')
  if (!snippets.length) return []
  const steps = snippets.map(({ code }, index) => {
    if (pdfs && index === 0) return {
      title: L('在电脑终端下载连接工具', 'Download the connector in a terminal'),
      help: L('打开终端，进入一个空文件夹，粘贴命令并按回车。下一步会用到下载的 miraleaf.mjs。', 'Open a terminal in an empty folder. Paste and run this command to download miraleaf.mjs for the next step.'),
      code, copy: terminal,
    }
    if (agent === 'mcp') {
      if (pdfs) return {
        title: L('在 MCP 设置中添加本地服务', 'Add a local server in MCP settings'),
        help: L('选择 stdio，把下面的启动命令填入客户端，工作目录设为刚才的下载文件夹。', 'Choose stdio, enter this startup command in your client and set the working directory to the download folder.'),
        code, copy: terminal,
      }
      if (index === 1) return {
        title: L('在同一服务中添加请求头', 'Add a header to the same server'),
        help: L('将下方内容填入请求头设置并保存。冒号前是名称，后面是值。', 'Enter this request header and save. The name comes before the colon and the value follows it.'),
        code, copy: L('复制请求头', 'Copy header'),
      }
      return {
        title: L('将地址填入 MCP 服务器设置', 'Enter the URL in MCP server settings'),
        help: tokenMode
          ? L('在助手中添加 HTTP 服务，把下面的地址粘贴到 URL 栏。', 'Add an HTTP server in your assistant and paste this address into the URL field.')
          : L('在助手中添加 HTTP 服务，填入下方 URL，选择 OAuth 并在浏览器中授权。', 'Add an HTTP server in your assistant, paste the URL, choose OAuth and authorize in your browser.'),
        code, copy: address,
      }
    }
    if (tokenMode && !pdfs && agent === 'codex') return {
      title: L('把配置写入 Codex 配置文件', 'Update the Codex configuration file'),
      help: L('用文本编辑器打开 ~/.codex/config.toml，添加或更新下面的 Miraleaf 配置，保存后重新打开 Codex。', 'Open ~/.codex/config.toml in a text editor. Add or update this Miraleaf entry, save and reopen Codex.'),
      code, copy: copyConfig,
    }
    let help
    if (pdfs) help = L('在同一个终端窗口运行这条命令，让助手可以读取本机 PDF。', 'Run this command in the same terminal so the assistant can read local PDFs.')
    else if (tokenMode) help = L('在电脑上打开终端，粘贴并按回车，为助手添加当前项目。', 'Paste this command into your computer’s terminal and press Enter to add this project.')
    else if (agent === 'claude') help = L(
      '在电脑终端粘贴命令并按回车。然后在同一目录打开 Claude Code，输入 /mcp，选择 miraleaf，按提示在浏览器中授权。',
      'Paste into your terminal and press Enter. Open Claude Code in the same folder, enter /mcp, select miraleaf and sign in through your browser.')
    else if (agent === 'codex') help = L(
      '首次连接时，在终端运行一次，按浏览器提示授权。完成后回到 Codex 提问，无需重复添加。',
      'Run this once for a new connection and approve in your browser. Return to Codex to ask a question.')
    else help = L('在电脑终端粘贴命令并按回车，然后按助手提示授权。', 'Paste into your terminal, press Enter and follow the sign-in prompts in your assistant.')
    return { title: L(`在终端连接 ${name}`, `Connect ${name} in your terminal`), help, code, copy: terminal, codexLogin: agent === 'codex' && !tokenMode }
  })
  return steps
}

function useCopyCode(code, chat) {
  const [status, setStatus] = useState('')
  const content = useRef(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      usage(chat || 'agent.config')
      setStatus('copied')
    } catch {
      const range = document.createRange()
      range.selectNodeContents(content.current)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      usage(chat || 'agent.config','error')
      setStatus('manual')
    }
  }
  return { status, content, copy }
}

// 新版 Codex 添加服务时已发起授权。仅在已配置同一地址却仍需登录时提供单独的恢复命令。
export function CodexLoginHelp() {
  const { lang } = useI18n()
  const zh = lang === 'zh'
  const command = 'codex mcp login miraleaf'
  const { status, content, copy } = useCopyCode(command)
  return <details className="codex-login small">
    <summary>{zh ? '已添加 miraleaf，但 Codex 仍提示登录？' : 'Added miraleaf but Codex still needs sign-in?'}</summary>
    <p className="agent-step-help">{zh
      ? '在终端用 codex mcp get miraleaf 核对地址。若地址与上方一致、没有等待中的授权页且仍未登录，再运行下面的命令一次。授权后重新打开原来的 Codex 会话。'
      : 'Check the URL with codex mcp get miraleaf in your terminal. Only run this once if the URL matches, no approval is pending and sign-in is still required. Reopen your Codex session afterward.'}</p>
    <div className="row gap wrap">
      <code ref={content}>{command}</code>
      <button type="button" className="small" onClick={copy}>{status === 'copied' ? (zh ? '已复制' : 'Copied') : (zh ? '复制登录命令' : 'Copy sign-in command')}</button>
    </div>
    {status === 'manual' && <div role="status">{zh ? '已选中，请按 ⌘C 或 Ctrl+C 复制。' : 'Selected. Press ⌘C or Ctrl+C to copy.'}</div>}
  </details>
}

function Step({ step, number }) {
  const { lang } = useI18n()
  const { status, content, copy } = useCopyCode(step.code, step.chat)
  return <li className="agent-step">
    <div className="agent-step-head">
      <span className="agent-step-number" aria-hidden="true">{number}</span>
      <strong>{step.title}</strong>
      <button type="button" className="small" onClick={copy} aria-label={step.copy}>
        {status === 'copied' ? <Check size={14} /> : <Copy size={14} />}
        <span aria-live="polite">{status === 'copied' ? (lang === 'zh' ? '已复制' : 'Copied') : step.copy}</span>
      </button>
    </div>
    <p className="agent-step-help">{step.help}</p>
    <pre ref={content} className={step.chat ? 'agent-step-message' : ''}>{step.code}</pre>
    {status === 'manual' && <div className="small" role="status">{lang === 'zh' ? '已选中，请按 ⌘C 或 Ctrl+C 复制。' : 'Selected. Press ⌘C or Ctrl+C to copy.'}</div>}
    {step.codexLogin && <CodexLoginHelp />}
  </li>
}

export function AgentSetup({ agent, name, pdfs, tokenMode, snippets, configure, listening }) {
  const { t, lang } = useI18n()
  const L = (zh, en) => lang === 'zh' ? zh : en
  const [queue, setQueue] = useState(false)
  const steps = setupSteps({ agent, name, pdfs, tokenMode, snippets, L })
  const chat = agent === 'mcp' ? L('外部助手', 'your assistant') : name
  const message = {
    title: L('在 '+chat+' 的对话框中发送消息', 'Send a message in '+chat),
    help: queue
      ? L('希望从 Miraleaf 分派任务时，发送下方指令并保持助手会话打开。看到「可接收任务」后再指派。', 'Send this instruction and keep the chat open. Assign tasks here once you see “Ready for tasks”.')
      : L('连接后直接在助手里提问即可。可以试试这个例子，无需接收任务。', 'Ask in the connected assistant. Try this example without starting a task listener.'),
    code: queue ? t('agentListenHint') : L('请用 Miraleaf 工具查看当前项目的主文档，概括主要内容，先不要修改文件。', 'Use Miraleaf to read the main manuscript of this project and summarize it. Leave the files unchanged.'),
    copy: queue ? L('复制消息','Copy message') : L('复制示例','Copy example'),
    chat: queue ? 'agent.prompt' : 'agent.direct',
  }
  if (configure && !steps.length) return <div className="small">{L('读取本机 PDF 需要本地连接。请先点击「生成令牌」，再按步骤配置。', 'Local PDFs need a local connection. Choose “Create token” to see the setup steps.')}</div>
  return <div className="agent-setup">
    {configure && <>
      {tokenMode && <div className="warn-box small">{L('连接配置中含有私人令牌，请勿发送到聊天框或分享给他人。', 'Your setup includes a private token. Keep it out of chats and do not share it.')}</div>}
      <ol>{steps.map((step, index) => <Step key={index} step={step} number={index + 1} />)}</ol>
    </>}
    <div className="segmented agent-modes">
      <button className={!queue?'on':''} aria-pressed={!queue} onClick={()=>setQueue(false)}>{L('直接在助手中提问','Ask in the assistant')}</button>
      <button className={queue?'on':''} aria-pressed={queue} onClick={()=>setQueue(true)}>{L('从 Miraleaf 指派任务（可选）','Assign from Miraleaf (optional)')}</button>
    </div>
    {queue && listening ? <p className="agent-step-ready">{L('助手正在接收本项目的任务。返回面板选择它即可指派。','Your assistant is listening. Select it in the panel to assign a task.')}</p> :
      <ol><Step key={message.chat} step={message} number={queue?'↳':'?'} /></ol>}
  </div>
}
