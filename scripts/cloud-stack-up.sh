#!/usr/bin/env bash
# 클라우드 세션(Claude Code on the web)에서 스택을 띄운다. 저장소 루트가 아니어도 실행된다.
#
#   scripts/cloud-stack-up.sh
#
# 로컬과 CI는 이 스크립트를 쓰지 않고 `docker compose up -d --build`를 쓴다.
# 클라우드 세션에서 그 명령이 그대로는 안 되는 이유 세 가지를 여기서 처리한다.
#   1. Docker 데몬이 꺼져 있다. VM이 복원되면 다시 꺼진다.
#   2. Docker Hub가 가끔 429(toomanyrequests)를 준다.
#   3. 이미지 빌드 안의 npm ci가 세션 프록시의 CA를 몰라 SELF_SIGNED_CERT_IN_CHAIN으로 실패한다.
# 여러 번 실행해도 된다. 이미 된 단계는 건너뛰거나 캐시로 바로 끝난다.
# 내릴 때는 평소처럼 `docker compose down`을 쓴다.
#
# 환경변수(모두 선택):
#   CLOUD_PROXY_CA       빌드에 넘길 CA 묶음. 기본은 NODE_EXTRA_CA_CERTS, 없으면 ~/.ccr/ca-bundle.crt.
#                        파일이 없으면 CA 없이 기본 compose 파일만으로 띄운다.
#   CLOUD_RETRY_ATTEMPTS 429를 받았을 때 시도하는 횟수. 기본 6.
#   CLOUD_RETRY_INTERVAL 다시 시도하기 전에 쉬는 시간(초). 기본 30.
#   CLOUD_DOCKERD_LOG    이 스크립트가 띄운 dockerd의 로그 파일. 기본 /tmp/cloud-dockerd.log.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

RETRY_ATTEMPTS="${CLOUD_RETRY_ATTEMPTS:-6}"
RETRY_INTERVAL="${CLOUD_RETRY_INTERVAL:-30}"
DOCKERD_LOG="${CLOUD_DOCKERD_LOG:-/tmp/cloud-dockerd.log}"
DAEMON_WAIT_SECONDS=30
HEALTH_WAIT_SECONDS=60

log() { printf '[cloud-stack-up] %s\n' "$*" >&2; }
die() { log "$*"; exit 1; }

# ---- 1. Docker 데몬 ----

as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo -n "$@"; fi
}

ensure_daemon() {
  if docker info >/dev/null 2>&1; then
    log "Docker 데몬이 이미 떠 있다."
    return
  fi
  command -v dockerd >/dev/null 2>&1 || die "dockerd가 없다. Docker가 설치된 환경에서 실행한다."

  log "Docker 데몬이 꺼져 있어 띄운다. 로그: $DOCKERD_LOG"
  # 세션 프록시 설정(HTTPS_PROXY 등)은 이 셸의 환경변수를 그대로 물려준다. 이미지 pull에 필요하다.
  # setsid와 nohup으로 이 스크립트와 호출한 셸이 끝나도 데몬이 남게 한다.
  as_root env "PATH=$PATH" setsid nohup dockerd >"$DOCKERD_LOG" 2>&1 </dev/null &

  local waited=0
  until docker info >/dev/null 2>&1; do
    if [ "$waited" -ge "$DAEMON_WAIT_SECONDS" ]; then
      tail -n 20 "$DOCKERD_LOG" >&2 || true
      die "Docker 데몬이 ${DAEMON_WAIT_SECONDS}초 안에 뜨지 않았다. 위 로그를 본다."
    fi
    sleep 1
    waited=$((waited + 1))
  done
  log "Docker 데몬이 떴다(${waited}초)."
}

# ---- 2. 429에만 다시 시도 ----

# 명령을 실행하고 출력을 그대로 보여 준다. 실패했고 출력에 429(toomanyrequests, Too Many Requests)가
# 있으면 간격을 두고 다시 시도한다. 숫자 429만으로는 판단하지 않는다. 빌드 출력의 시각에도 나온다.
# 다른 실패(없는 이미지, 빌드 오류, 프록시의 403)는 다시 해도 같으므로 바로 실패로 끝낸다.
retry_on_429() {
  local attempt=1 status output
  output="$(mktemp)"
  while true; do
    status=0
    "$@" 2>&1 | tee "$output" >&2 || status=$?
    if [ "$status" -eq 0 ]; then
      rm -f "$output"
      return 0
    fi
    if ! grep -qiE 'toomanyrequests|too many requests' "$output"; then
      rm -f "$output"
      return "$status"
    fi
    if [ "$attempt" -ge "$RETRY_ATTEMPTS" ]; then
      rm -f "$output"
      log "429가 ${RETRY_ATTEMPTS}번 이어졌다. 잠시 뒤에 다시 실행한다."
      return "$status"
    fi
    log "429를 받았다. ${RETRY_INTERVAL}초 뒤에 다시 시도한다(${attempt}/${RETRY_ATTEMPTS})."
    sleep "$RETRY_INTERVAL"
    attempt=$((attempt + 1))
  done
}

# 이미 받은 이미지는 다시 받지 않는다. 레지스트리에 묻는 횟수를 줄여 429를 덜 만난다.
pull_if_missing() {
  local image="$1"
  if docker image inspect "$image" >/dev/null 2>&1; then
    log "이미지가 이미 있다: $image"
    return
  fi
  log "이미지를 받는다: $image"
  retry_on_429 docker pull --quiet "$image" || die "이미지를 받지 못했다: $image"
}

# ---- 3. 프록시 CA ----

compose_args=(-f docker-compose.yml)

select_ca() {
  local ca="${CLOUD_PROXY_CA:-${NODE_EXTRA_CA_CERTS:-$HOME/.ccr/ca-bundle.crt}}"
  if [ -s "$ca" ]; then
    export CLOUD_PROXY_CA="$ca"
    compose_args+=(-f docker-compose.cloud.yml)
    log "빌드에 프록시 CA를 넘긴다: $ca"
  else
    log "CA 파일이 없다($ca). CA 없이 기본 compose 파일만으로 띄운다."
  fi
}

# ---- 4. 기동과 확인 ----

wait_for_health() {
  local address url waited=0
  address="$(docker compose "${compose_args[@]}" port signaling 8080)" || die "signaling의 포트를 찾지 못했다."
  url="http://${address}/healthz"
  until curl --fail --silent --show-error --noproxy '*' --max-time 3 --output /dev/null "$url" 2>/dev/null; do
    if [ "$waited" -ge "$HEALTH_WAIT_SECONDS" ]; then
      docker compose "${compose_args[@]}" ps >&2 || true
      docker compose "${compose_args[@]}" logs --no-color --tail 30 >&2 || true
      die "$url 이 ${HEALTH_WAIT_SECONDS}초 안에 200을 주지 않았다. 위 상태와 로그를 본다."
    fi
    sleep 1
    waited=$((waited + 1))
  done
  log "$url 200(${waited}초)."
}

# coturn에는 healthcheck가 없다. 떠 있는지만 본다. TURN_SECRET이 비면 재시작을 반복한다.
check_coturn() {
  local state
  state="$(docker compose "${compose_args[@]}" ps --format '{{.State}}' coturn 2>/dev/null || true)"
  if [ "$state" != "running" ]; then
    docker compose "${compose_args[@]}" logs --no-color --tail 10 coturn >&2 || true
    die "coturn이 떠 있지 않다(상태: ${state:-없음}). relay E2E가 실패한다. 위 로그를 본다."
  fi
}

ensure_daemon
select_ca

# Dockerfile의 기반 이미지를 먼저 받아 둔다. 앞 단계의 이름(FROM build 같은 것)은 이미지가 아니므로 뺀다.
while read -r image; do
  pull_if_missing "$image"
done < <(
  awk 'toupper($1) == "FROM" { if (!($2 in stage)) print $2; if (toupper($3) == "AS") stage[$4] = 1 }' \
    signaling/Dockerfile | sort -u
)

# compose가 그대로 쓰는 이미지(coturn). 이미 있으면 레지스트리에 묻지 않는다.
log "compose 이미지를 받는다."
retry_on_429 docker compose "${compose_args[@]}" pull --ignore-buildable --policy missing --quiet ||
  die "compose 이미지를 받지 못했다."

log "이미지를 빌드한다."
# 빌드도 Docker Hub에 묻는다(# syntax 프런트엔드, 기반 이미지의 다이제스트 확인).
retry_on_429 docker compose "${compose_args[@]}" build || die "빌드에 실패했다."

log "스택을 띄운다."
docker compose "${compose_args[@]}" up -d

wait_for_health
check_coturn
log "스택이 떴다. E2E: npm run e2e / 종료: docker compose down"
