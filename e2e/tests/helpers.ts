import { randomUUID } from 'node:crypto';
import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test';

export type Role = 'agent' | 'customer';

declare global {
  interface Window {
    /** 앱이 현재 RTCPeerConnection을 노출하는 곳 (web/src/main.ts). */
    __consult: { pc: RTCPeerConnection | null };
    /** recordIceErrors가 모아 두는 icecandidateerror 기록. 부르지 않은 페이지에는 없다. */
    __e2eIceErrors?: IceError[];
  }
}

/** 브라우저가 STUN, TURN 서버에서 후보를 얻다 실패했을 때 알리는 내용. */
export interface IceError {
  /** TURN 서버가 돌려준 오류 코드. 인증 실패는 401, 서버에 닿지 못하면 701이다. */
  errorCode: number;
  errorText: string;
  url: string;
}

export interface Participant {
  role: Role;
  context: BrowserContext;
  page: Page;
  /** 실패했을 때 첨부할 브라우저 콘솔 기록. */
  logs: string[];
}

/** 실행마다 다른 방을 써서 앞선 실행이나 다른 테스트와 겹치지 않게 한다. */
export function newRoomId(): string {
  return `e2e-${randomUUID()}`;
}

/**
 * 서로 격리된 컨텍스트에 빈 탭을 만든다. 탭 하나가 참가자 한 명이다.
 * 페이지 이동은 join에서 한다. 이동이 실패해도 참가자가 이미 만들어져 있어
 * 호출한 쪽이 진단을 남기고 정리할 수 있다.
 */
export async function openParticipant(browser: Browser, role: Role): Promise<Participant> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const logs: string[] = [];
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`));
  return { role, context, page, logs };
}

/** 이 참가자의 브라우저에 해당 장치가 없는 것처럼 만든다. join 전에 부른다. */
export async function withoutDevice(participant: Participant, kind: 'audio' | 'video'): Promise<void> {
  await participant.context.addInitScript((missing) => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (constraints?.[missing]) throw new DOMException('Requested device not found', 'NotFoundError');
      return original(constraints);
    };
  }, kind);
}

/**
 * 이 참가자의 RTCPeerConnection이 알리는 icecandidateerror를 모아 둔다. join 전에 부른다.
 * 모은 것은 peerSnapshot의 iceErrors로 읽는다.
 */
export async function recordIceErrors(participant: Participant): Promise<void> {
  await participant.context.addInitScript(() => {
    const errors: IceError[] = [];
    window.__e2eIceErrors = errors;
    const Original = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Original {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        this.addEventListener('icecandidateerror', (event) => {
          errors.push({ errorCode: event.errorCode, errorText: event.errorText, url: event.url });
        });
      }
    };
  });
}

export interface JoinOptions {
  /** true면 주소에 `?relay=1`을 붙여 TURN relay 경로만 쓰게 한다. */
  relay?: boolean;
}

/** 사용자가 하듯 페이지를 열고 폼을 채운 뒤 입장 버튼을 누른다. */
export async function join(participant: Participant, roomId: string, options: JoinOptions = {}): Promise<void> {
  const { page, role } = participant;
  await page.goto(options.relay === true ? '/?relay=1' : '/');
  await page.getByTestId('room-input').fill(roomId);
  await page.getByTestId('role-select').selectOption(role);
  await page.getByTestId('join-button').click();
}

export interface PeerSnapshot {
  connectionState: string | null;
  iceConnectionState: string | null;
  /** 수신 비디오의 framesDecoded. 수신 스트림이 없으면 0. */
  framesDecoded: number;
  /** 수신 오디오의 packetsReceived. 수신 스트림이 없으면 0. */
  audioPacketsReceived: number;
  /** 선택된 candidate pair의 종류. 예: `host->host`, `relay->relay`. */
  selectedPair: string | null;
  /** 후보 수집 상태. `complete`면 이 연결이 얻을 후보를 다 얻은 것이다. */
  iceGatheringState: string | null;
  /** 이 브라우저가 TURN 서버에서 받은 relay 후보의 수. */
  localRelayCandidates: number;
  /** recordIceErrors를 부른 참가자의 icecandidateerror 기록. 부르지 않았으면 빈 배열. */
  iceErrors: IceError[];
}

/** 화면 문구가 아니라 RTCPeerConnection에서 직접 읽은 값. */
export async function peerSnapshot(page: Page): Promise<PeerSnapshot> {
  return page.evaluate(async () => {
    const pc = window.__consult?.pc ?? null;
    const snapshot = {
      connectionState: pc?.connectionState ?? null,
      iceConnectionState: pc?.iceConnectionState ?? null,
      framesDecoded: 0,
      audioPacketsReceived: 0,
      selectedPair: null as string | null,
      iceGatheringState: pc?.iceGatheringState ?? null,
      localRelayCandidates: 0,
      iceErrors: [...(window.__e2eIceErrors ?? [])],
    };
    if (pc === null) return snapshot;

    const stats = new Map<string, Record<string, unknown>>();
    (await pc.getStats()).forEach((entry: Record<string, unknown>) => stats.set(String(entry.id), entry));

    for (const entry of stats.values()) {
      if (entry.type === 'inbound-rtp' && entry.kind === 'video' && typeof entry.framesDecoded === 'number') {
        snapshot.framesDecoded = Math.max(snapshot.framesDecoded, entry.framesDecoded);
      }
      if (entry.type === 'inbound-rtp' && entry.kind === 'audio' && typeof entry.packetsReceived === 'number') {
        snapshot.audioPacketsReceived = Math.max(snapshot.audioPacketsReceived, entry.packetsReceived);
      }
      if (entry.type === 'local-candidate' && entry.candidateType === 'relay') {
        snapshot.localRelayCandidates += 1;
      }
      if (entry.type === 'transport' && typeof entry.selectedCandidatePairId === 'string') {
        const pair = stats.get(entry.selectedCandidatePairId);
        const local = stats.get(String(pair?.localCandidateId));
        const remote = stats.get(String(pair?.remoteCandidateId));
        snapshot.selectedPair = `${String(local?.candidateType)}->${String(remote?.candidateType)}`;
      }
    }
    return snapshot;
  });
}

/** 실패 원인을 찾을 수 있게 참가자의 상태를 테스트 결과에 붙인다. */
export async function attachDiagnostics(testInfo: TestInfo, participant: Participant): Promise<void> {
  const { page, role, logs } = participant;
  const text = async (testId: string): Promise<string | null> =>
    page
      .getByTestId(testId)
      .textContent({ timeout: 1000 })
      .catch(() => null);

  const body = {
    role,
    url: page.url(),
    screen: {
      signalingState: await text('signaling-state'),
      connectionState: await text('connection-state'),
      iceState: await text('ice-state'),
      errorMessage: await text('error-message'),
    },
    peerConnection: await peerSnapshot(page).catch((error: unknown) => `읽지 못함: ${String(error)}`),
    console: logs,
  };
  await testInfo.attach(`${role}-state.json`, {
    body: JSON.stringify(body, null, 2),
    contentType: 'application/json',
  });
}
