# Self-hosting

A self-hosted Miraleaf is the full product with no limits: collaboration, the agent (with your own DeepSeek key) and the ontology. Papers are compiled by each user's Miraleaf desktop app, not by the server — see [DESKTOP.md](DESKTOP.md). The server only renders single fragments (a TikZ picture, a plot) for people who open the Visual view in a plain browser.

## Requirements

- 1 vCPU / 1–2 GB RAM is enough for a lab of ~20 people (the server never compiles a paper; agent sessions are the main load, plus short `pdflatex` runs for single fragments — two at a time by default).
- Docker, or Node.js ≥ 22.13 (≥ 24.9 for the DeepSeek Harness agent). A TeX distribution is optional: with `pdflatex` on the PATH the server renders fragments for the browser-only Visual view; without it that one feature is off.
- A DNS name and TLS certificate for anything beyond a laptop.

## Docker

```bash
git clone https://github.com/miraleaf/miraleaf.git && cd miraleaf
cp .env.example .env
#   MIRALEAF_PUBLIC_URL=https://miraleaf.example.org
#   MIRALEAF_TRUST_PROXY=true
#   DEEPSEEK_API_KEY=sk-...
#   MIRALEAF_REGISTRATION=invite        # after you created your own account
#   HTTPS_PROXY=http://proxy:3128         # optional: the library's lookups (arXiv, Crossref, PubMed, Open Library) go through it; NO_PROXY is honoured
#   GOOGLE_BOOKS_API_KEY=...              # optional: Chinese, Japanese and Korean books by ISBN in their own script
docker compose up -d --build
docker compose logs -f
```

The image contains a small TeX Live (LaTeX, TikZ/pgfplots, `algorithms`, `preview`; about 700 MB) used only for fragment rendering; build with `--build-arg MIRALEAF_TEX=0` to leave it out, or set `MIRALEAF_SNIPPETS=off` to keep it idle. To compile papers, users install the desktop app (macOS / Windows) and point it at your server's URL; set `MIRALEAF_DESKTOP_DOWNLOAD_URL` if you publish the installers somewhere other than this repository's releases. `deploy/publish-installers.sh` hosts them on your own server under `/download/` (page, checksums, nginx location and the variable in one step).

## Reverse proxy

`deploy/nginx.conf` is a complete example. Two things matter: WebSocket upgrades for `/collab/` and `/events/`, and `client_max_body_size` large enough for zip imports. `/mcp` should not be exposed (Miraleaf only accepts it from loopback anyway).

## One-command deploy to an existing server

If the server already runs Docker, nginx and certbot, `deploy/deploy-remote.sh` ships the committed tree over SSH and builds and starts the container on `127.0.0.1:$DEPLOY_PORT`. When no vhost exists for `DEPLOY_DOMAIN` it creates one and obtains a certificate with certbot (point the DNS A record at the server first); when one exists it backs it up and switches its `proxy_pass`. Other sites on the server are not touched. `bash deploy/deploy-remote.sh --rollback` undoes the nginx change.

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

- The first account becomes admin. Admins see *Account → Admin* to disable users.
- `MIRALEAF_REGISTRATION=open|invite|closed`. With `invite`, people can only sign up through a project invite link.
- From the shell: `node bin/miraleaf.mjs user --email you@lab.org --password '…' --admin` creates a user or resets a password.

## Backups and upgrades

Everything is in `MIRALEAF_DATA_DIR` (`/data` in Docker). Back up with

```bash
sqlite3 data/miraleaf.sqlite ".backup 'backup-$(date +%F).sqlite'"
```

or stop the service and copy the directory. Upgrades: `git pull && docker compose up -d --build` (schema changes are applied on start).

## Security notes

- The server never compiles a paper. For fragments it runs `pdflatex` with `\write18` disabled, TeX's paranoid file access (nothing outside the job's directory can be read or written), read-only copies of the project's files, a 25 s limit that kills the process tree, a 60 kB limit on the fragment, two runs at a time and a per-user budget (`MIRALEAF_SNIPPETS_PER_USER` new renders per 10 minutes; cached renders are free). Only project members can request or fetch a render. The desktop app compiles with `\write18` disabled and TeX's paranoid file access unless the user enables shell-escape.
- The same sandbox, limits and budget serve one more request, `POST /api/projects/:id/layout`: the project's preamble — with its own class and style files, which a fragment never loads — compiled around an empty skeleton, to read back how TeX lays the page out (docs/VISUAL.md). It runs the project's engine when that engine is installed (`xelatex`, `lualatex`), and only the measured numbers are kept, by the hash of the preamble and the style files.
- The agent has no shell or filesystem; its project access is a per-session grant scoped to one project and one user.
- Sessions are HttpOnly, SameSite=Lax cookies plus a CSRF header; WebSocket upgrades check `Origin`.
- Access tokens are stored hashed; `ontology` tokens can only call the ontology API, `agent` tokens only the SDK routes (`/api/sdk/…`: read, comment, propose edits — never accept them; see [SDK.md](SDK.md)). The collaboration and event sockets take a session or a `full` token only.
