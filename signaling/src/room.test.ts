import { beforeEach, describe, expect, it } from 'vitest';
import { RoomManager } from './room.js';

describe('RoomManager', () => {
  let rooms: RoomManager;

  beforeEach(() => {
    rooms = new RoomManager();
  });

  describe('상태 전이', () => {
    it('EMPTY → WAITING → ACTIVE로 올라간다', () => {
      expect(rooms.stateOf('r1')).toBe('EMPTY');

      rooms.join('a', 'r1', 'agent');
      expect(rooms.stateOf('r1')).toBe('WAITING');

      rooms.join('c', 'r1', 'customer');
      expect(rooms.stateOf('r1')).toBe('ACTIVE');
    });

    it('퇴장하면 ACTIVE → WAITING → EMPTY로 내려간다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('c', 'r1', 'customer');

      rooms.leave('a');
      expect(rooms.stateOf('r1')).toBe('WAITING');

      rooms.leave('c');
      expect(rooms.stateOf('r1')).toBe('EMPTY');
    });

    it('빈 방은 지운다', () => {
      rooms.join('a', 'r1', 'agent');
      expect(rooms.roomCount).toBe(1);
      rooms.leave('a');
      expect(rooms.roomCount).toBe(0);
    });

    it('방은 서로 독립이다', () => {
      rooms.join('a1', 'r1', 'agent');
      rooms.join('a2', 'r2', 'agent');
      expect(rooms.stateOf('r1')).toBe('WAITING');
      expect(rooms.stateOf('r2')).toBe('WAITING');
      expect(rooms.peerOf('a1')).toBeUndefined();
    });
  });

  describe('join', () => {
    it('첫 입장은 상대가 없다', () => {
      const result = rooms.join('a', 'r1', 'agent');
      expect(result).toEqual({
        ok: true,
        member: { clientId: 'a', roomId: 'r1', role: 'agent' },
        peer: undefined,
      });
    });

    it('두 번째 입장은 먼저 있던 상대를 돌려준다', () => {
      rooms.join('a', 'r1', 'agent');
      const result = rooms.join('c', 'r1', 'customer');
      expect(result).toEqual({
        ok: true,
        member: { clientId: 'c', roomId: 'r1', role: 'customer' },
        peer: { clientId: 'a', roomId: 'r1', role: 'agent' },
      });
    });

    it('입장 순서는 role과 무관하다', () => {
      expect(rooms.join('c', 'r1', 'customer').ok).toBe(true);
      expect(rooms.join('a', 'r1', 'agent').ok).toBe(true);
      expect(rooms.stateOf('r1')).toBe('ACTIVE');
    });

    it('1명인 방에 같은 role이 들어오면 ROLE_TAKEN', () => {
      rooms.join('a', 'r1', 'agent');
      expect(rooms.join('a2', 'r1', 'agent')).toEqual({ ok: false, code: 'ROLE_TAKEN' });
      expect(rooms.stateOf('r1')).toBe('WAITING');
      expect(rooms.memberOf('a2')).toBeUndefined();
    });

    it('2명인 방에 들어오면 role과 무관하게 ROOM_FULL', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('c', 'r1', 'customer');
      expect(rooms.join('x', 'r1', 'agent')).toEqual({ ok: false, code: 'ROOM_FULL' });
      expect(rooms.join('y', 'r1', 'customer')).toEqual({ ok: false, code: 'ROOM_FULL' });
      expect(rooms.stateOf('r1')).toBe('ACTIVE');
    });

    it('이미 방에 있는 연결이 다시 join하면 BAD_MESSAGE', () => {
      rooms.join('a', 'r1', 'agent');
      expect(rooms.join('a', 'r1', 'agent')).toEqual({ ok: false, code: 'BAD_MESSAGE' });
      expect(rooms.join('a', 'r2', 'customer')).toEqual({ ok: false, code: 'BAD_MESSAGE' });
      expect(rooms.stateOf('r2')).toBe('EMPTY');
      expect(rooms.memberOf('a')?.roomId).toBe('r1');
    });

    it('거절된 뒤에도 같은 연결로 다른 방에 들어갈 수 있다', () => {
      rooms.join('a', 'r1', 'agent');
      expect(rooms.join('a2', 'r1', 'agent').ok).toBe(false);
      expect(rooms.join('a2', 'r2', 'agent').ok).toBe(true);
    });
  });

  describe('leave', () => {
    it('방에 없던 연결이면 undefined', () => {
      expect(rooms.leave('nobody')).toBeUndefined();
    });

    it('남은 상대를 돌려준다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('c', 'r1', 'customer');
      expect(rooms.leave('a')).toEqual({
        member: { clientId: 'a', roomId: 'r1', role: 'agent' },
        peer: { clientId: 'c', roomId: 'r1', role: 'customer' },
      });
    });

    it('혼자 있다 나가면 상대가 없다', () => {
      rooms.join('a', 'r1', 'agent');
      expect(rooms.leave('a')?.peer).toBeUndefined();
    });

    it('두 번 나가도 한 번만 처리한다', () => {
      rooms.join('a', 'r1', 'agent');
      expect(rooms.leave('a')).toBeDefined();
      expect(rooms.leave('a')).toBeUndefined();
    });

    it('나간 자리에 같은 role이 다시 들어올 수 있다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('c', 'r1', 'customer');
      rooms.leave('a');
      const result = rooms.join('a2', 'r1', 'agent');
      expect(result.ok).toBe(true);
      expect(rooms.peerOf('a2')?.clientId).toBe('c');
    });

    it('나간 연결은 다시 join할 수 있다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.leave('a');
      expect(rooms.join('a', 'r2', 'customer').ok).toBe(true);
    });
  });

  describe('peerOf', () => {
    it('양쪽에서 서로를 가리킨다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('c', 'r1', 'customer');
      expect(rooms.peerOf('a')?.clientId).toBe('c');
      expect(rooms.peerOf('c')?.clientId).toBe('a');
    });

    it('방에 없거나 혼자면 undefined', () => {
      expect(rooms.peerOf('nobody')).toBeUndefined();
      rooms.join('a', 'r1', 'agent');
      expect(rooms.peerOf('a')).toBeUndefined();
    });
  });
});
