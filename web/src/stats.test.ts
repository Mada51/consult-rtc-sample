import { describe, expect, it } from 'vitest';
import { computeMetrics, reportFileName, type StatsEntry } from './stats';

/** 수신 비디오. 시각은 ms, 나머지는 누적 값이다. */
function inboundVideo(timestamp: number, fields: Record<string, unknown> = {}): StatsEntry {
  return {
    id: 'IT01V1',
    type: 'inbound-rtp',
    kind: 'video',
    ssrc: 1,
    timestamp,
    packetsReceived: 0,
    packetsLost: 0,
    bytesReceived: 0,
    jitter: 0,
    framesDecoded: 0,
    framesDropped: 0,
    ...fields,
  };
}

function inboundAudio(timestamp: number, fields: Record<string, unknown> = {}): StatsEntry {
  return {
    id: 'IT01A2',
    type: 'inbound-rtp',
    kind: 'audio',
    ssrc: 2,
    timestamp,
    packetsReceived: 0,
    packetsLost: 0,
    bytesReceived: 0,
    jitter: 0,
    ...fields,
  };
}

function outboundVideo(timestamp: number, fields: Record<string, unknown> = {}): StatsEntry {
  return {
    id: 'OT01V3',
    type: 'outbound-rtp',
    kind: 'video',
    ssrc: 3,
    timestamp,
    packetsSent: 0,
    bytesSent: 0,
    framesEncoded: 0,
    ...fields,
  };
}

function outboundAudio(timestamp: number, fields: Record<string, unknown> = {}): StatsEntry {
  return { id: 'OT01A4', type: 'outbound-rtp', kind: 'audio', ssrc: 4, timestamp, packetsSent: 0, bytesSent: 0, ...fields };
}

/** 선택된 candidate pair와 그 양쪽 candidate, transport. */
function transport(localType: string, remoteType: string, fields: Record<string, unknown> = {}): StatsEntry[] {
  return [
    { id: 'T01', type: 'transport', selectedCandidatePairId: 'CP1' },
    // 선택되지 않은 pair. 이것을 읽으면 안 된다.
    { id: 'CP0', type: 'candidate-pair', localCandidateId: 'L0', remoteCandidateId: 'R1', currentRoundTripTime: 0.9 },
    { id: 'CP1', type: 'candidate-pair', localCandidateId: 'L1', remoteCandidateId: 'R1', ...fields },
    { id: 'L0', type: 'local-candidate', candidateType: 'srflx', protocol: 'udp' },
    { id: 'L1', type: 'local-candidate', candidateType: localType, protocol: 'udp' },
    { id: 'R1', type: 'remote-candidate', candidateType: remoteType, protocol: 'udp' },
  ];
}

const NO_INBOUND = { bitrateBps: null, lossRate: null, jitterMs: null, packetsReceived: null, packetsLost: null };
const NO_OUTBOUND = { bitrateBps: null, lossRate: null, jitterMs: null, packetsSent: null };

describe('computeMetrics: 비트레이트', () => {
  it('두 측정 사이에 늘어난 바이트를 bit/s로 바꾼다', () => {
    const previous = [inboundVideo(10_000, { bytesReceived: 100_000 }), outboundVideo(10_000, { bytesSent: 50_000 })];
    const current = [inboundVideo(11_000, { bytesReceived: 225_000 }), outboundVideo(11_000, { bytesSent: 80_000 })];
    const metrics = computeMetrics(previous, current);
    // (225000 - 100000) × 8 ÷ 1초
    expect(metrics.inbound.video.bitrateBps).toBe(1_000_000);
    // (80000 - 50000) × 8 ÷ 1초
    expect(metrics.outbound.video.bitrateBps).toBe(240_000);
  });

  it('측정 간격은 항목의 timestamp 차이로 잰다', () => {
    const previous = [inboundAudio(10_000, { bytesReceived: 1_000 })];
    const current = [inboundAudio(12_500, { bytesReceived: 11_000 })];
    // 10000바이트 × 8 ÷ 2.5초
    expect(computeMetrics(previous, current).inbound.audio.bitrateBps).toBe(32_000);
  });

  it('바이트가 늘지 않았으면 null이 아니라 0이다', () => {
    const previous = [inboundVideo(10_000, { bytesReceived: 5_000 })];
    const current = [inboundVideo(11_000, { bytesReceived: 5_000 })];
    expect(computeMetrics(previous, current).inbound.video.bitrateBps).toBe(0);
  });

  it('timestamp가 그대로면 계산하지 않는다', () => {
    const previous = [inboundVideo(10_000, { bytesReceived: 5_000 })];
    const current = [inboundVideo(10_000, { bytesReceived: 9_000 })];
    expect(computeMetrics(previous, current).inbound.video.bitrateBps).toBeNull();
  });
});

describe('computeMetrics: 손실률', () => {
  it('수신은 잃은 패킷 ÷ (잃은 패킷 + 받은 패킷)이다', () => {
    const previous = [inboundVideo(10_000, { packetsReceived: 1_000, packetsLost: 10 })];
    const current = [inboundVideo(11_000, { packetsReceived: 1_095, packetsLost: 15 })];
    // 구간에 95개를 받고 5개를 잃었다.
    expect(computeMetrics(previous, current).inbound.video.lossRate).toBe(0.05);
  });

  it('누적 값이 아니라 구간의 값이다', () => {
    const previous = [inboundAudio(10_000, { packetsReceived: 900, packetsLost: 100 })];
    const current = [inboundAudio(11_000, { packetsReceived: 950, packetsLost: 100 })];
    expect(computeMetrics(previous, current).inbound.audio.lossRate).toBe(0);
  });

  it('소수 넷째 자리까지 남긴다', () => {
    const previous = [inboundAudio(10_000, { packetsReceived: 0, packetsLost: 0 })];
    const current = [inboundAudio(11_000, { packetsReceived: 2, packetsLost: 1 })];
    expect(computeMetrics(previous, current).inbound.audio.lossRate).toBe(0.3333);
  });

  it('구간에 패킷이 없었으면 null이다', () => {
    const previous = [inboundAudio(10_000, { packetsReceived: 50, packetsLost: 1 })];
    const current = [inboundAudio(11_000, { packetsReceived: 50, packetsLost: 1 })];
    expect(computeMetrics(previous, current).inbound.audio.lossRate).toBeNull();
  });

  it('늦게 온 패킷으로 packetsLost가 줄면 그 구간은 손실 0으로 본다', () => {
    const previous = [inboundVideo(10_000, { packetsReceived: 100, packetsLost: 4 })];
    const current = [inboundVideo(11_000, { packetsReceived: 200, packetsLost: 2 })];
    const video = computeMetrics(previous, current).inbound.video;
    expect(video.lossRate).toBe(0);
    expect(video.packetsLost).toBe(2);
  });

  it('송신은 상대가 RTCP로 알린 fractionLost와 jitter를 쓴다', () => {
    const current = [
      outboundVideo(11_000, { remoteId: 'RIV3' }),
      { id: 'RIA4', type: 'remote-inbound-rtp', kind: 'audio', ssrc: 4, fractionLost: 0.5, jitter: 0.5 },
      { id: 'RIV3', type: 'remote-inbound-rtp', kind: 'video', ssrc: 3, fractionLost: 0.0234, jitter: 0.0125 },
    ];
    const video = computeMetrics(null, current).outbound.video;
    expect(video.lossRate).toBe(0.0234);
    expect(video.jitterMs).toBe(12.5);
  });

  it('remoteId가 없으면 같은 종류와 SSRC의 보고를 찾는다', () => {
    const current = [
      outboundAudio(11_000),
      { id: 'RIV3', type: 'remote-inbound-rtp', kind: 'video', ssrc: 3, fractionLost: 0.5, jitter: 0.5 },
      { id: 'RIA4', type: 'remote-inbound-rtp', kind: 'audio', ssrc: 4, fractionLost: 0.01, jitter: 0.002 },
    ];
    const audio = computeMetrics(null, current).outbound.audio;
    expect(audio.lossRate).toBe(0.01);
    expect(audio.jitterMs).toBe(2);
  });

  it('상대의 보고가 아직 없으면 송신 손실률과 지터는 null이다', () => {
    const previous = [outboundVideo(10_000, { bytesSent: 1_000 })];
    const current = [outboundVideo(11_000, { bytesSent: 2_000 })];
    const video = computeMetrics(previous, current).outbound.video;
    expect(video.lossRate).toBeNull();
    expect(video.jitterMs).toBeNull();
    expect(video.bitrateBps).toBe(8_000);
  });
});

describe('computeMetrics: 프레임', () => {
  it('초당 프레임은 두 측정 사이에 늘어난 프레임 ÷ 흐른 시간이다', () => {
    const previous = [inboundVideo(10_000, { framesDecoded: 300 }), outboundVideo(10_000, { framesEncoded: 290 })];
    const current = [inboundVideo(11_000, { framesDecoded: 330 }), outboundVideo(11_000, { framesEncoded: 305 })];
    const metrics = computeMetrics(previous, current);
    expect(metrics.inbound.video.framesPerSecond).toBe(30);
    expect(metrics.outbound.video.framesPerSecond).toBe(15);
  });

  it('간격이 1초가 아니어도 초당 값으로 맞춘다', () => {
    const previous = [inboundVideo(10_000, { framesDecoded: 100 })];
    const current = [inboundVideo(11_200, { framesDecoded: 130 })];
    // 30프레임 ÷ 1.2초
    expect(computeMetrics(previous, current).inbound.video.framesPerSecond).toBe(25);
  });

  it('누적 프레임 수는 그대로 싣는다', () => {
    const current = [
      inboundVideo(11_000, { framesDecoded: 330, framesDropped: 7 }),
      outboundVideo(11_000, { framesEncoded: 305, packetsSent: 410 }),
    ];
    const metrics = computeMetrics(null, current);
    expect(metrics.inbound.video.framesDecoded).toBe(330);
    expect(metrics.inbound.video.framesDropped).toBe(7);
    expect(metrics.outbound.video.framesEncoded).toBe(305);
    expect(metrics.outbound.video.packetsSent).toBe(410);
  });
});

describe('computeMetrics: 지터, RTT, candidate pair', () => {
  it('지터는 초를 ms로 바꾼다', () => {
    const current = [inboundAudio(11_000, { jitter: 0.004 }), inboundVideo(11_000, { jitter: 0.0123456 })];
    const metrics = computeMetrics(null, current);
    expect(metrics.inbound.audio.jitterMs).toBe(4);
    expect(metrics.inbound.video.jitterMs).toBe(12.346);
  });

  it('RTT와 종류는 transport가 가리키는 선택된 pair에서 읽는다', () => {
    const metrics = computeMetrics(null, transport('relay', 'host', { currentRoundTripTime: 0.045 }));
    expect(metrics.rttMs).toBe(45);
    expect(metrics.candidatePair).toEqual({ localType: 'relay', remoteType: 'host', protocol: 'udp' });
  });

  it('transport 항목이 없으면 selected 표시가 있는 pair를 쓴다', () => {
    const current = [
      { id: 'CP0', type: 'candidate-pair', localCandidateId: 'L0', remoteCandidateId: 'R0', currentRoundTripTime: 0.5 },
      { id: 'CP1', type: 'candidate-pair', selected: true, localCandidateId: 'L1', remoteCandidateId: 'R1', currentRoundTripTime: 0.02 },
      { id: 'L1', type: 'local-candidate', candidateType: 'host', protocol: 'tcp' },
      { id: 'R1', type: 'remote-candidate', candidateType: 'srflx', protocol: 'tcp' },
    ];
    const metrics = computeMetrics(null, current);
    expect(metrics.rttMs).toBe(20);
    expect(metrics.candidatePair).toEqual({ localType: 'host', remoteType: 'srflx', protocol: 'tcp' });
  });

  it('선택된 pair가 없으면 RTT와 candidatePair는 null이다', () => {
    const current = [
      { id: 'T01', type: 'transport' },
      { id: 'CP0', type: 'candidate-pair', localCandidateId: 'L0', remoteCandidateId: 'R0', currentRoundTripTime: 0.5 },
    ];
    const metrics = computeMetrics(null, current);
    expect(metrics.rttMs).toBeNull();
    expect(metrics.candidatePair).toBeNull();
  });

  it('pair는 골랐지만 아직 RTT를 재지 못했으면 RTT만 null이다', () => {
    const metrics = computeMetrics(null, transport('host', 'host'));
    expect(metrics.rttMs).toBeNull();
    expect(metrics.candidatePair).toEqual({ localType: 'host', remoteType: 'host', protocol: 'udp' });
  });
});

describe('computeMetrics: 이전 값이 없을 때', () => {
  it('비트레이트, 손실률, 초당 프레임은 null이고 한 번에 읽히는 값은 나온다', () => {
    const current = [
      inboundVideo(11_000, { bytesReceived: 9_000, packetsReceived: 90, packetsLost: 3, jitter: 0.002, framesDecoded: 12, framesDropped: 1 }),
      inboundAudio(11_000, { bytesReceived: 800, packetsReceived: 40, jitter: 0.001 }),
      outboundVideo(11_000, { bytesSent: 7_000, packetsSent: 70, framesEncoded: 11 }),
      outboundAudio(11_000, { bytesSent: 900, packetsSent: 45 }),
    ];
    expect(computeMetrics(null, current)).toEqual({
      rttMs: null,
      candidatePair: null,
      inbound: {
        audio: { bitrateBps: null, lossRate: null, jitterMs: 1, packetsReceived: 40, packetsLost: 0 },
        video: {
          bitrateBps: null,
          lossRate: null,
          jitterMs: 2,
          packetsReceived: 90,
          packetsLost: 3,
          framesDecoded: 12,
          framesPerSecond: null,
          framesDropped: 1,
        },
      },
      outbound: {
        audio: { bitrateBps: null, lossRate: null, jitterMs: null, packetsSent: 45 },
        video: { bitrateBps: null, lossRate: null, jitterMs: null, packetsSent: 70, framesEncoded: 11, framesPerSecond: null },
      },
    });
  });

  it('이전 측정에 그 스트림이 없었으면 그 스트림만 null이다', () => {
    const previous = [inboundAudio(10_000, { bytesReceived: 1_000 })];
    const current = [inboundAudio(11_000, { bytesReceived: 2_000 }), inboundVideo(11_000, { bytesReceived: 50_000, framesDecoded: 3 })];
    const metrics = computeMetrics(previous, current);
    expect(metrics.inbound.audio.bitrateBps).toBe(8_000);
    expect(metrics.inbound.video.bitrateBps).toBeNull();
    expect(metrics.inbound.video.framesPerSecond).toBeNull();
    expect(metrics.inbound.video.framesDecoded).toBe(3);
  });
});

describe('computeMetrics: 스트림이 없을 때', () => {
  it('항목이 하나도 없으면 전부 null이다', () => {
    expect(computeMetrics(null, [])).toEqual({
      rttMs: null,
      candidatePair: null,
      inbound: {
        audio: NO_INBOUND,
        video: { ...NO_INBOUND, framesDecoded: null, framesPerSecond: null, framesDropped: null },
      },
      outbound: {
        audio: NO_OUTBOUND,
        video: { ...NO_OUTBOUND, framesEncoded: null, framesPerSecond: null },
      },
    });
  });

  it('마이크가 없는 쪽의 송신 오디오는 null이고 0으로 채우지 않는다', () => {
    const previous = [inboundAudio(10_000), inboundVideo(10_000), outboundVideo(10_000)];
    const current = [
      inboundAudio(11_000, { bytesReceived: 1_000, packetsReceived: 50 }),
      inboundVideo(11_000, { bytesReceived: 9_000, packetsReceived: 20 }),
      outboundVideo(11_000, { bytesSent: 8_000, packetsSent: 20 }),
      // 다른 종류의 보고가 있어도 없는 스트림에 붙이지 않는다.
      { id: 'RIV3', type: 'remote-inbound-rtp', kind: 'video', ssrc: 3, fractionLost: 0, jitter: 0.001 },
    ];
    const metrics = computeMetrics(previous, current);
    expect(metrics.outbound.audio).toEqual(NO_OUTBOUND);
    expect(metrics.outbound.video.bitrateBps).toBe(64_000);
    expect(metrics.inbound.audio.bitrateBps).toBe(8_000);
  });

  it('상대에게 마이크가 없으면 수신 오디오는 null이다', () => {
    const previous = [inboundVideo(10_000), outboundAudio(10_000), outboundVideo(10_000)];
    const current = [inboundVideo(11_000, { bytesReceived: 9_000 }), outboundAudio(11_000), outboundVideo(11_000)];
    const metrics = computeMetrics(previous, current);
    expect(metrics.inbound.audio).toEqual(NO_INBOUND);
    expect(metrics.inbound.video.bitrateBps).toBe(72_000);
  });

  it('숫자가 아닌 필드는 없는 것으로 본다', () => {
    const previous = [inboundVideo(10_000, { bytesReceived: 'x' })];
    const current = [inboundVideo(11_000, { bytesReceived: 9_000, jitter: Number.NaN, framesDecoded: undefined })];
    const video = computeMetrics(previous, current).inbound.video;
    expect(video.bitrateBps).toBeNull();
    expect(video.jitterMs).toBeNull();
    expect(video.framesDecoded).toBeNull();
  });
});

describe('computeMetrics: 카운터가 줄었을 때', () => {
  it('바이트가 줄면 비트레이트는 null이다', () => {
    const previous = [inboundVideo(10_000, { bytesReceived: 900_000 }), outboundVideo(10_000, { bytesSent: 800_000 })];
    const current = [inboundVideo(11_000, { bytesReceived: 4_000 }), outboundVideo(11_000, { bytesSent: 3_000 })];
    const metrics = computeMetrics(previous, current);
    expect(metrics.inbound.video.bitrateBps).toBeNull();
    expect(metrics.outbound.video.bitrateBps).toBeNull();
  });

  it('받은 패킷이 줄면 손실률은 null이다', () => {
    const previous = [inboundAudio(10_000, { packetsReceived: 5_000, packetsLost: 50 })];
    const current = [inboundAudio(11_000, { packetsReceived: 40, packetsLost: 0 })];
    expect(computeMetrics(previous, current).inbound.audio.lossRate).toBeNull();
  });

  it('프레임이 줄면 초당 프레임은 null이다', () => {
    const previous = [inboundVideo(10_000, { framesDecoded: 3_000 }), outboundVideo(10_000, { framesEncoded: 3_000 })];
    const current = [inboundVideo(11_000, { framesDecoded: 20 }), outboundVideo(11_000, { framesEncoded: 20 })];
    const metrics = computeMetrics(previous, current);
    expect(metrics.inbound.video.framesPerSecond).toBeNull();
    expect(metrics.outbound.video.framesPerSecond).toBeNull();
    // 누적 값은 지금 읽은 그대로다.
    expect(metrics.inbound.video.framesDecoded).toBe(20);
  });

  it('줄어든 카운터만 null이고 나머지는 계산한다', () => {
    const previous = [inboundVideo(10_000, { bytesReceived: 900_000, packetsReceived: 100, framesDecoded: 50 })];
    const current = [inboundVideo(11_000, { bytesReceived: 4_000, packetsReceived: 150, framesDecoded: 80 })];
    const video = computeMetrics(previous, current).inbound.video;
    expect(video.bitrateBps).toBeNull();
    expect(video.lossRate).toBe(0);
    expect(video.framesPerSecond).toBe(30);
  });

  it('연결이 바뀌어 스트림의 id가 달라지면 앞 연결의 값과 빼지 않는다', () => {
    const previous = [inboundVideo(10_000, { bytesReceived: 1_000, framesDecoded: 10 })];
    // 새 연결의 카운터가 우연히 더 커도 서로 다른 스트림이다.
    const current = [inboundVideo(11_000, { id: 'IT01V9', ssrc: 9, bytesReceived: 5_000, framesDecoded: 40 })];
    const video = computeMetrics(previous, current).inbound.video;
    expect(video.bitrateBps).toBeNull();
    expect(video.framesPerSecond).toBeNull();
    expect(video.framesDecoded).toBe(40);
  });
});

describe('reportFileName', () => {
  it('방, 역할, 시작 시각으로 이름을 만든다', () => {
    expect(reportFileName({ roomId: 'demo', role: 'agent', startedAt: '2026-12-04T06:18:42.123Z' })).toBe(
      'consult-stats-demo-agent-20261204T061842Z.json',
    );
    expect(reportFileName({ roomId: 'A_b-9', role: 'customer', startedAt: '2026-01-02T03:04:05.000Z' })).toBe(
      'consult-stats-A_b-9-customer-20260102T030405Z.json',
    );
  });
});
