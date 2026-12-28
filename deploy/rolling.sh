#!/usr/bin/env bash
# 由 deploy-remote.sh 在目标主机调用。保留 Compose 服务名、卷以及原应用端口。
# Nginx 始终指向本机中转端口。候选实例只接触临时卷，正式卷始终只有一位写入者。

gate_command() {
  $DOCKER exec "$GATE" node /handoff.mjs "$1" </dev/null
}

prepare_candidate() {
  local probe ready=0
  # 仅使用部署模式。不传用户数据、生产凭据或调度任务，不发布任何端口。
  probe=$($DOCKER run -d --rm --network none --read-only --cap-drop ALL \
    --tmpfs /data:rw,uid=1000,gid=1000,mode=0700 --tmpfs /tmp:rw,mode=1777 \
    -v "$PWD/deploy/handoff.mjs:/handoff.mjs:ro" -e "MIRALEAF_MODE=$APP_MODE" \
    "$VERIFIED_ID" </dev/null)
  for _ in $(seq 1 30); do
    if $DOCKER exec "$probe" node /handoff.mjs probe </dev/null 2>/dev/null; then ready=1; break; fi
    sleep 1
  done
  $DOCKER stop "$probe" </dev/null >/dev/null 2>&1 || true
  if [ "$ready" != 1 ]; then echo "Candidate failed readiness checks. Current service unchanged." >&2; return 1; fi
}

ensure_gate() {
  local network
  network=$($DOCKER inspect -f '{{range $name, $net := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$1")
  [[ "$network" =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "Expected a single Compose network" >&2; return 1; }
  if ! $DOCKER inspect "$GATE" >/dev/null 2>&1; then
    $DOCKER run -d --name "$GATE" --restart unless-stopped --network "$network" \
      --label "miraleaf.handoff=$network" --no-healthcheck --read-only --cap-drop ALL \
      --security-opt no-new-privileges --tmpfs /tmp:rw,mode=1777 --tmpfs /data:ro \
      -p "127.0.0.1:$GATE_PORT:3000" -v "$PWD/deploy/handoff.mjs:/handoff.mjs:ro" \
      "$VERIFIED_ID" node /handoff.mjs serve </dev/null >/dev/null
  fi
  [ "$($DOCKER inspect -f '{{index .Config.Labels "miraleaf.handoff"}}' "$GATE")" = "$network" ] || return 1
  [ "$($DOCKER port "$GATE" 3000/tcp)" = "127.0.0.1:$GATE_PORT" ] || return 1
  for _ in $(seq 1 20); do
    if [ "$(gate_command open 2>/dev/null || true)" = open ] &&
       curl -fsS --max-time 3 "http://127.0.0.1:$GATE_PORT/healthz" >/dev/null; then return 0; fi
    sleep 1
  done
  echo "Could not verify the handoff gateway" >&2
  return 1
}

# 首次接入前仍可能存在由旧版 Nginx 直接转发的长连接。只统计本应用已建立的连接数。
legacy_idle() {
  $DOCKER exec "$1" node -e '
    const fs=require("node:fs")
    const sockets=["/proc/net/tcp","/proc/net/tcp6"].filter(p=>fs.existsSync(p))
    if(!sockets.length)process.exit(2)
    for(const path of sockets) {
      const lines=fs.readFileSync(path,"utf8").trim().split("\n").slice(1)
      if(lines.some(line=>{const fields=line.trim().split(/\s+/);return fields[1].endsWith(":0BB8")&&fields[3]==="01"}))process.exit(1)
    }' </dev/null
}

hold_when_idle() {
  local deadline=$((SECONDS + DRAIN_SECONDS))
  while :; do
    if legacy_idle "$1" && [ "$(gate_command hold)" = held ]; then
      # 先排队新请求再复核，消除检查和切换之间的竞态。
      if legacy_idle "$1"; then return 0; fi
      [ "$(gate_command open)" = open ] || return 1
    fi
    if (( SECONDS >= deadline )); then
      echo "Deployment deferred. Existing connections are still active. Old service retained." >&2
      return 75
    fi
    sleep 1
  done
}

start_verified() {
  if [ "$($DOCKER image inspect -f '{{.Id}}' "$IMAGE")" != "$VERIFIED_ID" ]; then
    echo "Image changed after verification. Keeping current service." >&2
    return 1
  fi
  $DC up -d --no-build --no-deps "${PULL_ARGS[@]}" superleaf </dev/null
}

replace_backend() {
  local old=$1
  hold_when_idle "$old" || return $?
  # 绝不回放写请求，也不自动把已经迁移的数据库交给旧版程序。
  if ! start_verified; then
    gate_command open >/dev/null || true
    return 1
  fi
  for _ in $(seq 1 35); do
    if [ "$(gate_command open)" = open ]; then return 0; fi
    sleep 1
  done
  echo "Backend unavailable. The gateway will recheck readiness. Inspect Compose logs." >&2
  return 1
}
