# consult-rtc-sample

상담원과 고객 두 명이 브라우저에서 1:1로 화상 통화하는 MVP 샘플이다. 목적과 범위, 작업 분해는 [docs/PLAN.md](docs/PLAN.md)에 있다.

| 구성 요소 | 경로 | 역할 |
| --- | --- | --- |
| signaling | `signaling/` | WebSocket 시그널링(`/ws`), `/config`, `/healthz`, 웹 화면 서빙 |
| web | `web/` | 입장 화면, 카메라·마이크 획득, 통화 연결, 상태 표시 |
| coturn | `coturn/` | TURN/STUN 서버 |
| e2e | `e2e/` | 가짜 미디어 장치로 2자 통화를 검증하는 Playwright 테스트 |

## 사전 준비

| 항목 | 버전 | 쓰는 곳 |
| --- | --- | --- |
| Node.js | 22 이상 | 설치, 테스트, 빌드 |
| Docker와 Docker Compose | Compose 2.24 이상 | 스택 실행 |
| Chromium | Playwright가 내려받는 것 | E2E |

- **Windows**: WSL2 Ubuntu 안에서 작업하고, Docker Desktop의 WSL 통합을 켠다. `docker compose version`이 WSL에서 동작해야 한다.
- **포트**: 8080/tcp(signaling), 3478/udp와 3478/tcp(coturn)가 비어 있어야 한다. 기본은 둘 다 `127.0.0.1`에만 열려서 같은 PC에서만 접속된다. 여는 주소는 `BIND_ADDRESS`로 바꾼다.

### E2E용 브라우저

저장소를 받은 뒤 한 번 실행한다.

```bash
npm ci
```

```bash
npx playwright install chromium
```

Linux에서는 Chromium이 쓰는 시스템 라이브러리가 필요하다. 없으면 브라우저가 뜨지 않는다.

```bash
sudo npx playwright install-deps chromium
```

Ubuntu 24.04(WSL2)에서 빠져 있던 것은 아래 세 개였다. 이것만 설치해도 된다.

```bash
sudo apt-get update && sudo apt-get install -y libnss3 libnspr4 libasound2t64
```

이미 설치된 Chrome이나 Chromium을 쓰려면 내려받는 대신 `CHROME_PATH`에 실행 파일 경로를 준다.

## 실행 방법

```bash
npm ci
```

```bash
docker compose up -d --build
```

브라우저 탭 두 개로 아래 주소를 열고 각각 **입장**을 누른다.

- 상담원: <http://localhost:8080/?room=demo&role=agent>
- 고객: <http://localhost:8080/?room=demo&role=customer>

양쪽의 **연결** 값이 `connected`가 되고 상대 영상이 보이면 통화가 된 것이다. 카메라나 마이크 중 하나가 없으면 있는 것만으로 입장하고, 화면에 그 사실을 알린다. 같은 PC에서 탭 두 개로 열면 스피커 소리가 마이크로 다시 들어가 하울링이 날 수 있으니 음량을 낮춘다.

끝나면 스택을 내린다.

```bash
docker compose down
```

### 주소 옵션

| 쿼리 | 뜻 |
| --- | --- |
| `room` | 방 이름. 영문자, 숫자, `_`, `-`만 1~64자 |
| `role` | `agent`(상담원) 또는 `customer`(고객). 한 방에 역할마다 한 명. 같은 역할로 또 입장하면 먼저 있던 연결이 방에서 밀려난다 |
| `relay=1` | TURN relay 경로만 쓰도록 강제한다 |

### 설정

TURN 계정은 `.env.example`의 개발용 값을 그대로 읽는다. 값을 바꿀 때만 `.env`를 만들어 덮어쓴다. `.env`는 커밋하지 않는다.

```bash
cp .env.example .env
```

| 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `TURN_USERNAME`, `TURN_PASSWORD` | `.env.example` 참고 | TURN 고정 계정. signaling과 coturn이 함께 쓴다. 사용자 이름에는 `:`을 쓸 수 없다 |
| `TURN_HOST` | 비어 있음 | 브라우저가 TURN에 접속할 호스트. 비우면 페이지를 연 주소의 호스트를 쓴다 |
| `SIGNALING_PORT` | `8080` | 호스트 쪽 signaling 포트. `.env`나 셸 환경변수로 준다. 바꾸면 E2E에 `E2E_BASE_URL`도 맞춰 준다 |
| `BIND_ADDRESS` | `127.0.0.1` | 호스트에서 8080과 3478을 여는 주소. `.env`나 셸 환경변수로 준다. `0.0.0.0`이면 모든 인터페이스에 연다 |

`BIND_ADDRESS`는 LAN 주소로 TURN을 시험할 때만 바꾼다. 인증이 없고 TURN 계정이 저장소에 공개되어 있어, 열어 둔 동안에는 그 주소에 닿는 누구나 방에 들어오고 coturn을 중계기로 쓸 수 있다. 믿을 수 있는 망에서만 쓰고 끝나면 되돌린다. `.env`에 아래처럼 적고 스택을 다시 띄운다. `TURN_HOST`는 셸 환경변수로 주면 컨테이너에 전달되지 않으니 `.env`에 적는다.

```
BIND_ADDRESS=0.0.0.0
TURN_HOST=192.168.0.10
```

`TURN_HOST`에는 이 PC의 LAN 주소를 적는다. 이때도 페이지는 `http://localhost:8080`으로 연다. 브라우저는 `localhost`나 https가 아닌 주소에서 카메라를 열지 않는다. `TURN_HOST`를 주면 `/config`가 TURN 주소만 LAN 주소로 내려 준다.

### Docker 없이 실행

TURN 없이 서버와 화면만 띄운다. 같은 PC의 탭끼리는 직접 연결된다.

```bash
npm run build
```

```bash
WEB_ROOT=web/dist node signaling/dist/index.js
```

### 개발 모드

터미널 두 개에서 각각 실행하고 <http://localhost:5173>을 연다. Vite 개발 서버가 `/config`, `/healthz`, `/ws`를 8080의 signaling으로 넘긴다.

```bash
npm run dev --workspace signaling
```

```bash
npm run dev --workspace web
```

## 테스트 방법

| 명령 | 내용 | 스택 필요 |
| --- | --- | --- |
| `npm test` | 단위·통합 테스트(vitest). 메시지 검증, 방 상태머신, HTTP 핸들러, WebSocket 중계, 쿼리 파싱 | 아니오 |
| `npm run typecheck` | TypeScript strict 타입 검사 | 아니오 |
| `npm run e2e` | Playwright E2E | 예 |

E2E는 스택을 띄운 뒤 실행한다. 스택이 없으면 테스트 전에 `/healthz` 확인에서 이유를 알리고 실패한다.

```bash
docker compose up -d --build
```

```bash
npm run e2e
```

E2E는 가짜 카메라와 마이크를 쓰는 Chromium에서 페이지 두 개를 같은 방에 상담원, 고객으로 입장시키고 아래를 확인한다.

- 양쪽 `RTCPeerConnection`의 `connectionState`가 `connected`
- 양쪽이 받은 영상의 `framesDecoded`가 0보다 큼
- 같은 역할로 다시 입장하면 먼저 있던 탭이 `REPLACED`로 밀려나고 나중에 들어온 탭이 그 자리에서 기다림
- 한쪽에 마이크가 없어도 통화가 되고, 마이크가 없는 쪽도 상대의 소리를 받음

실패하면 양쪽의 화면 상태, 연결 상태, 콘솔 기록, trace가 보고서에 붙는다. 보고서는 아래 명령으로 연다.

```bash
npm exec --workspace e2e -- playwright show-report
```

| 환경변수 | 뜻 |
| --- | --- |
| `CHROME_PATH` | 이 실행 파일로 E2E를 돌린다. 없으면 Playwright Chromium을 쓴다 |
| `E2E_BASE_URL` | E2E가 붙을 주소. 기본은 `http://localhost:8080` |

### CI

GitHub Actions(`.github/workflows/ci.yml`)가 main 대상 PR과 main push마다 `npm ci`, `npm run typecheck`, `npm test`, `docker compose up -d --build`, `npm run e2e`를 실행한다. 실패하면 Playwright 보고서와 trace가 `playwright-report` 아티팩트로 올라간다.

## 알려진 제한

- **relay 주소가 컨테이너 내부 주소라 양쪽 모두 relay인 경로만 동작한다.** coturn에 `external-ip`를 두지 않았고 relay 포트(49160~49200/udp)도 호스트에 열지 않았다. `?relay=1`을 양쪽에 붙이면 같은 coturn 안에서 이어지지만, 한쪽만 relay를 쓰는 경로는 연결되지 않는다.
- **Windows Chrome에서 TURN 경로는 확인하지 않았다.** WSL 안의 헤드리스 Chromium에서는 `localhost:3478`로 relay 연결이 됐다. 4단계에서 확인한다.
- **TURN 계정이 고정이다.** `/config`가 계정을 그대로 내려 준다. 개발용이며, 단기 자격증명은 C3에서 넣는다.
- **자동 재접속이 없다.** 시그널링 연결이 끊기거나, 상대와의 연결이 실패하거나, 30초 안에 연결되지 않으면 오류를 보여 주고 방에서 나간다. 사용자가 다시 입장해야 한다. 서버는 30초마다 ping을 보내 응답 없는 연결을 정리하는데(최대 60초), 그 전에 같은 역할로 다시 입장해도 된다. 예전 연결은 방에서 밀려나고 상대는 새 연결과 다시 협상한다.
- **방 이름을 아는 사람은 상대를 밀어낼 수 있다.** 인증이 없어서 같은 방에 같은 역할로 입장하면 누구든 먼저 있던 연결을 대신한다. 밀려난 쪽은 `REPLACED` 오류를 보고 방에서 나간다. 이 샘플에서는 받아들인다.
- **같은 PC에서만 접속된다.** 인증과 TLS가 없고 TURN 계정이 저장소에 공개되어 있어, compose가 기본으로 포트를 `127.0.0.1`에만 연다. `BIND_ADDRESS`로 열 수는 있지만 시험용이다. 다른 기기에서 실제로 쓰려면 인증, https, coturn의 `denied-peer-ip` 설정이 필요하다.
- **1:1 통화만 된다.** SFU, 녹화, 모바일, 다자 통화, 운영 배포는 범위 밖이다.
