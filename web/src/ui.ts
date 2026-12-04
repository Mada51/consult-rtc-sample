import type { SignalingState } from './call';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`#${id} 요소가 없다`);
  return element as T;
}

/** 화면 요소를 한곳에서 다룬다. 요소의 data-testid는 E2E가 읽는다. */
export class Ui {
  readonly form = byId<HTMLFormElement>('join-form');
  readonly roomInput = byId<HTMLInputElement>('room-input');
  readonly roleSelect = byId<HTMLSelectElement>('role-select');
  readonly joinButton = byId<HTMLButtonElement>('join-button');
  readonly leaveButton = byId<HTMLButtonElement>('leave-button');

  private readonly signalingState = byId('signaling-state');
  private readonly connectionState = byId('connection-state');
  private readonly iceState = byId('ice-state');
  private readonly relayMode = byId('relay-mode');
  private readonly errorMessage = byId('error-message');
  private readonly localVideo = byId<HTMLVideoElement>('local-video');
  private readonly remoteVideo = byId<HTMLVideoElement>('remote-video');

  setSignalingState(state: SignalingState): void {
    this.signalingState.textContent = state;
    const idle = state === 'idle';
    this.roomInput.disabled = !idle;
    this.roleSelect.disabled = !idle;
    this.joinButton.disabled = !idle;
    this.leaveButton.disabled = idle;
  }

  /** 연결 객체가 없으면 `-`를 보여 준다. */
  setConnectionStates(pc: RTCPeerConnection | null): void {
    this.connectionState.textContent = pc?.connectionState ?? '-';
    this.iceState.textContent = pc?.iceConnectionState ?? '-';
  }

  setRelayMode(relay: boolean): void {
    this.relayMode.textContent = relay ? 'relay' : 'auto';
  }

  setError(message: string | null): void {
    this.errorMessage.textContent = message ?? '';
    this.errorMessage.hidden = message === null;
  }

  setLocalStream(stream: MediaStream | null): void {
    this.localVideo.srcObject = stream;
  }

  setRemoteStream(stream: MediaStream | null): void {
    this.remoteVideo.srcObject = stream;
  }
}
