#!/usr/bin/env bash
# coturn 컨테이너에서 나가는 패킷에 손실과 지연을 건다(tc netem). 저장소 루트가 아니어도 실행된다.
#
#   scripts/netem.sh apply    손실과 지연을 건다. 이미 걸려 있으면 새 값으로 바꾼다. 건 뒤 status를 보여 준다.
#   scripts/netem.sh clear    건 것을 지운다. 걸려 있지 않아도 성공으로 끝난다.
#   scripts/netem.sh status   지금 걸려 있는 qdisc를 보여 준다.
#
# 환경변수(모두 선택, apply에서만 쓴다):
#   NETEM_LOSS    손실률. tc가 받는 형식 그대로 쓴다. 기본 10%.
#   NETEM_DELAY   지연. tc가 받는 형식 그대로 쓴다. 기본 100ms.
#
# 방식: coturn 컨테이너(docker compose ps -q coturn)와 네트워크 네임스페이스를 같이 쓰는 임시 컨테이너를
# NET_ADMIN 권한으로 띄워, 그 안에서 coturn의 eth0에 tc qdisc를 건다. coturn 이미지에는 tc가 없어서다.
# 임시 컨테이너는 명령이 끝나면 지워지고, qdisc는 coturn의 네임스페이스에 남는다.
# docker-compose.yml과 coturn 컨테이너의 설정은 건드리지 않는다.
# 임시 컨테이너는 실행할 때마다 alpine 이미지에 iproute2-tc를 설치하므로 인터넷 연결이 필요하다.
#
# 걸리는 방향: coturn의 송신(coturn → 브라우저)뿐이다. coturn이 받는 패킷에는 걸리지 않는다.
# - 미디어가 coturn을 지나야 걸린다. 양쪽이 모두 ?relay=1로 입장한 통화여야 한다.
# - 그 통화에서는 미디어가 방향마다 한 번씩 이 구간을 지난다. 손실은 방향마다 한 번,
#   지연은 방향마다 한 번씩 걸려 RTT는 지연 값의 두 배쯤 늘어난다.
# - 호스트에 열린 TURN/STUN 포트(3478)의 응답에도 걸린다. scripts/stun-probe.mjs는 이것으로 주입을 확인한다.
#
# 측정이 끝나면 반드시 clear를 한다. 걸어 둔 채로 두면 그 뒤의 relay 통화와 E2E(relay.spec.ts)가
# 손실과 지연을 그대로 받는다. docker compose down으로 coturn 컨테이너를 지워도 함께 사라진다.
#
# 순서: apply → node scripts/stun-probe.mjs로 주입 확인 → 측정 → clear → 다시 stun-probe로 확인.
# 주입을 확인하기 전에 측정을 시작하지 않는다.
#
# 확인한 환경은 macOS(Apple Silicon)의 Docker Desktop뿐이다. Linux의 Docker Engine, WSL2에서는 돌려 보지 않았다.
# 커널에 netem(sch_netem)이 없는 환경에서는 apply가 tc의 오류로 실패한다.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

LOSS="${NETEM_LOSS:-10%}"
DELAY="${NETEM_DELAY:-100ms}"
TC_IMAGE="alpine:3.22"
DEVICE="eth0"

log() { printf '[netem] %s\n' "$*" >&2; }
die() { log "$*"; exit 1; }

usage() {
  cat >&2 <<'EOF'
사용법: scripts/netem.sh <apply|clear|status>
  apply    coturn의 송신에 손실과 지연을 건다(기본 손실 10%, 지연 100ms. NETEM_LOSS, NETEM_DELAY로 바꾼다)
  clear    건 것을 지운다
  status   지금 걸려 있는 qdisc를 보여 준다
EOF
}

# coturn의 네트워크 네임스페이스 안에서 sh 스크립트를 실행한다. 값은 환경변수로만 넘긴다.
in_coturn_netns() {
  docker run --rm \
    --network "container:$COTURN_ID" \
    --cap-add NET_ADMIN \
    -e "NETEM_DEVICE=$DEVICE" -e "NETEM_LOSS=$LOSS" -e "NETEM_DELAY=$DELAY" \
    "$TC_IMAGE" sh -ec "apk add --no-cache iproute2-tc >/dev/null
$1"
}

show_status() {
  local out
  out="$(in_coturn_netns 'tc qdisc show dev "$NETEM_DEVICE"')"
  printf '%s\n' "$out"
  if printf '%s' "$out" | grep -q 'netem'; then
    log "걸려 있다. 측정이 끝나면 scripts/netem.sh clear로 지운다."
  else
    log "걸려 있지 않다."
  fi
}

case "${1:-}" in
  apply | clear | status) ;;
  *)
    usage
    exit 2
    ;;
esac

COTURN_ID="$(docker compose ps -q coturn 2>/dev/null || true)"
[ -n "$COTURN_ID" ] || die "coturn 컨테이너가 떠 있지 않다. 먼저 docker compose up -d --build로 스택을 띄운다."

case "$1" in
  apply)
    in_coturn_netns 'tc qdisc replace dev "$NETEM_DEVICE" root netem loss "$NETEM_LOSS" delay "$NETEM_DELAY"'
    log "coturn의 송신에 손실 $LOSS, 지연 $DELAY 를 걸었다."
    show_status
    ;;
  clear)
    in_coturn_netns '
      if tc qdisc show dev "$NETEM_DEVICE" | grep -q netem; then
        tc qdisc del dev "$NETEM_DEVICE" root
      fi'
    show_status
    ;;
  status)
    show_status
    ;;
esac
