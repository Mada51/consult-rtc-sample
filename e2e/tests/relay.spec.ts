import { createHmac } from 'node:crypto';
import { expect, test, type APIRequestContext, type Browser } from '@playwright/test';
import {
  attachDiagnostics,
  join,
  newRoomId,
  openParticipant,
  peerSnapshot,
  recordIceErrors,
  type Participant,
  type Role,
} from './helpers';

/*
 * TURN relay 경로와 coturn의 인증(use-auth-secret)을 확인한다.
 * `?relay=1`이면 브라우저는 relay 후보만 쓰므로, coturn이 /config의 단기 자격증명을
 * 받아들여 relay 주소를 내줘야만 통화가 된다.
 *
 * 스택 한 대 안의 경로만 본다. 브라우저는 페이지를 연 호스트의 3478로 coturn에 닿고,
 * 두 relay 주소는 같은 coturn 안에서 이어진다. LAN이나 외부 주소를 거치는 경로와
 * 만료된 자격증명은 여기서 보지 않는다(PLAN 4단계).
 *
 * TURN이 없는 스택(TURN_SECRET이 비었거나 coturn이 죽은 스택)에서는 건너뛰지 않고 실패한다.
 */

const CONNECT_TIMEOUT_MS = 30_000;
const MEDIA_TIMEOUT_MS = 15_000;
/** 후보 수집에 주는 시간. 같은 호스트의 coturn은 허용이든 거절이든 1초 안에 답한다. */
const GATHER_TIMEOUT_MS = 15_000;

interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

let participants: Participant[] = [];

/** 참가자를 만들자마자 목록에 넣는다. 그 뒤 어디서 실패해도 afterEach가 진단을 남기고 닫는다. */
async function open(browser: Browser, role: Role): Promise<Participant> {
  const participant = await openParticipant(browser, role);
  participants.push(participant);
  // 실패했을 때 coturn이 거절했는지(401), 닿지 못했는지(701)를 진단에서 가려 볼 수 있게 한다.
  await recordIceErrors(participant);
  return participant;
}

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    for (const participant of participants) await attachDiagnostics(testInfo, participant);
  }
  for (const participant of participants) await participant.context.close();
  participants = [];
});

/** /config가 TURN 서버와 자격증명을 내려 주는지 확인한다. 없으면 여기서 이유를 알리고 실패한다. */
async function expectTurnConfigured(request: APIRequestContext): Promise<void> {
  const response = await request.get('/config');
  expect(response.ok(), '/config 응답').toBe(true);
  const body = (await response.json()) as { iceServers?: IceServer[] };
  const turn = (body.iceServers ?? []).filter(
    (server) =>
      server.urls.some((url) => url.startsWith('turn:')) &&
      typeof server.username === 'string' &&
      typeof server.credential === 'string',
  );
  expect(
    turn,
    '/config에 TURN 서버가 없다. 이 테스트는 TURN이 있는 스택이 필요하다. TURN_SECRET을 확인한다',
  ).toHaveLength(1);
}

interface Forgery {
  username: string;
  original: string;
  forged: string;
}

/**
 * 이 참가자가 받는 /config 응답에서 credential만 바꿔치기한다. join 전에 부른다.
 * username(만료 시각)은 그대로 두고, 다른 비밀키로 서명한 값을 넣는다. 형식은 멀쩡하고
 * 서명만 틀린 자격증명이 된다. 바꿔치기한 내용을 돌려준 배열에 쌓는다.
 */
async function forgeTurnCredential(participant: Participant): Promise<Forgery[]> {
  const forgeries: Forgery[] = [];
  await participant.context.route('**/config', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { iceServers: IceServer[] };
    for (const server of body.iceServers) {
      if (server.username === undefined || server.credential === undefined) continue;
      const forged = createHmac('sha1', 'e2e-not-the-secret').update(server.username).digest('base64');
      forgeries.push({ username: server.username, original: server.credential, forged });
      server.credential = forged;
    }
    await route.fulfill({ response, json: body });
  });
  return forgeries;
}

test('relay 경로: coturn이 /config의 자격증명을 받아들여 통화한다', async ({ browser, request }) => {
  await expectTurnConfigured(request);

  const roomId = newRoomId();
  const agent = await open(browser, 'agent');
  const customer = await open(browser, 'customer');

  await join(agent, roomId, { relay: true });
  await expect(agent.page.getByTestId('relay-mode')).toHaveText('relay');
  await expect(agent.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });

  await join(customer, roomId, { relay: true });
  await expect(customer.page.getByTestId('relay-mode')).toHaveText('relay');

  // 연결을 기다리기 전에 relay 후보부터 본다. coturn이 없거나 자격증명을 거절하면
  // 30초 연결 제한까지 가지 않고 여기서 이유와 함께 실패한다.
  for (const { page, role } of participants) {
    await expect
      .poll(async () => (await peerSnapshot(page)).localRelayCandidates, {
        message: `${role}가 coturn에서 받은 relay 후보의 수. 0이면 coturn이 떠 있는지, 자격증명을 받아들이는지 확인한다`,
        timeout: GATHER_TIMEOUT_MS,
      })
      .toBeGreaterThan(0);
  }

  for (const { page } of participants) {
    await expect(page.getByTestId('connection-state')).toHaveText('connected', { timeout: CONNECT_TIMEOUT_MS });
  }

  for (const { page, role } of participants) {
    const snapshot = await peerSnapshot(page);
    expect(snapshot.connectionState, `${role}의 connectionState`).toBe('connected');
    expect(snapshot.selectedPair, `${role}의 선택된 candidate pair`).toBe('relay->relay');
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

test('relay 경로: 서명이 틀린 credential은 coturn이 거절한다', async ({ browser, request }) => {
  await expectTurnConfigured(request);

  const roomId = newRoomId();
  const agent = await open(browser, 'agent');
  const customer = await open(browser, 'customer');
  // 고객만 틀린 credential을 받는다. 상담원은 대조군이다.
  const forgeries = await forgeTurnCredential(customer);

  await join(agent, roomId, { relay: true });
  await expect(agent.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });
  await join(customer, roomId, { relay: true });

  // 양쪽이 후보 수집을 끝낼 때까지만 기다린다. 수집이 끝났는데 relay 후보가 없으면
  // relay만 쓰는 연결은 더 기다려도 이어질 수 없다. 30초 연결 제한을 기다리지 않는다.
  for (const { page, role } of participants) {
    await expect
      .poll(async () => (await peerSnapshot(page)).iceGatheringState, {
        message: `${role}의 iceGatheringState`,
        timeout: GATHER_TIMEOUT_MS,
      })
      .toBe('complete');
  }

  expect(forgeries, '바꿔치기한 /config 응답의 수').toHaveLength(1);
  expect(forgeries[0]?.forged, '바꿔치기한 credential').not.toBe(forgeries[0]?.original);

  const accepted = await peerSnapshot(agent.page);
  const rejected = await peerSnapshot(customer.page);

  // 대조군: 같은 통화에서 올바른 credential을 쓴 상담원은 relay 후보를 받는다.
  // 고객이 후보를 받지 못한 이유가 coturn이 없어서가 아니라는 뜻이다.
  expect(accepted.localRelayCandidates, '올바른 credential을 쓴 상담원의 relay 후보 수').toBeGreaterThan(0);
  expect(
    accepted.iceErrors.filter((error) => error.errorCode === 401),
    '상담원이 받은 401',
  ).toEqual([]);

  expect(rejected.localRelayCandidates, '틀린 credential을 쓴 고객의 relay 후보 수').toBe(0);
  expect(
    rejected.iceErrors.some((error) => error.errorCode === 401 && error.url.startsWith('turn:')),
    `고객이 coturn에서 401을 받았다. 받은 오류: ${JSON.stringify(rejected.iceErrors)}`,
  ).toBe(true);

  for (const { page, role } of participants) {
    expect((await peerSnapshot(page)).connectionState, `${role}의 connectionState`).not.toBe('connected');
    await expect(page.getByTestId('connection-state')).not.toHaveText('connected');
  }
});
