import { defineConfig } from '@playwright/test';

const port = 43420;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests',
  workers: 1,
  use: { browserName: 'chromium', baseURL, viewport: { width: 420, height: 440 } },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port}`,
    url: baseURL,
  },
});
