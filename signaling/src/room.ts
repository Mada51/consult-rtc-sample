import type { ErrorCode, Role } from './protocol.js';

/** 방 상태. 인원수로 정해진다: 0명, 1명, 2명. */
export type RoomState = 'EMPTY' | 'WAITING' | 'ACTIVE';

export interface Member {
  clientId: string;
  roomId: string;
  role: Role;
}

export type JoinResult =
  | {
      ok: true;
      member: Member;
      /** 방에 있는 상대(다른 role). 없으면 undefined. */
      peer: Member | undefined;
      /** 같은 role이라 이번 입장으로 방에서 밀려난 멤버. 교체가 없었으면 undefined. */
      replaced: Member | undefined;
    }
  | { ok: false; code: ErrorCode };

export interface LeaveResult {
  member: Member;
  /** 방에 남은 상대. 혼자 있었으면 없다. */
  peer: Member | undefined;
}

/**
 * 방 입장·퇴장 상태머신. 소켓을 모르는 순수 로직이며,
 * 연결은 호출하는 쪽이 정한 clientId로만 구분한다.
 */
export class RoomManager {
  private readonly rooms = new Map<string, Member[]>();
  private readonly members = new Map<string, Member>();

  join(clientId: string, roomId: string, role: Role): JoinResult {
    // 이미 방에 있는 연결의 join은 프로토콜 위반이다.
    if (this.members.has(clientId)) return { ok: false, code: 'BAD_MESSAGE' };

    const occupants = this.rooms.get(roomId) ?? [];
    // 같은 role이 이미 있으면 거절하지 않고 교체한다. 끊긴 줄 모르고 남아 있는 예전 연결이
    // 다시 입장하는 사람을 막지 않게 하기 위해서다. 한 방에 role마다 한 명이라
    // 교체하고 나면 남는 것은 많아야 상대 한 명이고, 방이 2명을 넘지 않는다.
    const replaced = occupants.find((m) => m.role === role);
    if (replaced !== undefined) this.members.delete(replaced.clientId);
    const peer = occupants.find((m) => m.role !== role);

    const member: Member = { clientId, roomId, role };
    this.rooms.set(roomId, peer === undefined ? [member] : [peer, member]);
    this.members.set(clientId, member);
    return { ok: true, member, peer, replaced };
  }

  /** 방에 없던 연결이면 undefined를 돌려준다. */
  leave(clientId: string): LeaveResult | undefined {
    const member = this.members.get(clientId);
    if (member === undefined) return undefined;

    this.members.delete(clientId);
    const remaining = (this.rooms.get(member.roomId) ?? []).filter((m) => m.clientId !== clientId);
    if (remaining.length === 0) {
      this.rooms.delete(member.roomId);
    } else {
      this.rooms.set(member.roomId, remaining);
    }
    return { member, peer: remaining[0] };
  }

  memberOf(clientId: string): Member | undefined {
    return this.members.get(clientId);
  }

  peerOf(clientId: string): Member | undefined {
    const member = this.members.get(clientId);
    if (member === undefined) return undefined;
    return this.rooms.get(member.roomId)?.find((m) => m.clientId !== clientId);
  }

  stateOf(roomId: string): RoomState {
    const count = this.rooms.get(roomId)?.length ?? 0;
    if (count === 0) return 'EMPTY';
    return count === 1 ? 'WAITING' : 'ACTIVE';
  }

  /** 사람이 있는 방의 수. 빈 방은 남기지 않는다. */
  get roomCount(): number {
    return this.rooms.size;
  }
}
