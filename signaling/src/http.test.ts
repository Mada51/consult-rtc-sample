import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler } from './http.js';
import type { TurnSettings } from './turn.js';

const turn: TurnSettings = { host: undefined, port: 3478, username: 'user', password: 'pass' };

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('HTTP 핸들러 (정적 서빙 포함)', () => {
  let tmp: string;
  let webRoot: string;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'consult-http-'));
    webRoot = path.join(tmp, 'web');
    await mkdir(path.join(webRoot, 'assets'), { recursive: true });
    await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>consult</title>');
    await writeFile(path.join(webRoot, 'assets', 'app-abc123.js'), 'console.log(1);');
    await writeFile(path.join(tmp, 'secret.txt'), 'secret');

    server = createServer(createRequestHandler({ turn, webRoot }));
    base = await listen(server);
  });

  afterAll(async () => {
    await close(server);
    await rm(tmp, { recursive: true, force: true });
  });

  it('GET /healthz는 200과 status ok', async () => {
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('GET /config는 요청 Host 기준의 ICE 서버 목록', async () => {
    const res = await fetch(`${base}/config`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      iceServers: [
        { urls: ['stun:127.0.0.1:3478'] },
        {
          urls: ['turn:127.0.0.1:3478?transport=udp', 'turn:127.0.0.1:3478?transport=tcp'],
          username: 'user',
          credential: 'pass',
        },
      ],
    });
  });

  it('GET /는 index.html', async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toContain('<title>consult</title>');
  });

  it('쿼리가 붙어도 index.html', async () => {
    const res = await fetch(`${base}/?room=demo&role=agent`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>consult</title>');
  });

  it('assets는 타입과 장기 캐시 헤더가 붙는다', async () => {
    const res = await fetch(`${base}/assets/app-abc123.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect(await res.text()).toBe('console.log(1);');
  });

  it('없는 파일과 디렉터리는 404', async () => {
    expect((await fetch(`${base}/nope.js`)).status).toBe(404);
    expect((await fetch(`${base}/assets`)).status).toBe(404);
  });

  it('root 밖 파일은 내주지 않는다', async () => {
    // %2f는 URL 정규화로 사라지지 않아 디코딩 뒤에야 ../가 된다.
    const res = await fetch(`${base}/..%2fsecret.txt`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('secret');
  });

  it('HEAD는 본문 없이 헤더만 준다', async () => {
    const res = await fetch(`${base}/`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await res.text()).toBe('');
  });

  it('GET, HEAD가 아니면 405', async () => {
    const res = await fetch(`${base}/healthz`, { method: 'POST' });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
  });
});

describe('HTTP 핸들러 (정적 서빙 없음)', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createServer(createRequestHandler({ turn, webRoot: undefined }));
    base = await listen(server);
  });

  afterAll(async () => {
    await close(server);
  });

  it('/healthz와 /config는 응답한다', async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/config`)).status).toBe(200);
  });

  it('그 밖의 경로는 404', async () => {
    expect((await fetch(`${base}/`)).status).toBe(404);
  });
});
