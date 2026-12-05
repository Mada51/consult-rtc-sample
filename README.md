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
- **macOS**: Docker Desktop for Mac을 쓴다. Apple Silicon에서 확인했다.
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

## 품질 지표

통화 화면은 1초마다 `RTCPeerConnection.getStats()`를 읽어 품질 지표를 모은다. **품질 지표 내려받기**를 누르면 그때까지 모은 값을 JSON 파일로 받는다. 파일 이름은 `consult-stats-<방>-<역할>-<시작 시각>.json`이다.

- 버튼은 측정값이 하나라도 있어야 누를 수 있다. 측정은 상대가 들어와 협상을 시작한 뒤부터 한다. 혼자 기다리는 동안에는 쌓이지 않는다.
- 통화 중에 상대가 나갔다 들어오면 `RTCPeerConnection`이 새로 만들어진다. 수집은 새 연결을 따라가고, 앞서 모은 값은 그대로 둔다. 어느 연결의 값인지는 `connection`으로 구분한다.
- 퇴장해도(연결 실패나 시간 초과로 나가진 경우 포함) 모은 값은 남아 있어 받을 수 있다. 다시 입장하면 그때 지운다. 값은 탭의 메모리에만 있어서 페이지를 새로 고치거나 닫아도 사라진다.
- 양쪽이 각자 자기 쪽 값을 모은다. 상담원과 고객의 파일을 따로 받는다.

### 파일 형식

| 필드 | 타입 | 단위 | 뜻 |
| --- | --- | --- | --- |
| `roomId` | 문자열 | | 방 이름 |
| `role` | 문자열 | | `agent` 또는 `customer` |
| `relay` | 불리언 | | `?relay=1`로 TURN relay를 강제했는지 |
| `startedAt` | 문자열 | ISO 8601 UTC | 입장한 시각 |
| `intervalMs` | 숫자 | ms | 측정 주기. `1000` |
| `samples` | 배열 | | 측정값. 시간순 |

`samples`의 원소 하나가 측정 한 번이다.

| 필드 | 타입 | 단위 | 뜻 |
| --- | --- | --- | --- |
| `time` | 문자열 | ISO 8601 UTC | 측정 시각 |
| `elapsedMs` | 숫자 | ms | `startedAt`부터 흐른 시간 |
| `connection` | 숫자 | | 몇 번째 `RTCPeerConnection`인지. 1부터 시작하고, 상대가 나가 연결을 새로 만들면 1 늘어난다 |
| `connectionState` | 문자열 | | 측정할 때의 `connectionState`. `connecting`, `connected`, `disconnected`, `failed` |
| `rttMs` | 숫자 또는 null | ms | 선택된 candidate pair의 최근 왕복 시간 |
| `candidatePair` | 객체 또는 null | | 선택된 candidate pair. 아직 고르지 않았으면 null |
| `candidatePair.localType`, `remoteType` | 문자열 또는 null | | 내 쪽과 상대 쪽 candidate 종류. `host`, `srflx`, `prflx`, `relay` |
| `candidatePair.protocol` | 문자열 또는 null | | 내 쪽 candidate의 전송 프로토콜. `udp`, `tcp` |
| `inbound.audio`, `inbound.video` | 객체 | | 받는 오디오, 비디오 |
| `outbound.audio`, `outbound.video` | 객체 | | 보내는 오디오, 비디오 |

`inbound.audio`와 `inbound.video`의 필드다.

| 필드 | 단위 | 뜻 |
| --- | --- | --- |
| `bitrateBps` | bit/s | 앞 측정부터 지금까지의 평균 수신 비트레이트 |
| `lossRate` | 0~1 | 앞 측정부터 지금까지의 손실률. 잃은 패킷 ÷ (잃은 패킷 + 받은 패킷). 영상은 손실이 있는 구간에서 실제보다 낮게 나올 수 있다(R1에서 주입 10%에 8.9%). PLAN의 F3에서 고친다 |
| `jitterMs` | ms | 수신 지터 |
| `packetsReceived` | 개 | 받은 패킷 누적 |
| `packetsLost` | 개 | 잃은 패킷 누적. 늦게 온 패킷이 있으면 줄어들 수 있다 |
| `framesDecoded` | 개 | 비디오만. 디코딩한 프레임 누적 |
| `framesPerSecond` | 프레임/s | 비디오만. 앞 측정부터 지금까지 디코딩한 초당 프레임 |
| `framesDropped` | 개 | 비디오만. 버린 프레임 누적 |

`outbound.audio`와 `outbound.video`의 필드다.

| 필드 | 단위 | 뜻 |
| --- | --- | --- |
| `bitrateBps` | bit/s | 앞 측정부터 지금까지의 평균 송신 비트레이트 |
| `lossRate` | 0~1 | 상대가 마지막 RTCP 수신 보고에서 알린 손실률. 보고 주기가 측정 주기와 달라 같은 값이 이어질 수 있다. 손실이 있는 구간에서 실제보다 높게 나올 수 있다(R1에서 주입 10%에 평균 17.1%). PLAN의 F2에서 고친다 |
| `jitterMs` | ms | 상대가 RTCP 수신 보고에서 알린 지터 |
| `packetsSent` | 개 | 보낸 패킷 누적 |
| `framesEncoded` | 개 | 비디오만. 인코딩한 프레임 누적 |
| `framesPerSecond` | 프레임/s | 비디오만. 앞 측정부터 지금까지 인코딩한 초당 프레임 |

숫자 필드는 모두 계산할 수 없으면 `null`이다. `0`은 측정한 값이 0이라는 뜻이다.

| `null`인 경우 | 해당 필드 |
| --- | --- |
| 연결마다 첫 측정. 뺄 앞 측정이 없다 | `bitrateBps`, 수신 `lossRate`, `framesPerSecond` |
| 스트림이 없다. 마이크나 카메라가 없는 쪽의 `outbound`와 그 상대의 `inbound` | 그 방향과 종류의 모든 필드 |
| 누적 값이 앞 측정보다 줄었다 | 그 값으로 계산하는 필드 |
| 앞 측정부터 받은 패킷도 잃은 패킷도 없다 | 수신 `lossRate` |
| 상대의 RTCP 수신 보고가 아직 오지 않았다 | 송신 `lossRate`, `jitterMs` |
| candidate pair를 아직 고르지 않았다 | `rttMs`, `candidatePair` |

누적 값은 `connection`이 바뀌면 0부터 다시 센다. 통화 전체의 손실률을 구할 때는 `connection`별로 나눠 계산한다.

```json
{
  "roomId": "demo",
  "role": "agent",
  "relay": false,
  "startedAt": "2026-12-04T06:28:15.640Z",
  "intervalMs": 1000,
  "samples": [
    {
      "time": "2026-12-04T06:28:21.745Z",
      "elapsedMs": 6105,
      "connection": 1,
      "connectionState": "connected",
      "rttMs": 1,
      "candidatePair": { "localType": "host", "remoteType": "host", "protocol": "udp" },
      "inbound": {
        "audio": { "bitrateBps": 25175, "lossRate": 0, "jitterMs": 0, "packetsReceived": 283, "packetsLost": 0 },
        "video": {
          "bitrateBps": 507748,
          "lossRate": 0,
          "jitterMs": 0,
          "packetsReceived": 396,
          "packetsLost": 0,
          "framesDecoded": 112,
          "framesPerSecond": 20,
          "framesDropped": 0
        }
      },
      "outbound": {
        "audio": { "bitrateBps": 25087, "lossRate": 0, "jitterMs": 0.27, "packetsSent": 283 },
        "video": {
          "bitrateBps": 511324,
          "lossRate": 0,
          "jitterMs": 1.522,
          "packetsSent": 393,
          "framesEncoded": 112,
          "framesPerSecond": 20
        }
      }
    }
  ]
}
```

## 테스트 방법

| 명령 | 내용 | 스택 필요 |
| --- | --- | --- |
| `npm test` | 단위·통합 테스트(vitest). 메시지 검증, 방 상태머신, HTTP 핸들러, WebSocket 중계, 쿼리 파싱, 품질 지표 계산 | 아니오 |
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
- 통화 중에 내려받은 품질 지표 파일이 JSON으로 읽히고, 측정값이 2개 이상이며, 마지막 측정값의 수신 비디오 `framesDecoded`가 0보다 크고 비트레이트가 숫자
- 마이크가 없는 쪽의 송신 오디오 지표와 그 상대의 수신 오디오 지표가 `null`
- 상대가 바뀌면 지표 수집이 새 연결을 따라가고 앞서 모은 값이 남음
- 양쪽이 `?relay=1`로 입장하면 통화가 되고, 양쪽의 선택된 candidate pair가 `relay->relay`이며, 양쪽이 받은 영상의 `framesDecoded`가 0보다 큼
- `/config`가 준 `credential`을 다른 비밀키로 서명한 값으로 바꿔치기한 참가자는 coturn에서 401을 받아 relay candidate를 하나도 얻지 못하고, 통화가 `connected`에 이르지 않음

마지막 두 항목(`e2e/tests/relay.spec.ts`)은 TURN이 있는 스택이 필요하다. `TURN_SECRET`이 비어 `/config`에 TURN이 없거나 coturn이 떠 있지 않으면 건너뛰지 않고 실패한다. 브라우저와 coturn이 같은 호스트에 있는 경로만 본다.

실패하면 양쪽의 화면 상태, 연결 상태, 콘솔 기록, trace가 보고서에 붙는다. 보고서는 아래 명령으로 연다.

```bash
npm exec --workspace e2e -- playwright show-report
```

| 환경변수 | 뜻 |
| --- | --- |
| `CHROME_PATH` | 이 실행 파일로 E2E를 돌린다. 없으면 Playwright Chromium을 쓴다 |
| `E2E_BASE_URL` | E2E가 붙을 주소. 기본은 `http://localhost:8080` |

### 클라우드 세션에서 실행

Claude Code 클라우드 세션에서는 `docker compose up -d --build`가 그대로는 되지 않는다. Docker 데몬이 꺼져 있고, Docker Hub가 가끔 429를 주고, 이미지 빌드 안의 `npm ci`가 세션 프록시의 CA를 몰라 `SELF_SIGNED_CERT_IN_CHAIN`으로 실패한다. 아래 스크립트가 이 셋을 처리하고 `/healthz`가 200이 될 때까지 기다린다. 여러 번 실행해도 된다.

```bash
scripts/cloud-stack-up.sh
```

```bash
npm run e2e
```

```bash
docker compose down
```

- CA 묶음은 `docker-compose.cloud.yml`이 BuildKit secret으로 넘기고, `signaling/Dockerfile`은 `npm ci`를 실행하는 동안에만 쓴다. 최종 이미지에는 CA 파일도 `NODE_EXTRA_CA_CERTS`도 남지 않는다. secret을 넘기지 않는 로컬과 CI의 빌드는 `npm ci`만 실행한다.
- CA 파일은 `CLOUD_PROXY_CA`, 없으면 `NODE_EXTRA_CA_CERTS`, 그것도 없으면 `~/.ccr/ca-bundle.crt`에서 찾는다. 파일이 없으면 기본 compose 파일만으로 띄운다.
- 429를 받으면 30초 간격으로 6번까지 시도한다. `CLOUD_RETRY_INTERVAL`, `CLOUD_RETRY_ATTEMPTS`로 바꾼다. 그 밖의 실패는 다시 시도하지 않는다.
- 브라우저는 세션에 미리 설정된 `CHROME_PATH`(`/usr/bin/google-chrome`)를 쓴다. Playwright Chromium을 내려받지 않는다.

### 스택 기동 직후의 E2E 반복

스택을 띄운 직후에만 가끔 생기는 실패를 재현할 때 쓴다. "스택을 내린다 → 올린다 → `/healthz`가 응답하자마자 E2E"를 되풀이하고 실패한 횟수를 센다. 회차마다 첫 `page.goto`가 시작된 시각과 호스트의 주소가 바뀐 시각을 E2E 시작 기준(초)으로 함께 보여 준다. 주소 변화 기록에는 `ip` 명령(iproute2)이 필요하고, 없으면 그 칸을 비운다.

```bash
scripts/e2e-cold-start-loop.sh 20
```

횟수 뒤에 Playwright 인자를 주면 그 테스트만 돌린다. 기본은 `tests/call.spec.ts`다. 클라우드 세션에서는 `STACK_UP_CMD=scripts/cloud-stack-up.sh`를 앞에 붙인다.

### 손실·지연 주입

손실과 지연이 있는 상태의 품질 지표를 받을 때 쓴다. coturn 컨테이너에서 나가는 패킷에 `tc netem`으로 손실과 지연을 건다. 기본은 손실 10%, 지연 100 ms이고 `NETEM_LOSS`, `NETEM_DELAY`로 바꾼다.

1. 스택을 띄운다.

   ```bash
   docker compose up -d --build
   ```

2. 탭 두 개에서 양쪽 모두 `?relay=1`을 붙여 입장해 통화한다. 예: `http://localhost:8080/?room=loss&role=agent&relay=1`, `http://localhost:8080/?room=loss&role=customer&relay=1`
3. 손실과 지연을 건다.

   ```bash
   scripts/netem.sh apply
   ```

4. 실제로 들어갔는지 확인한다. coturn에 STUN 요청 200개를 보내 응답률과 왕복 시간을 잰다. 기본값이면 응답률이 약 90%이고 왕복 시간이 약 100 ms 늘어난다.

   ```bash
   node scripts/stun-probe.mjs
   ```

5. 측정할 만큼 통화를 이어 간 뒤 **품질 지표 내려받기**로 파일을 받는다.
6. 건 것을 지운다.

   ```bash
   scripts/netem.sh clear
   ```

7. 지워졌는지 다시 확인한다. 응답률이 100%이고 왕복 시간이 걸기 전으로 돌아와야 한다.

   ```bash
   node scripts/stun-probe.mjs
   ```

- **양쪽이 모두 relay여야 한다.** netem은 coturn의 송신에만 걸리므로 미디어가 coturn을 지나야 한다. 직접 연결된 통화에는 걸리지 않는다. 양쪽이 relay면 미디어가 방향마다 한 번씩 이 구간을 지나, 지연 100 ms에 RTT가 약 200 ms 늘어난다.
- **통화를 시작한 뒤에 걸면 파일의 앞부분은 걸기 전 구간이다.** 손실과 RTT가 바뀌는 측정값부터가 주입 구간이다. 처음부터 걸린 상태를 재려면 3, 4번을 2번보다 먼저 한다.
- **지우지 않으면 그 뒤의 relay 통화와 E2E(`e2e/tests/relay.spec.ts`)에도 걸린다.** `docker compose down`으로 스택을 내려도 함께 사라진다.
- **Chrome 필드 트라이얼 방식은 적용되지 않았다.** `--force-fieldtrials="WebRTC-FakeNetworkSendConfig/loss_percent:10,queue_delay_ms:100/"`를 준 Chrome으로 받은 지표에는 손실이 0이었다. 원인은 확인하지 않았다.
- 확인한 환경은 macOS(Apple Silicon)의 Docker Desktop뿐이다. `scripts/netem.sh`는 `tc`가 든 로컬 이미지 `consult-rtc-netem:local`을 처음 한 번만 만들고, 그때만 인터넷 연결이 필요하다. 이미지가 있으면 다시 만들지 않는다. 지우려면 `docker rmi consult-rtc-netem:local`을 실행한다.

### CI

GitHub Actions(`.github/workflows/ci.yml`)가 main 대상 PR과 main push마다 `npm ci`, `npm run typecheck`, `npm test`, `docker compose up -d --build`, `npm run e2e`를 실행한다. 실패하면 Playwright 보고서와 trace가 `playwright-report` 아티팩트로 올라간다.

스택 기동부터 E2E가 끝날 때까지 러너의 주소와 링크 변화(`ip monitor`)를 기록해 "네트워크 변화 기록 출력" 단계에 남긴다. E2E의 첫 페이지 이동이 `net::ERR_NETWORK_CHANGED`로 실패한 적이 있어서다(알려진 제한 참고). 같은 실패가 다시 생기면 이 기록의 시각을 E2E 단계 로그의 시각과 맞춰 본다.

## 알려진 제한

- **relay 주소가 컨테이너 내부 주소라 양쪽 모두 relay인 경로만 동작한다.** coturn에 `external-ip`를 두지 않았고 relay 포트(49160~49200/udp)도 호스트에 열지 않았다. `?relay=1`을 양쪽에 붙이면 같은 coturn 안에서 이어지지만, 한쪽만 relay를 쓰는 경로는 연결되지 않는다.
- **Windows Chrome에서 TURN 경로는 확인하지 않았다.** WSL 안의 헤드리스 Chromium에서는 `localhost:3478`로 relay 연결이 됐다. 4단계를 macOS에서 해서 Windows Chrome은 여전히 확인하지 못했다. macOS의 실제 Chrome에서는 Docker Desktop for Mac을 거쳐 `localhost:3478`로 relay 통화가 됐다.
- **TURN 자격증명은 `/config`에 닿는 누구나 받는다.** 인증이 없어서다. 자격증명이 `TURN_CREDENTIAL_TTL` 뒤에 만료되어 새어 나간 값을 오래 쓰지는 못하지만, 접속을 막는 수단은 아니다. `username`의 라벨이 고정이라 사용자별로 구분하거나 끊을 수도 없다.
- **relay 경로는 한 호스트 안에서만 검증한다.** E2E(`e2e/tests/relay.spec.ts`)가 coturn의 `use-auth-secret` 인증과 relay 통화를 확인하지만, 브라우저와 coturn이 같은 호스트에 있는 경로뿐이다. LAN 주소(`BIND_ADDRESS`, `TURN_HOST`)를 거치는 경로와, 만료된 자격증명을 coturn이 거절하는지는 확인하지 않았다. 4단계에서 I2를 하지 않아 PLAN의 "다음 주기 후보"로 넘겼다.
- **자동 재접속이 없다.** 시그널링 연결이 끊기거나, 상대와의 연결이 실패하거나, 30초 안에 연결되지 않으면 오류를 보여 주고 방에서 나간다. 사용자가 다시 입장해야 한다. 서버는 30초마다 ping을 보내 응답 없는 연결을 정리하는데(최대 60초), 그 전에 같은 역할로 다시 입장해도 된다. 예전 연결은 방에서 밀려나고 상대는 새 연결과 다시 협상한다.
- **방 이름을 아는 사람은 상대를 밀어낼 수 있다.** 인증이 없어서 같은 방에 같은 역할로 입장하면 누구든 먼저 있던 연결을 대신한다. 밀려난 쪽은 `REPLACED` 오류를 보고 방에서 나간다. 이 샘플에서는 받아들인다.
- **같은 PC에서만 접속된다.** 인증과 TLS가 없고 개발용 `TURN_SECRET`이 저장소에 공개되어 있어, compose가 기본으로 포트를 `127.0.0.1`에만 연다. `BIND_ADDRESS`로 열 수는 있지만 시험용이다. 다른 기기에서 실제로 쓰려면 인증, https, coturn의 `denied-peer-ip` 설정이 필요하다.
- **스택을 띄운 직후의 E2E 첫 페이지 이동이 드물게 `net::ERR_NETWORK_CHANGED`로 실패할 수 있다.** main의 CI에서 한 번 있었고 다시 실행하면 통과했다. Chrome은 호스트의 주소가 바뀌면 맺는 중인 연결을 이 오류로 끊는다. CI 러너에서는 스택을 띄운 지 1~2초 사이에 컨테이너의 veth와 브리지에 IPv6 link-local 주소가 붙고, 실패한 실행은 첫 이동이 그 시간대에 가장 가까웠다. 다만 클라우드 세션 20번과 러너 60번의 재현에서 같은 실패가 나오지 않아 원인으로 확인하지 못했고, 그래서 고치지 않았다(PLAN의 H1-B). CI가 주소 변화를 기록하므로 다시 생기면 그 기록과 trace의 시각을 맞춰 본다. 재현은 `scripts/e2e-cold-start-loop.sh`로 한다.
- **1:1 통화만 된다.** SFU, 녹화, 모바일, 다자 통화, 운영 배포는 범위 밖이다.
