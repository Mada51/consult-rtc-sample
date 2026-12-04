import { describe, expect, it } from 'vitest';
import {
  buildIceConfig,
  hostnameFromHostHeader,
  issueTurnCredential,
  type TurnSettings,
} from './turn.js';

const SECRET = 'unit-test-secret';
/** 2023-11-14T22:13:20Z. Unix 초로 1700000000이다. */
const NOW_MS = 1_700_000_000_000;

const base: TurnSettings = { host: undefined, port: 3478, secret: SECRET, credentialTtl: 3600 };

/*
 * 기대값은 이 코드가 아니라 openssl로 따로 계산했다.
 *   printf '%s' '1700003600:consult' | openssl dgst -sha1 -hmac 'unit-test-secret' -binary | base64
 */
const USERNAME_3600 = '1700003600:consult';
const CREDENTIAL_3600 = 'VrYlpoy9f6z8ZABtXUnbYRwPn5A=';
const USERNAME_60 = '1700000060:consult';
const CREDENTIAL_60 = 'fe9pWsTjPLKTi15OSXvRuF28bA0=';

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

describe('issueTurnCredential', () => {
  it('고정한 비밀키, 시각, TTL에서 미리 계산한 username과 credential을 낸다', () => {
    expect(issueTurnCredential(SECRET, 3600, NOW_MS)).toEqual({
      username: USERNAME_3600,
      credential: CREDENTIAL_3600,
    });
    expect(issueTurnCredential(SECRET, 60, NOW_MS)).toEqual({
      username: USERNAME_60,
      credential: CREDENTIAL_60,
    });
  });

  it('만료 시각은 요청 시각에 TTL을 더한 값이다', () => {
    for (const ttl of [1, 60, 3600, 86_400]) {
      const { username } = issueTurnCredential(SECRET, ttl, NOW_MS);
      expect(username).toBe(`${1_700_000_000 + ttl}:consult`);
    }
  });

  it('1초에 못 미치는 시각은 버린다', () => {
    expect(issueTurnCredential(SECRET, 3600, NOW_MS + 999)).toEqual({
      username: USERNAME_3600,
      credential: CREDENTIAL_3600,
    });
    expect(issueTurnCredential(SECRET, 3600, NOW_MS + 1000).username).toBe('1700003601:consult');
  });

  it('비밀키가 다르면 credential이 다르다', () => {
    const other = issueTurnCredential('another-secret', 3600, NOW_MS);
    expect(other.username).toBe(USERNAME_3600);
    expect(other.credential).not.toBe(CREDENTIAL_3600);
  });

  it('비밀키의 앞뒤 공백도 서명에 들어간다', () => {
    // printf '%s' '1700003600:consult' | openssl dgst -sha1 -hmac ' pad ' -binary | base64
    expect(issueTurnCredential(' pad ', 3600, NOW_MS).credential).toBe('BXj4Y5GniTxPoLLAnk0UlfAWO5Y=');
  });
});

describe('buildIceConfig', () => {
  it('TURN_HOST가 없으면 요청의 Host에서 호스트명을 딴다', () => {
    expect(buildIceConfig(base, 'localhost:8080', NOW_MS)).toEqual({
      iceServers: [
        { urls: ['stun:localhost:3478'] },
        {
          urls: ['turn:localhost:3478?transport=udp', 'turn:localhost:3478?transport=tcp'],
          username: USERNAME_3600,
          credential: CREDENTIAL_3600,
        },
      ],
    });
  });

  it('자격증명은 설정의 TTL과 받은 시각으로 만든다', () => {
    const config = buildIceConfig({ ...base, credentialTtl: 60 }, 'localhost:8080', NOW_MS);
    expect(config.iceServers[1]).toMatchObject({ username: USERNAME_60, credential: CREDENTIAL_60 });

    const later = buildIceConfig(base, 'localhost:8080', NOW_MS + 10_000);
    expect(later.iceServers[1]?.username).toBe('1700003610:consult');
  });

  it('TURN_HOST가 있으면 Host 헤더보다 우선한다', () => {
    const config = buildIceConfig(
      { ...base, host: 'turn.example.com', port: 3479 },
      'localhost:8080',
      NOW_MS,
    );
    expect(config.iceServers[0]).toEqual({ urls: ['stun:turn.example.com:3479'] });
    expect(config.iceServers[1]?.urls).toEqual([
      'turn:turn.example.com:3479?transport=udp',
      'turn:turn.example.com:3479?transport=tcp',
    ]);
  });

  it('비밀키가 없으면 STUN만 준다', () => {
    expect(buildIceConfig({ ...base, secret: undefined }, 'localhost:8080', NOW_MS)).toEqual({
      iceServers: [{ urls: ['stun:localhost:3478'] }],
    });
  });

  it('비밀키는 응답에 싣지 않는다', () => {
    expect(JSON.stringify(buildIceConfig(base, 'localhost:8080', NOW_MS))).not.toContain(SECRET);
  });

  it('호스트를 알 수 없으면 빈 목록을 준다', () => {
    expect(buildIceConfig(base, undefined, NOW_MS)).toEqual({ iceServers: [] });
    expect(buildIceConfig(base, 'bad host', NOW_MS)).toEqual({ iceServers: [] });
  });

  it('IPv6 호스트는 대괄호째로 URL에 넣는다', () => {
    expect(buildIceConfig(base, '[::1]:8080', NOW_MS).iceServers[0]).toEqual({
      urls: ['stun:[::1]:3478'],
    });
  });
});
