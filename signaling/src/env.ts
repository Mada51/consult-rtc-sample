/** 프로세스 환경변수에서 읽어 온 서버 설정. */
export interface Env {
  /** HTTP와 WebSocket이 함께 쓰는 포트. 0이면 OS가 빈 포트를 고른다. */
  port: number;
  /** 웹 정적 파일 디렉터리. 없으면 정적 서빙을 하지 않는다. */
  webRoot: string | undefined;
}

export const DEFAULT_PORT = 8080;

/** 포트 문자열을 검증한다. 잘못된 값은 조용히 넘기지 않고 예외로 알린다. */
export function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`PORT가 숫자가 아니다: ${JSON.stringify(raw)}`);
  }
  const port = Number(raw.trim());
  if (port > 65535) {
    throw new Error(`PORT가 범위(0~65535)를 벗어났다: ${raw}`);
  }
  return port;
}

function optional(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  return value === undefined || value === '' ? undefined : value;
}

export function loadEnv(source: Record<string, string | undefined>): Env {
  return {
    port: parsePort(source.PORT, DEFAULT_PORT),
    webRoot: optional(source.WEB_ROOT),
  };
}
