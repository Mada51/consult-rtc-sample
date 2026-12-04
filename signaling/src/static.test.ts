import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentTypeFor, resolveStaticPath } from './static.js';

const root = path.resolve('/srv/web');

describe('resolveStaticPath', () => {
  it('/는 index.html로 간다', () => {
    expect(resolveStaticPath(root, '/')).toBe(path.join(root, 'index.html'));
  });

  it('하위 경로를 root 아래로 잇는다', () => {
    expect(resolveStaticPath(root, '/assets/app.js')).toBe(path.join(root, 'assets', 'app.js'));
    expect(resolveStaticPath(root, '/assets/')).toBe(path.join(root, 'assets', 'index.html'));
  });

  it('퍼센트 인코딩을 푼다', () => {
    expect(resolveStaticPath(root, '/a%20b.txt')).toBe(path.join(root, 'a b.txt'));
  });

  it('root 안에서 끝나는 ..은 허용한다', () => {
    expect(resolveStaticPath(root, '/assets/../index.html')).toBe(path.join(root, 'index.html'));
  });

  it('root 밖으로 나가는 경로는 거절한다', () => {
    expect(resolveStaticPath(root, '/../etc/passwd')).toBeUndefined();
    expect(resolveStaticPath(root, '/assets/../../etc/passwd')).toBeUndefined();
    expect(resolveStaticPath(root, '/%2e%2e/%2e%2e/etc/passwd')).toBeUndefined();
    expect(resolveStaticPath(root, '/..%2f..%2fetc/passwd')).toBeUndefined();
  });

  it('이름이 root로 시작하는 형제 디렉터리로 새지 않는다', () => {
    expect(resolveStaticPath(root, '/../web-secret/key')).toBeUndefined();
  });

  it('해석할 수 없는 경로는 거절한다', () => {
    expect(resolveStaticPath(root, '/%E0%A4%A')).toBeUndefined();
    expect(resolveStaticPath(root, '/a%00b')).toBeUndefined();
    expect(resolveStaticPath(root, '/a\\..\\b')).toBeUndefined();
    expect(resolveStaticPath(root, 'relative')).toBeUndefined();
  });
});

describe('contentTypeFor', () => {
  it('확장자로 타입을 고른다', () => {
    expect(contentTypeFor('/x/index.html')).toBe('text/html; charset=utf-8');
    expect(contentTypeFor('/x/app.JS')).toBe('text/javascript; charset=utf-8');
    expect(contentTypeFor('/x/style.css')).toBe('text/css; charset=utf-8');
  });

  it('모르는 확장자는 바이너리로 본다', () => {
    expect(contentTypeFor('/x/file.bin')).toBe('application/octet-stream');
    expect(contentTypeFor('/x/noext')).toBe('application/octet-stream');
  });
});
