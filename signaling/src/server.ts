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

export interface SignalingServerOptions extends HttpOptions {
  /** 입장, 퇴장 같은 이벤트를 남길 곳. 기본은 남기지 않는다. */
  log?: (line: string) => void;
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
    socket.on('message', (data, isBinary) => handleMessage(clientId, data, isBinary));
    socket.on('close', () => {
      leave(clientId);
      sockets.delete(clientId);
    });
    // 크기 초과 같은 프로토콜 오류는 ws가 연결을 닫는다. 여기서는 프로세스가 죽지 않게만 한다.
    socket.on('error', (error) => log(`socket error: ${error.message}`));
  });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname: string | undefined;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      pathname = undefined;
    }
    if (pathname !== WS_PATH) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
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
        for (const socket of sockets.values()) socket.terminate();
        wss.close();
        httpServer.close((error) => (error ? reject(error) : resolve()));
        httpServer.closeAllConnections();
      });
    },
  };
}
