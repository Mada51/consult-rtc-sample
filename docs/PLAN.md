# consult-rtc-sample 계획

작성: 2026-12-04 · 상태: 초안 (1단계 검토 중)

## 1. 목적

Claude 앱의 Chat → Code 로컬 → Code 클라우드 → Code 로컬 → Chat 한 사이클을 직접 돌려 보기 위한 샘플이다. 제품 완성도가 아니라 워크플로를 익히는 것이 목적이라 범위를 일부러 작게 잡는다.

## 2. 범위

| 구분 | 내용 |
| --- | --- |
| 포함 | 상담원(agent)과 고객(customer) 2명의 1:1 화상 통화, 방 단위 입장, P2P 미디어, TURN(coturn), 자동 E2E 검증 |
| 제외 | SFU, 녹화, 인증·권한, 모바일, 다자 통화, 운영 배포 |

## 3. 아키텍처

| 구성 요소 | 기술 | 역할 |
| --- | --- | --- |
| signaling | Node.js 22, TypeScript, ws | WebSocket 시그널링, `/config`(ICE 서버 목록), `/healthz`, 웹 정적 파일 서빙 |
| web | Vite, TypeScript (프레임워크 없음) | 입장 화면, getUserMedia, RTCPeerConnection, 상태 표시 |
| coturn | coturn 컨테이너 | TURN/STUN |
| e2e | Playwright | 가짜 미디어 장치로 2자 통화 자동 검증 |

### 연결 흐름

1. 클라이언트가 `/config`에서 ICE 서버 목록을 받는다.
2. WebSocket(`/ws`)에 접속해 `join`을 보낸다.
3. 두 번째 참가자가 들어오면, 먼저 들어와 있던 쪽이 offer를 만든다.
4. 서버는 offer, answer, candidate를 상대에게 그대로 중계한다.
5. P2P로 연결하고, 직접 연결이 안 되면 TURN relay를 쓴다.

### 시그널링 메시지 (초안)

| 방향 | 메시지 | 필드 |
| --- | --- | --- |
| 클라이언트 → 서버 | `join` | `roomId` (영문자, 숫자, `_`, `-`만 1~64자), `role` (`agent` 또는 `customer`) |
| 클라이언트 → 서버 | `offer`, `answer` | `sdp` (SDP 문자열) |
| 클라이언트 → 서버 | `candidate` | `candidate` (`RTCIceCandidateInit` 객체) |
| 클라이언트 → 서버 | `leave` | 없음 |
| 서버 → 클라이언트 | `joined` | `peerPresent` |
| 서버 → 클라이언트 | `peer-joined`, `peer-left` | `role` |
| 서버 → 클라이언트 | `offer`, `answer`, `candidate` | 상대가 보낸 내용 그대로 |
| 서버 → 클라이언트 | `error` | `code` (`BAD_MESSAGE`, `REPLACED`) |

### 메시지 규칙

타입 정의의 원본은 `signaling/src/protocol.ts`이고, 아래 규칙은 `signaling/src/messages.test.ts`, `room.test.ts`, `server.test.ts`가 고정한다.

- WebSocket 경로는 `/ws`다. 메시지는 텍스트 프레임 하나에 JSON 객체 하나이고, `type` 필드로 구분한다.
- `roomId`는 정규식 `^[A-Za-z0-9_-]{1,64}$`를 만족해야 한다.
- `candidate`의 `candidate` 필드는 문자열이어야 한다. `sdpMid`, `sdpMLineIndex`, `usernameFragment`는 없거나 null이어도 된다.
- 서버는 검증을 통과한 메시지를 아는 필드만으로 다시 만들어 상대에게 넘긴다. 모르는 필드는 버린다.
- `error`의 `code`는 다음과 같이 정한다.

| 상황 | `code` |
| --- | --- |
| JSON이 아님, 모르는 `type`, 필드 형식 위반 | `BAD_MESSAGE` |
| 방에 들어가지 않은 연결이 `offer`, `answer`, `candidate`를 보냄 | `BAD_MESSAGE` |
| 이미 방에 있는 연결이 다시 `join`을 보냄 | `BAD_MESSAGE` |
| 같은 role의 다른 연결이 같은 방에 `join`해서 방에서 밀려남 | `REPLACED` |

- `join`한 방에 같은 role의 다른 연결이 있으면 거절하지 않고 그 연결을 방에서 빼고 새 연결을 넣는다(교체). 끊긴 연결을 heartbeat가 정리하기 전에 같은 사람이 다시 입장할 수 있게 하기 위해서다.
  - 밀려난 연결에는 `error`(`REPLACED`)를 보낸다.
  - 방에 상대가 있으면 상대에게 `peer-left`를 보낸 다음 `peer-joined`를 보낸다. 클라이언트는 이 순서로 받으면 예전 `RTCPeerConnection`을 닫고 새 연결로 다시 협상한다.
  - 새 연결에는 평소처럼 `joined`(`peerPresent`)를 보낸다.
  - 밀려난 연결은 방에 없는 연결이다. 그 뒤에 `leave`를 보내거나 끊겨도 새 연결은 방에 남고 상대에게 `peer-left`가 또 가지 않는다. `offer`, `answer`, `candidate`를 보내면 `BAD_MESSAGE`다.
- role이 둘뿐이고 같은 role은 교체하므로 입장이 만석이나 role 중복으로 거절되는 일은 없다.
- 서버는 `error`를 보낸 뒤에도 연결을 끊지 않는다. 거절되거나 밀려난 연결은 다시 `join`할 수 있다.
- 방에 혼자 있는 연결이 보낸 `offer`, `answer`, `candidate`는 에러 없이 버린다. 상대가 막 나간 순간에 생길 수 있는 정상 상황이다.
- `leave`를 보내면 방에서만 나가고 연결은 유지된다. WebSocket이 끊기면 `leave`와 같게 처리한다. 방에 없는 연결의 `leave`는 무시한다.
- 누군가 방에서 나가면 남은 상대에게 `peer-left`를 보낸다.
- 서버는 30초마다 WebSocket ping을 보낸다. 다음 주기까지 pong이 없는 연결은 끊고 `leave`와 같게 처리한다. 절전이나 네트워크 끊김으로 사라진 연결이 role을 계속 차지하지 않게 하고, 유휴 연결을 닫는 프록시 뒤에서 연결을 유지하기 위해서다. 브라우저는 pong을 자동으로 보낸다.

### 방 상태

`EMPTY` → `WAITING`(1명) → `ACTIVE`(2명). 퇴장하면 역방향으로 돌아간다. 한 방에 role마다 한 명이다. 같은 role로 입장하면 기존 연결을 교체하므로 인원수와 상태는 그대로다.

### 포트

| 서비스 | 포트 |
| --- | --- |
| signaling (HTTP, WebSocket `/ws`, 웹 정적 파일) | 8080/tcp |
| coturn | 3478/udp, 3478/tcp |

compose는 이 포트들을 호스트의 `BIND_ADDRESS`(기본 `127.0.0.1`)에만 연다. 인증이 없고 개발용 TURN 공유 비밀키(`TURN_SECRET`)가 저장소에 공개되어 있기 때문이다. 이 비밀키를 아는 사람은 TURN 자격증명을 스스로 만들 수 있다.

## 4. 저장소 구조

```
consult-rtc-sample/
├─ CLAUDE.md
├─ docs/PLAN.md
├─ docker-compose.yml
├─ package.json          # npm workspaces
├─ signaling/            # 시그널링 서버와 단위 테스트
├─ web/                  # 웹 클라이언트
├─ e2e/                  # Playwright E2E
└─ coturn/               # TURN 서버 설정
```

## 5. 검증 하네스

이 하네스가 검증해 주는 범위까지만 클라우드에 넘긴다. 2단계의 가장 중요한 산출물이다.

| 종류 | 명령 | 통과 조건 |
| --- | --- | --- |
| 단위 테스트 | `npm test` | 방 상태머신, 메시지 검증 등 순수 로직 테스트 전부 통과 |
| E2E | `npm run e2e` | 페이지 2개가 같은 방에 agent, customer로 입장해 양쪽 `connectionState`가 `connected`가 되고, 수신 비디오의 `framesDecoded`가 0보다 큼 |

- E2E는 `docker compose up`으로 띄운 스택을 대상으로 한다. 클라우드 세션에서는 같은 스택을 `scripts/cloud-stack-up.sh`로 띄운다(H1).
- 브라우저에는 `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream` 플래그를 준다.
- 환경변수 `CHROME_PATH`가 있으면 그 실행 파일을 쓰고, 없으면 Playwright가 내려받은 Chromium을 쓴다. 클라우드 VM에는 Chrome이 설치되어 있고 이 변수로 경로를 준다. 거기서는 Playwright 브라우저 내려받기가 막혀 있을 수 있다.
- 주소에 `?relay=1`을 붙이면 `iceTransportPolicy: 'relay'`로 TURN을 강제한다. 스택 한 대 안의 relay 경로와 coturn 인증은 `npm run e2e`의 `e2e/tests/relay.spec.ts`가 CI와 클라우드에서도 확인한다(C3). LAN이나 외부 주소를 거치는 relay 경로만 4단계(로컬)에 남는다.

## 6. 작업 분해

### 2단계: Code 로컬

| ID | 작업 | 완료 기준 | 주 경로 |
| --- | --- | --- | --- |
| L1 | 뼈대: npm workspaces, TypeScript strict, vitest, 공통 스크립트 | `npm ci`, `npm test`가 실행됨 | 루트 |
| L2 | 시그널링 서버: 2인 방, 메시지 중계, `/config`, `/healthz`, 정적 서빙 | 단위 테스트 통과 | `signaling/` |
| L3 | 웹 클라이언트: 입장 화면, 미디어 획득, 연결, 상태 표시(`data-testid`) | 브라우저 탭 2개로 통화됨 | `web/` |
| L4 | docker compose: signaling(web 빌드 포함), coturn | `docker compose up -d` 후 `/healthz`가 200 | `docker-compose.yml`, `coturn/` |
| L5 | E2E 하네스: 가짜 미디어 2자 통화 검증 | `npm run e2e` 통과 | `e2e/` |
| L6 | CI: PR마다 `npm test`와 `npm run e2e` 실행 | PR에 체크가 표시됨 | `.github/workflows/` |
| L7 | README: 실행과 테스트 방법 | 문서대로 따라 하면 실행됨 | `README.md` |

### 3단계: Code 클라우드 (서로 독립, 3건 병렬)

2단계와 그 코드 리뷰에서 이미 구현한 것은 뺐다. 아래 표와 절이 남은 일의 전부다.

| ID | 작업 | 완료 기준 | 주 경로 |
| --- | --- | --- | --- |
| C1 | 같은 role 재입장 시 기존 연결 교체 | 교체 규칙의 단위·통합 테스트 통과, 바꿔 쓴 E2E 통과 | `signaling/src/room.ts`, `server.ts`, `protocol.ts` |
| C2 | 품질 지표 수집: getStats를 주기 수집해 손실률, 지터, RTT, 프레임, 비트레이트를 계산하고 JSON으로 내려받기 | 계산 모듈 단위 테스트 통과, E2E에서 JSON 형식 확인 | `web/`의 새 파일, `e2e/tests/`의 새 파일 |
| C3 | TURN 임시 자격증명: coturn `use-auth-secret`, `/config`가 HMAC 기반 단기 자격증명 발급 | 서명·만료 단위 테스트 통과 | `signaling/src/turn.ts`, `env.ts`, `coturn/`, `docker-compose.yml`의 coturn |

#### 세 작업에 공통인 것

- 끝내기 전에 `npm run typecheck`와 `npm test`를 통과시킨다. PR을 열면 CI(`.github/workflows/ci.yml`)가 타입 검사, 단위 테스트, E2E를 돌린다. CI가 통과해야 완료다.
- 클라우드 세션에서 E2E를 돌릴 수 없으면 그 사실과 이유를 PR 설명에 적고, E2E 판정은 CI 결과로 한다.
- 아래 "수정하는 파일"에 없는 파일은 고치지 않는다. 세 PR이 서로 충돌하지 않게 하기 위해서다. `e2e/tests/helpers.ts`는 함수나 필드를 더하기만 하고, 있는 것은 바꾸지 않는다.
- `docs/PLAN.md`와 `README.md`는 자기 작업과 관련된 문장만 고친다.
- 이미 있는 동작과 그 테스트는 유지한다. 특히 다음은 다시 만들거나 바꾸지 않는다.

| 이미 있는 것 | 위치 |
| --- | --- |
| 메시지 검증과 에러 코드(`BAD_MESSAGE`, `REPLACED`), 판정 규칙(3장) | `signaling/src/messages.ts`, `room.ts` |
| 빈 방 삭제 | `RoomManager.leave` |
| 30초 주기 ping, pong 없는 연결 끊기(`leave`와 같게 처리) | `signaling/src/server.ts`의 heartbeat |
| `/ws`가 아닌 업그레이드를 404로 거절 | `signaling/src/server.ts` |
| 마이크나 카메라가 하나만 있을 때 있는 것만으로 입장, 없는 종류는 수신 전용 | `web/src/call.ts`의 `acquireLocalMedia`, `peer-joined` 처리 |
| `connectionState`가 `failed`이거나 30초 안에 연결되지 않으면 오류를 보이고 퇴장 | `web/src/call.ts`의 `startConnectTimer` |
| 호스트 포트를 `BIND_ADDRESS`(기본 `127.0.0.1`)에만 열기 | `docker-compose.yml` |
| coturn을 `sh -c`로 직접 실행해 환경변수 값을 인자 하나로 그대로 넘기기 | `docker-compose.yml`의 coturn `entrypoint` |
| E2E 도우미(`openParticipant`, `join`, `withoutDevice`, `peerSnapshot`)와 통화 테스트 4개 | `e2e/tests/` |

#### C1. 같은 role 재입장 시 기존 연결 교체

원래 범위 중 "만석·잘못된 메시지 에러 코드"는 L2에서, "유휴 방 정리"는 빈 방 삭제와 heartbeat로 이미 끝났다. 남은 것은 교체뿐이다.

남은 문제: 네트워크가 끊겨 사라진 연결을 서버는 최대 60초 뒤에야 정리한다. 그 사이에 같은 사람이 다시 입장하면 예전 연결이 role을 차지하고 있어 `ROLE_TAKEN`(상대가 있으면 `ROOM_FULL`)으로 거절된다.

바꿀 규칙:

- `join`한 방에 같은 role의 다른 연결이 있으면 거절하지 않고 그 연결을 방에서 빼고 새 연결을 넣는다.
- 밀려난 연결에는 `error`(`code`: `REPLACED`)를 보낸다. 다른 에러와 같이 연결은 끊지 않는다.
- 방에 상대가 있으면 상대에게 `peer-left`를 보낸 다음 `peer-joined`를 보낸다. 순서가 중요하다. 클라이언트는 이 순서로 받으면 지금 코드 그대로 새 `RTCPeerConnection`으로 다시 협상한다.
- 새 연결에는 평소처럼 `joined`(`peerPresent`)를 보낸다.
- 밀려난 연결이 그 뒤에 `leave`를 보내거나 끊겨도 새 연결은 방에 남는다. 밀려난 연결이 보내는 `offer`, `answer`, `candidate`는 방에 없는 연결의 것이므로 `BAD_MESSAGE`다.
- 이미 방에 있는 연결이 다시 `join`하면 지금처럼 `BAD_MESSAGE`다.
- role이 둘뿐이라 이 규칙에서는 `ROLE_TAKEN`과 `ROOM_FULL`이 더는 생기지 않는다. 두 코드를 `ERROR_CODES`와 클라이언트의 `ERROR_TEXT`에서 지우고 `REPLACED`를 넣는다.
- 인증이 없으므로 방 이름을 아는 사람은 같은 role로 들어와 상대를 밀어낼 수 있다. 이 샘플에서는 받아들인다. README의 알려진 제한에 적는다.

수정하는 파일:

| 파일 | 내용 |
| --- | --- |
| `signaling/src/room.ts`, `room.test.ts` | `join`이 교체 결과(밀려난 멤버)를 돌려준다. `ROLE_TAKEN`, `ROOM_FULL` 테스트는 교체 규칙 테스트로 바꿔 쓴다 |
| `signaling/src/server.ts`, `server.test.ts` | `join` 처리에서 위 메시지를 위 순서로 보낸다. heartbeat와 업그레이드 처리는 건드리지 않는다 |
| `signaling/src/protocol.ts` | `ERROR_CODES` |
| `web/src/call.ts` | `ERROR_TEXT`의 코드 목록만. 다른 곳은 고치지 않는다 |
| `e2e/tests/call.spec.ts` | "같은 역할로 들어오면 ROLE_TAKEN으로 거절된다" 테스트 하나를 아래 기준으로 바꿔 쓴다. 다른 테스트는 그대로 둔다 |
| `docs/PLAN.md` 3장, `README.md` | 메시지 표, `code` 표, 규칙, 방 상태 절, 알려진 제한 |

완료 기준:

- 단위 테스트(`room.test.ts`): 1명인 방과 2명인 방 각각에서 같은 role로 들어오면 교체되고 밀려난 멤버를 돌려준다. 밀려난 연결의 `leave`는 아무것도 바꾸지 않는다. 밀려난 연결은 다시 `join`할 수 있다.
- 통합 테스트(`server.test.ts`): 밀려난 연결이 `REPLACED`를 받고 연결은 열려 있다. 상대가 `peer-left`, `peer-joined`를 이 순서로 받는다. 밀려난 연결의 소켓이 닫혀도 상대가 `peer-left`를 또 받지 않는다. 교체 뒤 새 연결과 상대 사이에 `offer`, `answer`, `candidate`가 중계된다.
- E2E: 상담원이 기다리는 방에 다른 탭이 상담원으로 들어오면, 먼저 있던 탭은 `error-message`에 `REPLACED`가 보이고 `signaling-state`가 `idle`이 된다. 나중에 들어온 탭은 `waiting`이고 오류가 없다.
- 규격을 바꾸는 작업이라 `ROLE_TAKEN`, `ROOM_FULL` 테스트를 새 규칙으로 바꿔 쓰는 것은 허용한다. 그 밖의 테스트는 지우거나 약화하지 않는다.

범위 밖: 시그널링 WebSocket이 끊겼을 때 클라이언트가 스스로 다시 접속하는 것. 3단계에 넣지 않기로 했다(2026-12-04). C1을 서버만 고치는 작업으로 두기 위해서다. 지금처럼 클라이언트는 통화를 끝내고 오류를 보이며, 사용자가 다시 입장한다. `web/src/signaling.ts`와 `web/src/call.ts`의 연결 처리는 고치지 않는다.

#### C2. 품질 지표 수집

구현된 것이 없다. 원래 범위 그대로이고, 2단계에서 생긴 다음 조건을 지킨다.

- 통화 중에 `RTCPeerConnection`이 바뀐다. 상대가 나가면 새로 만들고, 실패나 시간 초과, 퇴장 때는 닫는다. 현재 연결은 `web/src/main.ts`의 `onPeerConnection` 콜백(`pc` 또는 `null`)으로 받는다. 수집은 연결이 바뀌면 새 연결을 따라가고, `null`이면 멈춘다. 이미 모은 값은 퇴장할 때까지 지우지 않는다.
- 한쪽에 마이크나 카메라가 없을 수 있다. 그 종류는 보내는 스트림이 없으므로 해당 지표는 `null`로 둔다. 0으로 채우거나 오류로 처리하지 않는다.
- 첫 측정에서는 이전 값이 없어 비트레이트와 손실률을 계산할 수 없다. 이 경우도 `null`이다.

할 일:

- 순수 계산 모듈: 연속한 두 시점의 getStats 값에서 방향(수신, 송신)과 종류(오디오, 비디오)별로 손실률, 지터, 비트레이트, 프레임(`framesDecoded`, 초당 프레임, 버린 프레임)을, 연결 전체에서 RTT와 선택된 candidate pair 종류를 계산한다. 카운터가 줄어든 경우(연결 교체)는 `null`이다.
- 수집기: 1초 주기로 getStats를 읽어 계산 결과를 시각과 함께 쌓는다.
- 화면: 내려받기 버튼(`data-testid="stats-download"`)을 더한다. 측정값이 하나라도 있으면 누를 수 있다. 누르면 방 이름, role, relay 여부, 시작 시각, 측정 주기, 측정값 배열이 든 JSON 파일을 내려받는다.
- JSON의 필드 이름과 단위를 README에 표로 적는다. 5단계(R1)에서 이 파일을 읽는다.

수정하는 파일:

| 파일 | 내용 |
| --- | --- |
| `web/src/stats.ts`, `stats.test.ts` (새 파일) | 순수 계산과 단위 테스트 |
| `web/src/statsCollector.ts` (새 파일) | 주기 수집 |
| `web/src/main.ts`, `ui.ts`, `web/index.html`, `style.css` | 수집기 연결, 버튼 |
| `e2e/tests/stats.spec.ts` (새 파일) | 아래 E2E. `call.spec.ts`는 고치지 않는다 |
| `README.md` | JSON 형식 |

`web/src/call.ts`, `signaling.ts`, `protocol.ts`와 `signaling/`은 고치지 않는다.

완료 기준:

- 단위 테스트: 손실률, 비트레이트, 초당 프레임의 계산 값. 이전 값이 없을 때, 스트림이 없을 때, 카운터가 줄었을 때 `null`.
- E2E: 통화가 연결되고 몇 초 뒤 버튼을 눌러 받은 파일이 JSON으로 읽히고, 측정값이 2개 이상이며, 마지막 측정값의 수신 비디오 `framesDecoded`가 0보다 크고 비트레이트가 숫자다.

#### C3. TURN 임시 자격증명

지금은 `.env.example`의 고정 계정(`TURN_USERNAME`, `TURN_PASSWORD`)을 coturn에는 `--user` 인자로, 브라우저에는 `/config`로 그대로 준다. 이것을 공유 비밀키 하나와 만료 시각이 든 단기 자격증명으로 바꾼다.

이미 있어서 유지하는 것: `/config`의 TURN 호스트 결정(`TURN_HOST`, 없으면 요청의 Host 헤더)과 `stun:`, `turn:`(udp, tcp) 주소 구성, coturn을 `sh -c`로 직접 실행하는 방식, `BIND_ADDRESS`. 클라이언트는 입장할 때마다 `/config`를 새로 받으므로 고칠 것이 없다.

할 일:

- 환경변수: `TURN_USERNAME`, `TURN_PASSWORD`를 없애고 `TURN_SECRET`(공유 비밀키)과 `TURN_CREDENTIAL_TTL`(초, 기본 3600)을 둔다. 개발용 `TURN_SECRET` 값은 `.env.example`에만 둔다.
  - `TURN_CREDENTIAL_TTL`은 1~86400만 받는다. 0은 발급하는 순간 만료되어 TURN이 조용히 실패하고, 아주 큰 값은 만료 시각이 정수로 남지 않는다.
  - `TURN_SECRET`은 앞뒤 공백을 다듬지 않고 받은 그대로 서명에 쓴다. coturn이 같은 환경변수를 그대로 받으므로 signaling만 다듬으면 서명이 맞지 않는다. 빈 값만 없는 것으로 본다.
- `/config`: `username`은 `<만료 시각(Unix 초)>:<라벨>`, `credential`은 `username`을 `TURN_SECRET`으로 HMAC-SHA1 서명해 Base64로 적은 값이다(coturn의 TURN REST API 방식). 만료 시각은 요청 시각에 TTL을 더한 값이다. 현재 시각은 인자로 받아 테스트에서 고정한다. `TURN_SECRET`이 없으면 지금처럼 STUN만 준다. 응답의 `Cache-Control: no-store`는 이미 있으니 유지한다.
- coturn: `coturn/turnserver.conf`의 `lt-cred-mech`를 `use-auth-secret`으로 바꾼다. 비밀키는 설정 파일에 적지 않고 `docker-compose.yml`의 coturn `entrypoint`에서 `--user` 대신 `"--static-auth-secret=$$TURN_SECRET"`으로 넘긴다. 이미지의 기본 진입점이나 `command`로 되돌리지 않는다. 진입점이 인자를 한 번 더 펼쳐서 특수문자가 든 값이 바뀐다.
  - `TURN_SECRET`이 비어 있으면 coturn을 띄우지 않는다. coturn 자체는 빈 비밀키로도 뜨는데, 빈 키로 서명한 자격증명은 누구나 만들 수 있다(coturn이 그런 자격증명을 실제로 받아들이는지는 확인하지 않았다). `entrypoint`가 `turnserver`를 실행하기 전에 값을 확인해, 비어 있으면 이유를 한 줄 남기고 코드 1로 끝난다. `restart` 정책은 건드리지 않으므로 컨테이너는 값을 넣을 때까지 재시작을 반복한다. signaling의 "`TURN_SECRET`이 없으면 STUN만 준다"는 그대로다.
- 문서: README의 설정 표와 알려진 제한("TURN 계정이 고정이다", 사용자 이름의 `:` 제한), `.env.example`의 주석, `CLAUDE.md`의 TURN 계정 문장.

수정하는 파일:

| 파일 | 내용 |
| --- | --- |
| `signaling/src/turn.ts`, `turn.test.ts` | 자격증명 발급. 호스트 결정 로직과 그 테스트는 유지한다 |
| `signaling/src/env.ts`, `env.test.ts` | 환경변수 |
| `signaling/src/http.ts`, `http.test.ts` | `/config` 처리부만 |
| `signaling/src/index.ts` | 설정을 넘기는 부분이 바뀌면 그만큼만 |
| `signaling/src/server.test.ts` | `createSignalingServer`에 넘기는 TURN 설정 리터럴의 필드 이름 2곳만. `TurnSettings`의 필드가 바뀌어 타입 검사가 깨지기 때문이다. 테스트 내용은 고치지 않는다 |
| `coturn/turnserver.conf`, `docker-compose.yml`의 coturn `entrypoint` | 인증 방식, 빈 `TURN_SECRET` 차단 |
| `.env.example`, `README.md`, `CLAUDE.md` | 위 문서 항목 |
| `e2e/tests/relay.spec.ts` (새 파일) | relay 경로와 coturn 인증 E2E. C1, C2를 main에 병합한 뒤에 더했다 |
| `e2e/tests/helpers.ts` | 더하기만 한다. `join`의 `relay` 옵션, `recordIceErrors`, `peerSnapshot`의 `iceGatheringState`·`localRelayCandidates`·`iceErrors`. 기존 호출은 그대로 동작한다 |

`signaling/src/room.ts`, `messages.ts`, `server.ts`, `protocol.ts`와 `web/`, `e2e/`의 다른 파일은 고치지 않는다.

완료 기준:

- 단위 테스트: 고정한 비밀키, 시각, TTL에서 `username`과 `credential`이 미리 계산해 둔 값과 같다. 만료 시각이 요청 시각 더하기 TTL이다. `TURN_SECRET`이 없으면 STUN만 준다. `TURN_SECRET`의 앞뒤 공백은 그대로 남는다. `TURN_CREDENTIAL_TTL`이 숫자가 아니거나 1~86400을 벗어나면 시작할 때 오류다.
- compose: `TURN_SECRET`이 비어 있으면 coturn이 이유를 한 줄 남기고 0이 아닌 코드로 끝난다. 값이 있으면 `"--static-auth-secret=$$TURN_SECRET"` 인자로 뜬다. 자동 테스트는 없고 손으로 확인한다.
- 기존 E2E 통과. 기존 통화 테스트는 TURN을 거치지 않아 coturn 쪽 설정이 맞는지 판정하지 못한다. 그래서 아래 relay E2E를 더했다.
- relay E2E(`e2e/tests/relay.spec.ts`): 처음에는 이 검증을 4단계 I2로 미뤘다. 클라우드 세션과 CI에서도 한 호스트 안의 relay 연결이 되는 것을 확인해 E2E로 옮겼다.
  - 받아들이는 경우: 양쪽이 `?relay=1`로 입장하면 `connected`가 되고, 양쪽의 선택된 candidate pair가 `relay->relay`이며, 양쪽 수신 비디오의 `framesDecoded`가 0보다 크다.
  - 거절하는 경우: `/config` 응답의 `credential`을 다른 비밀키로 서명한 값으로 바꿔치기한 참가자는 coturn에서 401을 받고 relay candidate를 하나도 얻지 못하며, 통화가 `connected`에 이르지 않는다. 같은 통화의 상대(올바른 `credential`)는 relay candidate를 받는다. coturn이 돌려준 401을 판정 신호로 삼고, 그 뒤 2초를 지켜본 다음 판정한다. 30초 연결 제한을 기다리지 않는다. 후보 수집이 끝나기(`iceGatheringState`가 `complete`)를 기다리지 않는 이유는, CI 러너에서 올바른 `credential`을 쓴 쪽도 15초 안에 수집이 끝나지 않았기 때문이다.
  - TURN이 없는 스택(`/config`에 TURN이 없거나 coturn이 죽은 스택)에서는 건너뛰지 않고 실패한다.
  - 범위 밖: LAN이나 외부 주소를 거치는 경로(`BIND_ADDRESS`, `TURN_HOST`), 만료된 자격증명. 4단계에 남긴다.

### 4단계: Code 로컬

| ID | 작업 | 완료 기준 | 결과 |
| --- | --- | --- | --- |
| I1 | PR 3건 병합 후 전체 검증 | `npm test`, `npm run e2e` 통과 | 완료(2026-12-05). macOS(Apple Silicon, Docker Desktop for Mac)에서 통과했다. 단위 테스트 signaling 130건과 web 39건, E2E 9건(통화 4, relay 2, 품질 지표 3) |
| I2 | LAN 주소를 거치는 relay 경로 시험. 한 호스트 안의 relay 경로와 coturn 인증은 C3의 E2E(`e2e/tests/relay.spec.ts`)가 이미 확인하므로, 여기에는 LAN 주소 시험이 남는다. `.env`에 `BIND_ADDRESS=0.0.0.0`과 `TURN_HOST=<이 PC의 LAN 주소>`를 적고, 끝나면 되돌린다. 만료된 자격증명을 coturn이 거절하는지도 여기서 본다 | `TURN_HOST`가 LAN 주소인 스택에서 `?relay=1`로 연결되고, 선택된 candidate pair가 relay 타입 | 하지 않았다. 아래 "다음 주기 후보"로 넘긴다 |
| I3 | 실물 확인 | 실제 Chrome 탭 2개에서 실제 카메라로 통화 | 완료(2026-12-05). macOS Chrome에서 실제 카메라로 직접 연결(`host` → `host`), relay 연결(`relay` → `relay`), 같은 역할 재입장(`REPLACED`)을 확인했다. Windows Chrome은 확인하지 못해 8장에 남긴다 |
| I4 | 손실 주입 (선택) | 손실·지연을 준 상태의 지표 JSON 확보 | 완료(2026-12-05). Chrome 필드 트라이얼(`WebRTC-FakeNetworkSendConfig`)은 적용되지 않았다(받은 지표에 손실 0). coturn 송신 방향의 netem(손실 10%, 지연 100 ms)으로 확보했다. 주입은 STUN 요청 200개로 확인했다(응답률 100% → 89.5%, 왕복 시간 중앙값 1.03 → 101.68 ms, 해제 뒤 100%, 1.25 ms). 받은 파일의 앞 15초는 netem을 걸기 전 구간이다. 절차는 `scripts/netem.sh`와 `scripts/stun-probe.mjs`다 |

#### H1. CI·클라우드 하네스 정리(클라우드, 4단계와 병행)

제품 코드가 아니라 검증 하네스를 고치는 작업이다. 클라우드 세션 하나로 하고, 4단계의 로컬 작업과 겹치지 않는다.

배경:

- main의 CI가 "Merge pull request #3" 커밋에서 한 번 실패했다(Actions run 47297383775의 첫 시도). E2E 첫 테스트의 `page.goto`가 `net::ERR_NETWORK_CHANGED`로 실패했고, 나머지 6건은 통과했으며, 재실행은 통과했다. `docker compose up` 직후의 첫 페이지 이동이 네트워크 구성 변화와 겹친 것으로 추정한다. 재현으로 확인한 것은 아니다.
- 3단계의 클라우드 세션 세 개가 같은 환경 문제를 각자 풀었다. Docker 데몬이 꺼져 있고(VM이 복원되면 다시 꺼진다), Docker Hub가 가끔 429를 주고, 이미지 빌드 안의 `npm ci`가 세션 프록시의 CA를 믿지 못해 `SELF_SIGNED_CERT_IN_CHAIN`으로 실패한다. 우회는 저장소 밖에서 했고 방법도 서로 달랐다(compose override와 Dockerfile 사본, 또는 CA를 더한 로컬 `node:22-slim` 이미지). CA 묶음은 `/root/.ccr/ca-bundle.crt`에 있었다. `~/.ccr/README.md`가 있으면 Docker 항목을 참고한다.

##### A. 클라우드 세션에서 저장소 파일만으로 스택을 띄운다

만들 것: 클라우드 세션용 스택 기동 스크립트 하나(예: `scripts/cloud-stack-up.sh`)와, 필요하면 클라우드 전용 compose override 파일. 스크립트는 데몬이 꺼져 있으면 띄우고, 이미지 pull의 429는 간격을 두고 다시 시도하고, 빌드에 프록시 CA를 넘긴다.

완료 기준:

- 저장소 밖의 파일이나 손작업 없이 스크립트 한 번으로 스택이 뜨고 `/healthz`가 200이다. 두 번 실행해도 된다.
- 기본 `docker-compose.yml`만 쓰는 로컬과 CI의 빌드는 지금과 똑같이 동작한다. CA 파일이 없는 환경에서 빌드가 깨지지 않는다.
- 최종 이미지에 CA 파일과 `NODE_EXTRA_CA_CERTS`가 남지 않는다. CA는 `npm ci`를 실행하는 동안에만 쓰인다.
- `CLAUDE.md` 환경 메모에 클라우드 세션에서 쓰는 명령을 적는다. `CHROME_PATH`는 환경에 미리 설정된 값(`/usr/bin/google-chrome`)을 그대로 쓴다는 것도 적는다.

##### B. E2E 첫 이동의 `ERR_NETWORK_CHANGED`

- 재현: "스택을 내린다 → 올린다 → 곧바로 E2E"를 20번 반복해 몇 번 실패하는지 센다. 시간을 줄이려면 첫 통화 테스트 하나만 돌려도 된다. 실패한 순간의 네트워크 변화(예: `ip monitor`)를 기록해 원인을 확인한다.
- 재현되지 않으면 테스트 중에 네트워크 변화를 일부러 만들어(예: 더미 인터페이스에 주소를 붙였다 뗀다) 같은 오류가 나는지 본다. 그래도 같은 오류가 나지 않으면 고치지 않는다.
- 수정: 확인한 원인에 맞는 가장 작은 수정을 고른다. 후보는 E2E를 시작하기 전에 네트워크가 가라앉기를 기다리는 것, `ERR_NETWORK_CHANGED`로 끊긴 페이지 이동만 다시 시도하는 것, 변화 자체를 없애는 설정이다. Playwright의 `retries`를 올리거나 테스트를 건너뛰는 방식은 쓰지 않는다.

완료 기준:

- 수정 전후로 같은 재현 절차를 같은 횟수 돌린 결과를 보고한다. 수정 뒤에는 실패가 없다.
- 기존 E2E 9건이 그대로 통과하고 CI가 통과한다. E2E 전체 시간이 5초 넘게 늘지 않는다.
- 원인을 확인하지 못했으면 고치지 말고, 시도한 것과 관찰한 것만 보고한다.

##### 공통

- 수정하는 파일: `scripts/`(새 파일), 클라우드 전용 compose override(새 파일), `signaling/Dockerfile`, `e2e/global-setup.ts`, `e2e/tests/helpers.ts`, `.github/workflows/ci.yml`, `CLAUDE.md`, `README.md`, `docs/PLAN.md`
- 고치지 않는 파일: `signaling/src`, `web/src`, `docker-compose.yml`, `coturn/`, 기존 테스트의 판정 내용
- 범위 밖: 클라우드 환경 자체의 설정(setup script, 환경변수). 필요하다고 판단하면 고치지 말고 보고에 권장 내용만 적는다.
- 끝나면 브랜치를 push하고 main 대상으로 PR을 연다. PR 설명에는 작업 ID(H1), 검증 결과, 이 환경에서 확인하지 못한 것을 적는다. 병합은 하지 않는다. PR을 연 뒤에는 CI 결과와 리뷰 코멘트를 지켜보다가 실패하면 고친다.

##### 구현하며 정한 것 (A)

- CA는 BuildKit secret(`proxy_ca`)으로 넘긴다. `signaling/Dockerfile`의 `npm ci` 두 곳이 `RUN --mount=type=secret,id=proxy_ca`로 받아, 파일이 있을 때만 그 명령 안에서 `NODE_EXTRA_CA_CERTS`로 쓴다. secret은 레이어에 남지 않고 `ENV`도 쓰지 않으므로 최종 이미지에 CA 파일과 변수가 없다. secret을 넘기지 않으면(로컬, CI) 전과 같이 `npm ci`만 실행한다.
- secret을 넘기는 설정은 `docker-compose.cloud.yml`에만 둔다. `docker-compose.yml`은 고치지 않았다. override는 CA 경로(`CLOUD_PROXY_CA`)가 없으면 오류로 끝나게 해서, 스크립트 없이 잘못 쓰는 일을 막는다.
- `scripts/cloud-stack-up.sh`가 하는 일과 순서: Docker 데몬 확인(꺼져 있으면 띄우고 최대 30초 기다림) → CA 파일 고르기(없으면 override 없이 진행) → 없는 이미지만 받기 → 빌드 → `up -d` → `/healthz` 200 대기(최대 60초) → coturn이 떠 있는지 확인.
- 다시 시도하는 것은 출력에 429(`toomanyrequests`)가 있는 실패뿐이다. 기본은 30초 간격으로 6번이다. 빌드 오류나 프록시의 403 같은 실패는 다시 해도 같으므로 바로 끝낸다. 이미 받은 이미지는 레지스트리에 다시 묻지 않는다.
- 확인한 것(클라우드 세션): 데몬이 꺼진 상태에서 한 번 실행해 스택이 뜨고 `/healthz`가 200. 다시 실행하면 캐시로 1초쯤에 끝남. 최종 이미지의 환경변수에 CA 관련 값이 없고 파일 시스템에 인증서 파일과 `/run/secrets`가 없음. 그 스택에서 E2E 9건 통과. 기본 compose 빌드(secret 없음)는 CI가 확인한다.
- 확인하지 못한 것: 429를 실제로 받았을 때의 재시도. 작업하는 동안 Docker Hub가 429를 주지 않았다.

##### 결과 (B): 같은 실패가 재현되지 않아 고치지 않았다

재현 절차는 `scripts/e2e-cold-start-loop.sh`에 있다. 스택을 내리고, 올리고, `/healthz`가 응답하자마자 E2E를 돌리며, 회차마다 첫 `page.goto` 시각과 호스트의 주소 변화 시각(`ip monitor`)을 E2E 시작 기준으로 보여 준다.

클라우드 세션에서 한 것:

| 시도 | 결과 |
| --- | --- |
| 자연 재현. "내린다 → 올린다 → 첫 통화 테스트"를 20번 | 실패 0번. 주소 변화는 회차마다 1건(compose 네트워크 브리지의 IPv4 주소)이고 모두 E2E 시작 0.5~1.6초 전이었다. E2E가 도는 동안의 변화는 없었다 |
| 주입 1. 연결이 맺어지지 않고 멈추는 포트(SYN을 버리게 한 `127.0.0.1`의 포트)로 이동하는 동안, 시험용 브리지에 주소를 0.5초마다 붙였다 뗌 | 5번 중 5번 `page.goto: net::ERR_NETWORK_CHANGED`. 변화를 만들지 않으면 30초 시간 초과였다. 오류의 기전은 이것이다. Chrome은 호스트의 주소가 바뀌면 맺는 중인 연결을 끊는다 |
| 주입 2. 같은 브라우저에서 `http://localhost:8080/`으로 200번씩 두 차례 이동하는 동안 주소 변화를 초당 270번쯤, 370번쯤 만듦(Chrome net-log의 통지 수로 확인) | `page.goto` 실패는 400번 중 0번. 둘째 차례의 net-log에서는 JS와 CSS 요청 400건 중 13건이 `ERR_NETWORK_CHANGED`로 끝났고, 문서 요청 200건은 0건이었다 |
| 주입 3. 주소 변화를 초당 270번쯤 만들면서 첫 통화 테스트를 새 브라우저로 20번 | 실패 0번 |

이 클라우드 VM은 커널에 IPv6가 없어 러너의 조건을 만들 수 없었다. 그래서 실패가 났던 GitHub Actions 러너에서 같은 절차를 PR의 CI로 돌렸다(임시 단계, 끝난 뒤 지웠다).

| 러너에서 한 것 | 결과 |
| --- | --- |
| 평소 CI의 네트워크 기록 | 컨테이너의 veth 2개와 compose 브리지에 IPv6 link-local 주소가 링크가 올라온 지 1.6~1.9초 뒤에 붙는다. 주소 중복 검사(DAD)가 끝나는 때다. 이 실행에서는 E2E 단계가 시작된 지 0.4~0.7초 뒤였다 |
| 지난 CI 15번의 로그 비교 | 실패한 실행은 첫 테스트가 가장 일찍 시작한 실행이다. 컨테이너 기동 뒤 1.49초였고, 통과한 14번은 1.85~5.32초였다. `/healthz`가 첫 시도에 응답해 1초 재시도가 없었고 Playwright도 가장 빨리 떴다 |
| 재현 절차 20번(`/healthz`를 1초마다 물음) | 실패 0번. IPv6 주소 3건이 E2E 시작 0.15초 전부터 0.83초 뒤 사이에 붙었다. 이때는 첫 이동 시각을 재지 않았다 |
| 재현 절차 40번(`/healthz`를 0.1초마다 물음, 첫 이동 시각을 잼) | 실패 0번. IPv6 주소 3건은 E2E 시작 0.68~1.75초 뒤, 첫 이동은 1.83~2.17초 뒤였다. 40번 모두 마지막 주소 변화가 첫 이동보다 앞이었고, 간격은 0.14~1.10초였다 |

판단:

- 정황은 추정과 맞는다. 러너에서는 스택을 띄운 지 1~2초 사이에 주소 변화가 3건 있고, 실패한 실행은 첫 이동이 그 시간대에 가장 가까웠던 실행이다. 통과한 실행과 재현 60번에서는 첫 이동이 늘 마지막 주소 변화보다 뒤였다.
- 그러나 같은 실패를 한 번도 만들지 못했다. 러너의 60번에서는 첫 이동이 주소 변화와 겹친 회차가 없었다(가장 가까운 것이 0.14초 차이). 겹쳤을 때 실제로 실패하는지는 확인하지 못했다.
- 겹쳤을 때 실패할 확률도 설명이 안 된다. localhost 연결은 대개 1ms 안에 맺어지고(net-log의 연결 구간 중앙값이 1ms 이하, 최대 5ms), 클라우드에서 주소 변화를 초당 수백 번 만들어도 문서 요청은 한 번도 맞지 않았다. 주소 변화 3건이 그 구간에 떨어져 CI 15번 중 한 번 실패했다고 보기에는 확률이 낮다. 러너에서 첫 이동의 연결 구간이 훨씬 길거나, 다른 원인이 겹쳤을 수 있다.
- 그래서 원인을 확인했다고 보지 않고, `e2e/global-setup.ts`와 `e2e/tests/helpers.ts`를 고치지 않았다.

다시 생기면 볼 것과 수정 후보:

- CI가 스택 기동부터 E2E가 끝날 때까지 `ip monitor`를 기록해 출력한다(남겨 둔 단계). 실패하면 올라가는 trace에 `page.goto`의 시각이 있다. 둘을 맞춰 보면 주소 변화가 그 이동과 같은 때에 있었는지가 나온다.
- 겹친 것으로 확인되면 `e2e/global-setup.ts`에서 `/healthz` 확인 뒤에 중복 검사 중인 IPv6 주소가 없어질 때까지 기다린다. Linux의 `/proc/net/if_inet6`에서 tentative 표시(플래그 `0x40`)로 알 수 있고, 스택을 띄운 직후에만 최대 2초쯤 걸린다. 파일이 없는 환경에서는 기다리지 않는다.
- `page.goto`만 다시 시도하는 수정은 부족하다. 주입 2에서 맞은 것은 하위 자원이었고, `/config`와 WebSocket 연결도 같은 식으로 맞는다.

그 밖에:

- 실패한 실행의 trace는 받지 못했다. 아티팩트 저장소 호스트가 클라우드 세션의 네트워크 정책에 막혀 있다. 위의 "첫 테스트 시작 시각"은 단계 로그의 시각과 테스트 소요 시간으로 계산한 값이다.
- 실험을 준비하다 변화 발생기가 여러 개 겹쳐 돈 상태(빈도를 재지 않음)에서 첫 통화 테스트 20번 중 4번이 실패했다. 모두 `signaling-state`가 넘어가지 않는 실패였고 `page.goto`의 오류는 아니었다. 조건을 통제하지 않은 관찰이라 위 표에 넣지 않았다.

### 5단계: Chat

| ID | 작업 | 완료 기준 | 결과 |
| --- | --- | --- | --- |
| R1 | 4단계의 지표 JSON(정상, 손실 주입)을 올려 비교 분석 | 짧은 품질 보고서 | 완료. 요약은 아래에 있다 |

보고서: [화상상담 샘플 통화 품질 보고서 (R1)](https://claude.ai/artifact/Wk76ch2XJpTBgiWg8HzysH)

- 손실 10%, 지연 100 ms를 넣은 구간에서 받은 영상 비트레이트가 34% 내려갔다(1,647 → 1,082 kbit/s). 프레임률은 30 fps를 유지했고 버려진 프레임은 없었다.
- 같은 기기 안에서 직접 연결과 TURN 경유의 차이는 RTT 약 1.5 ms였다.
- 지금 지표로는 재생 지연, 화면 멈춤, 음성 은닉, 해상도 변화를 알 수 없다.
- 송신 `lossRate`(상대 RR의 `fractionLost` 표본)는 주입 구간에서 평균 17.1%로, 주입한 10%보다 높게 나왔다.
- 수신 영상 `lossRate`는 8.9%로 음성(10.2%)보다 낮게 나왔다. 이유와 고칠 방법은 보고서의 "개선 제안" 2번에 있다.

### 다음 주기 후보

| ID | 작업 | 어디서 | 완료 기준 |
| --- | --- | --- | --- |
| F1 | 품질 지표 추가. 수신: `nackCount`, `retransmittedPacketsReceived`, `fecPacketsReceived`, `jitterBufferDelay`와 `jitterBufferEmittedCount`, `freezeCount`와 `totalFreezesDuration`, `concealedSamples`와 `totalSamplesReceived`, `frameWidth`와 `frameHeight`. 송신: `qualityLimitationReason`. candidate pair: `availableOutgoingBitrate`. remote-inbound-rtp: `roundTripTime`. local candidate: `relayProtocol` | 클라우드 | 단위 테스트(`web/src/stats.test.ts`)와 E2E의 지표 테스트 |
| F2 | 송신 `lossRate`를 RR `fractionLost` 표본 대신 누적 값으로 계산한다. remote-inbound-rtp `packetsLost` 증가분 ÷ (`packetsSent` − `retransmittedPacketsSent`) 증가분, 5초 이상 창 | 클라우드 | 단위 테스트 |
| F3 | 수신 영상 `lossRate`의 분모에서 `retransmittedPacketsReceived` 증가분을 뺀다 | 클라우드 | 단위 테스트 |
| F4 | F1~F3 뒤 같은 조건(netem 손실 10%, 지연 100 ms)으로 다시 재고, 상담원과 고객 양쪽 파일을 받는다 | 로컬 | 주입 전후의 지터 버퍼 지연, 은닉 비율, 재전송 수가 담긴 지표 JSON |
| I2 | 4단계에서 넘어온 것. LAN 주소를 거치는 relay 경로와 만료된 자격증명 거절 | 로컬 | 4단계 표의 I2와 같다 |

## 7. 클라우드에 넘기는 기준

- 테스트로 완료 여부가 판정되는 작업만 넘긴다.
- 외부 TURN, UDP 경로, 실제 장치가 필요한 검증은 로컬(4단계)에서 한다.
- 과제마다 주로 수정하는 경로를 다르게 잡아 PR 충돌을 줄인다.
- 하네스가 검증해 주는 범위까지만 클라우드에 넘긴다. 하네스를 넓히면 넘길 수 있는 범위도 넓어진다. C3에서 relay 경로 E2E를 더하자 그 검증이 로컬에서 클라우드와 CI로 옮겨 갔다.
- 조건을 주입하는 측정은, 주입이 실제로 들어갔는지를 측정과 별개의 방법으로 확인한 뒤에 한다. I4에서 필드 트라이얼이 적용되지 않은 것을 지표를 받은 뒤에야 알았다.

## 8. 열린 질문

| 질문 | 확인 시점 | 상태 |
| --- | --- | --- |
| 클라우드 세션의 의존성 설치 방식 (SessionStart 훅 또는 환경 setup script) | 3단계 | 답. 세션이 `npm ci`를 직접 실행하고 스택은 `scripts/cloud-stack-up.sh`로 띄운다. 이 저장소를 위한 SessionStart 훅이나 환경 setup script는 두지 않았다. 3단계의 세션들은 다른 저장소용으로 만든 클라우드 환경에서 돌았다. `CHROME_PATH`는 환경에 미리 설정된 값을 쓴다(H1) |
| 클라우드 VM 안에서 E2E의 미디어 연결이 실제로 통과하는지 | 3단계 | 답. 통과한다. relay 경로 E2E도 클라우드 세션과 CI에서 돈다 |
| WSL2와 Docker Desktop 환경에서 Windows Chrome이 coturn에 닿는 경로. 2단계에서 WSL 안의 헤드리스 Chromium은 `localhost:3478`로 relay 연결이 됐고, Windows Chrome은 확인하지 않았다 | 4단계 (I2, I3) | 남음. 4단계를 macOS에서 해서 확인하지 못했다. macOS에서는 Docker Desktop이 3478/udp를 전달해 실제 Chrome의 relay 통화가 됐다(I3) |
| CI 러너에서 E2E 첫 이동이 `net::ERR_NETWORK_CHANGED`로 실패한 원인. 스택을 띄운 뒤 1~2초에 붙는 IPv6 link-local 주소와 겹쳤다는 정황은 있으나, 클라우드 세션과 러너에서 재현되지 않았다(H1-B). CI의 "네트워크 변화 기록 출력" 단계의 기록과 실패 trace의 `page.goto` 시각을 맞춰 본다 | 같은 실패가 다시 생길 때 | 남음 |
| 한쪽만 relay인 경로를 지원할지. 지금은 coturn에 `external-ip`가 없어 relay 주소가 컨테이너 내부 주소라서 양쪽 모두 relay인 경로(`?relay=1`)만 동작한다. I2는 이 경로로 검증할 수 있다. 지원하려면 `external-ip` 설정과 relay 포트(49160~49200/udp) 공개가 필요하다 | 4단계 (I2) | 남음. I2를 하지 않았다 |
| Chrome에 `--force-fieldtrials="WebRTC-FakeNetworkSendConfig/loss_percent:10,queue_delay_ms:100/"`를 줘도 손실과 지연이 적용되지 않은 원인 | 그 방식이 다시 필요할 때 | 남음. 손실 주입은 `scripts/netem.sh`로 한다 |
| macOS에서 `localhost`가 `::1`로 먼저 풀리는데 스택은 `127.0.0.1`에만 뜬다. 브라우저가 IPv4로 넘어가 통화에는 문제가 없었다. 영향이 있는 경우가 있는지 | 접속 지연을 조사할 때 | 남음 |
