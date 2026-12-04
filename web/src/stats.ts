import type { Role } from './protocol';

/**
 * 통화 품질 지표의 순수 계산.
 *
 * getStats가 돌려준 항목 배열 두 개(이전, 현재)에서 지표를 계산한다. 브라우저 API를 부르지 않아
 * 단위 테스트로 값을 고정할 수 있다. 주기 수집은 statsCollector.ts가 한다.
 *
 * 계산할 수 없는 값은 모두 null이다. 0은 "측정했더니 0"일 때만 쓴다.
 * - 이전 측정이 없으면(첫 측정, 연결 교체 직후) 비트레이트, 손실률, 초당 프레임은 null이다.
 * - 스트림이 없는 방향과 종류(예: 마이크 없는 쪽의 송신 오디오)는 그 지표 전부가 null이다.
 * - 누적 카운터가 줄었으면(다른 스트림의 값) 그 카운터로 계산하는 값은 null이다.
 */

/** RTCStatsReport의 항목 하나. 브라우저마다 있는 필드가 달라서 값의 타입을 믿지 않는다. */
export type StatsEntry = Readonly<Record<string, unknown>>;

export type MediaKind = 'audio' | 'video';

/** 받는 스트림 하나의 지표. */
export interface InboundMetrics {
  /** 수신 비트레이트(bit/s). 두 측정 사이의 평균. */
  bitrateBps: number | null;
  /** 두 측정 사이의 손실률(0~1). 잃은 패킷 ÷ (잃은 패킷 + 받은 패킷). */
  lossRate: number | null;
  /** 수신 지터(ms). */
  jitterMs: number | null;
  /** 받은 패킷 누적. */
  packetsReceived: number | null;
  /** 잃은 패킷 누적. 늦게 온 패킷이 있으면 줄어들 수 있다. */
  packetsLost: number | null;
}

export interface InboundVideoMetrics extends InboundMetrics {
  /** 디코딩한 프레임 누적. */
  framesDecoded: number | null;
  /** 두 측정 사이에 디코딩한 초당 프레임. */
  framesPerSecond: number | null;
  /** 버린 프레임 누적. */
  framesDropped: number | null;
}

/** 보내는 스트림 하나의 지표. 손실률과 지터는 상대가 RTCP로 알려 준 값이다. */
export interface OutboundMetrics {
  /** 송신 비트레이트(bit/s). 두 측정 사이의 평균. */
  bitrateBps: number | null;
  /** 상대가 마지막 RTCP 보고에서 알린 손실률(0~1). 보고가 오기 전에는 null. */
  lossRate: number | null;
  /** 상대가 알린 지터(ms). 보고가 오기 전에는 null. */
  jitterMs: number | null;
  /** 보낸 패킷 누적. */
  packetsSent: number | null;
}

export interface OutboundVideoMetrics extends OutboundMetrics {
  /** 인코딩한 프레임 누적. */
  framesEncoded: number | null;
  /** 두 측정 사이에 인코딩한 초당 프레임. */
  framesPerSecond: number | null;
}

/** 선택된 candidate pair의 종류. */
export interface CandidatePairInfo {
  /** 내 쪽 candidate 종류: host, srflx, prflx, relay. */
  localType: string | null;
  /** 상대 쪽 candidate 종류. */
  remoteType: string | null;
  /** 내 쪽 candidate의 전송 프로토콜: udp, tcp. */
  protocol: string | null;
}

export interface QualityMetrics {
  /** 선택된 candidate pair의 최근 왕복 시간(ms). */
  rttMs: number | null;
  /** 선택된 candidate pair. 아직 고르지 않았으면 null. */
  candidatePair: CandidatePairInfo | null;
  inbound: { audio: InboundMetrics; video: InboundVideoMetrics };
  outbound: { audio: OutboundMetrics; video: OutboundVideoMetrics };
}

/** 측정 한 번. 계산 결과에 시각과 연결 정보를 붙인 것이다. */
export interface QualitySample extends QualityMetrics {
  /** 측정 시각. ISO 8601 UTC. */
  time: string;
  /** 시작 시각부터 흐른 시간(ms). */
  elapsedMs: number;
  /** 몇 번째 RTCPeerConnection인지. 1부터 시작하고, 상대가 바뀌어 연결을 새로 만들면 1 늘어난다. */
  connection: number;
  /** 측정할 때의 RTCPeerConnection.connectionState. */
  connectionState: string;
}

export interface ReportMeta {
  roomId: string;
  role: Role;
  /** `?relay=1`로 TURN relay를 강제했는지. */
  relay: boolean;
  /** 입장한 시각. ISO 8601 UTC. */
  startedAt: string;
  /** 측정 주기(ms). */
  intervalMs: number;
}

/** 내려받는 JSON 파일의 내용. 형식은 README의 "품질 지표" 절에 적혀 있다. */
export interface QualityReport extends ReportMeta {
  samples: QualitySample[];
}

function numberOf(entry: StatsEntry | undefined, key: string): number | null {
  const value = entry?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOf(entry: StatsEntry | undefined, key: string): string | null {
  const value = entry?.[key];
  return typeof value === 'string' ? value : null;
}

function round(value: number, digits: number): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function scaled(value: number | null, factor: number, digits: number): number | null {
  return value === null ? null : round(value * factor, digits);
}

function findStream(entries: readonly StatsEntry[], type: string, kind: MediaKind): StatsEntry | undefined {
  return entries.find((entry) => entry.type === type && entry.kind === kind);
}

/**
 * 같은 스트림의 이전 항목. id로 찾는다. 연결이나 SSRC가 바뀌면 id가 달라져
 * 서로 다른 스트림의 카운터를 빼는 일이 없다.
 */
function previousOf(previous: readonly StatsEntry[] | null, current: StatsEntry | undefined): StatsEntry | undefined {
  const id = current?.id;
  if (previous === null || typeof id !== 'string') return undefined;
  return previous.find((entry) => entry.id === id && entry.type === current?.type);
}

/** 두 항목 사이에 흐른 시간(초). 이전 항목이 없거나 시간이 흐르지 않았으면 null. */
function secondsBetween(previous: StatsEntry | undefined, current: StatsEntry | undefined): number | null {
  const from = numberOf(previous, 'timestamp');
  const to = numberOf(current, 'timestamp');
  if (from === null || to === null || to <= from) return null;
  return (to - from) / 1000;
}

/** 누적 카운터가 늘어난 양. 값이 없거나 줄었으면 null. */
function increase(previous: StatsEntry | undefined, current: StatsEntry | undefined, key: string): number | null {
  const from = numberOf(previous, key);
  const to = numberOf(current, key);
  if (from === null || to === null || to < from) return null;
  return to - from;
}

/** 누적 카운터의 초당 증가량에 factor를 곱한 값. */
function ratePerSecond(
  previous: StatsEntry | undefined,
  current: StatsEntry | undefined,
  key: string,
  factor: number,
  digits: number,
): number | null {
  const seconds = secondsBetween(previous, current);
  const delta = increase(previous, current, key);
  if (seconds === null || delta === null) return null;
  return round((delta * factor) / seconds, digits);
}

function inboundLossRate(previous: StatsEntry | undefined, current: StatsEntry | undefined): number | null {
  const received = increase(previous, current, 'packetsReceived');
  const lostBefore = numberOf(previous, 'packetsLost');
  const lostNow = numberOf(current, 'packetsLost');
  if (received === null || lostBefore === null || lostNow === null) return null;
  // packetsLost는 잃었다고 센 패킷이 늦게 도착하면 줄어든다. 그 구간에는 새로 잃은 것이 없다고 본다.
  const lost = Math.max(0, lostNow - lostBefore);
  const expected = received + lost;
  // 오갈 패킷이 없던 구간은 손실률을 정할 수 없다.
  return expected === 0 ? null : round(lost / expected, 4);
}

function inboundMetrics(previous: readonly StatsEntry[] | null, entries: readonly StatsEntry[], kind: MediaKind): InboundMetrics {
  const current = findStream(entries, 'inbound-rtp', kind);
  const before = previousOf(previous, current);
  return {
    bitrateBps: ratePerSecond(before, current, 'bytesReceived', 8, 0),
    lossRate: inboundLossRate(before, current),
    jitterMs: scaled(numberOf(current, 'jitter'), 1000, 3),
    packetsReceived: numberOf(current, 'packetsReceived'),
    packetsLost: numberOf(current, 'packetsLost'),
  };
}

function inboundVideoMetrics(previous: readonly StatsEntry[] | null, entries: readonly StatsEntry[]): InboundVideoMetrics {
  const current = findStream(entries, 'inbound-rtp', 'video');
  const before = previousOf(previous, current);
  return {
    ...inboundMetrics(previous, entries, 'video'),
    framesDecoded: numberOf(current, 'framesDecoded'),
    framesPerSecond: ratePerSecond(before, current, 'framesDecoded', 1, 2),
    framesDropped: numberOf(current, 'framesDropped'),
  };
}

/** 내가 보내는 스트림을 상대가 받은 결과(RTCP 수신 보고). */
function remoteReportOf(entries: readonly StatsEntry[], outbound: StatsEntry | undefined): StatsEntry | undefined {
  if (outbound === undefined) return undefined;
  const remoteId = outbound.remoteId;
  if (typeof remoteId === 'string') {
    const linked = entries.find((entry) => entry.id === remoteId);
    if (linked !== undefined) return linked;
  }
  const ssrc = outbound.ssrc;
  if (typeof ssrc !== 'number') return undefined;
  return entries.find(
    (entry) => entry.type === 'remote-inbound-rtp' && entry.kind === outbound.kind && entry.ssrc === ssrc,
  );
}

function outboundMetrics(previous: readonly StatsEntry[] | null, entries: readonly StatsEntry[], kind: MediaKind): OutboundMetrics {
  const current = findStream(entries, 'outbound-rtp', kind);
  const before = previousOf(previous, current);
  const remote = remoteReportOf(entries, current);
  return {
    bitrateBps: ratePerSecond(before, current, 'bytesSent', 8, 0),
    lossRate: scaled(numberOf(remote, 'fractionLost'), 1, 4),
    jitterMs: scaled(numberOf(remote, 'jitter'), 1000, 3),
    packetsSent: numberOf(current, 'packetsSent'),
  };
}

function outboundVideoMetrics(previous: readonly StatsEntry[] | null, entries: readonly StatsEntry[]): OutboundVideoMetrics {
  const current = findStream(entries, 'outbound-rtp', 'video');
  const before = previousOf(previous, current);
  return {
    ...outboundMetrics(previous, entries, 'video'),
    framesEncoded: numberOf(current, 'framesEncoded'),
    framesPerSecond: ratePerSecond(before, current, 'framesEncoded', 1, 2),
  };
}

function selectedPair(entries: readonly StatsEntry[]): StatsEntry | undefined {
  for (const entry of entries) {
    if (entry.type !== 'transport' || typeof entry.selectedCandidatePairId !== 'string') continue;
    const pair = entries.find((candidate) => candidate.id === entry.selectedCandidatePairId);
    if (pair !== undefined) return pair;
  }
  // transport 항목이 없는 브라우저(Firefox)는 pair에 selected 표시를 둔다.
  return entries.find((entry) => entry.type === 'candidate-pair' && entry.selected === true);
}

function candidatePairInfo(entries: readonly StatsEntry[], pair: StatsEntry | undefined): CandidatePairInfo | null {
  if (pair === undefined) return null;
  const local = entries.find((entry) => entry.id === pair.localCandidateId);
  const remote = entries.find((entry) => entry.id === pair.remoteCandidateId);
  return {
    localType: stringOf(local, 'candidateType'),
    remoteType: stringOf(remote, 'candidateType'),
    protocol: stringOf(local, 'protocol'),
  };
}

/**
 * 연속한 두 시점의 getStats 항목에서 지표를 계산한다.
 * `previous`는 같은 RTCPeerConnection의 바로 앞 측정이고, 없으면 null이다.
 */
export function computeMetrics(previous: readonly StatsEntry[] | null, current: readonly StatsEntry[]): QualityMetrics {
  const pair = selectedPair(current);
  return {
    rttMs: scaled(numberOf(pair, 'currentRoundTripTime'), 1000, 3),
    candidatePair: candidatePairInfo(current, pair),
    inbound: {
      audio: inboundMetrics(previous, current, 'audio'),
      video: inboundVideoMetrics(previous, current),
    },
    outbound: {
      audio: outboundMetrics(previous, current, 'audio'),
      video: outboundVideoMetrics(previous, current),
    },
  };
}

/** 내려받는 파일 이름. 예: `consult-stats-demo-agent-20261204T061842Z.json` */
export function reportFileName(meta: Pick<ReportMeta, 'roomId' | 'role' | 'startedAt'>): string {
  const stamp = meta.startedAt.replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '');
  return `consult-stats-${meta.roomId}-${meta.role}-${stamp}.json`;
}
