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
- **run-no-commit** — a run without a code version is not reproducible.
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

Python (copy `python/miraleaf_logger.py` next to your code; standard library only):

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

Ingest is idempotent: the same `runId` updates metrics; commits are matched by sha, datasets by title+version, artifacts by file or title.

## With the agent

Ask the agent to *extract claims* — it reads the paper, registers the claims that state results, links existing artifacts, and lists what is still unsupported. *Check claim evidence* compares the numbers in the text with the logged metrics and suggests which runs are missing.
