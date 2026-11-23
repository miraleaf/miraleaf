"""Log experiment runs into a Miraleaf project's ontology.

Drop this single file next to your training code (standard library only):

    from miraleaf_logger import log_run

    log_run(
        run_id="mae-vit6-r075",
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

__all__ = ["log_run"]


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
