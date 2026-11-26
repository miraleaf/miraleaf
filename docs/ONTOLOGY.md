# The experiment ⇄ code ⇄ paper ontology

Papers make claims; experiments are supposed to back them. In practice the link lives in someone's head, a spreadsheet, or a W&B dashboard nobody re-checks after the last rewrite. Miraleaf records it as a small typed graph inside the project and keeps it honest while the text changes.

## Model

| Node | Meaning | Key fields |
|---|---|---|
| **claim** | a statement in the paper | anchored text range (survives edits), title |
| **artifact** | a figure, table, metric file or other result | `file`, `label` (e.g. `tab:main`), `metrics` |
| **run** | one experiment execution | `runId`, `config`, `metrics`, `source` (W&B / MLflow URL) |
| **commit** | the code version | `commit` sha, `repo`, optional `path` |
| **dataset** | data version | `version`, `source` |

| Edge | From → to |
|---|---|
| `supports` | artifact → claim |
| `produces` | run → artifact |
| `uses_commit` | run → commit |
| `uses_dataset` | run → dataset |
| `implements` | commit → claim (code that implements a described method) |

Export (`GET /api/projects/:id/ontology.jsonld`, or the ⤓ button) maps this onto [W3C PROV-O](https://www.w3.org/TR/prov-o/): runs are `prov:Activity`, everything else `prov:Entity`; `produces` becomes `prov:wasGeneratedBy`, `uses_*` become `prov:used`, and `sl:supportedBy` / `sl:implementedBy` carry the paper-specific relations.

## Checks

The Graph panel runs these on every change:

- **claim-unsupported** — a claim with no supporting artifact.
- **number-mismatch** — a number in the claim's *current* text (e.g. `68.4\%`) does not match any metric of its supporting artifacts or their runs (fractions are compared ×100 too, at the precision written in the paper).
- **claim-drift** / **claim-deleted** — the anchored sentence was edited or removed after it was linked.
- **run-no-commit** — a run without a code version is not reproducible (not asked of a run its loop discarded or that crashed).
- **claim-confirmed-changed** — a claim a person confirmed was edited since: it is confirmed for the text it had, not this one.
- **claim-check-failed** — an agent held the claim to its evidence and found it inconsistent or unbacked (its note says why).
- **artifact-no-run** — a result with no recorded run.
- **figure-unregistered** — an `\includegraphics` target that is not an artifact.
- **suggestions** — a claim that `\ref`s a labelled artifact but is not linked to it; one click links them.

## Logging runs from code

Create a token with scope `ontology` (Account → Access tokens; optionally restricted to one project). Such a token can only call the ontology API.

```bash
export MIRALEAF_URL=https://miraleaf.example.org
export MIRALEAF_PROJECT=<project id from the URL>
export MIRALEAF_TOKEN=ml_...
```

Python (copy `sdk/miraleaf_logger.py` next to your code — any instance also serves it at `/sdk/miraleaf_logger.py`; standard library only):

```python
from miraleaf_logger import log_run
log_run("sweep-17/run-3", metrics={"acc": 0.684, "loss": 0.21}, config=vars(args),
        datasets=[("miniImageNet", "v2-2024")],
        artifacts=[{"title": "Mask-ratio curve", "file": "figures/mask-ratio.tex", "label": "fig:ratio"}])
```

CLI (from the training repository so the current git commit is recorded):

```bash
node path/to/Miraleaf/bin/miraleaf.mjs log-run --run-id sweep-17/run-3 \
  --metric acc=0.684 --config lr=3e-4 --dataset miniImageNet@v2-2024 \
  --artifact "Main table=results/main.csv#tab:main"
```

HTTP:

```http
POST /api/projects/:id/ontology/runs
Authorization: Bearer ml_...
{ "runId": "...", "metrics": {...}, "config": {...},
  "commit": { "commit": "<sha>", "repo": "https://github.com/org/repo" },
  "datasets": [{ "title": "...", "version": "..." }],
  "artifacts": [{ "title": "...", "file": "...", "label": "...", "metrics": {...}, "supports": ["<claim id>"] }] }
```

Ingest is idempotent: the same `runId` updates metrics; commits are matched by sha, datasets by title+version, artifacts by file or title. `{ "runs": [...] }` sends up to 2000 runs at once.

### A loop's whole log

An experiment loop in the style of autoresearch appends a row per experiment to a `results.tsv` (commit, metric, memory, keep / discard / crash, description). The whole file goes in at once, and again as it grows (`shared/runlog.js`):

```bash
node path/to/Miraleaf/bin/miraleaf.mjs log-run --from results.tsv     # also any CSV / TSV with a header row, or JSON Lines
```

```python
from miraleaf_logger import log_runs_from
log_runs_from("results.tsv")
```

Columns are read by name: an id (`run`, `run_id`, `id`, `name`), a commit (`commit`, `sha`), a status (`status`), a description (`description`, `summary`, `note`); every other numeric column is a metric, every other column a setting. A row without an id is named after the file and its line (`results#12`), which stays the same while the file only grows, so logging it again updates the runs it had and adds the new ones. A kept run is linked to its commit (with the repository's address when the command runs in a git checkout); a discarded or crashed run keeps its commit as a setting, since such commits are usually reset away, and the Graph panel shows those runs only when asked (*+n discarded / crashed*). An agent sends the same file with `ontology_log_run` (`log`: its text and name), or runs as objects. One call takes 2,000 runs and 12,000 runs, commits, datasets and results in all, and logs all of them or, when one is refused, none; a line of a log holds 200,000 characters and 500 columns at most (the message names the line).

## Claims checked and confirmed

A claim can carry where it stands (`verification` in its node, set only by `verifyClaim` in `lib/ontology.mjs`; the graph's own routes cannot set it):

- **agent-checked** — an agent compared every number of the claim with the metrics of its linked results and runs, the rounding, a gain as a difference, the wording against the results (`claim_check`: `consistent`, `inconsistent` or `unbacked`, with a note of what it compared). Shown on the claim card; an outcome other than consistent is a lint warning.
- **confirmed** — a person confirmed it, for the text as it stands (`POST /api/projects/:id/ontology/nodes/:nodeId/confirm`, a session or a `full` token; *Confirm* on the claim card). The agent's check it followed is kept with it. Edited afterwards, it is flagged *claim-confirmed-changed*.

The `results` playbook of the official agent plugin walks an agent through logging runs, offering generated figures and tables (`put_file` with the run that made them) and checking claims; a figure accepted from a run becomes an artifact that run produced.

## With the agent

Tested with a real model: Claude Code 2.1.316 driving DeepSeek's `deepseek-flash` through its Anthropic-compatible endpoint (scratch `e2e/scratch/research-live.mjs`, one run) logged a three-row results.tsv with `log`, registered the main result as a claim, linked it to two artifacts carrying the runs' metrics, and recorded it consistent with the arithmetic in its note (27 s, 17 tool calls).

Ask the agent to *extract claims* — it reads the paper, registers the claims that state results, links existing artifacts, and lists what is still unsupported. *Check claim evidence* compares the numbers in the text with the logged metrics and suggests which runs are missing.
