import { BASE_URL } from './env';

const ATTEMPTS = 10;
const INTERVAL_MS = 1000;

/**
 * 테스트를 시작하기 전에 스택이 떠 있는지 확인한다.
 * 스택이 없으면 테스트마다 시간 초과로 실패하는 대신 여기서 이유를 알리고 끝낸다.
 */
export default async function globalSetup(): Promise<void> {
  let last = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(`${BASE_URL}/healthz`, { signal: AbortSignal.timeout(3000) });
      if (response.ok) return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    }
    if (attempt < ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS));
  }
  throw new Error(
    `${BASE_URL}/healthz가 응답하지 않는다 (${last}). ` +
      '스택을 먼저 띄운다: docker compose up -d --build',
  );
}
