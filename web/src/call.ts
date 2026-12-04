import type { ErrorCode, Role, ServerMessage } from './protocol';
import { SignalingClient } from './signaling';

/**
 * 화면에 보여 주는 시그널링 단계.
 * idle(입장 전) → starting(미디어, 설정, 접속) → waiting(혼자 대기) ⇄ paired(상대 있음)
 */
export type SignalingState = 'idle' | 'starting' | 'waiting' | 'paired';

export interface CallOptions {
  roomId: string;
  role: Role;
  /** true면 TURN relay 경로만 쓴다. */
  relay: boolean;
  signalingUrl: string;
  configUrl: string;
}

export interface CallListener {
  onSignalingState(state: SignalingState): void;
  /** 연결 객체가 새로 만들어지거나 없어질 때 불린다. */
  onPeerConnection(pc: RTCPeerConnection | null): void;
  onLocalStream(stream: MediaStream | null): void;
  onRemoteStream(stream: MediaStream | null): void;
  onError(message: string): void;
}

const ERROR_TEXT: Record<ErrorCode, string> = {
  ROOM_FULL: '방이 가득 찼다',
  ROLE_TAKEN: '같은 역할이 이미 방에 있다',
  BAD_MESSAGE: '서버가 메시지를 거절했다',
};

/** 상대와 협상을 시작한 뒤 이 시간 안에 연결되지 않으면 실패로 본다. */
export const CONNECT_TIMEOUT_MS = 30_000;

/** 장치가 없거나 다른 곳에서 쓰는 중일 때의 오류. 남은 장치만으로 다시 시도할 수 있다. */
const DEVICE_UNAVAILABLE = new Set(['NotFoundError', 'NotReadableError', 'OverconstrainedError']);

const MEDIA_KINDS = ['audio', 'video'] as const;

/**
 * 카메라와 마이크를 연다. 둘 중 하나가 없으면 있는 것만으로 입장한다.
 * 권한 거부 같은 다른 오류는 그대로 던진다.
 */
async function acquireLocalMedia(): Promise<MediaStream> {
  const attempts: MediaStreamConstraints[] = [{ video: true, audio: true }, { video: true }, { audio: true }];
  let lastError: unknown;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      if (!(error instanceof DOMException && DEVICE_UNAVAILABLE.has(error.name))) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

async function fetchIceServers(configUrl: string): Promise<RTCIceServer[]> {
  const response = await fetch(configUrl);
  if (!response.ok) throw new Error(`/config 응답이 ${response.status}`);
  const body = (await response.json()) as { iceServers?: RTCIceServer[] };
  return body.iceServers ?? [];
}

/**
 * 입장부터 퇴장까지 통화 한 번. 다시 입장하려면 새로 만든다.
 *
 * 순서: 미디어 획득 → /config → WebSocket 접속 → join.
 * 미디어를 먼저 잡아 두어 offer와 answer에 트랙이 빠지지 않게 한다.
 * offer는 먼저 들어와 있던 쪽(peer-joined를 받은 쪽)만 만든다.
 */
export class CallSession {
  private stopped = false;
  private localStream: MediaStream | undefined;
  private signaling: SignalingClient | undefined;
  private pc: RTCPeerConnection | undefined;
  private iceServers: RTCIceServer[] = [];
  /** remoteDescription 설정 전에 도착한 candidate. */
  private pendingCandidates: RTCIceCandidateInit[] = [];
  /** 시그널링 메시지를 도착한 순서대로 하나씩 처리하기 위한 줄. */
  private queue: Promise<void> = Promise.resolve();
  private connectTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly options: CallOptions,
    private readonly listener: CallListener,
  ) {}

  async start(): Promise<void> {
    this.listener.onSignalingState('starting');

    if (navigator.mediaDevices === undefined) {
      this.fail('카메라를 쓸 수 없는 주소다. https나 localhost로 열어야 한다');
      return;
    }
    try {
      const stream = await acquireLocalMedia();
      if (this.stopped) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.localStream = stream;
      this.listener.onLocalStream(stream);
      if (stream.getVideoTracks().length === 0) {
        this.listener.onError('카메라를 열 수 없어 소리만 보낸다');
      } else if (stream.getAudioTracks().length === 0) {
        this.listener.onError('마이크를 열 수 없어 영상만 보낸다');
      }
    } catch (error) {
      this.fail(`카메라와 마이크를 열 수 없다 (${describeError(error)})`);
      return;
    }

    try {
      this.iceServers = await fetchIceServers(this.options.configUrl);
    } catch (error) {
      this.fail(`서버 설정을 받지 못했다 (${describeError(error)})`);
      return;
    }
    if (this.stopped) return;

    const { roomId, role } = this.options;
    this.signaling = new SignalingClient(this.options.signalingUrl, {
      onOpen: () => this.signaling?.send({ type: 'join', roomId, role }),
      onMessage: (message) => this.enqueue(() => this.handle(message)),
      onClose: () => this.fail('시그널링 서버와 연결이 끊겼다'),
    });
  }

  /** 퇴장한다. 여러 번 불러도 된다. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;

    this.signaling?.send({ type: 'leave' });
    this.signaling?.close();
    this.signaling = undefined;

    this.closePeerConnection();
    if (this.localStream !== undefined) {
      for (const track of this.localStream.getTracks()) track.stop();
      this.localStream = undefined;
    }
    this.listener.onLocalStream(null);
    this.listener.onSignalingState('idle');
  }

  private fail(message: string): void {
    if (this.stopped) return;
    this.listener.onError(message);
    this.stop();
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch((error: unknown) => {
      // 퇴장 뒤에 끝난 작업의 실패는 닫힌 연결을 건드린 것이라 무시한다.
      this.fail(`연결 처리 중 오류가 났다 (${describeError(error)})`);
    });
  }

  private async handle(message: ServerMessage): Promise<void> {
    if (this.stopped) return;

    switch (message.type) {
      case 'joined':
        this.createPeerConnection();
        this.listener.onSignalingState(message.peerPresent ? 'paired' : 'waiting');
        return;

      case 'peer-joined': {
        this.listener.onSignalingState('paired');
        const pc = this.requirePeerConnection();
        // 보낼 트랙이 없는 종류는 offer에 빠져 상대의 것도 받지 못한다. 수신 전용으로 넣어 둔다.
        for (const kind of MEDIA_KINDS) {
          const sending = this.localStream?.getTracks().some((track) => track.kind === kind) ?? false;
          if (!sending) pc.addTransceiver(kind, { direction: 'recvonly' });
        }
        this.startConnectTimer(pc);
        await pc.setLocalDescription(await pc.createOffer());
        this.sendDescription('offer', pc);
        return;
      }

      case 'offer': {
        const pc = this.requirePeerConnection();
        this.startConnectTimer(pc);
        await pc.setRemoteDescription({ type: 'offer', sdp: message.sdp });
        await this.flushCandidates(pc);
        await pc.setLocalDescription(await pc.createAnswer());
        this.sendDescription('answer', pc);
        return;
      }

      case 'answer': {
        const pc = this.requirePeerConnection();
        await pc.setRemoteDescription({ type: 'answer', sdp: message.sdp });
        await this.flushCandidates(pc);
        return;
      }

      case 'candidate': {
        const pc = this.requirePeerConnection();
        if (pc.remoteDescription === null) {
          this.pendingCandidates.push(message.candidate);
        } else {
          await this.addCandidate(pc, message.candidate);
        }
        return;
      }

      case 'peer-left':
        // 다음 상대와는 새 연결로 시작한다.
        this.closePeerConnection();
        this.createPeerConnection();
        this.listener.onSignalingState('waiting');
        return;

      case 'error':
        this.fail(`${message.code}: ${ERROR_TEXT[message.code] ?? '알 수 없는 오류'}`);
        return;
    }
  }

  private sendDescription(type: 'offer' | 'answer', pc: RTCPeerConnection): void {
    const sdp = pc.localDescription?.sdp;
    if (sdp === undefined || sdp === '') throw new Error(`${type} SDP가 비어 있다`);
    this.signaling?.send({ type, sdp });
  }

  private async flushCandidates(pc: RTCPeerConnection): Promise<void> {
    const candidates = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const candidate of candidates) await this.addCandidate(pc, candidate);
  }

  private async addCandidate(pc: RTCPeerConnection, candidate: RTCIceCandidateInit): Promise<void> {
    try {
      await pc.addIceCandidate(candidate);
    } catch (error) {
      // candidate 하나가 틀려도 다른 경로로 연결될 수 있어 통화를 끊지 않는다.
      console.warn('candidate를 추가하지 못했다', error);
    }
  }

  private requirePeerConnection(): RTCPeerConnection {
    if (this.pc === undefined) throw new Error('입장 전에 연결 메시지가 왔다');
    return this.pc;
  }

  private createPeerConnection(): void {
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceTransportPolicy: this.options.relay ? 'relay' : 'all',
    });

    if (this.localStream !== undefined) {
      for (const track of this.localStream.getTracks()) pc.addTrack(track, this.localStream);
    }

    pc.addEventListener('icecandidate', (event) => {
      const candidate = event.candidate;
      if (candidate === null || this.pc !== pc) return;
      this.signaling?.send({
        type: 'candidate',
        candidate: {
          candidate: candidate.candidate,
          sdpMid: candidate.sdpMid,
          sdpMLineIndex: candidate.sdpMLineIndex,
          usernameFragment: candidate.usernameFragment,
        },
      });
    });

    pc.addEventListener('connectionstatechange', () => {
      if (this.pc !== pc) return;
      if (pc.connectionState === 'connected') {
        this.clearConnectTimer();
      } else if (pc.connectionState === 'failed') {
        this.fail('상대와의 연결이 끊겼다. 다시 입장해야 한다');
      }
    });

    pc.addEventListener('track', (event) => {
      const stream = event.streams[0];
      if (stream !== undefined && this.pc === pc) this.listener.onRemoteStream(stream);
    });

    this.pc = pc;
    this.pendingCandidates = [];
    this.listener.onPeerConnection(pc);
  }

  /** 협상을 시작하고도 연결되지 않는 경우(예: 쓸 수 있는 경로가 없음)를 끝없이 기다리지 않게 한다. */
  private startConnectTimer(pc: RTCPeerConnection): void {
    this.clearConnectTimer();
    this.connectTimer = setTimeout(() => {
      if (this.pc !== pc || pc.connectionState === 'connected') return;
      this.fail(`${CONNECT_TIMEOUT_MS / 1000}초 안에 상대와 연결하지 못했다`);
    }, CONNECT_TIMEOUT_MS);
  }

  private clearConnectTimer(): void {
    clearTimeout(this.connectTimer);
    this.connectTimer = undefined;
  }

  private closePeerConnection(): void {
    this.clearConnectTimer();
    if (this.pc === undefined) return;
    this.pc.close();
    this.pc = undefined;
    this.pendingCandidates = [];
    this.listener.onRemoteStream(null);
    this.listener.onPeerConnection(null);
  }
}
