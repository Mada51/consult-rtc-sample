# consult-rtc-sample

1:1 화상상담 MVP 샘플이다. 목적, 범위, 작업 분해는 `docs/PLAN.md`에 있다. 작업을 시작하기 전에 반드시 읽는다.

## 구조

- `signaling/`: Node.js 22, TypeScript, ws. 시그널링 서버, `/config`, `/healthz`, 웹 정적 파일 서빙
- `web/`: Vite, TypeScript(프레임워크 없음). 웹 클라이언트
- `e2e/`: Playwright E2E
- `coturn/`: TURN 서버 설정
- `docker-compose.yml`: signaling, coturn

## 명령

L1에서 아래 명령이 동작하도록 만든다. 이후 작업은 이 명령을 그대로 쓴다.

- 설치: `npm ci`
- 단위 테스트: `npm test`
- 스택 기동과 종료: `docker compose up -d --build`, `docker compose down`
- E2E: `npm run e2e` (스택을 띄운 뒤 실행)

## 작업 규칙

- 작업 단위는 `docs/PLAN.md`의 작업 ID다. 범위 밖(SFU, 녹화, 인증, 모바일)은 구현하지 않는다.
- TypeScript strict를 유지한다. 순수 로직은 단위 테스트와 함께 작성한다.
- 작업을 끝내기 전에 `npm test`를 통과시킨다. `npm run e2e`도 돌릴 수 있으면 통과시킨다.
- E2E를 돌릴 수 없는 환경이면 그 사실과 이유를 PR 설명에 적는다.
- 테스트를 통과시키려고 테스트를 약화하거나 건너뛰지 않는다.
- 커밋은 작게 나누고, 메시지는 한국어로 무엇을 왜 바꿨는지 적는다.
- PR 설명에는 PLAN의 작업 ID와 실행한 검증 결과를 적는다.
- 비밀값은 커밋하지 않는다. 개발용 TURN 자격증명 예시는 `.env.example`에만 둔다.

## 환경 메모

- E2E 브라우저: `CHROME_PATH`가 있으면 그 실행 파일을 쓰고, 없으면 Playwright Chromium을 쓴다.
- 가짜 미디어 플래그: `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`
- 클라우드 세션에서는 외부 TURN, UDP 경로 검증을 시도하지 않는다. relay 검증은 로컬에서 한다.
- 로컬 개발 환경은 WSL2 Ubuntu와 Docker Desktop(WSL 통합)이다.
