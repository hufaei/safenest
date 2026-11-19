import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'hosted.spec.ts',
  use: { baseURL: 'http://127.0.0.1:5180', channel: 'chrome', headless: true },
  webServer: {
    command: 'npm run build -- --outDir output/hosted-test-dist && npm run preview -- --outDir output/hosted-test-dist --port 5180 --strictPort',
    url: 'http://127.0.0.1:5180',
    reuseExistingServer: false,
    env: {
      VITE_FIREBASE_PROJECT_ID: 'synthetic-not-a-project',
      VITE_FIREBASE_API_KEY: 'synthetic-not-a-key',
      VITE_FIREBASE_APP_ID: '1:123:web:synthetic',
      VITE_P0_CLOUD_ENABLED: 'true',
      VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: 'synthetic-site-key',
      VITE_SAFENEST_APP_ORIGIN: 'http://127.0.0.1:5180',
      VITE_APPCHECK_ATTESTATION_ORIGIN: 'http://localhost:5180',
      VITE_P3_EMULATOR: 'true',
      SAFENEST_APPCHECK_DEBUG_TOKEN: 'synthetic-must-stay-out-of-build',
    },
  },
});
