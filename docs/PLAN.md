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
| 서버 → 클라이언트 | `error` | `code` (`ROOM_FULL`, `ROLE_TAKEN`, `BAD_MESSAGE`) |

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
| 2명인 방에 `join` (role과 무관) | `ROOM_FULL` |
| 1명인 방에 같은 role로 `join` | `ROLE_TAKEN` |

- 만석 판정이 role 판정보다 먼저다.
- 서버는 `error`를 보낸 뒤에도 연결을 끊지 않는다. 거절된 연결은 다른 방이나 다른 role로 다시 `join`할 수 있다.
- 방에 혼자 있는 연결이 보낸 `offer`, `answer`, `candidate`는 에러 없이 버린다. 상대가 막 나간 순간에 생길 수 있는 정상 상황이다.
- `leave`를 보내면 방에서만 나가고 연결은 유지된다. WebSocket이 끊기면 `leave`와 같게 처리한다. 방에 없는 연결의 `leave`는 무시한다.
- 누군가 방에서 나가면 남은 상대에게 `peer-left`를 보낸다.
- 서버는 30초마다 WebSocket ping을 보낸다. 다음 주기까지 pong이 없는 연결은 끊고 `leave`와 같게 처리한다. 절전이나 네트워크 끊김으로 사라진 연결이 role을 계속 차지하지 않게 하고, 유휴 연결을 닫는 프록시 뒤에서 연결을 유지하기 위해서다. 브라우저는 pong을 자동으로 보낸다.

### 방 상태

`EMPTY` → `WAITING`(1명) → `ACTIVE`(2명). 퇴장하면 역방향으로 돌아간다. 2단계에서는 같은 role의 중복 입장을 `ROLE_TAKEN`으로 거절하고, 재접속 처리는 C1에서 넣는다.

### 포트

| 서비스 | 포트 |
| --- | --- |
| signaling (HTTP, WebSocket `/ws`, 웹 정적 파일) | 8080/tcp |
| coturn | 3478/udp, 3478/tcp |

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

- E2E는 `docker compose up`으로 띄운 스택을 대상으로 한다.
- 브라우저에는 `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream` 플래그를 준다.
- 환경변수 `CHROME_PATH`가 있으면 그 실행 파일을 쓰고, 없으면 Playwright가 내려받은 Chromium을 쓴다. 클라우드 VM에는 Chrome이 설치되어 있고 이 변수로 경로를 준다. 거기서는 Playwright 브라우저 내려받기가 막혀 있을 수 있다.
- 주소에 `?relay=1`을 붙이면 `iceTransportPolicy: 'relay'`로 TURN을 강제한다. relay E2E는 4단계(로컬)에서만 필수다.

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

| ID | 작업 | 완료 기준 | 주 경로 |
| --- | --- | --- | --- |
| C1 | 시그널링 견고화: 같은 role 재입장 시 기존 연결 교체(재접속), 만석·잘못된 메시지 에러 코드, 유휴 방 정리 | 추가한 단위 테스트 통과 | `signaling/`의 방·메시지 모듈 |
| C2 | 품질 지표 수집: getStats를 주기 수집해 손실률, 지터, RTT, 프레임, 비트레이트를 계산하고 JSON으로 내려받기 | 계산 모듈 단위 테스트 통과, E2E에서 JSON 형식 확인 | `web/` |
| C3 | TURN 임시 자격증명: coturn `use-auth-secret`, `/config`가 HMAC 기반 단기 자격증명 발급 | 서명·만료 단위 테스트 통과 | `signaling/`의 TURN 자격증명 모듈과 `/config`, `coturn/` |

C1과 C3는 둘 다 `signaling/`을 건드리므로 파일을 나눈다. C3는 TURN 자격증명 모듈과 `/config` 처리부만 수정한다.

### 4단계: Code 로컬

| ID | 작업 | 완료 기준 |
| --- | --- | --- |
| I1 | PR 3건 병합 후 전체 검증 | `npm test`, `npm run e2e` 통과 |
| I2 | relay 강제 E2E | `?relay=1`로 연결되고, 선택된 candidate pair가 relay 타입 |
| I3 | 실물 확인 | Windows Chrome 탭 2개에서 실제 카메라로 통화 |
| I4 | 손실 주입 (선택) | 손실·지연을 준 상태의 지표 JSON 확보 |

### 5단계: Chat

| ID | 작업 | 완료 기준 |
| --- | --- | --- |
| R1 | 4단계의 지표 JSON(정상, 손실 주입)을 올려 비교 분석 | 짧은 품질 보고서 |

## 7. 클라우드에 넘기는 기준

- 테스트로 완료 여부가 판정되는 작업만 넘긴다.
- 외부 TURN, UDP 경로, 실제 장치가 필요한 검증은 로컬(4단계)에서 한다.
- 과제마다 주로 수정하는 경로를 다르게 잡아 PR 충돌을 줄인다.

## 8. 열린 질문

| 질문 | 확인 시점 |
| --- | --- |
| 클라우드 세션의 의존성 설치 방식 (SessionStart 훅 또는 환경 setup script) | 3단계 |
| 클라우드 VM 안에서 E2E의 미디어 연결이 실제로 통과하는지 | 3단계 |
| WSL2와 Docker Desktop 환경에서 Windows Chrome이 coturn에 닿는 경로. 2단계에서 WSL 안의 헤드리스 Chromium은 `localhost:3478`로 relay 연결이 됐고, Windows Chrome은 확인하지 않았다 | 4단계 (I2, I3) |
| 시그널링 WebSocket이 끊겼을 때 진행 중인 통화를 유지하고 재접속할지. 지금은 클라이언트가 통화를 끝내고, 서버는 ping으로 유휴 종료만 막는다. 서버 재시작이나 일시적인 네트워크 끊김에서는 통화가 끝난다 | 3단계 (C1) |
| 한쪽만 relay인 경로를 지원할지. 지금은 coturn에 `external-ip`가 없어 relay 주소가 컨테이너 내부 주소라서 양쪽 모두 relay인 경로(`?relay=1`)만 동작한다. I2는 이 경로로 검증할 수 있다. 지원하려면 `external-ip` 설정과 relay 포트(49160~49200/udp) 공개가 필요하다 | 4단계 (I2) |
