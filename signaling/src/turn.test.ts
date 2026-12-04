import { describe, expect, it } from 'vitest';
import { buildIceConfig, hostnameFromHostHeader, type TurnSettings } from './turn.js';

const base: TurnSettings = { host: undefined, port: 3478, username: 'user', password: 'pass' };

describe('hostnameFromHostHeader', () => {
  it('포트를 떼고 호스트명만 돌려준다', () => {
    expect(hostnameFromHostHeader('localhost:8080')).toBe('localhost');
    expect(hostnameFromHostHeader('localhost')).toBe('localhost');
    expect(hostnameFromHostHeader('192.168.0.10:8080')).toBe('192.168.0.10');
    expect(hostnameFromHostHeader('consult.example.com')).toBe('consult.example.com');
  });

  it('IPv6 리터럴은 대괄호를 유지한다', () => {
    expect(hostnameFromHostHeader('[::1]:8080')).toBe('[::1]');
    expect(hostnameFromHostHeader('[::1]')).toBe('[::1]');
  });

  it('없거나 호스트명으로 볼 수 없으면 undefined', () => {
    expect(hostnameFromHostHeader(undefined)).toBeUndefined();
    expect(hostnameFromHostHeader('')).toBeUndefined();
    expect(hostnameFromHostHeader('a b')).toBeUndefined();
    expect(hostnameFromHostHeader('evil.com/path')).toBeUndefined();
    expect(hostnameFromHostHeader('evil.com?x=1')).toBeUndefined();
    expect(hostnameFromHostHeader('user@evil.com')).toBeUndefined();
    expect(hostnameFromHostHeader('host:port')).toBeUndefined();
    expect(hostnameFromHostHeader('[::1')).toBeUndefined();
    expect(hostnameFromHostHeader('[::1]x')).toBeUndefined();
  });
});

describe('buildIceConfig', () => {
  it('TURN_HOST가 없으면 요청의 Host에서 호스트명을 딴다', () => {
    expect(buildIceConfig(base, 'localhost:8080')).toEqual({
      iceServers: [
        { urls: ['stun:localhost:3478'] },
        {
          urls: ['turn:localhost:3478?transport=udp', 'turn:localhost:3478?transport=tcp'],
          username: 'user',
          credential: 'pass',
        },
      ],
    });
  });

  it('TURN_HOST가 있으면 Host 헤더보다 우선한다', () => {
    const config = buildIceConfig({ ...base, host: 'turn.example.com', port: 3479 }, 'localhost:8080');
    expect(config.iceServers[0]).toEqual({ urls: ['stun:turn.example.com:3479'] });
    expect(config.iceServers[1]?.urls).toEqual([
      'turn:turn.example.com:3479?transport=udp',
      'turn:turn.example.com:3479?transport=tcp',
    ]);
  });

  it('계정이 없으면 STUN만 준다', () => {
    expect(buildIceConfig({ ...base, username: undefined }, 'localhost:8080')).toEqual({
      iceServers: [{ urls: ['stun:localhost:3478'] }],
    });
    expect(buildIceConfig({ ...base, password: undefined }, 'localhost:8080')).toEqual({
      iceServers: [{ urls: ['stun:localhost:3478'] }],
    });
  });

  it('호스트를 알 수 없으면 빈 목록을 준다', () => {
    expect(buildIceConfig(base, undefined)).toEqual({ iceServers: [] });
    expect(buildIceConfig(base, 'bad host')).toEqual({ iceServers: [] });
  });

  it('IPv6 호스트는 대괄호째로 URL에 넣는다', () => {
    expect(buildIceConfig(base, '[::1]:8080').iceServers[0]).toEqual({ urls: ['stun:[::1]:3478'] });
  });
});
