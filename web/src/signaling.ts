import type { ClientMessage, ServerMessage } from './protocol';

export interface SignalingHandlers {
  onOpen(): void;
  onMessage(message: ServerMessage): void;
  /** 서버 쪽에서 끊겼거나 접속하지 못했다. close()를 직접 부른 경우에는 불리지 않는다. */
  onClose(): void;
}

/** 시그널링 서버와의 WebSocket 연결. 메시지를 JSON으로 싸고 푸는 일만 한다. */
export class SignalingClient {
  private readonly socket: WebSocket;
  private closedByUs = false;

  constructor(url: string, handlers: SignalingHandlers) {
    this.socket = new WebSocket(url);
    this.socket.addEventListener('open', () => handlers.onOpen());
    this.socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      handlers.onMessage(message);
    });
    this.socket.addEventListener('close', () => {
      if (!this.closedByUs) handlers.onClose();
    });
  }

  send(message: ClientMessage): void {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify(message));
  }

  close(): void {
    this.closedByUs = true;
    this.socket.close();
  }
}
