# consult-rtc-sample

1:1 화상상담 MVP 샘플이다. 목적, 범위, 작업 분해는 `docs/PLAN.md`에 있다. 작업을 시작하기 전에 반드시 읽는다.

## 구조

- `signaling/`: Node.js 22, TypeScript, ws. 시그널링 서버, `/config`, `/healthz`, 웹 정적 파일 서빙
- `web/`: Vite, TypeScript(프레임워크 없음). 웹 클라이언트
- `e2e/`: Playwright E2E
- `coturn/`: TURN 서버 설정
- `docker-compose.yml`: signaling, coturn

## 명령

모두 저장소 루트에서 실행한다.

- 설치: `npm ci`
- 단위 테스트: `npm test`. signaling과 web의 vitest를 돌린다. 스택 없이 동작한다.
- 타입 검사: `npm run typecheck`
- 빌드: `npm run build`. 결과는 `signaling/dist`, `web/dist`에 생긴다.
- 스택 기동과 종료: `docker compose up -d --build`, `docker compose down`
  - signaling(웹 화면 포함)은 8080, coturn은 3478(UDP, TCP)에 뜬다.
  - TURN 공유 비밀키(`TURN_SECRET`)와 자격증명 유효 시간(`TURN_CREDENTIAL_TTL`)은 `.env.example`에서 읽는다. 값을 바꿀 때만 `.env`를 만들어 덮어쓴다.
- E2E: `npm run e2e`
  - 스택을 먼저 띄운다. 떠 있지 않으면 테스트 전에 `/healthz` 확인에서 이유를 알리고 실패한다.
  - `CHROME_PATH`가 없으면 Playwright Chromium이 필요하다. 처음 한 번 `npx playwright install chromium`으로 내려받는다.
  - Linux에서 Chromium이 라이브러리 부족으로 뜨지 않으면 `sudo npx playwright install-deps chromium`을 실행한다.
  - 다른 주소의 스택을 대상으로 하려면 `E2E_BASE_URL`을 준다. 기본은 `http://localhost:8080`이다.
- Docker 없이 서버 실행: `npm run build` 뒤 `WEB_ROOT=web/dist node signaling/dist/index.js`

## 작업 규칙

- 작업 단위는 `docs/PLAN.md`의 작업 ID다. 범위 밖(SFU, 녹화, 인증, 모바일)은 구현하지 않는다.
- TypeScript strict를 유지한다. 순수 로직은 단위 테스트와 함께 작성한다.
- 작업을 끝내기 전에 `npm test`를 통과시킨다. `npm run e2e`도 돌릴 수 있으면 통과시킨다.
- E2E를 돌릴 수 없는 환경이면 그 사실과 이유를 PR 설명에 적는다.
- 테스트를 통과시키려고 테스트를 약화하거나 건너뛰지 않는다.
- 커밋은 작게 나누고, 메시지는 한국어로 무엇을 왜 바꿨는지 적는다.
- PR 설명에는 PLAN의 작업 ID와 실행한 검증 결과를 적는다.
- 비밀값은 커밋하지 않는다. 개발용 `TURN_SECRET` 예시는 `.env.example`에만 둔다.

## 환경 메모

- E2E 브라우저: `CHROME_PATH`가 있으면 그 실행 파일을 쓰고, 없으면 Playwright Chromium을 쓴다.
- 가짜 미디어 플래그: `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`
- 한 호스트 안의 relay 경로(브라우저와 coturn이 같은 호스트)와 coturn 인증은 `npm run e2e`의 `e2e/tests/relay.spec.ts`가 검증한다. 클라우드 세션과 CI에서도 돈다.
- 클라우드 세션에서는 외부 TURN, LAN이나 외부 주소를 거치는 경로(`BIND_ADDRESS`, `TURN_HOST`)의 검증을 시도하지 않는다. 그 검증만 로컬에서 한다.
- 클라우드 세션에서는 스택을 `docker compose up -d --build` 대신 `scripts/cloud-stack-up.sh`로 띄운다. 그 뒤 `npm run e2e`, 끝나면 `docker compose down`은 같다.
  - 스크립트는 Docker 데몬이 꺼져 있으면 띄우고, Docker Hub의 429에는 간격을 두고 다시 시도하고, 이미지 빌드의 `npm ci`에 세션 프록시의 CA를 넘긴 뒤(`docker-compose.cloud.yml`), `/healthz`가 200이 될 때까지 기다린다.
  - 여러 번 실행해도 된다. VM이 복원되면 데몬이 다시 꺼지므로, `docker` 명령이 데몬에 닿지 못하면 다시 실행한다.
  - 저장소 밖에 Dockerfile 사본이나 override를 만들어 우회하지 않는다. 스크립트로 안 되면 스크립트를 고친다.
- 클라우드 세션의 `CHROME_PATH`는 환경에 미리 설정된 값(`/usr/bin/google-chrome`)을 그대로 쓴다. 바꾸거나 지우지 않고, Playwright Chromium을 내려받지 않는다.
- 스택을 띄운 직후의 E2E 실패를 재현할 때는 `scripts/e2e-cold-start-loop.sh`를 쓴다. 클라우드 세션에서는 `STACK_UP_CMD=scripts/cloud-stack-up.sh`를 앞에 붙인다.
- 손실·지연 주입은 `scripts/netem.sh`(`apply`, `clear`, `status`), 주입 확인은 `node scripts/stun-probe.mjs`로 한다. 주입이 들어간 것을 확인한 뒤에 측정하고, 끝나면 `clear`로 지운다.
- 로컬 개발 환경은 WSL2 Ubuntu와 Docker Desktop(WSL 통합), 또는 macOS와 Docker Desktop for Mac이다. 4단계는 macOS(Apple Silicon)에서 했다.
