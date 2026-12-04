import { expect, test, type Browser } from '@playwright/test';
import {
  attachDiagnostics,
  join,
  newRoomId,
  openParticipant,
  peerSnapshot,
  type Participant,
  type Role,
} from './helpers';

const CONNECT_TIMEOUT_MS = 30_000;
const MEDIA_TIMEOUT_MS = 15_000;

let participants: Participant[] = [];

/** 참가자를 만들자마자 목록에 넣는다. 그 뒤 어디서 실패해도 afterEach가 진단을 남기고 닫는다. */
async function open(browser: Browser, role: Role): Promise<Participant> {
  const participant = await openParticipant(browser, role);
  participants.push(participant);
  return participant;
}

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    for (const participant of participants) await attachDiagnostics(testInfo, participant);
  }
  for (const participant of participants) await participant.context.close();
  participants = [];
});

test('상담원과 고객이 같은 방에서 통화한다', async ({ browser }) => {
  const roomId = newRoomId();
  const agent = await open(browser, 'agent');
  const customer = await open(browser, 'customer');

  // 상담원이 먼저 들어가 기다린다. offer를 만드는 쪽이 항상 상담원이 된다.
  await join(agent, roomId);
  await expect(agent.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });

  await join(customer, roomId);

  for (const { page } of participants) {
    await expect(page.getByTestId('signaling-state')).toHaveText('paired', { timeout: CONNECT_TIMEOUT_MS });
    await expect(page.getByTestId('connection-state')).toHaveText('connected', { timeout: CONNECT_TIMEOUT_MS });
  }

  // 화면 문구와 별개로 RTCPeerConnection의 값을 직접 확인한다.
  for (const { page, role } of participants) {
    expect((await peerSnapshot(page)).connectionState, `${role}의 connectionState`).toBe('connected');
    await expect
      .poll(async () => (await peerSnapshot(page)).framesDecoded, {
        message: `${role}가 받은 영상의 framesDecoded`,
        timeout: MEDIA_TIMEOUT_MS,
      })
      .toBeGreaterThan(0);
  }

  for (const { page } of participants) {
    await expect(page.getByTestId('error-message')).toBeHidden();
  }
});

test('같은 역할로 들어오면 ROLE_TAKEN으로 거절된다', async ({ browser }) => {
  const roomId = newRoomId();
  const first = await open(browser, 'agent');
  const second = await open(browser, 'agent');

  await join(first, roomId);
  await expect(first.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });

  await join(second, roomId);
  await expect(second.page.getByTestId('error-message')).toContainText('ROLE_TAKEN', { timeout: CONNECT_TIMEOUT_MS });
  await expect(second.page.getByTestId('signaling-state')).toHaveText('idle');

  // 먼저 있던 쪽은 영향을 받지 않는다.
  await expect(first.page.getByTestId('signaling-state')).toHaveText('waiting');
  await expect(first.page.getByTestId('error-message')).toBeHidden();
});
