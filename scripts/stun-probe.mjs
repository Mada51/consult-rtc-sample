#!/usr/bin/env node
// coturn에 STUN Binding 요청을 차례로 보내 응답률과 왕복 시간을 잰다. 의존성 없이 Node 22로 돈다.
//
//   node scripts/stun-probe.mjs [횟수] [호스트] [포트] [제한ms]
//
// 인자(모두 선택, 앞에서부터 순서대로):
//   횟수    보낼 요청 수. 기본 200.
//   호스트  coturn의 IPv4 주소나 이름. 기본 127.0.0.1.
//   포트    coturn의 UDP 포트. 기본 3478.
//   제한ms  요청 하나의 응답을 기다리는 시간(ms). 기본 1000. 이 시간을 넘긴 요청은 무응답으로 센다.
//
// 쓰는 곳: scripts/netem.sh로 건 손실과 지연이 실제로 들어갔는지를, 통화 지표와 별개의 방법으로 확인한다.
// 걸기 전, 건 뒤, 지운 뒤에 한 번씩 돌려 나란히 본다.
//
// 출력은 두 줄이다.
//   대상 127.0.0.1:3478  요청 200  응답 179  무응답 21  응답률 89.5%
//   왕복(ms)  최소 100.73  중앙 101.68  평균 101.93  p95 104.45  최대 106.26
// - 응답률: 제한 시간 안에 응답이 온 요청의 비율. 요청이나 응답 중 하나라도 잃으면 무응답이다.
//   netem은 coturn의 송신에만 걸리므로 손실 10%면 약 90%가 나온다.
// - 왕복: 요청을 보낸 때부터 그 요청의 응답을 받을 때까지의 시간. 응답이 온 요청만으로 계산한다.
//   지연 100ms를 걸면 응답 쪽에만 걸리므로 약 100ms 늘어난다.
// 요청은 하나씩 보낸다. 응답을 받거나 제한 시간이 지나면 10ms 쉬고 다음 요청을 보낸다.
// 응답이 하나도 없어도 종료 코드는 0이다. 판정은 출력을 보고 한다.
import dgram from 'node:dgram';
import crypto from 'node:crypto';

const count = Number(process.argv[2] ?? 200);
const host = process.argv[3] ?? '127.0.0.1';
const port = Number(process.argv[4] ?? 3478);
const timeoutMs = Number(process.argv[5] ?? 1000);

if (!Number.isInteger(count) || count < 1 || !Number.isInteger(port) || !(timeoutMs > 0)) {
  console.error('사용법: node scripts/stun-probe.mjs [횟수=200] [호스트=127.0.0.1] [포트=3478] [제한ms=1000]');
  process.exit(2);
}

const BINDING_REQUEST = [0x00, 0x01];
const BINDING_SUCCESS = 0x0101;
const MAGIC_COOKIE = [0x21, 0x12, 0xa4, 0x42];

const sock = dgram.createSocket('udp4');
const pending = new Map();

sock.on('message', (msg) => {
  if (msg.length < 20 || msg.readUInt16BE(0) !== BINDING_SUCCESS) return;
  const id = msg.subarray(8, 20).toString('hex');
  const p = pending.get(id);
  if (!p) return; // 제한 시간 뒤에 온 응답은 세지 않는다
  pending.delete(id);
  clearTimeout(p.timer);
  p.resolve(Number(process.hrtime.bigint() - p.sentAt) / 1e6);
});

/** 요청 하나를 보내고 왕복 시간(ms)을 돌려준다. 제한 시간 안에 응답이 없으면 null이다. */
function probeOnce() {
  return new Promise((resolve) => {
    const transactionId = crypto.randomBytes(12);
    const request = Buffer.concat([Buffer.from([...BINDING_REQUEST, 0x00, 0x00, ...MAGIC_COOKIE]), transactionId]);
    const id = transactionId.toString('hex');
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(null);
    }, timeoutMs);
    pending.set(id, { resolve, timer, sentAt: process.hrtime.bigint() });
    sock.send(request, port, host, (err) => {
      if (!err) return;
      clearTimeout(timer);
      pending.delete(id);
      resolve(null);
    });
  });
}

const rtts = [];
let lost = 0;
for (let i = 0; i < count; i++) {
  const rtt = await probeOnce();
  if (rtt === null) lost++;
  else rtts.push(rtt);
  await new Promise((resolve) => setTimeout(resolve, 10));
}
sock.close();

rtts.sort((a, b) => a - b);
const quantile = (p) => (rtts.length ? rtts[Math.min(rtts.length - 1, Math.floor(p * rtts.length))] : null);
const average = rtts.length ? rtts.reduce((a, b) => a + b, 0) / rtts.length : null;
const fmt = (v) => (v === null ? 'n/a' : v.toFixed(2));

console.log(
  `대상 ${host}:${port}  요청 ${count}  응답 ${rtts.length}  무응답 ${lost}  응답률 ${((rtts.length / count) * 100).toFixed(1)}%`,
);
console.log(
  `왕복(ms)  최소 ${fmt(rtts[0] ?? null)}  중앙 ${fmt(quantile(0.5))}  평균 ${fmt(average)}  p95 ${fmt(quantile(0.95))}  최대 ${fmt(rtts.at(-1) ?? null)}`,
);
