import { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useI18n } from '../i18n.js'
import { usage } from '../usage.js'
import './agent-setup.css'

// 本地 PDF 需要先下载客户端。其他连接依次给出终端命令、配置文件或 MCP 字段。
// 只有最后一项是要说给助手听的话，连接凭据绝不能拼入聊天内容。
function setupSteps({ agent, name, pdfs, tokenMode, snippets, t, L }) {
  const terminal = L('复制命令', 'Copy command')
  const copyConfig = L('复制配置', 'Copy settings')
  const address = L('复制地址', 'Copy URL')
  const chat = agent === 'mcp' ? L('你的 AI 助手', 'your AI assistant') : name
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
      '在电脑终端依次运行这两行命令。第一行添加当前项目，第二行打开浏览器授权。',
      'Run both lines in your terminal. The first adds this project. The second starts browser sign-in.')
    else help = L('在电脑终端粘贴命令并按回车，然后按助手提示授权。', 'Paste into your terminal, press Enter and follow the sign-in prompts in your assistant.')
    return { title: L(`在终端连接 ${name}`, `Connect ${name} in your terminal`), help, code, copy: terminal }
  })
  steps.push({
    title: L(`在${agent === 'mcp' ? '' : ' '}${chat} 的对话框中发送消息`, `Send a message in ${chat}`),
    help: L('连接后，将下面这段话粘贴到助手的聊天框并发送，让它开始领取和回复这个项目里的任务。', 'Once connected, paste this message into the assistant’s chat and send it. This tells it to pick up tasks from this project and reply.'),
    code: t('agentListenHint'), copy: L('复制消息', 'Copy message'), chat: true,
  })
  return steps
}

function Step({ step, number }) {
  const { lang } = useI18n()
  const [status, setStatus] = useState('')
  const content = useRef(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(step.code)
      usage(step.chat ? 'agent.prompt' : 'agent.config')
      setStatus('copied')
    } catch {
      const range = document.createRange()
      range.selectNodeContents(content.current)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      usage(step.chat ? 'agent.prompt' : 'agent.config','error')
      setStatus('manual')
    }
  }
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
  </li>
}

export function AgentSetup({ agent, name, pdfs, tokenMode, snippets }) {
  const { t, lang } = useI18n()
  const L = (zh, en) => lang === 'zh' ? zh : en
  const steps = setupSteps({ agent, name, pdfs, tokenMode, snippets, t, L })
  if (!steps.length) return <div className="small">{L('读取本机 PDF 需要本地连接。请先点击「生成令牌」，再按步骤配置。', 'Local PDFs need a local connection. Choose “Create token” to see the setup steps.')}</div>
  return <div className="agent-setup">
    {tokenMode
      ? <div className="warn-box small">{L('连接配置中含有私人令牌，请勿发送到聊天框或分享给他人。', 'Your setup includes a private token. Keep it out of chats and do not share it.')}</div>
      : <div className="small muted">{L('通过浏览器授权即可，无需生成令牌。已连接此项目可直接做第 2 步。', 'Use browser sign-in without creating a token. Already connected to this project? Skip to step 2.')}</div>}
    <ol>
      {steps.map((step, index) => <Step key={index} step={step} number={index + 1} />)}
    </ol>
    <p className="agent-step-ready">{L('保持助手会话打开。下方显示「可接收任务」后，就能在 Miraleaf 里指派任务了。', 'Keep the chat open. Once “Ready for tasks” appears below, you can assign tasks in Miraleaf.')}</p>
  </div>
}
