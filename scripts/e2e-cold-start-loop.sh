#!/usr/bin/env bash
# "스택을 내린다 → 올린다 → 곧바로 E2E"를 되풀이해 몇 번 실패하는지 센다.
# 스택을 띄운 직후의 E2E가 가끔 실패하는 문제(PLAN의 H1-B)를 재현할 때 쓴다.
#
#   scripts/e2e-cold-start-loop.sh [횟수] [playwright 인자...]
#
#   scripts/e2e-cold-start-loop.sh                  # 20번, 통화 테스트 파일(tests/call.spec.ts)
#   scripts/e2e-cold-start-loop.sh 5 tests/relay.spec.ts
#   STACK_UP_CMD=scripts/cloud-stack-up.sh scripts/e2e-cold-start-loop.sh   # 클라우드 세션
#
# 회차마다 결과 옆에 두 가지를 E2E 시작 기준의 초로 보여 준다.
#   첫 이동    첫 page.goto가 시작된 시각(Playwright의 pw:api 로그)
#   주소 변화  호스트의 주소가 바뀐 시각(ip monitor). ip 명령(iproute2)이 없으면 비운다.
# Chrome은 주소 변화를 받으면 맺는 중인 연결을 net::ERR_NETWORK_CHANGED로 끊는다. 주소 변화가
# 첫 이동과 같은 때에 있었는지를 이 두 값으로 본다. 끝나면 스택은 떠 있는 채로 둔다.
# 한 번이라도 실패하면 1로 끝난다.
#
# 환경변수(모두 선택):
#   STACK_UP_CMD    스택을 올리는 명령. 기본은 CI와 같은 `docker compose up -d --build`.
#   COLD_START_OUT  회차별 기록을 둘 디렉터리. 기본은 임시 디렉터리.
#   E2E_BASE_URL    E2E와 같다. 기본 http://localhost:8080.

set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

count=20
if [ "$#" -gt 0 ]; then
  count="$1"
  shift
fi
case "$count" in
  '' | *[!0-9]*) echo "횟수는 숫자로 준다: $count" >&2; exit 2 ;;
esac
if [ "$#" -eq 0 ]; then set -- tests/call.spec.ts; fi

STACK_UP_CMD="${STACK_UP_CMD:-docker compose up -d --build}"
BASE_URL="${E2E_BASE_URL:-http://localhost:8080}"
out="${COLD_START_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/e2e-cold-start.XXXXXX")}"
mkdir -p "$out"

have_ip=0
if command -v ip >/dev/null 2>&1; then have_ip=1; fi

# 표준 입력의 줄마다 받은 시각(Unix 초)을 앞에 붙인다.
stamp() {
  local line
  while IFS= read -r line; do printf '%s %s\n' "$EPOCHREALTIME" "$line"; done
}

# ip monitor 기록에서 주소 변화가 생긴 시각을 주어진 시각(Unix 초) 기준의 초로 늘어놓는다.
# 음수는 그 시각보다 앞, 양수는 뒤다.
address_change_offsets() {
  local log="$1" since="$2" line at
  while IFS= read -r line; do
    at="${line#[}"
    at="${at%%]*}"
    at="$(date -d "$at" +%s.%N 2>/dev/null)" || continue
    awk -v a="$at" -v b="$since" 'BEGIN { printf " %+.2f", a - b }'
  done < <(grep -E '^\[[0-9]{4}-[^]]*\] *\[ADDR\]' "$log")
}

# stamp를 거친 E2E 기록에서 첫 page.goto가 시작된 시각을 주어진 시각 기준의 초로 돌려준다.
first_navigation_offset() {
  local log="$1" since="$2"
  awk -v b="$since" '/pw:api navigating to/ { printf " %+.2f", $1 - b; exit }' "$log"
}

# /healthz가 200을 줄 때까지 0.1초마다 묻는다. CI의 대기 단계는 1초마다 묻는데, 여기서는
# 스택이 응답하자마자 E2E로 넘어가야 스택을 띄운 직후의 조건이 된다.
wait_for_health() {
  local tries=0
  until curl --fail --silent --noproxy '*' --max-time 3 --output /dev/null "$BASE_URL/healthz"; do
    tries=$((tries + 1))
    if [ "$tries" -ge 300 ]; then return 1; fi
    sleep 0.1
  done
}

pass=0
fail=0
network_changed=0

for i in $(seq 1 "$count"); do
  n="$(printf '%02d' "$i")"
  docker compose down >"$out/$n.down.log" 2>&1

  monitor=""
  if [ "$have_ip" -eq 1 ]; then
    ip -ts monitor label link address >"$out/$n.network.log" 2>&1 &
    monitor=$!
  fi

  result=pass
  if ! $STACK_UP_CMD >"$out/$n.up.log" 2>&1; then
    result="FAIL(스택 기동)"
  elif ! wait_for_health; then
    result="FAIL(/healthz)"
  fi

  e2e_start="$EPOCHREALTIME"
  if [ "$result" = pass ]; then
    (cd e2e && DEBUG=pw:api npx playwright test --reporter=list "$@" 2>&1) | stamp >"$out/$n.e2e.log"
    if [ "${PIPESTATUS[0]}" -ne 0 ]; then result=FAIL; fi
  fi

  timing=""
  if [ -s "$out/$n.e2e.log" ]; then
    timing=" | 첫 이동$(first_navigation_offset "$out/$n.e2e.log" "$e2e_start")"
  fi
  if [ -n "$monitor" ]; then
    kill "$monitor" 2>/dev/null
    wait "$monitor" 2>/dev/null
    timing="$timing | 주소 변화$(address_change_offsets "$out/$n.network.log" "$e2e_start")"
  fi

  if [ "$result" = pass ]; then pass=$((pass + 1)); else fail=$((fail + 1)); fi
  if grep -q ERR_NETWORK_CHANGED "$out/$n.e2e.log" 2>/dev/null; then
    network_changed=$((network_changed + 1))
    result="$result ERR_NETWORK_CHANGED"
  fi
  echo "$n $result$timing"
done

echo "횟수 $count, 통과 $pass, 실패 $fail, 그중 ERR_NETWORK_CHANGED $network_changed (시각은 E2E 시작 기준, 초)"
echo "회차별 기록: $out"
[ "$fail" -eq 0 ]
