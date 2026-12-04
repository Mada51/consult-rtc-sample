import { expect, test, type Browser } from '@playwright/test';
import {
  attachDiagnostics,
  join,
  newRoomId,
  openParticipant,
  peerSnapshot,
  withoutDevice,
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

test('같은 역할로 들어오면 먼저 있던 연결이 REPLACED로 밀려난다', async ({ browser }) => {
  const roomId = newRoomId();
  const first = await open(browser, 'agent');
  const second = await open(browser, 'agent');

  await join(first, roomId);
  await expect(first.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });

  await join(second, roomId);

  // 먼저 있던 쪽은 밀려나 입장 전 상태로 돌아간다.
  await expect(first.page.getByTestId('error-message')).toContainText('REPLACED', { timeout: CONNECT_TIMEOUT_MS });
  await expect(first.page.getByTestId('signaling-state')).toHaveText('idle');

  // 나중에 들어온 쪽이 그 자리를 차지한다. 밀려난 쪽이 나가면서 보내는 leave와 연결 종료에 영향받지 않는다.
  await expect(second.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });
  await expect(second.page.getByTestId('error-message')).toBeHidden();
});

// 상담원은 offer를 만드는 쪽, 고객은 answer를 만드는 쪽이라 두 경우의 경로가 다르다.
for (const silent of ['agent', 'customer'] as const) {
  test(`${silent}에게 마이크가 없어도 통화한다`, async ({ browser }) => {
    const roomId = newRoomId();
    const agent = await open(browser, 'agent');
    const customer = await open(browser, 'customer');
    const withoutMic = silent === 'agent' ? agent : customer;
    const withMic = silent === 'agent' ? customer : agent;
    await withoutDevice(withoutMic, 'audio');

    await join(agent, roomId);
    await expect(agent.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });
    await join(customer, roomId);

    for (const { page } of participants) {
      await expect(page.getByTestId('connection-state')).toHaveText('connected', { timeout: CONNECT_TIMEOUT_MS });
    }

    // 영상은 양쪽 모두 받는다.
    for (const { page, role } of participants) {
      await expect
        .poll(async () => (await peerSnapshot(page)).framesDecoded, {
          message: `${role}가 받은 영상의 framesDecoded`,
          timeout: MEDIA_TIMEOUT_MS,
        })
        .toBeGreaterThan(0);
    }

    // 마이크가 없는 쪽도 상대의 소리는 받는다.
    await expect
      .poll(async () => (await peerSnapshot(withoutMic.page)).audioPacketsReceived, {
        message: `${silent}가 받은 소리의 packetsReceived`,
        timeout: MEDIA_TIMEOUT_MS,
      })
      .toBeGreaterThan(0);

    await expect(withoutMic.page.getByTestId('error-message')).toContainText('마이크를 열 수 없어');
    await expect(withMic.page.getByTestId('error-message')).toBeHidden();
  });
}
