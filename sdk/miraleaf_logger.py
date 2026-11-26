# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Yanjian Zhang and Miraleaf contributors. https://github.com/miraleaf/miraleaf
# This file is under the MIT licence (sdk/LICENSE), unlike the rest of Miraleaf (AGPL-3.0-only): use it beside your own code.
"""Log experiment runs into a Miraleaf project's ontology.

Drop this single file next to your training code (standard library only):

    from miraleaf_logger import log_run

    log_run(
        run_id="mpr-enc6-r075",
        metrics={"acc_1shot": 0.684},
        config={"mask_ratio": 0.75, "epochs": 200},
        datasets=[("miniImageNet", "v2-2024")],
        artifacts=[{"title": "Main table", "label": "tab:main", "metrics": {"ours": 68.4}}],
    )

Credentials come from MIRALEAF_URL, MIRALEAF_PROJECT and MIRALEAF_TOKEN
(create an "ontology" token in Miraleaf → Account → Access tokens). The
current git commit and remote are recorded automatically, so every number in
the paper can be traced to the code that produced it.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import urllib.error
import urllib.request
from typing import Any, Iterable, Mapping, Sequence

__all__ = ["log_run", "log_runs_from"]


def _git(*args: str) -> str:
    try:
        return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return ""


def _normalize_remote(remote: str) -> str | None:
    if not remote:
        return None
    match = re.match(r"^git@([^:]+):(.+?)(\.git)?$", remote)
    url = f"https://{match.group(1)}/{match.group(2)}" if match else re.sub(r"\.git$", "", remote)
    url = re.sub(r"//[^@/]+@", "//", url)
    return url if url.startswith(("http://", "https://")) else None


def log_run(
    run_id: str,
    *,
    metrics: Mapping[str, float | int | str] | None = None,
    config: Mapping[str, Any] | None = None,
    title: str | None = None,
    source: str | None = None,
    status: str | None = None,
    datasets: Iterable[tuple[str, str]] = (),
    artifacts: Sequence[Mapping[str, Any]] = (),
    record_git: bool = True,
    server: str | None = None,
    project: str | None = None,
    token: str | None = None,
    timeout: float = 20.0,
) -> dict:
    """Upsert one run (idempotent per run_id) with its commit, datasets and artifacts."""
    server = (server or os.environ.get("MIRALEAF_URL", "")).rstrip("/")
    project = project or os.environ.get("MIRALEAF_PROJECT")
    token = token or os.environ.get("MIRALEAF_TOKEN")
    if not (server and project and token):
        raise RuntimeError("set MIRALEAF_URL, MIRALEAF_PROJECT and MIRALEAF_TOKEN (or pass them explicitly)")

    body: dict[str, Any] = {
        "runId": run_id,
        "metrics": dict(metrics or {}),
        "config": dict(config or {}),
        "datasets": [{"title": name, "version": version} for name, version in datasets],
        "artifacts": [dict(artifact) for artifact in artifacts],
    }
    for key, value in (("title", title), ("source", source), ("status", status)):
        if value:
            body[key] = value
    if record_git:
        commit = _git("rev-parse", "HEAD")
        if commit:
            body["commit"] = {"commit": commit}
            repo = _normalize_remote(_git("config", "--get", "remote.origin.url"))
            if repo:
                body["commit"]["repo"] = repo
            subject = _git("log", "-1", "--format=%s")
            if subject:
                body["commit"]["title"] = subject[:160]

    request = urllib.request.Request(
        f"{server}/api/projects/{project}/ontology/runs",
        data=json.dumps(body, default=str).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")
        raise RuntimeError(f"Miraleaf rejected the run ({error.code}): {detail}") from None


_ID = ("run_id", "runid", "run", "id", "name", "experiment", "exp")
_COMMIT = ("commit", "sha", "git_commit", "git_sha", "hash")
_STATUS = ("status", "state", "outcome", "decision", "keep")
_SUMMARY = ("description", "desc", "summary", "note", "notes", "message", "change", "idea")
_DROPPED = {"discard", "discarded", "crash", "crashed", "fail", "failed", "error", "reverted", "reset"}


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and abs(number) != float("inf") else None


def log_runs_from(
    path: str,
    *,
    prefix: str | None = None,
    server: str | None = None,
    project: str | None = None,
    token: str | None = None,
    timeout: float = 60.0,
) -> dict:
    """Log a loop's whole log file: results.tsv (commit, metric, status, description), a CSV or TSV
    with a header row, or JSON Lines. One run per row; logging the file again updates the runs it had
    and adds the new ones (a row without an id is named FILE#line). Discarded and crashed runs keep
    their commit as a setting. The same rules as `miraleaf log-run --from`."""
    import csv

    server = (server or os.environ.get("MIRALEAF_URL", "")).rstrip("/")
    project = project or os.environ.get("MIRALEAF_PROJECT")
    token = token or os.environ.get("MIRALEAF_TOKEN")
    if not (server and project and token):
        raise RuntimeError("set MIRALEAF_URL, MIRALEAF_PROJECT and MIRALEAF_TOKEN (or pass them explicitly)")
    name = os.path.basename(path)
    stem = prefix or os.path.splitext(name)[0] or "run"
    with open(path, encoding="utf-8-sig") as handle:
        text = handle.read()
    lines = [line for line in text.splitlines() if line.strip() and not line.strip().startswith("#")]
    if name.endswith((".jsonl", ".json")) or (lines and lines[0].lstrip().startswith("{")):
        rows = [json.loads(line) for line in lines]
    else:
        delimiter = "\t" if name.endswith(".tsv") or (lines and "\t" in lines[0]) else ","
        rows = list(csv.DictReader(lines, delimiter=delimiter))
    repo = _normalize_remote(_git("config", "--get", "remote.origin.url"))
    runs = []
    for index, row in enumerate(rows):
        flat = {str(key).lower(): value for key, value in row.items() if key is not None}
        pick = lambda names: next((flat[n] for n in names if flat.get(n) not in (None, "")), None)
        status = pick(_STATUS)
        if isinstance(status, bool):
            status = "keep" if status else "discard"
        status = str(status).strip().lower() if status is not None else None
        commit = str(pick(_COMMIT) or "").strip()
        known = set(_ID + _COMMIT + _STATUS + _SUMMARY + ("title", "label", "metrics", "config", "params"))
        metrics, config = {}, {}
        for key, value in row.items():
            if key is None or str(key).lower() in known:
                continue
            number = _number(value)
            if number is not None:
                metrics[str(key)[:80]] = number
            elif value not in (None, ""):
                config[str(key)[:80]] = value
        for nested in ("metrics",):
            if isinstance(row.get(nested), dict):
                metrics.update({k[:80]: v for k, v in row[nested].items() if _number(v) is not None})
        for nested in ("config", "params"):
            if isinstance(row.get(nested), dict):
                config.update(row[nested])
        hexadecimal = bool(re.fullmatch(r"[0-9a-fA-F]{7,40}|[0-9a-fA-F]{64}", commit))
        dropped = status in _DROPPED
        run: dict[str, Any] = {"runId": str(pick(_ID) or f"{stem}#{index + 1}")[:180], "metrics": metrics, "config": config}
        if status:
            run["status"] = status[:40]
        summary = pick(_SUMMARY)
        if summary:
            run["summary"] = str(summary)[:1600]
        if hexadecimal and dropped:
            run["config"]["commit"] = commit
        elif hexadecimal:
            run["commit"] = {"commit": commit, **({"repo": repo} if repo else {})}
        runs.append(run)
    request = urllib.request.Request(
        f"{server}/api/projects/{project}/ontology/runs",
        data=json.dumps({"runs": runs}, default=str).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")
        raise RuntimeError(f"Miraleaf rejected the runs ({error.code}): {detail}") from None
