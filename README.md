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
| `role` | `agent`(상담원) 또는 `customer`(고객). 한 방에 역할마다 한 명 |
| `relay=1` | TURN relay 경로만 쓰도록 강제한다 |

### 설정

TURN 설정은 `.env.example`의 개발용 값을 그대로 읽는다. 값을 바꿀 때만 `.env`를 만들어 덮어쓴다. `.env`는 커밋하지 않는다.

```bash
cp .env.example .env
```

| 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `TURN_SECRET` | `.env.example` 참고 | TURN 공유 비밀키. signaling과 coturn이 같은 값을 쓴다. 브라우저에는 내려가지 않는다. 비우면 `/config`가 STUN만 주고 coturn은 뜨지 않는다 |
| `TURN_CREDENTIAL_TTL` | `3600` | TURN 자격증명이 발급 시각부터 유효한 시간(초). 1~86400. 숫자가 아니거나 범위를 벗어나면 signaling이 시작할 때 오류로 끝난다 |
| `TURN_HOST` | 비어 있음 | 브라우저가 TURN에 접속할 호스트. 비우면 페이지를 연 주소의 호스트를 쓴다 |
| `SIGNALING_PORT` | `8080` | 호스트 쪽 signaling 포트. `.env`나 셸 환경변수로 준다. 바꾸면 E2E에 `E2E_BASE_URL`도 맞춰 준다 |
| `BIND_ADDRESS` | `127.0.0.1` | 호스트에서 8080과 3478을 여는 주소. `.env`나 셸 환경변수로 준다. `0.0.0.0`이면 모든 인터페이스에 연다 |

`BIND_ADDRESS`는 LAN 주소로 TURN을 시험할 때만 바꾼다. 인증이 없고 개발용 `TURN_SECRET`이 저장소에 공개되어 있어, 열어 둔 동안에는 그 주소에 닿는 누구나 방에 들어오고 coturn을 중계기로 쓸 수 있다. 믿을 수 있는 망에서만 쓰고 끝나면 되돌린다. `.env`에 아래처럼 적고 스택을 다시 띄운다. `TURN_HOST`는 셸 환경변수로 주면 컨테이너에 전달되지 않으니 `.env`에 적는다.

```
BIND_ADDRESS=0.0.0.0
TURN_HOST=192.168.0.10
```

`TURN_HOST`에는 이 PC의 LAN 주소를 적는다. 이때도 페이지는 `http://localhost:8080`으로 연다. 브라우저는 `localhost`나 https가 아닌 주소에서 카메라를 열지 않는다. `TURN_HOST`를 주면 `/config`가 TURN 주소만 LAN 주소로 내려 준다.

### TURN 자격증명

`/config`는 요청마다 단기 자격증명을 새로 만들어 내려 준다(coturn의 TURN REST API 방식, `use-auth-secret`). 클라이언트는 입장할 때마다 `/config`를 받는다.

| 필드 | 값 |
| --- | --- |
| `username` | `<만료 시각(Unix 초)>:consult`. 만료 시각은 요청 시각에 `TURN_CREDENTIAL_TTL`을 더한 값이다 |
| `credential` | `username`을 `TURN_SECRET`으로 HMAC-SHA1 서명해 Base64로 적은 값 |

coturn은 같은 `TURN_SECRET`으로 서명을 다시 계산해 확인하고, 만료 시각이 지난 `username`은 거절한다. `TURN_SECRET`은 앞뒤 공백까지 그대로 서명에 쓰이므로 signaling과 coturn에 같은 값을 준다. 값을 바꾸면 두 컨테이너를 함께 다시 띄운다.

`TURN_SECRET`이 비어 있으면 compose의 coturn은 뜨지 않는다. coturn 자체는 빈 비밀키로도 뜨는데, 빈 키로 서명한 자격증명은 누구나 만들 수 있어서 그 상태로는 띄우지 않는다(coturn이 그런 자격증명을 실제로 받아들이는지는 확인하지 않았다). 이때 `docker compose up -d`는 오류 없이 끝나고, coturn 컨테이너만 이유를 한 줄 남기고 코드 1로 끝난 뒤 재시작을 반복한다. `docker compose ps`에 `Restarting (1)`로 보이고, 이유는 `docker compose logs coturn`에 있다. signaling은 그대로 떠서 `/config`로 STUN 주소만 내려 준다.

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
- 같은 역할로 다시 입장하면 `ROLE_TAKEN`으로 거절됨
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
- **TURN 자격증명은 `/config`에 닿는 누구나 받는다.** 인증이 없어서다. 자격증명이 `TURN_CREDENTIAL_TTL` 뒤에 만료되어 새어 나간 값을 오래 쓰지는 못하지만, 접속을 막는 수단은 아니다. `username`의 라벨이 고정이라 사용자별로 구분하거나 끊을 수도 없다.
- **coturn의 `use-auth-secret` 인증을 자동으로 검증하는 테스트가 없다.** 기본 E2E는 TURN을 거치지 않는다. C3 작업 중에 `?relay=1`로 두 탭을 손으로 한 번 연결해 양쪽 모두 relay 경로(`relay->relay`)로 통화되는 것만 확인했다. 정식 검증은 4단계 I2의 relay 강제 E2E에서 한다.
- **재접속이 없다.** 시그널링 연결이 끊기거나, 상대와의 연결이 실패하거나, 30초 안에 연결되지 않으면 오류를 보여 주고 방에서 나간다. 다시 입장해야 한다. 같은 역할의 중복 입장은 `ROLE_TAKEN`으로 거절한다. 서버는 30초마다 ping을 보내 응답 없는 연결을 정리한다(최대 60초). 그 전에 같은 역할로 다시 입장하면 거절되는데, C1에서 예전 연결을 교체하도록 바꾼다. 자동 재접속은 넣지 않는다.
- **같은 PC에서만 접속된다.** 인증과 TLS가 없고 개발용 `TURN_SECRET`이 저장소에 공개되어 있어, compose가 기본으로 포트를 `127.0.0.1`에만 연다. `BIND_ADDRESS`로 열 수는 있지만 시험용이다. 다른 기기에서 실제로 쓰려면 인증, https, coturn의 `denied-peer-ip` 설정이 필요하다.
- **1:1 통화만 된다.** SFU, 녹화, 모바일, 다자 통화, 운영 배포는 범위 밖이다.
