import { defineConfig } from 'vite';

// 개발 서버(vite)에서는 시그널링 서버(8080)로 넘긴다.
// 배포에서는 시그널링 서버가 빌드 결과(dist)를 직접 서빙하므로 프록시가 없다.
const SIGNALING = process.env.SIGNALING_URL ?? 'http://localhost:8080';

export default defineConfig({
  server: {
    proxy: {
      '/config': SIGNALING,
      '/healthz': SIGNALING,
      '/ws': { target: SIGNALING, ws: true },
    },
  },
});
