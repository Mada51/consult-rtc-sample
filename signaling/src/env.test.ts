import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PORT,
  DEFAULT_TURN_CREDENTIAL_TTL,
  DEFAULT_TURN_PORT,
  loadEnv,
  parseCredentialTtl,
  parsePort,
} from './env.js';

describe('parsePort', () => {
  it('값이 없으면 기본값을 쓴다', () => {
    expect(parsePort(undefined, 8080)).toBe(8080);
    expect(parsePort('', 8080)).toBe(8080);
    expect(parsePort('   ', 8080)).toBe(8080);
  });

  it('숫자 문자열을 포트로 바꾼다', () => {
    expect(parsePort('3000', 8080)).toBe(3000);
    expect(parsePort(' 3000 ', 8080)).toBe(3000);
    expect(parsePort('0', 8080)).toBe(0);
    expect(parsePort('65535', 8080)).toBe(65535);
  });

  it('숫자가 아니면 예외를 던진다', () => {
    expect(() => parsePort('abc', 8080)).toThrow(/숫자가 아니다/);
    expect(() => parsePort('80a', 8080)).toThrow(/숫자가 아니다/);
    expect(() => parsePort('-1', 8080)).toThrow(/숫자가 아니다/);
    expect(() => parsePort('80.5', 8080)).toThrow(/숫자가 아니다/);
  });

  it('범위를 벗어나면 예외를 던진다', () => {
    expect(() => parsePort('65536', 8080)).toThrow(/범위/);
  });
});

describe('parseCredentialTtl', () => {
  it('값이 없으면 기본값 3600초를 쓴다', () => {
    expect(DEFAULT_TURN_CREDENTIAL_TTL).toBe(3600);
    expect(parseCredentialTtl(undefined)).toBe(3600);
    expect(parseCredentialTtl('')).toBe(3600);
    expect(parseCredentialTtl('   ')).toBe(3600);
  });

  it('숫자 문자열을 초로 바꾼다', () => {
    expect(parseCredentialTtl('60')).toBe(60);
    expect(parseCredentialTtl(' 600 ')).toBe(600);
    expect(parseCredentialTtl('1')).toBe(1);
    expect(parseCredentialTtl('86400')).toBe(86_400);
  });

  it('숫자가 아니면 예외를 던진다', () => {
    expect(() => parseCredentialTtl('abc')).toThrow(/TURN_CREDENTIAL_TTL이 숫자가 아니다/);
    expect(() => parseCredentialTtl('1h')).toThrow(/숫자가 아니다/);
    expect(() => parseCredentialTtl('-60')).toThrow(/숫자가 아니다/);
    expect(() => parseCredentialTtl('60.5')).toThrow(/숫자가 아니다/);
    expect(() => parseCredentialTtl('1e3')).toThrow(/숫자가 아니다/);
  });

  it('0이거나 하루를 넘으면 예외를 던진다', () => {
    expect(() => parseCredentialTtl('0')).toThrow(/범위/);
    expect(() => parseCredentialTtl('86401')).toThrow(/범위/);
    expect(() => parseCredentialTtl('99999999999999999999')).toThrow(/범위/);
  });
});

describe('loadEnv', () => {
  it('아무것도 없으면 기본 포트, 정적 서빙 없음, TURN 비밀키 없음', () => {
    expect(loadEnv({})).toEqual({
      port: DEFAULT_PORT,
      webRoot: undefined,
      turn: {
        host: undefined,
        port: DEFAULT_TURN_PORT,
        secret: undefined,
        credentialTtl: DEFAULT_TURN_CREDENTIAL_TTL,
      },
    });
  });

  it('PORT와 WEB_ROOT를 읽는다', () => {
    const env = loadEnv({ PORT: '9000', WEB_ROOT: '/app/web/dist' });
    expect(env.port).toBe(9000);
    expect(env.webRoot).toBe('/app/web/dist');
  });

  it('빈 WEB_ROOT는 없는 것으로 본다', () => {
    expect(loadEnv({ WEB_ROOT: '  ' }).webRoot).toBeUndefined();
  });

  it('TURN 설정을 읽는다', () => {
    const env = loadEnv({
      TURN_HOST: 'turn.example.com',
      TURN_PORT: '3479',
      TURN_SECRET: 'unit-test-secret',
      TURN_CREDENTIAL_TTL: '600',
    });
    expect(env.turn).toEqual({
      host: 'turn.example.com',
      port: 3479,
      secret: 'unit-test-secret',
      credentialTtl: 600,
    });
  });

  it('빈 TURN_SECRET은 없는 것으로 본다', () => {
    expect(loadEnv({ TURN_SECRET: '' }).turn.secret).toBeUndefined();
  });

  it('TURN_SECRET은 다듬지 않는다. coturn이 받는 값과 같아야 서명이 맞는다', () => {
    expect(loadEnv({ TURN_SECRET: ' pad ' }).turn.secret).toBe(' pad ');
  });

  it('없앤 TURN_USERNAME, TURN_PASSWORD는 읽지 않는다', () => {
    const env = loadEnv({ TURN_USERNAME: 'user', TURN_PASSWORD: 'pass' });
    expect(env.turn.secret).toBeUndefined();
    expect(env.turn).not.toHaveProperty('username');
    expect(env.turn).not.toHaveProperty('password');
  });

  it('TURN_CREDENTIAL_TTL이 숫자가 아니면 시작할 때 오류다', () => {
    expect(() => loadEnv({ TURN_CREDENTIAL_TTL: 'abc' })).toThrow(/TURN_CREDENTIAL_TTL/);
    // 비밀키가 없어 TURN을 쓰지 않더라도 잘못된 값은 넘기지 않는다.
    expect(() => loadEnv({ TURN_SECRET: '', TURN_CREDENTIAL_TTL: '0' })).toThrow(/TURN_CREDENTIAL_TTL/);
  });

  it('TURN_PORT가 잘못되면 변수 이름을 넣어 알린다', () => {
    expect(() => loadEnv({ TURN_PORT: 'x' })).toThrow(/TURN_PORT/);
  });
});
