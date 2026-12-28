# Self-hosting

Self-host Miraleaf to run paper subscriptions, a reference library, and collaborative LaTeX projects on your own server without seat or usage limits. Use your own agent over [MCP](SDK.md#research-subscriptions-and-delivery) or configure DeepSeek for the built-in agent. The [desktop app](DESKTOP.md) compiles full papers on each user's computer. The server renders individual fragments such as TikZ figures and plots for the Visual view in the browser.

## Requirements

See [Security boundaries and deployment hardening](SECURITY.md) for firewall setup, container isolation, nginx rate limits, and optional Agent tool restrictions.

- 1 vCPU / 1–2 GB RAM is enough for a lab of ~20 people (the server never compiles a paper; agent sessions are the main load, plus short `pdflatex` runs for single fragments — two at a time by default).
- Docker, or Node.js ≥ 22.13 (≥ 24.9 for the DeepSeek Harness agent). A TeX distribution is optional: with `pdflatex` on the PATH the server renders fragments for the browser-only Visual view; without it that one feature is off.
- A DNS name and TLS certificate for anything beyond a laptop.

## Docker

```bash
git clone https://github.com/miraleaf/miraleaf.git && cd miraleaf
cp .env.example .env
#   MIRALEAF_PUBLIC_URL=https://miraleaf.example.org   # also the address in a pasted link's preview card (title, description, /og.png)
#   MIRALEAF_TRUST_PROXY=true
#   DEEPSEEK_API_KEY=...              # optional, for the built-in agent
#   MIRALEAF_REGISTRATION=invite        # after you created your own account
#   HTTPS_PROXY=http://proxy:3128         # optional: the library's lookups (arXiv, Crossref, PubMed, Open Library) go through it; NO_PROXY is honoured
#   GOOGLE_BOOKS_API_KEY=...              # optional: Chinese, Japanese and Korean books by ISBN in their own script
docker compose up -d --build
docker compose logs -f
```

For a local trial the defaults in `.env.example` work as they are. Visit [the sample](http://localhost:3000/demo) to edit without an account. This page keeps the sample in memory and never creates a project. Register the first account on your own machine before opening registration to others. It becomes the administrator.

The image contains a small TeX Live (LaTeX, TikZ/pgfplots, `algorithms`, `preview`; about 700 MB) used only for fragment rendering; build with `--build-arg MIRALEAF_TEX=0` to leave it out, or set `MIRALEAF_SNIPPETS=off` to keep it idle. To compile papers, users install the desktop app (macOS / Windows) and point it at your server's URL. Set `MIRALEAF_DESKTOP_DOWNLOAD_URL` if you publish the installers somewhere other than this repository's releases.

## GitHub repositories for paper projects

An owner or editor can use **Agent → GitHub repositories** to link public and private repositories on github.com. By default they can use a [fine-grained personal access token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) for a single selected repository. Choose **Contents → Read-only** and a short expiration. Keep credentials out of chat, manuscripts and MCP settings. Use HTTPS except for local testing on loopback.

For browser authorization and a repository picker, configure a [GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

1. Register the exact callback `https://your-host.example/api/github/callback` under the origin in `MIRALEAF_PUBLIC_URL`. Request read-only repository **Contents** and the automatic **Metadata** permission. Keep expiring user tokens enabled. Leave webhooks, setup redirects and automatic authorization during installation off. Allow installation by other accounts if the instance serves multiple organizations.
2. Set `MIRALEAF_GITHUB_APP_SLUG` (the name following `github.com/apps/`), `MIRALEAF_GITHUB_CLIENT_ID` and `MIRALEAF_GITHUB_CLIENT_SECRET` in the server environment. Restart the service. Use a dedicated App for this instance. Its private signing key is unnecessary.
3. In the project dialog, install the App on the selected repositories, connect your GitHub account, then pick a repository and the individual agents. GitHub organizations may require approval. After changing installation access, refresh the picker. Authorization uses session-bound, single-use state and PKCE. Complete it in the same browser within ten minutes, on the same server process.
4. Use **Check access** and compare the displayed commit with the default branch. Test the [agent tools](SDK.md#github-repository-access) from the chosen connection. Review GitHub App access periodically and revoke unnecessary tokens at GitHub.

Each read checks that the repository is still in the GitHub App installation. If its position in the list changes, Miraleaf checks the saved page and up to eight nearby pages of 100 repositories each. After large changes to an installation, you may need to unlink and select the repository again.

Credentials are stored encrypted in SQLite using AES-256-GCM. To supply a separate encryption key, set `MIRALEAF_GITHUB_ENCRYPTION_KEY` to 64 random hexadecimal digits before first use (generate with `openssl rand -hex 32`). Otherwise the first connection creates `github.key` in the private data directory with permissions 0600. Protect and back up that key separately from the database. Losing or changing it requires reconnection. Avoid logging request bodies, OAuth callback query strings or authorization headers at the proxy. Password recovery and administrative password resets remove GitHub credentials and links.

## Reverse proxy

`deploy/nginx.conf` is a complete example. Two things matter: WebSocket upgrades for `/collab/` and `/events/`, and `client_max_body_size` large enough for zip imports. `/mcp` should not be exposed (Miraleaf only accepts it from loopback anyway).

## One-command deploy to an existing server

On a Linux host with Docker Compose, nginx and certbot, `deploy/deploy-remote.sh` ships the committed tree over SSH. Point the DNS A record at the server first. The script creates a vhost and obtains a certificate or backs up the existing vhost before changing its upstream. `bash deploy/deploy-remote.sh --rollback` restores the previous nginx configuration. Database migrations may be one-way, so back up the data volume before upgrading.

### Keeping collaboration connected during updates

Use the remote deployment script for subsequent releases. The application keeps its original loopback port (`DEPLOY_PORT`) and Compose volume. Nginx forwards to a small TCP relay on `127.0.0.1:$DEPLOY_GATE_PORT`, by default the next port. Reserve both ports and route any additional public aliases through the relay. Direct Compose restarts and clients connecting straight to the application port bypass this protection.

1. The script checks a candidate container with isolated temporary data, no external network and no production credentials. It verifies both `/healthz` and `/api/config`. Failure leaves the current service running.
2. The relay forwards traffic to the current service until existing HTTP and WebSocket connections finish. After `DEPLOY_DRAIN_SECONDS` (90 by default), a busy release returns exit code 75 and the previous service keeps serving. Retry during a quiet period. A deployment lock also returns 75 if another update is running.
3. When idle, the relay holds incoming connections while Compose replaces the single SQLite and collaborative-document writer. It resumes forwarding after the real service passes both checks. A disconnected deployment process triggers automatic readiness checks. Queued requests are forwarded once. The relay returns HTTP 503 with `Retry-After` above 512 queued connections or after 45 seconds.

The temporary check cannot exercise a migration on real data. If the new service cannot start, inspect `docker compose logs superleaf` and correct the startup failure. The relay continues checking readiness. Restore an older release only together with a compatible database backup. The relay runs separately as `miraleaf-gate-$DEPLOY_PORT` on the default Compose network. Its control socket is accessible only inside its container.

```bash
cp deploy/example.deploy.env deploy/myserver.deploy.env    # git-ignored
set -a; . deploy/myserver.deploy.env; set +a
DEEPSEEK_API_KEY=sk-... bash deploy/deploy-remote.sh
```

## Bare metal

```bash
sudo apt install nodejs
git clone https://github.com/miraleaf/miraleaf.git /opt/miraleaf && cd /opt/miraleaf
npm ci && npm run build
cp .env.example .env && $EDITOR .env
sudo cp deploy/miraleaf.service /etc/systemd/system/ && sudo systemctl enable --now miraleaf
```

## Users

- The first account becomes admin. Create it from the shell before making the service public. `MIRALEAF_ADMIN_EMAILS` promotes matching accounts at each server start, including accounts with unverified addresses. Check that each listed account belongs to the intended administrator before setting it. Administrators can disable other accounts from *Account → Admin*.
- `MIRALEAF_REGISTRATION=open|invite|closed`. With `invite`, people can only sign up through a project invite link.
- `MIRALEAF_VISITORS=true` enables **Continue as a visitor** on the sign-in form when registration is open. After entering, visitors see the 24-hour retention notice on the project list. Set it to `false` to turn off new visits. A visitor never counts as the first registered account.
- Sign-up codes: with `MIRALEAF_SMTP_URL` set (`smtps://user:password@host:465`, or `smtp://…:587` with STARTTLS; any provider's SMTP service) and `MIRALEAF_MAIL_FROM`, signing up takes the code mailed to the address: *Send code* on the sign-up form, then the six digits with the name and password. A code is good for ten minutes and five tries; it can be asked for once a minute and five times a day per address, and ten times per 15 minutes per client address. One mailbox makes one account: case, `+tags` and Gmail's dots are ignored. The first account (whoever sets the server up) and accounts made from the shell need no code; accounts made before are left as they are (lib/email.mjs, `signup_codes`, `users.email_key`). Without an SMTP server signing up asks for no code.
- Invitations by mail: with the same SMTP server, a project's owner can send an invitation to an address from the *Share* dialog (beside *Create invite link*, which stays). The message is HTML with a plain-text copy and no images, in the inviter's interface language, and replies go to the inviter. Its link is mailed only, never shown to the owner, so signing up from it with that address needs no code; the open invitations list where each one went, and mailing the same address again ends the earlier link. Sharing a library collection with someone also tells them by mail. One person mails at most 30 invitations a day, and the same address about the same project or collection once a minute (lib/invite-mail.mjs, `invites.email`). Without an SMTP server only the link is offered.
- From the shell, `node bin/miraleaf.mjs user --email you@lab.org --password '…'` creates a user or resets an existing password. Add `--admin` only to grant administrator access. Use 8–200 characters.

### Account sessions

The desktop app renews its session after foreground use with a 365-day inactivity window. A browser session has a 90-day inactivity window and ends at most 365 days after sign-in. The client checks at startup and on foreground activity. The server advances the expiration at most once per day. Older valid sessions adopt the new policy on their first renewal. An expired session requires sign-in.

The renewal endpoint accepts a signed-in account cookie with its CSRF header. API tokens, visitors, background polling and collaboration heartbeats do not renew a session. The native iOS app keeps its fixed 30-day lifetime. Session storage and revocation use the same SQLite database as sign-in.

### Password recovery

With SMTP configured, choose *Forgot password?* on the sign-in screen. Use the exact email address on the account, including any `+tag`. Recovery works even when registration is closed. Only enabled password accounts marked as verified receive mail. The first account, accounts created by the administrator and accounts migrated from before email verification count as verified. Check these addresses before enabling SMTP. For accounts registered without verification, or on a server without SMTP, an administrator can reset the password from the shell after checking identity.

The eight-digit code lasts ten minutes and allows five attempts. A new code replaces the previous one. The server accepts up to ten requests per client IP in 15 minutes and sends at most once per minute and five times per day per account. The response is the same for missing, disabled and unverified accounts. Check server logs for delivery failures.

Email and command-line resets end all sessions and revoke access tokens and pending OAuth codes. Sign in again and reconnect integrations. A normal password change under *Account* keeps the current device signed in with a new session and preserves access tokens. All three paths cancel outstanding reset codes.

## Backups and upgrades

Everything is in `MIRALEAF_DATA_DIR` (`/data` in Docker). Back up with

```bash
sqlite3 data/miraleaf.sqlite ".backup 'backup-$(date +%F).sqlite'"
```

or stop the service and copy the directory. Upgrades: `git pull && docker compose up -d --build` (schema changes are applied on start).

**Keep a backup from before the first upgrade to [reverse history](ARCHITECTURE.md#reverse-history).** Startup converts saved versions in place and reclaims redundant full copies. An older server needs the pre-upgrade backup to read those versions. Installations that still use `superleaf.sqlite` should back up that file.

## Security notes

- The server never compiles a paper. For fragments it runs `pdflatex` with `\write18` disabled, TeX's paranoid file access (nothing outside the job's directory can be read or written), read-only copies of the project's files, a 25 s limit that kills the process tree, a 60 kB limit on the fragment, two runs at a time and a per-user budget (`MIRALEAF_SNIPPETS_PER_USER` new renders per 10 minutes; cached renders are free). Only project members can request or fetch a render. The desktop app compiles with `\write18` disabled and TeX's paranoid file access unless the user enables shell-escape, and runs LuaLaTeX only for projects its user has said they trust ([DESKTOP.md](DESKTOP.md#tex)).
- The same sandbox, limits and budget serve one more request, `POST /api/projects/:id/layout`: the project's preamble — with its own class and style files, which a fragment never loads — compiled around an empty skeleton, to read back how TeX lays the page out (docs/VISUAL.md). It runs `xelatex` for a project on that engine when it is installed, and only the measured numbers are kept, by the hash of the preamble and the style files. The server never runs LuaTeX: a document's `\directlua` has Lua's file functions, which `\write18` and the paranoid file access do not restrict (and `--safer`, which would, stops every LuaLaTeX document), so a LuaLaTeX preamble is laid out from the presets as on a server without TeX.
- The agent has no shell or filesystem; its project access is a per-session grant scoped to one project and one user.
- With `MIRALEAF_REGISTRATION=open` anyone who reaches the server can sign up and use the agent and reviewer rounds on your `DEEPSEEK_API_KEY` (a review round is roughly 150–250 thousand tokens), and the library's lookups go out from the server's address. A plain self-hosted install meters that use but caps nothing; a deployment sets its own limits with a plugin's `quota` (lib/plugins.mjs), which every model call asks first. Without one, on a server others can reach, use `invite` or `closed` unless you mean to offer it, and watch the key's usage. A turn's model calls are counted as they return, so one that fails or is cleared half way still counts, and `MIRALEAF_AI_MAX_SESSIONS_PER_USER` caps how many of the `MIRALEAF_AI_MAX_SESSIONS` agent runtimes one person's turns may hold (no cap by default) so that nobody takes them all.
- Sessions are HttpOnly, SameSite=Lax cookies plus a CSRF header; WebSocket upgrades check `Origin`. An open socket is checked again before every change it sends and on every heartbeat, and closed at once when its owner is removed from the project, signs out, changes their password, is disabled, or loses the token it was opened with; a member made a viewer keeps reading but can no longer write.
- Pages are served with a Content-Security-Policy that allows only the app's own scripts (no inline script, no `eval`), so markup that a collaborator's text turns into cannot run as script. A project's own files are served with `sandbox`.
- Sign-in failures are limited per address and account and per address overall, sign-ups per address. Behind nginx or another proxy set `MIRALEAF_TRUST_PROXY=true`, or every client counts as one address (the server logs a warning when it sees forwarded requests without it).
- Visitor work is stored on the server. The session cookie lets the same browser return until 24 hours after the visit started. Refreshing, closing a tab and reconnecting keep the original deadline. Clearing the cookie loses access. Ending a visit or reaching the deadline revokes access. The server removes expired work on startup and every 25 seconds in batches of 100, then reclaims unreferenced file blobs during normal garbage collection.
- Visitors can edit and export private projects and maintain a library. Limits are 10 projects, 500 items and 128 MiB of incoming uploads and edits per visit. The server throttles new visits by IP (10 per 15 minutes) and requests and collaboration traffic by session. Traffic counters reset on restart. Sharing, tokens, server AI, server TeX rendering and scheduled subscriptions require an account. Temporary limits do not apply to registered self-hosted accounts.
- Signing in or registering from that browser transfers the visitor's work and rotates the session. If the account already has a personal library, the imported one appears as a separate **Visitor library** so references keep their keys. If a deployment limits the target account and there is not enough room, the transfer is cancelled and the visit remains available until its original deadline.
- Removing a member ends the project's invite links, which they may still hold; the owner lists and revokes open links in the Share dialog.
- Access tokens are stored hashed; `ontology` tokens can only call the ontology API, `agent` tokens only the SDK routes (`/api/sdk/…`: read, comment, propose edits — never accept them; see [SDK.md](SDK.md)). The collaboration and event sockets take a session or a `full` token only. Token-based document sockets are read-only. Only a signed-in human editor or owner can accept or reject text and file proposals. A `full` token bound to a project reaches only that project's routes: not the account's tokens, password, project list, library or administration.
- Agents that connect by address alone get their token through OAuth (`lib/oauth.mjs`). Anyone can register a client and send a signed-in person a link to the consent page, so one click there never gives the account away: a `full` token is issued for one project only, `full` is never chosen beforehand by the request, and a client that waits on another site is shown as that site.
- Where the server sends mail, invitations are counted before they go out: 30 a day per person, 1,000 a day for everyone together, the same address about the same project once a minute; a mailed link lets one person in; and the inviter's name and the title are shown without any link in them. Sign-up codes are counted per mailbox, however the address is spelled.
- What the server scans in text a member wrote (citations and their sentences, a `.bib` file's entries, a results log, quotes held against the pages of a source) is bounded in time and size, as a search with a regular expression is: one request cannot hold the process.
