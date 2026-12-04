/** E2E가 붙을 스택 주소. 기본은 docker compose로 띄운 로컬 스택이다. */
export const BASE_URL = (process.env.E2E_BASE_URL ?? 'http://localhost:8080').replace(/\/+$/, '');

/** 있으면 이 실행 파일을 쓰고, 없으면 Playwright가 내려받은 Chromium을 쓴다. */
export const CHROME_PATH = process.env.CHROME_PATH?.trim() || undefined;
