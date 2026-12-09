import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5175',
    headless: true,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command:
        'cd ../../backend && MOCK_PAYMENTS=true .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8101',
      url: 'http://127.0.0.1:8101/api/ready',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command:
        'VITE_BACKEND_ORIGIN=http://127.0.0.1:8101 npm run dev -- --host 127.0.0.1 --port 5175 --strictPort',
      url: 'http://127.0.0.1:5175',
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});

