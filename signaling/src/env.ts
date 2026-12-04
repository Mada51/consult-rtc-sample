import type { TurnSettings } from './turn.js';

/** 프로세스 환경변수에서 읽어 온 서버 설정. */
export interface Env {
  /** HTTP와 WebSocket이 함께 쓰는 포트. 0이면 OS가 빈 포트를 고른다. */
  port: number;
  /** 웹 정적 파일 디렉터리. 없으면 정적 서빙을 하지 않는다. */
  webRoot: string | undefined;
  turn: TurnSettings;
}

export const DEFAULT_PORT = 8080;
export const DEFAULT_TURN_PORT = 3478;
/** TURN 자격증명 유효 시간의 기본값(초). */
export const DEFAULT_TURN_CREDENTIAL_TTL = 3600;
/** 단기 자격증명이라는 뜻이 남도록 하루를 넘기지 않는다. */
export const MAX_TURN_CREDENTIAL_TTL = 86_400;

/** 포트 문자열을 검증한다. 잘못된 값은 조용히 넘기지 않고 예외로 알린다. */
export function parsePort(raw: string | undefined, fallback: number, name = 'PORT'): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`${name}가 숫자가 아니다: ${JSON.stringify(raw)}`);
  }
  const port = Number(raw.trim());
  if (port > 65535) {
    throw new Error(`${name}가 범위(0~65535)를 벗어났다: ${raw}`);
  }
  return port;
}

/** TURN 자격증명 유효 시간(초)을 검증한다. 잘못된 값은 시작할 때 예외로 알린다. */
export function parseCredentialTtl(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_TURN_CREDENTIAL_TTL;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`TURN_CREDENTIAL_TTL이 숫자가 아니다: ${JSON.stringify(raw)}`);
  }
  const ttl = Number(raw.trim());
  // 0이면 발급하는 순간 만료되어 TURN이 조용히 실패한다.
  if (ttl < 1 || ttl > MAX_TURN_CREDENTIAL_TTL) {
    throw new Error(`TURN_CREDENTIAL_TTL이 범위(1~${MAX_TURN_CREDENTIAL_TTL}초)를 벗어났다: ${raw}`);
  }
  return ttl;
}

function optional(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  return value === undefined || value === '' ? undefined : value;
}

/**
 * 공유 비밀키는 다듬지 않고 받은 그대로 쓴다. coturn이 같은 환경변수를 그대로 받으므로,
 * 여기서 공백을 떼면 서명이 서로 맞지 않는다. 빈 값만 없는 것으로 본다.
 */
function secret(raw: string | undefined): string | undefined {
  return raw === undefined || raw === '' ? undefined : raw;
}

export function loadEnv(source: Record<string, string | undefined>): Env {
  return {
    port: parsePort(source.PORT, DEFAULT_PORT),
    webRoot: optional(source.WEB_ROOT),
    turn: {
      host: optional(source.TURN_HOST),
      port: parsePort(source.TURN_PORT, DEFAULT_TURN_PORT, 'TURN_PORT'),
      secret: secret(source.TURN_SECRET),
      credentialTtl: parseCredentialTtl(source.TURN_CREDENTIAL_TTL),
    },
  };
}
