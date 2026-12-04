import { describe, expect, it } from 'vitest';
import { DEFAULT_PORT, DEFAULT_TURN_PORT, loadEnv, parsePort } from './env.js';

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

describe('loadEnv', () => {
  it('아무것도 없으면 기본 포트, 정적 서빙 없음, TURN 계정 없음', () => {
    expect(loadEnv({})).toEqual({
      port: DEFAULT_PORT,
      webRoot: undefined,
      turn: { host: undefined, port: DEFAULT_TURN_PORT, username: undefined, password: undefined },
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
      TURN_USERNAME: 'user',
      TURN_PASSWORD: 'pass',
    });
    expect(env.turn).toEqual({
      host: 'turn.example.com',
      port: 3479,
      username: 'user',
      password: 'pass',
    });
  });

  it('TURN_PORT가 잘못되면 변수 이름을 넣어 알린다', () => {
    expect(() => loadEnv({ TURN_PORT: 'x' })).toThrow(/TURN_PORT/);
  });
});
