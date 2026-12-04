import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { contentTypeFor, resolveStaticPath } from './static.js';
import { buildIceConfig, type TurnSettings } from './turn.js';

export interface HttpOptions {
  turn: TurnSettings;
  /** 웹 정적 파일 디렉터리. 없으면 /config와 /healthz만 응답한다. */
  webRoot: string | undefined;
  /** 현재 시각(ms). TURN 자격증명의 만료 시각을 세는 데 쓴다. 기본은 Date.now다. */
  now?: () => number;
}

function sendJson(res: ServerResponse, status: number, body: unknown, head: boolean): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(head ? undefined : payload);
}

function sendText(res: ServerResponse, status: number, text: string, head: boolean): void {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(head ? undefined : text);
}

async function serveStatic(
  res: ServerResponse,
  webRoot: string,
  pathname: string,
  head: boolean,
): Promise<void> {
  const filePath = resolveStaticPath(webRoot, pathname);
  if (filePath === undefined) {
    sendText(res, 404, 'Not Found', head);
    return;
  }

  let size: number;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      sendText(res, 404, 'Not Found', head);
      return;
    }
    size = info.size;
  } catch {
    sendText(res, 404, 'Not Found', head);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentTypeFor(filePath),
    'Content-Length': size,
    // 빌드 결과의 assets는 파일명에 해시가 붙어 오래 캐시해도 된다.
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (head) {
    res.end();
    return;
  }
  const stream = createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

/** /config, /healthz, 정적 파일을 처리하는 요청 핸들러를 만든다. */
export function createRequestHandler(options: HttpOptions) {
  const now = options.now ?? Date.now;
  return (req: IncomingMessage, res: ServerResponse): void => {
    const head = req.method === 'HEAD';
    if (req.method !== 'GET' && !head) {
      res.setHeader('Allow', 'GET, HEAD');
      sendText(res, 405, 'Method Not Allowed', false);
      return;
    }

    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      sendText(res, 400, 'Bad Request', head);
      return;
    }

    if (pathname === '/healthz') {
      sendJson(res, 200, { status: 'ok' }, head);
      return;
    }
    if (pathname === '/config') {
      // 요청마다 새로 서명한다. 응답은 sendJson이 no-store로 내보내 캐시에 남지 않는다.
      sendJson(res, 200, buildIceConfig(options.turn, req.headers.host, now()), head);
      return;
    }
    if (options.webRoot === undefined) {
      sendText(res, 404, 'Not Found', head);
      return;
    }
    serveStatic(res, options.webRoot, pathname, head).catch(() => {
      if (!res.headersSent) sendText(res, 500, 'Internal Server Error', head);
      else res.destroy();
    });
  };
}
