import type { ErrorCode, Role } from './protocol.js';

/** 방 상태. 인원수로 정해진다: 0명, 1명, 2명. */
export type RoomState = 'EMPTY' | 'WAITING' | 'ACTIVE';

export const ROOM_CAPACITY = 2;

export interface Member {
  clientId: string;
  roomId: string;
  role: Role;
}

export type JoinResult =
  | { ok: true; member: Member; peer: Member | undefined }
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
    // 만석 판정이 먼저다. 2명인 방은 두 role이 모두 차 있어서
    // 순서를 바꾸면 세 번째 입장이 항상 ROLE_TAKEN이 된다.
    if (occupants.length >= ROOM_CAPACITY) return { ok: false, code: 'ROOM_FULL' };
    if (occupants.some((m) => m.role === role)) return { ok: false, code: 'ROLE_TAKEN' };

    const member: Member = { clientId, roomId, role };
    const peer = occupants[0];
    this.rooms.set(roomId, [...occupants, member]);
    this.members.set(clientId, member);
    return { ok: true, member, peer };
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
