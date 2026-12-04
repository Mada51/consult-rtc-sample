import {
  isRole,
  isValidRoomId,
  type ClientMessage,
  type IceCandidateInit,
} from './protocol.js';

export type ParseResult =
  | { ok: true; message: ClientMessage }
  | { ok: false; reason: string };

function fail(reason: string): ParseResult {
  return { ok: false, reason };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string';
}

function parseCandidate(value: unknown): IceCandidateInit | undefined {
  if (!isRecord(value)) return undefined;
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = value;
  if (typeof candidate !== 'string') return undefined;
  if (!isOptionalString(sdpMid) || !isOptionalString(usernameFragment)) return undefined;
  if (
    sdpMLineIndex !== undefined &&
    sdpMLineIndex !== null &&
    !(typeof sdpMLineIndex === 'number' && Number.isInteger(sdpMLineIndex) && sdpMLineIndex >= 0)
  ) {
    return undefined;
  }
  // 아는 필드만 골라 담는다. 모르는 필드는 상대에게 넘기지 않는다.
  const result: IceCandidateInit = { candidate };
  if (sdpMid !== undefined) result.sdpMid = sdpMid;
  if (sdpMLineIndex !== undefined) result.sdpMLineIndex = sdpMLineIndex;
  if (usernameFragment !== undefined) result.usernameFragment = usernameFragment;
  return result;
}

/**
 * 클라이언트가 보낸 텍스트 프레임 하나를 검증한다.
 * 통과한 메시지는 아는 필드만으로 다시 만들어 돌려준다.
 */
export function parseClientMessage(raw: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fail('JSON이 아니다');
  }
  if (!isRecord(data)) return fail('객체가 아니다');

  switch (data.type) {
    case 'join': {
      if (!isValidRoomId(data.roomId)) return fail('roomId 형식이 맞지 않다');
      if (!isRole(data.role)) return fail('role이 agent나 customer가 아니다');
      return { ok: true, message: { type: 'join', roomId: data.roomId, role: data.role } };
    }
    case 'leave':
      return { ok: true, message: { type: 'leave' } };
    case 'offer':
    case 'answer': {
      if (typeof data.sdp !== 'string' || data.sdp === '') return fail('sdp가 비었거나 문자열이 아니다');
      return { ok: true, message: { type: data.type, sdp: data.sdp } };
    }
    case 'candidate': {
      const candidate = parseCandidate(data.candidate);
      if (candidate === undefined) return fail('candidate 형식이 맞지 않다');
      return { ok: true, message: { type: 'candidate', candidate } };
    }
    default:
      return fail('알 수 없는 type');
  }
}
