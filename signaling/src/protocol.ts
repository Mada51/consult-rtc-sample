/**
 * 시그널링 프로토콜 정의. 규격의 원본은 docs/PLAN.md 3장이다.
 * web도 이 파일을 가져다 쓰므로 Node 전용 API를 넣지 않는다.
 */

/** WebSocket 접속 경로. */
export const WS_PATH = '/ws';

export const ROLES = ['agent', 'customer'] as const;
export type Role = (typeof ROLES)[number];

/**
 * BAD_MESSAGE: 메시지를 거절했다. REPLACED: 같은 role의 다른 연결이 입장해 방에서 밀려났다.
 */
export const ERROR_CODES = ['BAD_MESSAGE', 'REPLACED'] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** roomId 형식: 영문자, 숫자, `_`, `-`만 1~64자. */
export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** 브라우저의 RTCIceCandidateInit과 같은 모양. 서버는 DOM 타입이 없어 따로 둔다. */
export interface IceCandidateInit {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export interface JoinMessage {
  type: 'join';
  roomId: string;
  role: Role;
}

export interface LeaveMessage {
  type: 'leave';
}

export interface OfferMessage {
  type: 'offer';
  sdp: string;
}

export interface AnswerMessage {
  type: 'answer';
  sdp: string;
}

export interface CandidateMessage {
  type: 'candidate';
  candidate: IceCandidateInit;
}

/** 서버가 상대에게 그대로 넘기는 메시지. */
export type RelayMessage = OfferMessage | AnswerMessage | CandidateMessage;

export type ClientMessage = JoinMessage | LeaveMessage | RelayMessage;

export interface JoinedMessage {
  type: 'joined';
  /** 입장 시점에 상대가 이미 방에 있었는지. */
  peerPresent: boolean;
}

export interface PeerJoinedMessage {
  type: 'peer-joined';
  role: Role;
}

export interface PeerLeftMessage {
  type: 'peer-left';
  role: Role;
}

export interface ErrorMessage {
  type: 'error';
  code: ErrorCode;
}

export type ServerMessage =
  | JoinedMessage
  | PeerJoinedMessage
  | PeerLeftMessage
  | RelayMessage
  | ErrorMessage;

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function isValidRoomId(value: unknown): value is string {
  return typeof value === 'string' && ROOM_ID_PATTERN.test(value);
}
