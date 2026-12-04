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

    it('이미 방에 있는 연결이 다시 join하면 BAD_MESSAGE', () => {
      rooms.join('a', 'r1', 'agent');
      expect(rooms.join('a', 'r1', 'agent')).toEqual({ ok: false, code: 'BAD_MESSAGE' });
      expect(rooms.join('a', 'r2', 'customer')).toEqual({ ok: false, code: 'BAD_MESSAGE' });
      expect(rooms.stateOf('r2')).toBe('EMPTY');
      expect(rooms.memberOf('a')?.roomId).toBe('r1');
    });
  });

  describe('같은 role 교체', () => {
    it('1명인 방에 같은 role이 들어오면 교체하고 밀려난 멤버를 돌려준다', () => {
      rooms.join('a', 'r1', 'agent');
      expect(rooms.join('a2', 'r1', 'agent')).toEqual({
        ok: true,
        member: { clientId: 'a2', roomId: 'r1', role: 'agent' },
        peer: undefined,
        replaced: { clientId: 'a', roomId: 'r1', role: 'agent' },
      });
      expect(rooms.stateOf('r1')).toBe('WAITING');
      expect(rooms.memberOf('a')).toBeUndefined();
      expect(rooms.memberOf('a2')).toEqual({ clientId: 'a2', roomId: 'r1', role: 'agent' });
    });

    it('2명인 방에 같은 role이 들어오면 그 role만 교체하고 상대는 남는다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('c', 'r1', 'customer');

      expect(rooms.join('a2', 'r1', 'agent')).toEqual({
        ok: true,
        member: { clientId: 'a2', roomId: 'r1', role: 'agent' },
        peer: { clientId: 'c', roomId: 'r1', role: 'customer' },
        replaced: { clientId: 'a', roomId: 'r1', role: 'agent' },
      });
      expect(rooms.stateOf('r1')).toBe('ACTIVE');
      expect(rooms.memberOf('a')).toBeUndefined();
      expect(rooms.peerOf('a2')?.clientId).toBe('c');
      expect(rooms.peerOf('c')?.clientId).toBe('a2');

      // 나중에 들어온 쪽(customer)의 role도 같은 규칙으로 교체된다.
      expect(rooms.join('c2', 'r1', 'customer')).toEqual({
        ok: true,
        member: { clientId: 'c2', roomId: 'r1', role: 'customer' },
        peer: { clientId: 'a2', roomId: 'r1', role: 'agent' },
        replaced: { clientId: 'c', roomId: 'r1', role: 'customer' },
      });
      expect(rooms.stateOf('r1')).toBe('ACTIVE');
      expect(rooms.memberOf('c')).toBeUndefined();
      expect(rooms.peerOf('a2')?.clientId).toBe('c2');
    });

    it('교체가 없는 입장은 밀려난 멤버가 없다', () => {
      const first = rooms.join('a', 'r1', 'agent');
      const second = rooms.join('c', 'r1', 'customer');
      expect(first.ok && first.replaced).toBeUndefined();
      expect(second.ok && second.replaced).toBeUndefined();
    });

    it('다른 방의 같은 role은 건드리지 않는다', () => {
      rooms.join('a1', 'r1', 'agent');
      const result = rooms.join('a2', 'r2', 'agent');
      expect(result.ok && result.replaced).toBeUndefined();
      expect(rooms.memberOf('a1')?.roomId).toBe('r1');
    });

    it('밀려난 연결의 leave는 아무것도 바꾸지 않는다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('c', 'r1', 'customer');
      rooms.join('a2', 'r1', 'agent');

      expect(rooms.leave('a')).toBeUndefined();
      expect(rooms.stateOf('r1')).toBe('ACTIVE');
      expect(rooms.memberOf('a2')?.roomId).toBe('r1');
      expect(rooms.peerOf('c')?.clientId).toBe('a2');
    });

    it('혼자 있던 방에서 밀려난 연결이 leave해도 방은 남는다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('a2', 'r1', 'agent');

      expect(rooms.leave('a')).toBeUndefined();
      expect(rooms.stateOf('r1')).toBe('WAITING');
      expect(rooms.roomCount).toBe(1);
    });

    it('밀려난 연결은 다시 join할 수 있다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('a2', 'r1', 'agent');

      // 다른 방으로.
      expect(rooms.join('a', 'r2', 'agent').ok).toBe(true);
      rooms.leave('a');
      // 같은 방의 다른 role로.
      const asCustomer = rooms.join('a', 'r1', 'customer');
      expect(asCustomer.ok && asCustomer.peer?.clientId).toBe('a2');
      rooms.leave('a');
      // 같은 방의 같은 role로. 이번에는 자기를 밀어낸 연결을 밀어낸다.
      const back = rooms.join('a', 'r1', 'agent');
      expect(back.ok && back.replaced?.clientId).toBe('a2');
      expect(rooms.stateOf('r1')).toBe('WAITING');
    });

    it('교체를 거듭해도 방은 2명을 넘지 않는다', () => {
      rooms.join('a', 'r1', 'agent');
      rooms.join('c', 'r1', 'customer');
      for (let i = 0; i < 5; i += 1) {
        rooms.join(`a-${i}`, 'r1', 'agent');
        rooms.join(`c-${i}`, 'r1', 'customer');
        expect(rooms.stateOf('r1')).toBe('ACTIVE');
      }
      rooms.leave('a-4');
      rooms.leave('c-4');
      expect(rooms.stateOf('r1')).toBe('EMPTY');
      expect(rooms.roomCount).toBe(0);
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
