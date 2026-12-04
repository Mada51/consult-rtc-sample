import { loadEnv } from './env.js';
import { createSignalingServer } from './server.js';

const env = loadEnv(process.env);
const server = createSignalingServer({
  turn: env.turn,
  webRoot: env.webRoot,
  log: (line) => console.log(`${new Date().toISOString()} ${line}`),
});

const port = await server.listen(env.port);
console.log(`signaling listening on :${port} (webRoot=${env.webRoot ?? '없음'})`);

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    server.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
