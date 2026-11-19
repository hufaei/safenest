import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testIgnore: ['**/firestore/**', '**/hosted.spec.ts'],
  fullyParallel: true,
  use: { baseURL: 'http://127.0.0.1:5179', channel: 'chrome', headless: true },
  webServer: {
    command: 'npm run dev -- --port 5179 --strictPort',
    url: 'http://127.0.0.1:5179',
    reuseExistingServer: false,
    env: {
      VITE_FIREBASE_PROJECT_ID: 'synthetic-not-a-project',
      VITE_FIREBASE_API_KEY: 'synthetic-not-a-key',
      VITE_FIREBASE_APP_ID: '1:123:web:synthetic',
      VITE_P0_CLOUD_ENABLED: 'true',
      VITE_P3_EMULATOR: process.env.SAFENEST_TEST_BOARD === '1' ? 'true' : 'false',
      SAFENEST_APPCHECK_DEBUG_TOKEN: '11111111-1111-4111-8111-111111111111',
    },
  },
});
