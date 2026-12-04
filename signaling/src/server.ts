import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { createRequestHandler, type HttpOptions } from './http.js';
import { parseClientMessage } from './messages.js';
import { WS_PATH, type ErrorCode, type ServerMessage } from './protocol.js';
import { RoomManager } from './room.js';

/** 시그널링 메시지 한 개의 최대 크기. SDP가 충분히 들어가는 값이다. */
export const MAX_MESSAGE_BYTES = 64 * 1024;

/** ping을 보내는 주기. 다음 주기까지 pong이 없으면 끊긴 연결로 본다. */
export const DEFAULT_HEARTBEAT_MS = 30_000;

export interface SignalingServerOptions extends HttpOptions {
  /** 입장, 퇴장 같은 이벤트를 남길 곳. 기본은 남기지 않는다. */
  log?: (line: string) => void;
  /** ping 주기(ms). 기본은 DEFAULT_HEARTBEAT_MS, 0이면 보내지 않는다. */
  heartbeatMs?: number;
}

export interface SignalingServer {
  readonly httpServer: Server;
  readonly rooms: RoomManager;
  /** 리슨을 시작하고 실제 포트를 돌려준다. port가 0이면 OS가 고른다. */
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

/** HTTP(/config, /healthz, 정적 파일)와 WebSocket(/ws)을 한 포트에 묶는다. */
export function createSignalingServer(options: SignalingServerOptions): SignalingServer {
  const log = options.log ?? (() => {});
  const rooms = new RoomManager();
  const sockets = new Map<string, WebSocket>();
  /** 직전 ping 이후 pong을 보낸(또는 막 접속한) 소켓. */
  const alive = new Set<WebSocket>();
  const httpServer = createServer(createRequestHandler(options));
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  function send(clientId: string, message: ServerMessage): void {
    const socket = sockets.get(clientId);
    if (socket === undefined || socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify(message));
  }

  function sendError(clientId: string, code: ErrorCode): void {
    send(clientId, { type: 'error', code });
  }

  function leave(clientId: string): void {
    const result = rooms.leave(clientId);
    if (result === undefined) return;
    log(`leave room=${result.member.roomId} role=${result.member.role}`);
    if (result.peer !== undefined) {
      send(result.peer.clientId, { type: 'peer-left', role: result.member.role });
    }
  }

  function handleMessage(clientId: string, data: RawData, isBinary: boolean): void {
    if (isBinary) {
      sendError(clientId, 'BAD_MESSAGE');
      return;
    }
    const parsed = parseClientMessage(data.toString());
    if (!parsed.ok) {
      log(`bad message: ${parsed.reason}`);
      sendError(clientId, 'BAD_MESSAGE');
      return;
    }

    const message = parsed.message;
    switch (message.type) {
      case 'join': {
        const result = rooms.join(clientId, message.roomId, message.role);
        if (!result.ok) {
          log(`join rejected room=${message.roomId} role=${message.role} code=${result.code}`);
          sendError(clientId, result.code);
          return;
        }
        log(`join room=${message.roomId} role=${message.role}`);
        if (result.replaced !== undefined) {
          // 같은 role의 예전 연결을 밀어냈다. 밀려난 쪽은 이미 방에 없으므로
          // 나중에 leave를 보내거나 끊겨도 아무 일도 일어나지 않는다.
          log(`replaced room=${message.roomId} role=${message.role}`);
          sendError(result.replaced.clientId, 'REPLACED');
          // 상대에게는 나갔다가 다시 들어온 것으로 알린다. 아래 peer-joined보다 먼저 보내야
          // 상대가 예전 RTCPeerConnection을 닫고 새 연결로 다시 협상한다.
          if (result.peer !== undefined) {
            send(result.peer.clientId, { type: 'peer-left', role: message.role });
          }
        }
        send(clientId, { type: 'joined', peerPresent: result.peer !== undefined });
        if (result.peer !== undefined) {
          send(result.peer.clientId, { type: 'peer-joined', role: message.role });
        }
        return;
      }
      case 'leave':
        leave(clientId);
        return;
      case 'offer':
      case 'answer':
      case 'candidate': {
        if (rooms.memberOf(clientId) === undefined) {
          sendError(clientId, 'BAD_MESSAGE');
          return;
        }
        // 상대가 막 나간 순간일 수 있다. 에러 없이 버린다.
        const peer = rooms.peerOf(clientId);
        if (peer !== undefined) send(peer.clientId, message);
        return;
      }
    }
  }

  wss.on('connection', (socket) => {
    const clientId = randomUUID();
    sockets.set(clientId, socket);
    alive.add(socket);
    socket.on('pong', () => alive.add(socket));
    socket.on('message', (data, isBinary) => handleMessage(clientId, data, isBinary));
    socket.on('close', () => {
      leave(clientId);
      sockets.delete(clientId);
      alive.delete(socket);
    });
    // 크기 초과 같은 프로토콜 오류는 ws가 연결을 닫는다. 여기서는 프로세스가 죽지 않게만 한다.
    socket.on('error', (error) => log(`socket error: ${error.message}`));
  });

  // 절전이나 네트워크 끊김처럼 FIN 없이 사라진 연결은 'close'가 오지 않는다.
  // 그대로 두면 방에 남아 상대가 떠난 줄 모르고 기다리게 되므로 직접 찾아 끊는다.
  // ping은 유휴 연결을 닫는 프록시나 NAT 뒤에서 연결을 유지하는 역할도 한다.
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const heartbeat =
    heartbeatMs > 0
      ? setInterval(() => {
          for (const socket of sockets.values()) {
            if (!alive.has(socket)) {
              log('heartbeat timeout');
              socket.terminate();
              continue;
            }
            alive.delete(socket);
            socket.ping();
          }
        }, heartbeatMs)
      : undefined;
  heartbeat?.unref();

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname: string | undefined;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      pathname = undefined;
    }
    if (pathname !== WS_PATH) {
      // 'upgrade' 뒤에는 Node가 이 소켓의 error 리스너를 떼어 낸다.
      // 상대가 리셋하면 처리되지 않은 'error'로 프로세스가 죽으므로 직접 받아 둔다.
      socket.on('error', () => {});
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n', () => socket.destroy());
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  return {
    httpServer,
    rooms,
    listen(port, host) {
      return new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(port, host, () => {
          httpServer.off('error', reject);
          resolve((httpServer.address() as AddressInfo).port);
        });
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        clearInterval(heartbeat);
        for (const socket of sockets.values()) socket.terminate();
        wss.close();
        httpServer.close((error) => (error ? reject(error) : resolve()));
        httpServer.closeAllConnections();
      });
    },
  };
}
