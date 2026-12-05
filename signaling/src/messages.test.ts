import { describe, expect, it } from 'vitest';
import { parseClientMessage } from './messages.js';

function parse(value: unknown) {
  return parseClientMessage(JSON.stringify(value));
}

describe('parseClientMessage: 형식', () => {
  it('JSON이 아니면 거절한다', () => {
    expect(parseClientMessage('not json').ok).toBe(false);
    expect(parseClientMessage('').ok).toBe(false);
  });

  it('객체가 아니면 거절한다', () => {
    expect(parse(null).ok).toBe(false);
    expect(parse([]).ok).toBe(false);
    expect(parse('join').ok).toBe(false);
    expect(parse(1).ok).toBe(false);
  });

  it('type이 없거나 모르는 값이면 거절한다', () => {
    expect(parse({}).ok).toBe(false);
    expect(parse({ type: 'hello' }).ok).toBe(false);
    expect(parse({ type: 1 }).ok).toBe(false);
  });

  it('서버만 보내는 type은 거절한다', () => {
    expect(parse({ type: 'joined', peerPresent: true }).ok).toBe(false);
    expect(parse({ type: 'peer-joined', role: 'agent' }).ok).toBe(false);
    expect(parse({ type: 'error', code: 'BAD_MESSAGE' }).ok).toBe(false);
  });
});

describe('parseClientMessage: join', () => {
  it('roomId와 role이 맞으면 통과한다', () => {
    expect(parse({ type: 'join', roomId: 'room-1', role: 'agent' })).toEqual({
      ok: true,
      message: { type: 'join', roomId: 'room-1', role: 'agent' },
    });
    expect(parse({ type: 'join', roomId: 'A_b-9', role: 'customer' }).ok).toBe(true);
  });

  it('roomId는 영문자, 숫자, _, -만 1~64자다', () => {
    expect(parse({ type: 'join', roomId: 'a'.repeat(64), role: 'agent' }).ok).toBe(true);
    expect(parse({ type: 'join', roomId: 'a'.repeat(65), role: 'agent' }).ok).toBe(false);
    expect(parse({ type: 'join', roomId: '', role: 'agent' }).ok).toBe(false);
    expect(parse({ type: 'join', roomId: 'room 1', role: 'agent' }).ok).toBe(false);
    expect(parse({ type: 'join', roomId: '상담방', role: 'agent' }).ok).toBe(false);
    expect(parse({ type: 'join', roomId: 'a/b', role: 'agent' }).ok).toBe(false);
    expect(parse({ type: 'join', roomId: 123, role: 'agent' }).ok).toBe(false);
    expect(parse({ type: 'join', role: 'agent' }).ok).toBe(false);
  });

  it('role은 agent나 customer만 된다', () => {
    expect(parse({ type: 'join', roomId: 'r', role: 'admin' }).ok).toBe(false);
    expect(parse({ type: 'join', roomId: 'r', role: 'Agent' }).ok).toBe(false);
    expect(parse({ type: 'join', roomId: 'r' }).ok).toBe(false);
  });

  it('모르는 필드는 버린다', () => {
    expect(parse({ type: 'join', roomId: 'r', role: 'agent', extra: 1 })).toEqual({
      ok: true,
      message: { type: 'join', roomId: 'r', role: 'agent' },
    });
  });
});

describe('parseClientMessage: offer, answer', () => {
  it('sdp 문자열이 있으면 통과한다', () => {
    expect(parse({ type: 'offer', sdp: 'v=0' })).toEqual({
      ok: true,
      message: { type: 'offer', sdp: 'v=0' },
    });
    expect(parse({ type: 'answer', sdp: 'v=0' })).toEqual({
      ok: true,
      message: { type: 'answer', sdp: 'v=0' },
    });
  });

  it('sdp가 없거나 비었거나 문자열이 아니면 거절한다', () => {
    expect(parse({ type: 'offer' }).ok).toBe(false);
    expect(parse({ type: 'offer', sdp: '' }).ok).toBe(false);
    expect(parse({ type: 'answer', sdp: { type: 'answer', sdp: 'v=0' } }).ok).toBe(false);
  });
});

describe('parseClientMessage: candidate', () => {
  it('RTCIceCandidateInit 모양이면 통과한다', () => {
    const candidate = {
      candidate: 'candidate:1 1 udp 2122260223 192.0.2.1 54321 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
      usernameFragment: 'abcd',
    };
    expect(parse({ type: 'candidate', candidate })).toEqual({
      ok: true,
      message: { type: 'candidate', candidate },
    });
  });

  it('선택 필드는 없거나 null이어도 된다', () => {
    expect(parse({ type: 'candidate', candidate: { candidate: '' } })).toEqual({
      ok: true,
      message: { type: 'candidate', candidate: { candidate: '' } },
    });
    expect(
      parse({ type: 'candidate', candidate: { candidate: 'c', sdpMid: null, sdpMLineIndex: null } }),
    ).toEqual({
      ok: true,
      message: { type: 'candidate', candidate: { candidate: 'c', sdpMid: null, sdpMLineIndex: null } },
    });
  });

  it('형식이 틀리면 거절한다', () => {
    expect(parse({ type: 'candidate' }).ok).toBe(false);
    expect(parse({ type: 'candidate', candidate: null }).ok).toBe(false);
    expect(parse({ type: 'candidate', candidate: 'candidate:1' }).ok).toBe(false);
    expect(parse({ type: 'candidate', candidate: {} }).ok).toBe(false);
    expect(parse({ type: 'candidate', candidate: { candidate: 'c', sdpMid: 0 } }).ok).toBe(false);
    expect(parse({ type: 'candidate', candidate: { candidate: 'c', sdpMLineIndex: -1 } }).ok).toBe(false);
    expect(parse({ type: 'candidate', candidate: { candidate: 'c', sdpMLineIndex: 0.5 } }).ok).toBe(false);
    expect(parse({ type: 'candidate', candidate: { candidate: 'c', sdpMLineIndex: '0' } }).ok).toBe(false);
  });

  it('모르는 필드는 버린다', () => {
    expect(parse({ type: 'candidate', candidate: { candidate: 'c', foo: 'bar' } })).toEqual({
      ok: true,
      message: { type: 'candidate', candidate: { candidate: 'c' } },
    });
  });
});

describe('parseClientMessage: leave', () => {
  it('필드 없이 통과한다', () => {
    expect(parse({ type: 'leave' })).toEqual({ ok: true, message: { type: 'leave' } });
  });
});
