import { createHmac } from 'node:crypto';

/**
 * /config가 내려 주는 ICE 서버 목록을 만든다.
 * TURN 자격증명은 공유 비밀키로 서명한 단기 자격증명이다(coturn의 TURN REST API 방식,
 * turnserver.conf의 use-auth-secret). 비밀키 자체는 브라우저에 내려가지 않는다.
 */

export interface TurnSettings {
  /** 브라우저가 접속할 TURN 호스트. 없으면 요청의 Host 헤더에서 딴다. */
  host: string | undefined;
  port: number;
  /** coturn의 static-auth-secret과 같은 공유 비밀키. 없으면 TURN 없이 STUN만 준다. */
  secret: string | undefined;
  /** 자격증명이 발급 시각부터 유효한 시간(초). */
  credentialTtl: number;
}

/** 브라우저의 RTCIceServer와 같은 모양. */
export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface IceConfig {
  iceServers: IceServer[];
}

export interface TurnCredential {
  username: string;
  credential: string;
}

/**
 * username에서 만료 시각 뒤에 붙는 라벨. coturn은 서명 대상의 일부로만 쓴다.
 * 인증이 없어 사용자를 구분할 값이 없으므로 고정한다.
 */
export const TURN_USER_LABEL = 'consult';

/**
 * 단기 TURN 자격증명을 만든다.
 * username은 "<만료 시각(Unix 초)>:<라벨>", credential은 username을 비밀키로
 * HMAC-SHA1 서명해 Base64로 적은 값이다. coturn은 같은 계산으로 credential을
 * 확인하고, username 앞의 만료 시각이 지났으면 거절한다.
 * 현재 시각은 인자로 받는다. 테스트에서 고정하기 위해서다.
 */
export function issueTurnCredential(secret: string, ttlSeconds: number, nowMs: number): TurnCredential {
  const expiresAt = Math.floor(nowMs / 1000) + ttlSeconds;
  const username = `${expiresAt}:${TURN_USER_LABEL}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential };
}

const HOSTNAME = /^[A-Za-z0-9.-]+$/;
const BRACKETED_IPV6 = /^\[[0-9A-Fa-f:.]+\]$/;

/**
 * Host 헤더에서 포트를 떼고 호스트명만 꺼낸다.
 * 응답에 그대로 실리는 값이라 호스트명으로 볼 수 없는 문자열은 버린다.
 */
export function hostnameFromHostHeader(header: string | undefined): string | undefined {
  const value = header?.trim();
  if (value === undefined || value === '') return undefined;

  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    if (end === -1) return undefined;
    const literal = value.slice(0, end + 1);
    const rest = value.slice(end + 1);
    if (!BRACKETED_IPV6.test(literal)) return undefined;
    if (rest !== '' && !/^:\d+$/.test(rest)) return undefined;
    return literal;
  }

  const match = /^([^:]+)(?::\d+)?$/.exec(value);
  const hostname = match?.[1];
  if (hostname === undefined || !HOSTNAME.test(hostname)) return undefined;
  return hostname;
}

/** nowMs는 요청을 받은 시각(Date.now() 값)이다. 자격증명의 만료 시각을 여기서 센다. */
export function buildIceConfig(
  settings: TurnSettings,
  hostHeader: string | undefined,
  nowMs: number,
): IceConfig {
  const host = settings.host ?? hostnameFromHostHeader(hostHeader);
  if (host === undefined) return { iceServers: [] };

  const address = `${host}:${settings.port}`;
  const iceServers: IceServer[] = [{ urls: [`stun:${address}`] }];

  if (settings.secret !== undefined) {
    iceServers.push({
      // UDP가 막힌 경로를 대비해 TCP도 함께 준다.
      urls: [`turn:${address}?transport=udp`, `turn:${address}?transport=tcp`],
      ...issueTurnCredential(settings.secret, settings.credentialTtl, nowMs),
    });
  }
  return { iceServers };
}
