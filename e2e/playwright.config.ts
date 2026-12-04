import { defineConfig } from '@playwright/test';
import { BASE_URL, CHROME_PATH } from './env';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  // 통화 테스트는 서로 다른 방을 쓰지만, 미디어 연결이 CPU를 많이 써서 하나씩 돌린다.
  fullyParallel: false,
  workers: 1,
  // 가끔 실패하는 테스트를 재시도로 가리지 않는다.
  retries: 0,
  forbidOnly: process.env.CI !== undefined,
  timeout: 60_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    launchOptions: {
      ...(CHROME_PATH === undefined ? {} : { executablePath: CHROME_PATH }),
      args: [
        // 실제 카메라와 마이크 대신 가짜 장치를 쓰고, 권한 창을 자동으로 넘긴다.
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
