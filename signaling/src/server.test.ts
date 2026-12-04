import { connect as connectTcp } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerMessage } from './protocol.js';
import { createSignalingServer, MAX_MESSAGE_BYTES, type SignalingServer } from './server.js';

const WAIT_MS = 2000;
const QUIET_MS = 150;

/** 받은 메시지를 순서대로 꺼내 볼 수 있는 테스트용 클라이언트. */
class TestClient {
  private readonly queue: ServerMessage[] = [];
  private waiter: ((message: ServerMessage) => void) | undefined;

  private constructor(readonly socket: WebSocket) {
    socket.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      if (this.waiter !== undefined) {
        const resolve = this.waiter;
        this.waiter = undefined;
        resolve(message);
      } else {
        this.queue.push(message);
      }
    });
  }

  static connect(url: string, options: { autoPong?: boolean } = {}): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, options);
      const client = new TestClient(socket);
      socket.once('open', () => resolve(client));
      socket.once('error', reject);
    });
  }

  send(message: unknown): void {
    this.socket.send(JSON.stringify(message));
  }

  sendRaw(data: string | Buffer): void {
    this.socket.send(data);
  }

  /** 다음 메시지를 기다린다. 시간 안에 안 오면 실패한다. */
  next(): Promise<ServerMessage> {
    const queued = this.queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = undefined;
        reject(new Error('메시지를 기다리다 시간이 지났다'));
      }, WAIT_MS);
      this.waiter = (message) => {
        clearTimeout(timer);
        resolve(message);
      };
    });
  }

  /** 잠시 기다려도 아무 메시지가 오지 않음을 확인한다. */
  async expectQuiet(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    expect(this.queue).toEqual([]);
  }

  closed(): Promise<number> {
    return new Promise((resolve) => this.socket.once('close', (code) => resolve(code)));
  }

  close(): void {
    this.socket.close();
  }
}

describe('시그널링 서버', () => {
  let server: SignalingServer;
  let port: number;
  let clients: TestClient[];

  async function connect(): Promise<TestClient> {
    const client = await TestClient.connect(`ws://127.0.0.1:${port}/ws`);
    clients.push(client);
    return client;
  }

  /** agent, customer 순서로 입장한 방 하나를 만든다. */
  async function activeRoom(roomId = 'room-1'): Promise<{ agent: TestClient; customer: TestClient }> {
    const agent = await connect();
    agent.send({ type: 'join', roomId, role: 'agent' });
    await agent.next();
    const customer = await connect();
    customer.send({ type: 'join', roomId, role: 'customer' });
    await customer.next();
    await agent.next();
    return { agent, customer };
  }

  beforeEach(async () => {
    clients = [];
    server = createSignalingServer({
      turn: { host: undefined, port: 3478, username: undefined, password: undefined },
      webRoot: undefined,
    });
    port = await server.listen(0, '127.0.0.1');
  });

  afterEach(async () => {
    for (const client of clients) client.socket.terminate();
    await server.close();
  });

  describe('입장', () => {
    it('첫 입장은 joined(peerPresent=false)를 받는다', async () => {
      const agent = await connect();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      expect(await agent.next()).toEqual({ type: 'joined', peerPresent: false });
      expect(server.rooms.stateOf('room-1')).toBe('WAITING');
    });

    it('두 번째 입장은 joined(peerPresent=true), 먼저 있던 쪽은 peer-joined를 받는다', async () => {
      const agent = await connect();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();

      const customer = await connect();
      customer.send({ type: 'join', roomId: 'room-1', role: 'customer' });
      expect(await customer.next()).toEqual({ type: 'joined', peerPresent: true });
      expect(await agent.next()).toEqual({ type: 'peer-joined', role: 'customer' });
      expect(server.rooms.stateOf('room-1')).toBe('ACTIVE');
      await customer.expectQuiet();
    });
  });

  describe('중계', () => {
    it('offer, answer, candidate를 상대에게만 그대로 넘긴다', async () => {
      const { agent, customer } = await activeRoom();
      const candidate = { candidate: 'candidate:1 1 udp 1 192.0.2.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 };

      agent.send({ type: 'offer', sdp: 'offer-sdp' });
      expect(await customer.next()).toEqual({ type: 'offer', sdp: 'offer-sdp' });

      customer.send({ type: 'answer', sdp: 'answer-sdp' });
      expect(await agent.next()).toEqual({ type: 'answer', sdp: 'answer-sdp' });

      agent.send({ type: 'candidate', candidate });
      expect(await customer.next()).toEqual({ type: 'candidate', candidate });

      customer.send({ type: 'candidate', candidate });
      expect(await agent.next()).toEqual({ type: 'candidate', candidate });

      await agent.expectQuiet();
      await customer.expectQuiet();
    });

    it('모르는 필드는 넘기지 않는다', async () => {
      const { agent, customer } = await activeRoom();
      agent.send({ type: 'offer', sdp: 'offer-sdp', extra: 'x' });
      expect(await customer.next()).toEqual({ type: 'offer', sdp: 'offer-sdp' });
    });

    it('다른 방으로 새지 않는다', async () => {
      const first = await activeRoom('room-1');
      const second = await activeRoom('room-2');
      first.agent.send({ type: 'offer', sdp: 'offer-sdp' });
      expect(await first.customer.next()).toEqual({ type: 'offer', sdp: 'offer-sdp' });
      await second.agent.expectQuiet();
      await second.customer.expectQuiet();
    });

    it('방에 혼자일 때 보낸 메시지는 에러 없이 버린다', async () => {
      const agent = await connect();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();
      agent.send({ type: 'offer', sdp: 'offer-sdp' });
      agent.send({ type: 'candidate', candidate: { candidate: 'c' } });
      await agent.expectQuiet();
    });
  });

  describe('에러', () => {
    it('형식이 틀린 메시지는 BAD_MESSAGE', async () => {
      const client = await connect();
      client.sendRaw('not json');
      expect(await client.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      client.send({ type: 'join', roomId: 'bad room', role: 'agent' });
      expect(await client.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      client.send({ type: 'join', roomId: 'room-1', role: 'admin' });
      expect(await client.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      client.sendRaw(Buffer.from(JSON.stringify({ type: 'join', roomId: 'room-1', role: 'agent' })));
      expect(await client.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      expect(server.rooms.stateOf('room-1')).toBe('EMPTY');
    });

    it('입장 전에 offer, answer, candidate를 보내면 BAD_MESSAGE', async () => {
      const client = await connect();
      client.send({ type: 'offer', sdp: 'offer-sdp' });
      expect(await client.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      client.send({ type: 'answer', sdp: 'answer-sdp' });
      expect(await client.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      client.send({ type: 'candidate', candidate: { candidate: 'c' } });
      expect(await client.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
    });

    it('이미 방에 있는 연결이 다시 join하면 BAD_MESSAGE이고 방은 그대로다', async () => {
      const { agent, customer } = await activeRoom();
      agent.send({ type: 'join', roomId: 'room-2', role: 'agent' });
      expect(await agent.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      expect(server.rooms.stateOf('room-1')).toBe('ACTIVE');
      expect(server.rooms.stateOf('room-2')).toBe('EMPTY');
      await customer.expectQuiet();
    });

    it('에러 뒤에도 연결은 유지되고 다시 join할 수 있다', async () => {
      const agent = await connect();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();

      const second = await connect();
      second.send({ type: 'join', roomId: 'bad room', role: 'customer' });
      expect(await second.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      second.send({ type: 'join', roomId: 'room-1', role: 'customer' });
      expect(await second.next()).toEqual({ type: 'joined', peerPresent: true });
      expect(await agent.next()).toEqual({ type: 'peer-joined', role: 'customer' });
    });

    it('크기 제한을 넘는 메시지를 보내면 연결이 닫힌다', async () => {
      const client = await connect();
      const closed = client.closed();
      client.send({ type: 'offer', sdp: 'x'.repeat(MAX_MESSAGE_BYTES + 1) });
      expect(await closed).toBe(1009);
    });
  });

  describe('같은 role 교체', () => {
    const candidate = { candidate: 'candidate:1 1 udp 1 192.0.2.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 };

    /** 같은 방에 같은 role로 새 연결을 넣는다. joined는 꺼내지 않는다. */
    async function rejoin(role: 'agent' | 'customer', roomId = 'room-1'): Promise<TestClient> {
      const client = await connect();
      client.send({ type: 'join', roomId, role });
      return client;
    }

    it('1명인 방에 같은 role로 입장하면 먼저 있던 연결이 REPLACED를 받고 새 연결이 들어간다', async () => {
      const agent = await connect();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();

      const second = await rejoin('agent');
      expect(await second.next()).toEqual({ type: 'joined', peerPresent: false });
      expect(await agent.next()).toEqual({ type: 'error', code: 'REPLACED' });
      expect(server.rooms.stateOf('room-1')).toBe('WAITING');

      // 다른 에러와 같이 연결은 끊지 않는다.
      await agent.expectQuiet();
      await second.expectQuiet();
      expect(agent.socket.readyState).toBe(WebSocket.OPEN);
    });

    it('2명인 방에서는 상대가 peer-left, peer-joined를 이 순서로 받는다', async () => {
      const { agent, customer } = await activeRoom();

      const second = await rejoin('agent');
      expect(await second.next()).toEqual({ type: 'joined', peerPresent: true });
      expect(await agent.next()).toEqual({ type: 'error', code: 'REPLACED' });
      expect(await customer.next()).toEqual({ type: 'peer-left', role: 'agent' });
      expect(await customer.next()).toEqual({ type: 'peer-joined', role: 'agent' });
      expect(server.rooms.stateOf('room-1')).toBe('ACTIVE');

      await agent.expectQuiet();
      await customer.expectQuiet();
      await second.expectQuiet();
      expect(agent.socket.readyState).toBe(WebSocket.OPEN);
    });

    it('나중에 들어온 쪽(customer)도 같은 규칙으로 교체된다', async () => {
      const { agent, customer } = await activeRoom();

      const second = await rejoin('customer');
      expect(await second.next()).toEqual({ type: 'joined', peerPresent: true });
      expect(await customer.next()).toEqual({ type: 'error', code: 'REPLACED' });
      expect(await agent.next()).toEqual({ type: 'peer-left', role: 'customer' });
      expect(await agent.next()).toEqual({ type: 'peer-joined', role: 'customer' });
      expect(server.rooms.stateOf('room-1')).toBe('ACTIVE');
    });

    it('교체 뒤 새 연결과 상대 사이에 offer, answer, candidate가 중계된다', async () => {
      const { agent, customer } = await activeRoom();
      const second = await rejoin('agent');
      await second.next();
      await agent.next();
      await customer.next();
      await customer.next();

      // 클라이언트 규칙대로 peer-joined를 받은 쪽(customer)이 offer를 만든다.
      customer.send({ type: 'offer', sdp: 'offer-sdp' });
      expect(await second.next()).toEqual({ type: 'offer', sdp: 'offer-sdp' });

      second.send({ type: 'answer', sdp: 'answer-sdp' });
      expect(await customer.next()).toEqual({ type: 'answer', sdp: 'answer-sdp' });

      customer.send({ type: 'candidate', candidate });
      expect(await second.next()).toEqual({ type: 'candidate', candidate });

      second.send({ type: 'candidate', candidate });
      expect(await customer.next()).toEqual({ type: 'candidate', candidate });

      // 밀려난 연결로는 아무것도 가지 않는다.
      await agent.expectQuiet();
    });

    it('밀려난 연결이 보낸 offer, answer, candidate는 BAD_MESSAGE이고 상대에게 가지 않는다', async () => {
      const { agent, customer } = await activeRoom();
      const second = await rejoin('agent');
      await second.next();
      expect(await agent.next()).toEqual({ type: 'error', code: 'REPLACED' });
      await customer.next();
      await customer.next();

      agent.send({ type: 'offer', sdp: 'offer-sdp' });
      expect(await agent.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      agent.send({ type: 'answer', sdp: 'answer-sdp' });
      expect(await agent.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      agent.send({ type: 'candidate', candidate });
      expect(await agent.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });

      await customer.expectQuiet();
      await second.expectQuiet();
    });

    it('밀려난 연결이 leave를 보내도 새 연결은 방에 남고 상대는 peer-left를 또 받지 않는다', async () => {
      const { agent, customer } = await activeRoom();
      const second = await rejoin('agent');
      await second.next();
      await agent.next();
      await customer.next();
      await customer.next();

      agent.send({ type: 'leave' });
      await customer.expectQuiet();
      await second.expectQuiet();
      await agent.expectQuiet();
      expect(server.rooms.stateOf('room-1')).toBe('ACTIVE');
    });

    it('혼자 있던 방에서 밀려난 연결이 leave를 보내도 방은 그대로다', async () => {
      const agent = await connect();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();
      const second = await rejoin('agent');
      await second.next();
      await agent.next();

      agent.send({ type: 'leave' });
      await second.expectQuiet();
      await agent.expectQuiet();
      expect(server.rooms.stateOf('room-1')).toBe('WAITING');
      expect(server.rooms.roomCount).toBe(1);
    });

    // close는 정상 종료, terminate는 닫는 인사 없이 끊긴 경우다.
    for (const how of ['close', 'terminate'] as const) {
      /** 밀려난 연결을 끊고 서버가 알아챌 때까지 기다린다. */
      async function drop(client: TestClient): Promise<void> {
        const closed = client.closed();
        if (how === 'close') client.close();
        else client.socket.terminate();
        await closed;
      }

      it(`밀려난 연결이 닫혀도(${how}) 상대는 peer-left를 또 받지 않고 새 연결과의 중계가 계속된다`, async () => {
        const { agent, customer } = await activeRoom();
        const second = await rejoin('agent');
        await second.next();
        await agent.next();
        await customer.next();
        await customer.next();

        await drop(agent);
        await customer.expectQuiet();
        await second.expectQuiet();
        expect(server.rooms.stateOf('room-1')).toBe('ACTIVE');

        // 방은 여전히 새 연결과 상대를 잇는다. 양쪽 방향 모두 확인한다.
        customer.send({ type: 'offer', sdp: 'offer-sdp' });
        expect(await second.next()).toEqual({ type: 'offer', sdp: 'offer-sdp' });
        second.send({ type: 'answer', sdp: 'answer-sdp' });
        expect(await customer.next()).toEqual({ type: 'answer', sdp: 'answer-sdp' });
        customer.send({ type: 'candidate', candidate });
        expect(await second.next()).toEqual({ type: 'candidate', candidate });
        second.send({ type: 'candidate', candidate });
        expect(await customer.next()).toEqual({ type: 'candidate', candidate });
        await customer.expectQuiet();
        await second.expectQuiet();
      });

      it(`혼자 있던 방에서 밀려난 연결이 닫혀도(${how}) 방은 남고, 그 뒤에 들어온 상대가 새 연결과 짝이 된다`, async () => {
        const agent = await connect();
        agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
        await agent.next();
        const second = await rejoin('agent');
        await second.next();
        await agent.next();

        await drop(agent);
        await second.expectQuiet();
        expect(server.rooms.stateOf('room-1')).toBe('WAITING');

        const customer = await connect();
        customer.send({ type: 'join', roomId: 'room-1', role: 'customer' });
        expect(await customer.next()).toEqual({ type: 'joined', peerPresent: true });
        expect(await second.next()).toEqual({ type: 'peer-joined', role: 'customer' });
        expect(server.rooms.stateOf('room-1')).toBe('ACTIVE');

        second.send({ type: 'offer', sdp: 'offer-sdp' });
        expect(await customer.next()).toEqual({ type: 'offer', sdp: 'offer-sdp' });
        customer.send({ type: 'answer', sdp: 'answer-sdp' });
        expect(await second.next()).toEqual({ type: 'answer', sdp: 'answer-sdp' });
      });
    }

    it('밀려난 연결은 연결을 유지한 채 다시 join할 수 있다', async () => {
      const agent = await connect();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();
      const second = await rejoin('agent');
      await second.next();
      expect(await agent.next()).toEqual({ type: 'error', code: 'REPLACED' });

      agent.send({ type: 'join', roomId: 'room-1', role: 'customer' });
      expect(await agent.next()).toEqual({ type: 'joined', peerPresent: true });
      expect(await second.next()).toEqual({ type: 'peer-joined', role: 'customer' });
    });

    it('이미 방에 있는 연결이 같은 방, 같은 role로 다시 join하면 교체가 아니라 BAD_MESSAGE다', async () => {
      const { agent, customer } = await activeRoom();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      expect(await agent.next()).toEqual({ type: 'error', code: 'BAD_MESSAGE' });
      expect(server.rooms.stateOf('room-1')).toBe('ACTIVE');
      await customer.expectQuiet();
    });

    it('다른 방의 같은 role은 밀어내지 않는다', async () => {
      const first = await activeRoom('room-1');
      const other = await rejoin('agent', 'room-2');
      expect(await other.next()).toEqual({ type: 'joined', peerPresent: false });
      await first.agent.expectQuiet();
      await first.customer.expectQuiet();
    });
  });

  describe('퇴장', () => {
    it('leave를 보내면 상대가 peer-left를 받고 방은 WAITING이 된다', async () => {
      const { agent, customer } = await activeRoom();
      customer.send({ type: 'leave' });
      expect(await agent.next()).toEqual({ type: 'peer-left', role: 'customer' });
      expect(server.rooms.stateOf('room-1')).toBe('WAITING');
    });

    it('연결이 끊기면 leave와 같게 처리한다', async () => {
      const { agent, customer } = await activeRoom();
      agent.close();
      expect(await customer.next()).toEqual({ type: 'peer-left', role: 'agent' });
      expect(server.rooms.stateOf('room-1')).toBe('WAITING');
    });

    it('leave 뒤에도 연결은 유지되고 다시 입장할 수 있다', async () => {
      const { agent, customer } = await activeRoom();
      customer.send({ type: 'leave' });
      await agent.next();

      customer.send({ type: 'join', roomId: 'room-1', role: 'customer' });
      expect(await customer.next()).toEqual({ type: 'joined', peerPresent: true });
      expect(await agent.next()).toEqual({ type: 'peer-joined', role: 'customer' });
    });

    it('방에 없는 연결의 leave는 무시한다', async () => {
      const client = await connect();
      client.send({ type: 'leave' });
      await client.expectQuiet();
    });

    it('마지막 사람이 나가면 방이 없어진다', async () => {
      const agent = await connect();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();
      const closed = agent.closed();
      agent.close();
      await closed;
      await expect.poll(() => server.rooms.roomCount).toBe(0);
    });
  });

  describe('heartbeat', () => {
    const HEARTBEAT_MS = 50;
    let fast: SignalingServer;
    let fastUrl: string;
    let fastClients: TestClient[];

    async function connectFast(options: { autoPong?: boolean } = {}): Promise<TestClient> {
      const client = await TestClient.connect(fastUrl, options);
      fastClients.push(client);
      return client;
    }

    beforeEach(async () => {
      fastClients = [];
      fast = createSignalingServer({
        turn: { host: undefined, port: 3478, username: undefined, password: undefined },
        webRoot: undefined,
        heartbeatMs: HEARTBEAT_MS,
      });
      fastUrl = `ws://127.0.0.1:${await fast.listen(0, '127.0.0.1')}/ws`;
    });

    afterEach(async () => {
      for (const client of fastClients) client.socket.terminate();
      await fast.close();
    });

    it('pong이 없는 연결은 끊고 상대에게 peer-left를 보낸다', async () => {
      const agent = await connectFast();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();

      // 절전이나 네트워크 끊김처럼 ping에 답하지 못하는 상대.
      const customer = await connectFast({ autoPong: false });
      const customerClosed = customer.closed();
      customer.send({ type: 'join', roomId: 'room-1', role: 'customer' });
      await customer.next();
      expect(await agent.next()).toEqual({ type: 'peer-joined', role: 'customer' });

      expect(await agent.next()).toEqual({ type: 'peer-left', role: 'customer' });
      expect(fast.rooms.stateOf('room-1')).toBe('WAITING');
      await customerClosed;

      // 자리가 비었으므로 같은 role로 다시 들어올 수 있다.
      const again = await connectFast();
      again.send({ type: 'join', roomId: 'room-1', role: 'customer' });
      expect(await again.next()).toEqual({ type: 'joined', peerPresent: true });
    });

    it('pong을 보내는 연결은 유지한다', async () => {
      const agent = await connectFast();
      agent.send({ type: 'join', roomId: 'room-1', role: 'agent' });
      await agent.next();

      await new Promise((resolve) => setTimeout(resolve, HEARTBEAT_MS * 6));
      expect(agent.socket.readyState).toBe(WebSocket.OPEN);
      expect(fast.rooms.stateOf('room-1')).toBe('WAITING');
      await agent.expectQuiet();
    });
  });

  describe('접속 경로', () => {
    it('/ws가 아닌 경로의 WebSocket 접속은 거절한다', async () => {
      await expect(TestClient.connect(`ws://127.0.0.1:${port}/other`)).rejects.toThrow(/404/);
    });

    it('거절한 접속을 상대가 바로 리셋해도 서버가 죽지 않는다', async () => {
      const uncaught: Error[] = [];
      const onUncaught = (error: Error): void => {
        uncaught.push(error);
      };
      process.on('uncaughtException', onUncaught);
      try {
        const request =
          'GET /other HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n';
        // 요청을 보낸 직후와 응답을 받은 직후, 두 시점에 RST로 끊는다.
        for (const resetOn of ['write', 'data'] as const) {
          await new Promise<void>((resolve) => {
            const socket = connectTcp(port, '127.0.0.1', () => {
              if (resetOn === 'write') {
                socket.write(request, () => socket.resetAndDestroy());
              } else {
                socket.once('data', () => socket.resetAndDestroy());
                socket.write(request);
              }
            });
            socket.on('error', () => {});
            socket.on('close', () => resolve());
          });
        }
        // 서버 쪽 소켓이 리셋을 알아챌 시간을 준다.
        await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
      } finally {
        process.off('uncaughtException', onUncaught);
      }

      expect(uncaught.map((error) => error.message)).toEqual([]);
      expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
    });

    it('같은 포트에서 HTTP도 응답한다', async () => {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      expect(res.status).toBe(200);
    });
  });
});
