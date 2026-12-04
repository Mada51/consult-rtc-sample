import type { Role } from './protocol';
import { computeMetrics, type QualityReport, type QualitySample, type ReportMeta, type StatsEntry } from './stats';

/** getStats를 읽는 주기. */
export const STATS_INTERVAL_MS = 1000;

export interface CollectorStart {
  roomId: string;
  role: Role;
  relay: boolean;
}

/**
 * 통화 한 번의 품질 지표를 주기적으로 모은다. 계산은 stats.ts가 한다.
 *
 * 통화 중에 RTCPeerConnection이 바뀐다(상대가 나가면 새로 만들고, 실패나 퇴장 때 닫는다).
 * `setPeerConnection`으로 받은 연결을 따라가고, null이면 멈춘다.
 * 모은 값은 다음 `start`까지 남아서 퇴장한 뒤에도 내려받을 수 있다.
 */
export class StatsCollector {
  private meta: ReportMeta | undefined;
  private startedAtMs = 0;
  private samples: QualitySample[] = [];
  private pc: RTCPeerConnection | null = null;
  /** 지금 연결의 바로 앞 측정. 연결이 바뀌면 비운다. */
  private previous: StatsEntry[] | null = null;
  /** 지금까지 만들어진 연결의 수. */
  private connection = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private reading = false;

  /** @param onChange 측정값의 수가 바뀔 때마다 불린다. */
  constructor(private readonly onChange: (sampleCount: number) => void) {}

  /** 새 통화를 시작한다. 앞선 통화에서 모은 값은 여기서 지운다. */
  start(options: CollectorStart): void {
    this.setPeerConnection(null);
    this.startedAtMs = Date.now();
    this.meta = {
      roomId: options.roomId,
      role: options.role,
      relay: options.relay,
      startedAt: new Date(this.startedAtMs).toISOString(),
      intervalMs: STATS_INTERVAL_MS,
    };
    this.samples = [];
    this.connection = 0;
    this.onChange(0);
  }

  /** 수집할 연결을 바꾼다. null이면 멈춘다. 이미 모은 값은 그대로 둔다. */
  setPeerConnection(pc: RTCPeerConnection | null): void {
    if (pc === this.pc) return;
    this.pc = pc;
    // 앞 연결의 카운터와 새 연결의 카운터를 빼지 않게 한다.
    this.previous = null;
    clearInterval(this.timer);
    this.timer = undefined;
    if (pc === null) return;
    this.connection += 1;
    this.timer = setInterval(() => void this.collect(), STATS_INTERVAL_MS);
  }

  /** 내려받을 내용. 측정값이 없으면 null. */
  report(): QualityReport | null {
    if (this.meta === undefined || this.samples.length === 0) return null;
    return { ...this.meta, samples: [...this.samples] };
  }

  private async collect(): Promise<void> {
    const pc = this.pc;
    // 앞선 읽기가 아직 끝나지 않았으면 이번 주기는 건너뛴다.
    if (pc === null || this.reading) return;
    // 협상 전에는 스트림도 경로도 없다. 혼자 기다리는 동안 빈 측정값을 쌓지 않는다.
    if (pc.connectionState === 'new' || pc.connectionState === 'closed') return;

    this.reading = true;
    try {
      const stats = await pc.getStats();
      // 읽는 사이에 연결이 바뀌었으면 버린다.
      if (this.pc !== pc) return;
      const entries: StatsEntry[] = [];
      stats.forEach((entry: StatsEntry) => entries.push(entry));

      const now = Date.now();
      this.samples.push({
        time: new Date(now).toISOString(),
        elapsedMs: now - this.startedAtMs,
        connection: this.connection,
        connectionState: pc.connectionState,
        ...computeMetrics(this.previous, entries),
      });
      this.previous = entries;
      this.onChange(this.samples.length);
    } catch (error) {
      // 한 번 못 읽어도 통화와 다음 측정에는 영향이 없다.
      console.warn('getStats를 읽지 못했다', error);
    } finally {
      this.reading = false;
    }
  }
}
