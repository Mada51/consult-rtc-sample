import { describe, expect, it } from 'vitest';
import { parsePageParams, signalingUrl } from './params';

describe('parsePageParams', () => {
  it('쿼리가 없으면 모두 비어 있다', () => {
    expect(parsePageParams('')).toEqual({ room: undefined, role: undefined, relay: false });
  });

  it('room, role, relay를 읽는다', () => {
    expect(parsePageParams('?room=demo&role=agent&relay=1')).toEqual({
      room: 'demo',
      role: 'agent',
      relay: true,
    });
    expect(parsePageParams('?room=A_b-9&role=customer').role).toBe('customer');
  });

  it('형식이 틀린 room은 버린다', () => {
    expect(parsePageParams('?room=bad%20room').room).toBeUndefined();
    expect(parsePageParams('?room=').room).toBeUndefined();
    expect(parsePageParams(`?room=${'a'.repeat(65)}`).room).toBeUndefined();
  });

  it('모르는 role은 버린다', () => {
    expect(parsePageParams('?role=admin').role).toBeUndefined();
    expect(parsePageParams('?role=Agent').role).toBeUndefined();
  });

  it('relay는 정확히 1일 때만 켠다', () => {
    expect(parsePageParams('?relay=1').relay).toBe(true);
    expect(parsePageParams('?relay=0').relay).toBe(false);
    expect(parsePageParams('?relay=true').relay).toBe(false);
    expect(parsePageParams('?relay').relay).toBe(false);
  });
});

describe('signalingUrl', () => {
  it('http 페이지는 ws로 접속한다', () => {
    expect(signalingUrl({ protocol: 'http:', host: 'localhost:8080' })).toBe('ws://localhost:8080/ws');
  });

  it('https 페이지는 wss로 접속한다', () => {
    expect(signalingUrl({ protocol: 'https:', host: 'consult.example.com' })).toBe(
      'wss://consult.example.com/ws',
    );
  });
});
