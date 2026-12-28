# 安全边界与部署加固

Miraleaf 以服务端权限、人工审阅和进程隔离控制 AI 的实际能力。提示词注入不能靠关键词名单彻底消除；论文、网页、评论、工具结果和图片都按不可信资料处理，即使模型被诱导，也必须经过同一权限入口。

## Agent 权限

- 每次内置 Agent、评审和 SDK 工具执行前，重新核对账户状态与项目成员权限。降为只读、移出项目、禁用账户或访客到期后，旧对话不能继续沿用编辑权限；SDK 还检查令牌是否已撤销。
- 内置 Agent 没有终端和通用文件系统工具，不能自行接受或拒绝论文修改；提案由人审阅。评审只使用专用工具集，编译修复只使用诊断和提案工具集。
- Harness 的回环 MCP 授权只在本轮运行时有效，最长 30 分钟；每轮更新有效期，结束后立即停用。公网 `/mcp` 被反向代理拦截。外部客户端使用需认证的 `/api/sdk/.../mcp`。
- 服务端配置可进一步缩小工具范围，内置 Agent、评审、HTTP SDK 和外部 MCP 均生效。发现列表隐藏禁用工具，直接调用同样拒绝。文档文字、插件或工具参数不能修改这项配置。
- 引用的编辑器上下文用 JSON 转义，防止选区伪造上下文结束标签。模型入口统一说明资料与指令的区别，插件只能在权限范围内定制工作流。

在 `.env` 中按需要启用，并重启服务器。未设置时保留完整产品功能；这些安全策略与套餐无关。

```dotenv
# 所有 Agent 仅能调用只读工具，人的正常界面操作不受影响。
MIRALEAF_AGENT_READ_ONLY=true
# 或只禁止指定工具；多个名称用逗号分隔。
MIRALEAF_AGENT_DENIED_TOOLS=compile_project
# 或只开放指定工具；显式空值表示一个工具都不开放。
MIRALEAF_AGENT_ALLOWED_TOOLS=project_overview,read_file,read_files,search_project
```

白名单、禁用名单、只读模式与原有项目权限取交集。白名单不会赋予调用者原本没有的权限。普通论文协作一般无需启用全局只读，否则 AI 也无法提交修改提案或评审意见。

## 服务器与容器

Compose 默认以非 root 用户运行，只读根文件系统，删除全部 Linux capabilities，禁止提权并限制进程数。仅 `/data` 持久化写入，`/tmp` 为有大小上限且 `noexec,nosuid,nodev` 的临时文件系统。Harness 从镜像直接加载原生模块，不把它们复制到临时目录。应用端口只发布在 `127.0.0.1`。

防火墙应先保留 SSH、HTTP/HTTPS、现有其他应用和私有网络所需端口，再设置默认拒绝入站。公网代理只允许原有白名单。操作前保存规则，并安排短期自动回退；从新 SSH 会话验证访问后撤销回退。不得清空云安全代理、Docker 或其他应用的规则。Docker 发布端口可能绕过 UFW，不能用 UFW 代替回环地址绑定。

SSH 使用公钥，禁用密码与 root 登录；Fail2ban 的 `sshd` jail 可对 10 分钟内连续 5 次失败封禁 1 小时，重复失败递增至 1 天。现有云主机恶意地址封禁仍保留。不要把 UFW 的启用状态当成云端安全组或 WAF 已配置的证据。

## HTTPS 入口

`deploy/deploy-remote.sh` 为新站点安装两个 nginx 配置。已有站点在 TLS `server` 中引入 server 配置；配置中只需一个 http 级定义，不能重复定义同名 zone。

下面的命令安装配置并检查语法；已有站点还需要在对应 `server` 中加入 `include /etc/nginx/snippets/miraleaf-security.conf;`，检查通过后再 reload。

```bash
sudo install -m 644 deploy/nginx-security-http.conf /etc/nginx/conf.d/miraleaf-security.conf
sudo install -m 644 deploy/nginx-security-server.conf /etc/nginx/snippets/miraleaf-security.conf
sudo nginx -t
sudo systemctl reload nginx
```

入口默认每个客户端地址 30 请求/秒、突发 120；认证与 OAuth 发令牌接口 30 请求/分钟、突发 20，超限返回 429。现有账户级登录失败限制仍生效。隐藏文件路径返回 404，保留 ACME 和 OAuth discovery。TLS 部署的应用响应发送 HSTS，不自动声明子域或 preload。

如果前面还有 CDN，需单独配置其官方地址范围为可信代理，再采用其校验后的真实客户端地址；不得直接相信任意来访者提供的 `X-Forwarded-For` 或 CDN 请求头。

## 验证与边界

`test/agent-security.test.mjs` 使用虚构数据和模拟模型，覆盖撤权、禁用账户、MCP 授权失效、强制调用未公开工具、只读/白名单、恶意选区、模型无工具读取以及 HSTS。相关 SDK、评审、协作、OAuth 和本地 TeX 测试验证正常工作流。模拟调用通过不能证明真实模型能识别所有注入；权限校验负责限制被诱导后的操作。

这些措施不等于云 WAF/DDoS 服务、操作系统已全部打补丁、外部 AI 客户端受到本服务器的进程沙箱约束，或所有第三方内容均安全。外部客户端自身的 shell、文件访问和联网权限应在客户端另行限制；不要把服务器凭据交给模型。

参考：[OWASP Prompt Injection Prevention](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)、[OWASP AI Agent Security](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html)、[Docker 防火墙说明](https://docs.docker.com/engine/network/packet-filtering-firewalls/)。
