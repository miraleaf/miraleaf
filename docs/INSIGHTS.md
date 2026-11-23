# Review insights and local project analysis

Two features that give the agent — and you — context a LaTeX editor normally lacks: what reviewers say about comparable papers, and what your own code and results say about your claims.

## Review insights (OpenReview)

Open the **Review insights / 审稿洞察** tab in a project and press *Search and analyse*.

1. Miraleaf takes the paper's title and abstract, builds a few search queries (editable, one per line) and asks OpenReview's public API for related submissions.
2. For each hit it reads the forum: official reviews, the decision and the meta-review. Withdrawn papers and papers without public reviews are dropped.
3. Papers are split into *accepted* and *rejected*, and compared:
   - **Weaknesses raised / strengths praised** — the share of reviews in each group that mention a topic (clarity, claims beyond the evidence, novelty, baselines, evaluation scope, ablations, statistical rigor, reproducibility, motivation, …). Click a row for short excerpts with links to the forum.
   - **How abstracts and titles are written** — length, sentence length, number of quantified results, hedges and boosters per 100 words, whether there is an explicit contribution sentence, a stated limitation, a code/data release — next to the same measurements of *your* abstract.
   - Mean rating and presentation score per group.
4. *Have the agent revise accordingly* hands the report to the agent, which reads full reviews of a few accepted and rejected papers (`review_insights`, `openreview_paper`), checks your numbers against the project graph (`ontology_context`) and submits reviewable edits.

**Read the result for what it is.** A few dozen papers, chosen by a keyword search, from venues that publish reviews (mainly ICLR, NeurIPS, TMLR — not AAAI, ACL or CVPR). Topic detection is keyword matching. Differences between the groups are correlations, not causes: papers are rejected for their content far more often than for their wording. Miraleaf prints no findings when either group has fewer than three papers. Use it as a checklist of what reviewers in your area push back on.

**An OpenReview account is required on the server.** Since 2026 OpenReview answers anonymous API calls with a human-verification challenge (`ChallengeRequiredError`); signed-in calls are exempt. Set `OPENREVIEW_USERNAME` and `OPENREVIEW_PASSWORD` in the server's `.env` (for the GitHub Actions deploy: repository secrets of the same names). Miraleaf signs in through the API's `/login` endpoint, as the official client does, and never tries to get around the challenge. Without an account the panel reports this instead of an empty result.

Responses are cached for a week (searches for a day). Self-hosted servers need outbound HTTPS to `api2.openreview.net` and `api.openreview.net`; set `MIRALEAF_OPENREVIEW_URL` to use a mirror.

## Analysing a local project

Your experiment code usually lives in a different folder than the paper. **Graph → Analyse local project / 分析本地项目** connects the two.

- In Chromium-based browsers you pick a folder and grant read access through the browser's own permission prompt (File System Access API); other browsers use a folder upload dialog. Either way the files are read **in the browser**.
- From a terminal: `node bin/miraleaf.mjs scan /path/to/repo --dry-run` prints the summary; drop `--dry-run` (with `MIRALEAF_URL`, `MIRALEAF_PROJECT`, `MIRALEAF_TOKEN`) to upload it.

What is sent is a structural summary, shown to you in full before upload:

| Sent | Not sent |
| --- | --- |
| file paths; function and class names with line numbers; names of files a script reads or writes; argparse flag names; `load_dataset(...)` names | source code bodies |
| numeric values inside result files (`.json`, `.jsonl`, `.csv`, `.tsv`) | dataset contents, model weights, logs |
| figure file names; current git commit, branch and remote URL (credentials stripped) | anything in `.env`, key, certificate, `credentials*`/`secrets*` files — these are never opened |

`node_modules`, virtualenvs, `checkpoints`, `wandb`, hidden folders and similar are skipped.

The server turns the summary into graph nodes and links:

```
claim ◀─supports── result file / figure ◀─generates── script ──imports──▶ module
                                                         │──reads──▶ dataset
                                                         └──at_commit──▶ commit
```

- A **figure** in the repo is matched to `\includegraphics` in the paper by file name and takes the figure's `\label`.
- A script **generates** a file when it writes a path with that file name (`savefig`, `to_csv`, `json.dump`, `open(..., "w")`; `{placeholders}` in f-strings match any name).
- A sentence in the paper becomes a **claim** when its decimal numbers appear in a result file (as is, or ×100 for fractions reported as percentages). It is anchored in the text, so it follows later edits.
- Re-scanning updates nodes in place, removes those whose files are gone, and keeps links added by hand.

Afterwards the existing checks do the useful work: a number in a claim that no longer appears in the linked result file is flagged (`number-mismatch`), and the agent can call `ontology_context` on the passage it is about to reword to see the metric values, the script that produced them and the commit.

Matching is by file name and by number, so it is approximate: a rounded number that happens to equal an unrelated metric can produce a wrong link, and numbers derived by hand (averages over several files) are not found. Review the claims list after the first scan and unlink what is wrong.
