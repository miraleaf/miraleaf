import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { id, now } from './model.mjs'
import { canonicalEmail } from './email.mjs'

const schema = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL, password TEXT,
    created TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0
  );
  -- 访客也使用项目和文献的所有权检查。独立的期限不会随会话被清理而丢失。
  CREATE TABLE IF NOT EXISTS visitors (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS visitor_expiry ON visitors(expires);
  -- 仅个人会话可用。原件按块中转，桌面交回密文结果后立即清除原件。
  CREATE TABLE IF NOT EXISTS capture_desktops (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, recipient TEXT NOT NULL,
    kinds TEXT NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY(user_id,recipient)
  );
  CREATE TABLE IF NOT EXISTS capture_jobs (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient TEXT NOT NULL, sender TEXT NOT NULL, kind TEXT NOT NULL,
    parts INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL,
    lease TEXT, deadline INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
    failure TEXT, result BLOB, updated INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS capture_pending ON capture_jobs(user_id,recipient,state,updated);
  CREATE TABLE IF NOT EXISTS capture_parts (
    job TEXT NOT NULL REFERENCES capture_jobs(id) ON DELETE CASCADE, position INTEGER NOT NULL,
    data BLOB NOT NULL, PRIMARY KEY(job,position)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT NOT NULL, expires INTEGER NOT NULL, renew_until INTEGER
  );
  -- Codes mailed to an address before an account is made with it (lib/email.mjs): one live code per address, kept by hash.
  CREATE TABLE IF NOT EXISTS signup_codes (
    email TEXT PRIMARY KEY, hash TEXT NOT NULL, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS password_resets (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    hash TEXT NOT NULL, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS tokens (
    hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('ontology','library','agent','full')), created TEXT NOT NULL, last_used TEXT
  );
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL REFERENCES users(id),
    main TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'pdflatex', created TEXT NOT NULL, updated TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS members (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')), PRIMARY KEY (project_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS invites (
    hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('editor','viewer')), created_by TEXT NOT NULL REFERENCES users(id),
    expires INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, path TEXT NOT NULL,
    type TEXT NOT NULL, state BLOB NOT NULL, size INTEGER NOT NULL, updated TEXT NOT NULL, UNIQUE (project_id, path)
  );
  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_id TEXT REFERENCES files(id) ON DELETE CASCADE, parent_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
    author TEXT NOT NULL REFERENCES users(id), by_agent INTEGER NOT NULL DEFAULT 0,
    anchor TEXT, quote TEXT NOT NULL DEFAULT '', content TEXT NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    title TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL, created_by TEXT
  );
  CREATE TABLE IF NOT EXISTS edges (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    source TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE, target TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, kind, source, target)
  );
  CREATE TABLE IF NOT EXISTS versions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, label TEXT NOT NULL,
    author TEXT REFERENCES users(id), archive BLOB NOT NULL, auto INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, history_seq INTEGER
  );
  CREATE TABLE IF NOT EXISTS builds (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id TEXT,
    status TEXT NOT NULL, created TEXT NOT NULL, duration_ms INTEGER, pages INTEGER, log TEXT, issues TEXT, fingerprint TEXT
  );
  CREATE TABLE IF NOT EXISTS proposals (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id), file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    base TEXT NOT NULL, proposed TEXT NOT NULL, rationale TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'agent', status TEXT NOT NULL DEFAULT 'open', created TEXT NOT NULL, updated TEXT NOT NULL,
    comment_id TEXT, applied INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS agent_messages (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL, content TEXT NOT NULL, created TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_sessions (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    backend TEXT NOT NULL, session_id TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY (project_id, user_id, backend)
  );
  -- What people ask "the agent" in the app while the server has no model of its own: it waits here for an agent
  -- outside the server (lib/agent/requests.mjs). One queue per project and user.
  CREATE TABLE IF NOT EXISTS agent_requests (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('message','comment','review')),
    text TEXT NOT NULL, context TEXT, comment_id TEXT, options TEXT, message_id TEXT,
    status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','taken','done','failed')), taken_by TEXT, result TEXT,
    created TEXT NOT NULL, updated TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agent_request_queue ON agent_requests (project_id, user_id, status, created);
  -- Agent plugins people imported (lib/agent/agent-plugins.mjs): a person's own (scope user:<id>) or a project's (project:<id>),
  -- laid over the official and the server's plugins for their agents (lib/agent/playbooks.mjs). Text only.
  CREATE TABLE IF NOT EXISTS agent_plugins (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL, added_by TEXT REFERENCES users(id) ON DELETE SET NULL, name TEXT NOT NULL,
    version TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1, data TEXT NOT NULL,
    created TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE (scope, name)
  );
  CREATE TRIGGER IF NOT EXISTS agent_plugins_of_project AFTER DELETE ON projects BEGIN DELETE FROM agent_plugins WHERE scope = 'project:' || OLD.id; END;
  CREATE TRIGGER IF NOT EXISTS agent_plugins_of_user AFTER DELETE ON users BEGIN DELETE FROM agent_plugins WHERE scope = 'user:' || OLD.id; END;
  CREATE TABLE IF NOT EXISTS usage (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, month TEXT NOT NULL,
    ai_tokens INTEGER NOT NULL DEFAULT 0, compile_seconds REAL NOT NULL DEFAULT 0, PRIMARY KEY (user_id, month)
  );
  CREATE TABLE IF NOT EXISTS history (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    actor TEXT, action TEXT NOT NULL, detail TEXT NOT NULL, created TEXT NOT NULL, diff TEXT
  );
  -- Content-addressed binary assets. Historical bytes live in version_nodes.
  CREATE TABLE IF NOT EXISTS blobs (hash TEXT PRIMARY KEY, data BLOB NOT NULL, size INTEGER NOT NULL);
  -- Append-only log of Yjs updates since files.state was last compacted.
  CREATE TABLE IF NOT EXISTS file_updates (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE, data BLOB NOT NULL
  );
  -- 同一文件只保留一个指向当前内容的节点。旧节点按 newer 反向还原，删除的文件以空内容为基准。
  CREATE TABLE IF NOT EXISTS version_nodes (
    id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_id TEXT UNIQUE REFERENCES files(id), newer INTEGER UNIQUE REFERENCES version_nodes(id),
    hash TEXT NOT NULL, size INTEGER NOT NULL, delta BLOB, log_seq INTEGER,
    CHECK (file_id IS NULL OR newer IS NULL), CHECK (log_seq IS NULL OR file_id IS NOT NULL)
  );
  CREATE INDEX IF NOT EXISTS version_node_project ON version_nodes(project_id);
  -- Unchanged files share a node, even across renames.
  CREATE TABLE IF NOT EXISTS version_files (
    version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE, path TEXT NOT NULL, type TEXT NOT NULL,
    hash TEXT NOT NULL, size INTEGER NOT NULL, node_id INTEGER REFERENCES version_nodes(id), PRIMARY KEY (version_id, path)
  ) WITHOUT ROWID;
  -- The latest PDF a member compiled and shared with the project (bytes live in blobs).
  CREATE TABLE IF NOT EXISTS shared_pdfs (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, hash TEXT NOT NULL, size INTEGER NOT NULL, original_size INTEGER, pages INTEGER,
    fingerprint TEXT NOT NULL, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, created TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS shared_pdf_hash ON shared_pdfs (hash);
  CREATE INDEX IF NOT EXISTS file_update_file ON file_updates (file_id, seq);
  CREATE INDEX IF NOT EXISTS version_file_hash ON version_files (hash);
  CREATE TABLE IF NOT EXISTS insights (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, status TEXT NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS review_rounds (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
    venue TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL
  );
  -- Small per-project settings of single features (the submission profile, …): one JSON value per key.
  CREATE TABLE IF NOT EXISTS project_meta (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, key TEXT NOT NULL, value TEXT NOT NULL, updated TEXT NOT NULL,
    PRIMARY KEY (project_id, key)
  ) WITHOUT ROWID;
  -- A revision round: what a journal's reviewers sent back about a submitted version (lib/revisions.mjs).
  CREATE TABLE IF NOT EXISTS revisions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id),
    title TEXT NOT NULL, version_id TEXT REFERENCES versions(id) ON DELETE SET NULL, status TEXT NOT NULL DEFAULT 'open',
    data TEXT NOT NULL DEFAULT '{}', marked_hash TEXT, created TEXT NOT NULL, updated TEXT NOT NULL
  );
  -- One point a reviewer made in a round: comment_id is the thread it is discussed in, response is what the letter answers.
  CREATE TABLE IF NOT EXISTS revision_points (
    id TEXT PRIMARY KEY, revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, reviewer TEXT NOT NULL, editor INTEGER NOT NULL DEFAULT 0,
    number INTEGER NOT NULL, position INTEGER NOT NULL,
    text TEXT NOT NULL, comment_id TEXT REFERENCES comments(id) ON DELETE SET NULL,
    response TEXT NOT NULL DEFAULT '', response_by TEXT, created TEXT NOT NULL, updated TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS revision_point_round ON revision_points (revision_id, position);
  -- What accepting a proposal changed, kept so that a response letter can quote it: a settled proposal no longer holds its diff.
  CREATE TABLE IF NOT EXISTS proposal_changes (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, proposal_id TEXT NOT NULL,
    comment_id TEXT, point_id TEXT, path TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', before TEXT NOT NULL, after TEXT NOT NULL, user_id TEXT, created TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS proposal_change_thread ON proposal_changes (project_id, comment_id);
  -- What agents did in a project and what people made of it (lib/aiuse.mjs): the record an AI-use statement is drafted from.
  -- agent: who acted (lib/agent/identity.mjs, JSON); action: proposed, accepted, rejected, commented, used; purpose: the kind of work.
  CREATE TABLE IF NOT EXISTS ai_use (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    agent TEXT NOT NULL, action TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT 'editing', target TEXT, path TEXT, section TEXT NOT NULL DEFAULT '',
    words INTEGER NOT NULL DEFAULT 0, detail TEXT, created TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ai_use_project ON ai_use (project_id, created);
  -- Whether a cited work supports the sentence that cites it (lib/citecheck.mjs): one verdict per citation key and sentence,
  -- by the agent that read the source; an anchored comment carries a doubtful one to the authors.
  CREATE TABLE IF NOT EXISTS citation_checks (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, key TEXT NOT NULL, path TEXT NOT NULL,
    sentence_hash TEXT NOT NULL, sentence TEXT NOT NULL, verdict TEXT NOT NULL, quote TEXT NOT NULL DEFAULT '', page INTEGER, match TEXT,
    note TEXT NOT NULL DEFAULT '', agent TEXT, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, comment_id TEXT,
    created TEXT NOT NULL, UNIQUE (project_id, key, sentence_hash)
  );
  -- A file an agent offers as a whole (a figure its code made): a person accepts it in place of the file, or as a new one.
  CREATE TABLE IF NOT EXISTS file_proposals (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    path TEXT NOT NULL, hash TEXT NOT NULL, size INTEGER NOT NULL, type TEXT NOT NULL, base_hash TEXT, rationale TEXT NOT NULL DEFAULT '',
    run TEXT, agent TEXT, status TEXT NOT NULL DEFAULT 'open', created TEXT NOT NULL, updated TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS file_proposal_project ON file_proposals (project_id, status, created);
  -- OAuth for agents that connect by address alone (lib/oauth.mjs): clients that registered themselves, and the codes a
  -- person's consent gives them (kept by hash, a few minutes, once). What a client receives is an ordinary access token.
  CREATE TABLE IF NOT EXISTS oauth_clients (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created TEXT NOT NULL, last_used TEXT
  );
  CREATE TABLE IF NOT EXISTS oauth_codes (
    hash TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, scope TEXT NOT NULL, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, expires INTEGER NOT NULL
  );
  -- Library: saved papers, posts and pages. Metadata only — PDFs stay on people's own machines.
  -- A collection is the unit of sharing; every user has one personal collection that is never shared.
  CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    personal INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS collection_members (
    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')), PRIMARY KEY (collection_id, user_id)
  );
  -- Asked to join a collection, not yet a member: nobody's library takes in someone else's collection without their consent.
  CREATE TABLE IF NOT EXISTS collection_invites (
    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('editor','viewer')), invited_by TEXT REFERENCES users(id) ON DELETE SET NULL, created TEXT NOT NULL,
    PRIMARY KEY (collection_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS library_items (
    id TEXT PRIMARY KEY, collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    key TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL, added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE (collection_id, key)
  );
  CREATE TABLE IF NOT EXISTS library_zotero_migrations (
    collection_id TEXT PRIMARY KEY REFERENCES collections(id) ON DELETE CASCADE,
    owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL, folders TEXT NOT NULL, UNIQUE (owner, source)
  );
  CREATE TABLE IF NOT EXISTS library_zotero_records (
    collection_id TEXT NOT NULL REFERENCES library_zotero_migrations(collection_id) ON DELETE CASCADE,
    source_key TEXT NOT NULL, item_id TEXT NOT NULL UNIQUE REFERENCES library_items(id) ON DELETE CASCADE,
    data TEXT NOT NULL, PRIMARY KEY (collection_id, source_key)
  );
  CREATE TABLE IF NOT EXISTS library_folder_imports (
    collection_id TEXT PRIMARY KEY REFERENCES collections(id) ON DELETE CASCADE,
    owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL, folders TEXT NOT NULL, UNIQUE (owner, source)
  );
  -- 单篇阅读问答和共享标注分开存放。删除条目、退出文献集时一并清理。
  CREATE TABLE IF NOT EXISTS library_chat (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
    collection_id TEXT NOT NULL, user_id TEXT NOT NULL, created TEXT NOT NULL,
    question TEXT NOT NULL, page INTEGER, passage TEXT, answer TEXT NOT NULL,
    FOREIGN KEY (collection_id,user_id) REFERENCES collection_members(collection_id,user_id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS library_chat_history ON library_chat(item_id,user_id,created);
  -- 文献提问只属于提问人。保留发送时的论文顺序和标题，不保存 PDF 或全文。
  CREATE TABLE IF NOT EXISTS library_requests (
    id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, user_id TEXT NOT NULL,
    papers TEXT NOT NULL, question TEXT NOT NULL, previous_id TEXT, assignee TEXT,
    status TEXT NOT NULL DEFAULT 'waiting' CHECK(status IN ('waiting','taken','done','failed','cancelled')),
    holder TEXT, agent TEXT, progress TEXT, answer TEXT, created TEXT NOT NULL, updated TEXT NOT NULL,
    FOREIGN KEY (collection_id,user_id) REFERENCES collection_members(collection_id,user_id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS library_request_queue ON library_requests(user_id,status,created);
  CREATE TRIGGER IF NOT EXISTS library_request_paper_removed AFTER DELETE ON library_items WHEN OLD.kind='paper'
  BEGIN
    UPDATE library_requests SET status='cancelled',updated=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE collection_id=OLD.collection_id AND status IN ('waiting','taken')
      AND EXISTS (SELECT 1 FROM json_each(papers) WHERE json_extract(value,'$.id')=OLD.id);
  END;
  -- A subscription is private. Only an explicit save copies a paper into a collection.
  CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    config TEXT NOT NULL, next_run INTEGER, lease_until INTEGER NOT NULL DEFAULT 0,
    job TEXT, updated INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS subscriptions_due ON subscriptions(next_run);
  -- 撤销会使旧链接永久失效。关注者不能再次发布，已投递的论文独立保留。
  CREATE TABLE IF NOT EXISTS subscription_shares (
    feed TEXT PRIMARY KEY REFERENCES subscriptions(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, plan TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS subscription_follows (
    feed TEXT PRIMARY KEY REFERENCES subscriptions(id) ON DELETE CASCADE,
    token TEXT REFERENCES subscription_shares(token) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS subscription_follow_token ON subscription_follows(token);
  CREATE TABLE IF NOT EXISTS subscription_drafts (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    feed TEXT REFERENCES subscriptions(id) ON DELETE CASCADE, base TEXT,
    config TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS subscription_drafts_expiry ON subscription_drafts(expires);
  -- next_run 始终是调度器下次唤醒的时间。补发期间另存原期和正常日程。
  CREATE TABLE IF NOT EXISTS subscription_retries (
    feed TEXT PRIMARY KEY REFERENCES subscriptions(id) ON DELETE CASCADE,
    original INTEGER NOT NULL, regular INTEGER NOT NULL, attempt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS subscription_runs (
    id TEXT PRIMARY KEY, feed TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    started INTEGER NOT NULL, finished INTEGER NOT NULL, summary TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS subscription_history ON subscription_runs(feed, started DESC);
  -- 题名、DOI、仓库等别名共指一篇工作。仅主键行保留短摘要，供后续修订比较。
  CREATE TABLE IF NOT EXISTS subscription_screenings (
    feed TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    alias TEXT NOT NULL, work TEXT NOT NULL, state TEXT, version INTEGER, abstract TEXT,
    PRIMARY KEY(feed,alias)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS subscription_articles (
    id TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES subscription_runs(id) ON DELETE CASCADE,
    rank INTEGER NOT NULL, aliases TEXT NOT NULL, version INTEGER, data TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0, starred INTEGER NOT NULL DEFAULT 0,
    saved TEXT REFERENCES library_items(id) ON DELETE SET NULL,
    UNIQUE(run, rank)
  );
  CREATE INDEX IF NOT EXISTS subscription_saved ON subscription_articles(saved);
  -- 分开存放，简报、检索与收件箱的 JSON 不带图片字节。删除对应主题会一并清理。
  CREATE TABLE IF NOT EXISTS subscription_figures (
    article TEXT PRIMARY KEY REFERENCES subscription_articles(id) ON DELETE CASCADE,
    preview BLOB NOT NULL, thumb BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS subscription_figure_refs (
    article TEXT PRIMARY KEY REFERENCES subscription_articles(id) ON DELETE CASCADE,
    original TEXT NOT NULL REFERENCES subscription_articles(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS subscription_figure_origin ON subscription_figure_refs(original);
  -- 原文删除时，让一份仍保留的论文接管图片，其余副本改指向它。
  -- 接管者原有的引用会由外键级联清除，最后一份论文删除时释放所有图片字节。
  CREATE TRIGGER IF NOT EXISTS subscription_retain_figure BEFORE DELETE ON subscription_articles
  WHEN EXISTS(SELECT 1 FROM subscription_figure_refs WHERE original=OLD.id) BEGIN
    UPDATE subscription_figures SET article=(SELECT min(article) FROM subscription_figure_refs WHERE original=OLD.id)
      WHERE article=OLD.id;
    UPDATE subscription_figure_refs SET original=(SELECT min(article) FROM subscription_figure_refs WHERE original=OLD.id)
      WHERE original=OLD.id AND article<>(SELECT min(article) FROM subscription_figure_refs WHERE original=OLD.id);
  END;
  CREATE TABLE IF NOT EXISTS library_links (
    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    source TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE, target TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created TEXT NOT NULL, PRIMARY KEY (collection_id, kind, source, target)
  );
  -- Highlights and notes made while reading an item's PDF (positions only; the PDF itself is never here). Shared like the item.
  CREATE TABLE IF NOT EXISTS library_annotations (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE, author TEXT REFERENCES users(id) ON DELETE SET NULL,
    page INTEGER, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL
  );
  -- Collections linked for browsing. Linking never changes a project file.
  CREATE TABLE IF NOT EXISTS project_collections (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    added_by TEXT REFERENCES users(id) ON DELETE SET NULL, created TEXT NOT NULL, PRIMARY KEY (project_id, collection_id)
  );
  CREATE INDEX IF NOT EXISTS collection_projects ON project_collections(collection_id);
  -- 旧挂载仅生成书目。只有所有者主动绑定的范围才可供项目写作者阅读。
  CREATE TABLE IF NOT EXISTS project_library_links (
    project_id TEXT NOT NULL, collection_id TEXT NOT NULL, folder TEXT,
    PRIMARY KEY (project_id, collection_id),
    FOREIGN KEY (project_id, collection_id) REFERENCES project_collections(project_id, collection_id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS project_library_feeds (
    project_id TEXT NOT NULL, collection_id TEXT NOT NULL, feed TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, collection_id, feed),
    FOREIGN KEY (project_id, collection_id) REFERENCES project_library_links(project_id, collection_id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS feed_projects ON project_library_feeds(feed);
  CREATE TABLE IF NOT EXISTS project_library_hidden (
    project_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (project_id, user_id),
    FOREIGN KEY (project_id, user_id) REFERENCES members(project_id, user_id) ON DELETE CASCADE
  );
  -- A source's reference list, read from its PDF where the PDF is (title, arXiv id, DOI, year per entry).
  CREATE TABLE IF NOT EXISTS library_references (
    item_id TEXT PRIMARY KEY REFERENCES library_items(id) ON DELETE CASCADE, data TEXT NOT NULL, count INTEGER NOT NULL, updated TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS library_annotation_item ON library_annotations (item_id);
  CREATE INDEX IF NOT EXISTS collection_member_user ON collection_members (user_id);
  CREATE INDEX IF NOT EXISTS library_item_collection ON library_items (collection_id, updated);
  CREATE TABLE IF NOT EXISTS web_cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS member_user ON members (user_id);
  CREATE INDEX IF NOT EXISTS project_owner ON projects (owner);
  CREATE INDEX IF NOT EXISTS collection_owner ON collections (owner);
  CREATE INDEX IF NOT EXISTS file_project ON files (project_id);
  CREATE INDEX IF NOT EXISTS comment_project ON comments (project_id, created);
  CREATE INDEX IF NOT EXISTS node_project ON nodes (project_id);
  CREATE INDEX IF NOT EXISTS version_project ON versions (project_id, created);
  CREATE INDEX IF NOT EXISTS build_project ON builds (project_id, created);
  CREATE INDEX IF NOT EXISTS proposal_project ON proposals (project_id, status, created);
  CREATE INDEX IF NOT EXISTS message_project ON agent_messages (project_id, user_id, created);
  CREATE INDEX IF NOT EXISTS event_project ON history (project_id, seq);
  CREATE INDEX IF NOT EXISTS event_created ON history (project_id, created);
`

export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  // An install from before the project was renamed Miraleaf keeps its database where it is.
  const file = existsSync(join(dir, 'superleaf.sqlite')) && !existsSync(join(dir, 'miraleaf.sqlite')) ? 'superleaf.sqlite' : 'miraleaf.sqlite'
  const db = new DatabaseSync(join(dir, file))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;')
  // A database from before the AI-use record: what agents had done is carried into it once (below), without the agents' names.
  const earlierProjects = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='proposals'").get()) && !db.prepare("SELECT 1 FROM sqlite_master WHERE name='ai_use'").get()
  db.exec(schema)
  if (!db.prepare('PRAGMA table_info(sessions)').all().some(column => column.name === 'renew_until')) db.exec('ALTER TABLE sessions ADD COLUMN renew_until INTEGER')
  // files.hash: content address. Text files keep their Yjs state in files.state; binary files keep bytes in blobs.
  if (!db.prepare('PRAGMA table_info(files)').all().some(column => column.name === 'hash')) db.exec('ALTER TABLE files ADD COLUMN hash TEXT')
  db.exec('CREATE INDEX IF NOT EXISTS file_hash ON files (hash)')
  if (!db.prepare('PRAGMA table_info(builds)').all().some(column => column.name === 'fingerprint')) db.exec('ALTER TABLE builds ADD COLUMN fingerprint TEXT')
  if (!db.prepare('PRAGMA table_info(history)').all().some(column => column.name === 'diff')) db.exec('ALTER TABLE history ADD COLUMN diff TEXT')
  db.exec(`CREATE INDEX IF NOT EXISTS history_from_node ON history(json_extract(diff,'$.fromNode')) WHERE json_extract(diff,'$.fromNode') IS NOT NULL;
    CREATE INDEX IF NOT EXISTS history_to_node ON history(json_extract(diff,'$.toNode')) WHERE json_extract(diff,'$.toNode') IS NOT NULL`)
  if (!db.prepare('PRAGMA table_info(versions)').all().some(column => column.name === 'history_seq')) db.exec('ALTER TABLE versions ADD COLUMN history_seq INTEGER')
  if (!db.prepare('PRAGMA table_info(version_files)').all().some(column => column.name === 'node_id')) db.exec('ALTER TABLE version_files ADD COLUMN node_id INTEGER REFERENCES version_nodes(id)')
  db.exec('CREATE INDEX IF NOT EXISTS version_file_node ON version_files(node_id)')
  if (!db.prepare('PRAGMA table_info(projects)').all().some(column => column.name === 'share_pdf')) db.exec('ALTER TABLE projects ADD COLUMN share_pdf INTEGER NOT NULL DEFAULT 1')
  if (!db.prepare('PRAGMA table_info(proposals)').all().some(column => column.name === 'comment_id')) db.exec('ALTER TABLE proposals ADD COLUMN comment_id TEXT; ALTER TABLE proposals ADD COLUMN applied INTEGER NOT NULL DEFAULT 0')
  // collections.aspects: the questions its comparison table asks (JSON; NULL = the defaults). library_links.aspect: which one a link answers.
  // users.email_verified: when the address was shown to be the person's (a sign-up code); email_key: the mailbox it names
  // (canonicalEmail), one account each where sign-ups need a code. Accounts from before count as shown: they were never asked.
  if (!db.prepare('PRAGMA table_info(users)').all().some(column => column.name === 'email_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified TEXT; ALTER TABLE users ADD COLUMN email_key TEXT')
    const update = db.prepare('UPDATE users SET email_verified=created, email_key=? WHERE id=?')
    for (const user of db.prepare('SELECT id, email FROM users').all()) update.run(user.email ? canonicalEmail(user.email) : null, user.id)
  }
  db.exec('CREATE INDEX IF NOT EXISTS user_email_key ON users (email_key)')
  // The languages a person chose on the Account page: the interface's (null until chosen: the browser keeps its own) and
  // the one agents write in (English unless chosen).
  if (!db.prepare('PRAGMA table_info(users)').all().some(column => column.name === 'ui_language')) {
    db.exec("ALTER TABLE users ADD COLUMN ui_language TEXT; ALTER TABLE users ADD COLUMN agent_language TEXT NOT NULL DEFAULT 'en'")
  }
  if (!db.prepare('PRAGMA table_info(collections)').all().some(column => column.name === 'aspects')) db.exec('ALTER TABLE collections ADD COLUMN aspects TEXT')
  if (!db.prepare('PRAGMA table_info(subscription_articles)').all().some(column => column.name === 'starred')) db.exec('ALTER TABLE subscription_articles ADD COLUMN starred INTEGER NOT NULL DEFAULT 0')
  if (!db.prepare('PRAGMA table_info(library_links)').all().some(column => column.name === 'aspect')) db.exec('ALTER TABLE library_links ADD COLUMN aspect TEXT')
  // An invitation mailed to someone keeps the address it went to.
  if (!db.prepare('PRAGMA table_info(invites)').all().some(column => column.name === 'email')) db.exec('ALTER TABLE invites ADD COLUMN email TEXT')
  // Revision rounds grew these columns while they were being built: a database opened by a revision in between gets them.
  for (const [table, column, type] of [['revisions', 'marked_hash', 'TEXT'], ['revision_points', 'editor', 'INTEGER NOT NULL DEFAULT 0'], ['proposal_changes', 'location', "TEXT NOT NULL DEFAULT ''"], ['proposal_changes', 'point_id', 'TEXT']]) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(found => found.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }
  db.exec('CREATE INDEX IF NOT EXISTS proposal_change_point ON proposal_changes (project_id, point_id)')
  // Which agent made a proposal or a comment (lib/agent/identity.mjs, JSON), and what an access token's client said it is
  // when it connected (MCP clientInfo, and the model it named): the AI-use record files what they do under it.
  for (const [table, column] of [['proposals', 'agent'], ['comments', 'agent'], ['tokens', 'client']]) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(found => found.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`)
  }
  if (earlierProjects) {
    // Proposals and comments agents made before the record began: counted, under an agent nobody noted the name of.
    const unrecorded = '{"kind":"unrecorded","name":"AI agent"}'
    db.exec(`INSERT INTO ai_use (id,project_id,user_id,agent,action,purpose,target,path,words,created)
        SELECT lower(hex(randomblob(16))), p.project_id, p.user_id, '${unrecorded}', 'proposed', 'editing', p.id, f.path, 0, p.created FROM proposals p LEFT JOIN files f ON f.id=p.file_id WHERE p.source='agent';
      INSERT INTO ai_use (id,project_id,user_id,agent,action,purpose,target,path,words,created)
        SELECT lower(hex(randomblob(16))), p.project_id, p.user_id, '${unrecorded}', 'accepted', 'editing', p.id, f.path, 0, p.updated FROM proposals p LEFT JOIN files f ON f.id=p.file_id WHERE p.source='agent' AND p.applied > 0;
      INSERT INTO ai_use (id,project_id,user_id,agent,action,purpose,target,path,words,created)
        SELECT lower(hex(randomblob(16))), p.project_id, p.user_id, '${unrecorded}', 'rejected', 'editing', p.id, f.path, 0, p.updated FROM proposals p LEFT JOIN files f ON f.id=p.file_id WHERE p.source='agent' AND p.status='rejected' AND p.applied = 0;
      INSERT INTO ai_use (id,project_id,user_id,agent,action,purpose,target,words,created)
        SELECT lower(hex(randomblob(16))), project_id, author, '${unrecorded}', 'commented', CASE WHEN content LIKE '【%' THEN 'review' ELSE 'comments' END, id, 0, created FROM comments WHERE by_agent=1;`)
  }
  // tokens.scope gained 'library', then 'agent': SQLite cannot alter a CHECK constraint, so the table is rebuilt once for each.
  if (!/'agent'/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='tokens'").get().sql)) {
    db.exec('PRAGMA foreign_keys = OFF')
    db.exec(`BEGIN;
      ALTER TABLE tokens RENAME TO tokens_old;
      CREATE TABLE tokens (
        hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL,
        scope TEXT NOT NULL CHECK (scope IN ('ontology','library','agent','full')), created TEXT NOT NULL, last_used TEXT
      );
      INSERT INTO tokens SELECT hash,id,user_id,project_id,name,scope,created,last_used FROM tokens_old;
      DROP TABLE tokens_old;
      COMMIT;`)
    db.exec('PRAGMA foreign_keys = ON')
  }
  // 放在旧版 tokens 表迁移之后，避免外键随临时表一起被改名。
  db.exec(`
    CREATE TABLE IF NOT EXISTS github_accounts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      github_id INTEGER NOT NULL, login TEXT NOT NULL, secret TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS github_bindings (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, user_id TEXT NOT NULL,
      repo_id INTEGER NOT NULL, name TEXT NOT NULL, private INTEGER NOT NULL, branch TEXT NOT NULL,
      installation INTEGER, page INTEGER, secret TEXT, builtin INTEGER NOT NULL DEFAULT 0,
      UNIQUE(project_id,user_id,repo_id),
      FOREIGN KEY(project_id,user_id) REFERENCES members(project_id,user_id) ON DELETE CASCADE,
      CHECK ((installation IS NOT NULL AND page IS NOT NULL AND secret IS NULL)
          OR (installation IS NULL AND page IS NULL AND secret IS NOT NULL))
    );
    CREATE TABLE IF NOT EXISTS github_agents (
      binding_id TEXT NOT NULL REFERENCES github_bindings(id) ON DELETE CASCADE,
      token_id TEXT NOT NULL REFERENCES tokens(id) ON DELETE CASCADE,
      PRIMARY KEY(binding_id,token_id)
    );
    CREATE TRIGGER IF NOT EXISTS github_downgrade AFTER UPDATE OF role ON members
    WHEN NEW.role='viewer' BEGIN
      DELETE FROM github_bindings WHERE project_id=NEW.project_id AND user_id=NEW.user_id;
    END;
  `)
  // Node 22.14 has no DatabaseSync.isTransaction. Nested synchronous
  // operations share the outer commit and roll back together on every version.
  let inTransaction = false
  // 以读者的日历日分组，夏令时切换日可能有 23 或 25 小时。
  let calendar, zone
  db.function('delivery_day', {deterministic:true}, (ms, tz) => {
    if (zone !== tz) {
      calendar = new Intl.DateTimeFormat('sv-SE',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'})
      zone = tz
    }
    return calendar.format(ms)
  })
  const statements = new Map()
  const prepare = query => {
    let statement = statements.get(query)
    if (!statement) {
      statement = db.prepare(query)
      statements.set(query, statement)
    }
    return statement
  }
  const sql = {
    db,
    get: (query, ...args) => prepare(query).get(...args),
    all: (query, ...args) => prepare(query).all(...args),
    run: (query, ...args) => prepare(query).run(...args),
    hasAccounts: () => Boolean(sql.get('SELECT 1 FROM users WHERE id NOT IN (SELECT user_id FROM visitors) LIMIT 1')),
    transaction(action) {
      if (inTransaction || db.isTransaction) return action()
      db.exec('BEGIN IMMEDIATE')
      inTransaction = true
      try {
        const result = action()
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      } finally {
        inTransaction = false
      }
    },
    event(project, actor, action, detail = {}, diff = null) {
      // 与事件一起写入。列表只取摘要，展开时才读取当时的改动。
      sql.run('INSERT INTO history (project_id,actor,action,detail,created,diff) VALUES (?,?,?,?,?,?)',
        project, actor ?? null, action, JSON.stringify(detail), now(), diff ? JSON.stringify(diff) : null)
    },
    /** `verified`: the address is known to be the person's (a sign-up code was given, or an admin made the account). */
    addUser({ email = null, name, password = null, isAdmin = false, verified = false, uiLanguage = null }) {
      const user = { id: id(), email, name, uiLanguage, agentLanguage: 'en' }
      sql.run('INSERT INTO users (id,email,name,password,created,is_admin,email_verified,email_key,ui_language) VALUES (?,?,?,?,?,?,?,?,?)',
        user.id, email, name, password, now(), isAdmin ? 1 : 0, verified ? now() : null, email ? canonicalEmail(email) : null, uiLanguage)
      return user
    },
    member(project, user) {
      return sql.get('SELECT role FROM members WHERE project_id=? AND user_id=?', project, user)?.role
    },
    graph(project) {
      const nodes = sql.all('SELECT id,kind,title,data,created FROM nodes WHERE project_id=? ORDER BY rowid', project)
        .map(({ data, ...node }) => ({ ...JSON.parse(data), ...node }))
      const edges = sql.all('SELECT kind,source AS "from",target AS "to" FROM edges WHERE project_id=?', project)
      return { nodes, edges }
    },
    putNode(project, node, actor = null) {
      const { id: nodeId = id(), kind, title, ...data } = node
      sql.run('INSERT INTO nodes (id,project_id,kind,title,data,created,created_by) VALUES (?,?,?,?,?,?,?)',
        nodeId, project, kind, title, JSON.stringify(data), now(), actor)
      return { id: nodeId, kind, title, ...data }
    },
    addUsage(user, field, amount) {
      const month = now().slice(0, 7)
      const column = field === 'ai_tokens' ? 'ai_tokens' : 'compile_seconds'
      sql.run(`INSERT INTO usage (user_id,month,${column}) VALUES (?,?,?)
        ON CONFLICT(user_id,month) DO UPDATE SET ${column}=${column}+excluded.${column}`, user, month, amount)
    },
    usage(user) {
      return sql.get('SELECT ai_tokens AS aiTokens, compile_seconds AS compileSeconds FROM usage WHERE user_id=? AND month=?',
        user, now().slice(0, 7)) ?? { aiTokens: 0, compileSeconds: 0 }
    },
    close: () => db.close(),
  }
  return sql
}
