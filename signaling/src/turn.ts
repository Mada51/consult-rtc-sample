/**
 * /config가 내려 주는 ICE 서버 목록을 만든다.
 * 2단계는 고정 계정(lt-cred-mech)을 그대로 내려 준다.
 * 단기 자격증명(C3)은 이 파일에서 바꾼다.
 */

export interface TurnSettings {
  /** 브라우저가 접속할 TURN 호스트. 없으면 요청의 Host 헤더에서 딴다. */
  host: string | undefined;
  port: number;
  username: string | undefined;
  password: string | undefined;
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

export function buildIceConfig(settings: TurnSettings, hostHeader: string | undefined): IceConfig {
  const host = settings.host ?? hostnameFromHostHeader(hostHeader);
  if (host === undefined) return { iceServers: [] };

  const address = `${host}:${settings.port}`;
  const iceServers: IceServer[] = [{ urls: [`stun:${address}`] }];

  if (settings.username !== undefined && settings.password !== undefined) {
    iceServers.push({
      // UDP가 막힌 경로를 대비해 TCP도 함께 준다.
      urls: [`turn:${address}?transport=udp`, `turn:${address}?transport=tcp`],
      username: settings.username,
      credential: settings.password,
    });
  }
  return { iceServers };
}
