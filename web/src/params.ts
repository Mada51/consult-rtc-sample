import { isRole, isValidRoomId, WS_PATH, type Role } from './protocol';

/** 주소의 쿼리에서 읽은 입장 정보. */
export interface PageParams {
  /** 형식이 맞는 roomId만 담는다. */
  room: string | undefined;
  role: Role | undefined;
  /** `?relay=1`이면 TURN relay만 쓰도록 강제한다. */
  relay: boolean;
}

export function parsePageParams(search: string): PageParams {
  const query = new URLSearchParams(search);
  const room = query.get('room');
  const role = query.get('role');
  return {
    room: isValidRoomId(room) ? room : undefined,
    role: isRole(role) ? role : undefined,
    relay: query.get('relay') === '1',
  };
}

/** 페이지를 내려 준 서버의 WebSocket 주소. https면 wss를 쓴다. */
export function signalingUrl(location: { protocol: string; host: string }): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}${WS_PATH}`;
}
