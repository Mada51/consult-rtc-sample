import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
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
/** 측정 주기는 1초다. 연결된 뒤 측정이 두 번 넘게 쌓일 만큼 기다린다. */
const COLLECT_WAIT_MS = 3_500;

/** 내려받은 JSON에서 이 테스트가 읽는 부분. 형식 전체는 README의 "품질 지표" 절에 있다. */
interface Stream {
  bitrateBps: number | null;
  lossRate: number | null;
  jitterMs: number | null;
}
interface Sample {
  time: string;
  elapsedMs: number;
  connection: number;
  connectionState: string;
  rttMs: number | null;
  candidatePair: { localType: string | null; remoteType: string | null; protocol: string | null } | null;
  inbound: {
    audio: Stream & { packetsReceived: number | null; packetsLost: number | null };
    video: Stream & { framesDecoded: number | null; framesPerSecond: number | null; framesDropped: number | null };
  };
  outbound: {
    audio: Stream & { packetsSent: number | null };
    video: Stream & { packetsSent: number | null; framesEncoded: number | null; framesPerSecond: number | null };
  };
}
interface Report {
  roomId: string;
  role: string;
  relay: boolean;
  startedAt: string;
  intervalMs: number;
  samples: Sample[];
}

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

/** 혼자 입장해 상대를 기다리는 상태까지 간다. */
async function joinAndWait(participant: Participant, roomId: string): Promise<void> {
  await join(participant, roomId);
  await expect(participant.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });
}

/** 기다리는 쪽이 있는 방에 입장해, 양쪽이 연결되고 영상을 받을 때까지 기다린다. */
async function joinAndConnect(joining: Participant, waiting: Participant, roomId: string): Promise<void> {
  await join(joining, roomId);
  for (const { page, role } of [waiting, joining]) {
    await expect(page.getByTestId('connection-state')).toHaveText('connected', { timeout: CONNECT_TIMEOUT_MS });
    await expect
      .poll(async () => (await peerSnapshot(page)).framesDecoded, {
        message: `${role}가 받은 영상의 framesDecoded`,
        timeout: MEDIA_TIMEOUT_MS,
      })
      .toBeGreaterThan(0);
  }
}

/** 사용자가 하듯 버튼을 눌러 파일을 받고, 파일 이름과 읽은 내용을 돌려준다. */
async function downloadReport(page: Page): Promise<{ fileName: string; report: Report }> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('stats-download').click()]);
  const text = await readFile(await download.path(), 'utf8');
  return { fileName: download.suggestedFilename(), report: JSON.parse(text) as Report };
}

function lastSample(report: Report): Sample {
  const sample = report.samples.at(-1);
  if (sample === undefined) throw new Error('측정값이 없다');
  return sample;
}

test('통화 중에 모은 품질 지표를 JSON으로 내려받는다', async ({ browser }) => {
  const roomId = newRoomId();
  const agent = await open(browser, 'agent');
  const customer = await open(browser, 'customer');
  const before = Date.now();

  await joinAndWait(agent, roomId);
  // 혼자 기다리는 동안에는 측정값이 없어 누를 수 없다.
  await agent.page.waitForTimeout(1_500);
  await expect(agent.page.getByTestId('stats-download')).toBeDisabled();

  await joinAndConnect(customer, agent, roomId);
  await agent.page.waitForTimeout(COLLECT_WAIT_MS);

  for (const { page, role } of participants) {
    await expect(page.getByTestId('stats-download')).toBeEnabled();
    const { fileName, report } = await downloadReport(page);
    expect(fileName, `${role}의 파일 이름`).toMatch(new RegExp(`^consult-stats-${roomId}-${role}-\\d{8}T\\d{6}Z\\.json$`));

    expect(report.roomId).toBe(roomId);
    expect(report.role).toBe(role);
    expect(report.relay).toBe(false);
    expect(report.intervalMs).toBe(1000);
    expect(report.startedAt).toBe(new Date(report.startedAt).toISOString());
    expect(Date.parse(report.startedAt)).toBeGreaterThanOrEqual(before);

    expect(report.samples.length, `${role}의 측정값 수`).toBeGreaterThanOrEqual(2);
    for (const [index, sample] of report.samples.entries()) {
      expect(sample.time).toBe(new Date(sample.time).toISOString());
      expect(sample.elapsedMs).toBe(Date.parse(sample.time) - Date.parse(report.startedAt));
      expect(sample.connection).toBe(1);
      const earlier = report.samples[index - 1];
      if (earlier !== undefined) expect(sample.elapsedMs).toBeGreaterThan(earlier.elapsedMs);
    }

    const last = lastSample(report);
    expect(last.connectionState).toBe('connected');
    expect(last.inbound.video.framesDecoded, `${role}의 수신 비디오 framesDecoded`).toBeGreaterThan(0);
    expect(typeof last.inbound.video.bitrateBps, `${role}의 수신 비디오 비트레이트`).toBe('number');
    expect(typeof last.inbound.video.framesPerSecond).toBe('number');
    expect(typeof last.inbound.audio.bitrateBps).toBe('number');
    expect(typeof last.outbound.video.bitrateBps).toBe('number');
    expect(typeof last.outbound.audio.bitrateBps).toBe('number');
    expect(typeof last.rttMs).toBe('number');
    expect(last.candidatePair?.localType).toEqual(expect.any(String));
    expect(last.candidatePair?.remoteType).toEqual(expect.any(String));
  }

  // 퇴장해도 모은 값은 남아 있고, 더 쌓이지 않는다.
  const beforeLeave = (await downloadReport(agent.page)).report.samples.length;
  await agent.page.getByTestId('leave-button').click();
  await expect(agent.page.getByTestId('signaling-state')).toHaveText('idle');
  await agent.page.waitForTimeout(1_500);
  await expect(agent.page.getByTestId('stats-download')).toBeEnabled();
  const afterLeave = (await downloadReport(agent.page)).report.samples.length;
  expect(afterLeave).toBeGreaterThanOrEqual(beforeLeave);
  expect(afterLeave).toBeLessThanOrEqual(beforeLeave + 1);
});

test('마이크가 없는 쪽의 송신 오디오 지표는 null이다', async ({ browser }) => {
  const roomId = newRoomId();
  const agent = await open(browser, 'agent');
  const customer = await open(browser, 'customer');
  await withoutDevice(agent, 'audio');

  await joinAndWait(agent, roomId);
  await joinAndConnect(customer, agent, roomId);
  await agent.page.waitForTimeout(COLLECT_WAIT_MS);

  // 마이크가 없는 쪽: 보내는 오디오가 없다. 받는 오디오와 양방향 비디오는 측정된다.
  const silent = lastSample((await downloadReport(agent.page)).report);
  expect(silent.outbound.audio).toEqual({ bitrateBps: null, lossRate: null, jitterMs: null, packetsSent: null });
  expect(typeof silent.outbound.video.bitrateBps).toBe('number');
  expect(typeof silent.inbound.audio.bitrateBps).toBe('number');
  expect(typeof silent.inbound.video.bitrateBps).toBe('number');

  // 그 상대: 받는 오디오가 없다.
  const hearing = lastSample((await downloadReport(customer.page)).report);
  expect(hearing.inbound.audio).toEqual({
    bitrateBps: null,
    lossRate: null,
    jitterMs: null,
    packetsReceived: null,
    packetsLost: null,
  });
  expect(typeof hearing.outbound.audio.bitrateBps).toBe('number');
  expect(typeof hearing.inbound.video.bitrateBps).toBe('number');
});

test('상대가 바뀌면 새 연결을 따라가고 앞서 모은 값은 남는다', async ({ browser }) => {
  const roomId = newRoomId();
  const agent = await open(browser, 'agent');
  const first = await open(browser, 'customer');

  await joinAndWait(agent, roomId);
  await joinAndConnect(first, agent, roomId);
  await agent.page.waitForTimeout(COLLECT_WAIT_MS);

  await first.page.getByTestId('leave-button').click();
  await expect(agent.page.getByTestId('signaling-state')).toHaveText('waiting', { timeout: CONNECT_TIMEOUT_MS });
  // 연결이 없어졌으니 여기서 받은 것이 첫 통화의 전부다.
  const firstCall = (await downloadReport(agent.page)).report;
  expect(firstCall.samples.length).toBeGreaterThanOrEqual(2);

  const second = await open(browser, 'customer');
  await joinAndConnect(second, agent, roomId);
  await agent.page.waitForTimeout(COLLECT_WAIT_MS);

  const report = (await downloadReport(agent.page)).report;
  // 같은 통화다. 시작 시각이 그대로고, 앞서 모은 값이 그대로 앞에 있다.
  expect(report.startedAt).toBe(firstCall.startedAt);
  expect(report.samples.slice(0, firstCall.samples.length)).toEqual(firstCall.samples);
  expect(firstCall.samples.every((sample) => sample.connection === 1)).toBe(true);

  // 상대가 나갔을 때 새로 만든 연결이 2번이고, 그 연결로 두 번째 고객과 통화한다.
  const secondCall = report.samples.slice(firstCall.samples.length);
  expect(secondCall.length).toBeGreaterThanOrEqual(2);
  expect(secondCall.every((sample) => sample.connection === 2)).toBe(true);

  // 새 연결의 첫 측정은 앞 연결의 값과 빼지 않는다.
  expect(secondCall[0]?.inbound.video.bitrateBps).toBeNull();
  expect(secondCall[0]?.outbound.video.bitrateBps).toBeNull();
  const last = lastSample(report);
  expect(last.connectionState).toBe('connected');
  expect(last.inbound.video.framesDecoded).toBeGreaterThan(0);
  expect(typeof last.inbound.video.bitrateBps).toBe('number');
});
