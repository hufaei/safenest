import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { classifyRejection } from './enforcement-result.ts';

// Each case gets a fresh browser context: no cached App Check token, debug secret or auto-refresh.
const baseURL = process.env.SAFENEST_PROBE_URL || 'http://127.0.0.1:5173';
const parsedURL = new URL(baseURL);
if (!['127.0.0.1', 'localhost'].includes(parsedURL.hostname) || parsedURL.protocol !== 'http:') {
  throw new Error('This probe requires the private localhost Vite development server.');
}
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const report = { recordedAt: new Date().toISOString(),
  baselineEnforcement: 'Requires console confirmation and a valid-token positive request; negative probes alone do not establish it.', cases: [] };
try {
  for (const kind of ['missing', 'invalid']) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(baseURL);
      const info = await page.evaluate(async () => {
        const path = '/tests/fixtures/enforcement.ts';
        return (await import(path)).info;
      });
      if (!info.enabled) throw new Error('Cloud review gate is closed. No model request was sent. Finish manual setup first.');
      let requests = 0;
      let tokenState = 'not-observed';
      page.on('request', request => {
        if (!request.url().startsWith('https://firebasevertexai.googleapis.com/') || request.method() !== 'POST') return;
        requests++;
        const token = request.headers()['x-firebase-appcheck'];
        tokenState = token === undefined ? 'missing' : token === 'safenest-p0-deliberately-invalid-token' ? 'deliberately-invalid' : 'unexpected-token';
      });
      const responsePromise = page.waitForResponse(response => response.url().startsWith('https://firebasevertexai.googleapis.com/') &&
        response.request().method() === 'POST', { timeout: 35_000 }).catch(() => undefined);
      const outcome = await page.evaluate(async kind => {
        const path = '/tests/fixtures/enforcement.ts';
        return (await import(path)).runNegativeTokenProbe(kind);
      }, kind);
      const response = await responsePromise;
      let classification = 'unknown';
      let reason;
      if (response) {
        const body = await response.json().catch(() => ({}));
        classification = classifyRejection(response.status(), body);
        const found = body.error?.details?.find(detail => typeof detail.reason === 'string')?.reason;
        if (typeof found === 'string' && /^[A-Z0-9_]{1,100}$/.test(found)) reason = found;
      }
      const passed = requests === 1 && tokenState === (kind === 'missing' ? 'missing' : 'deliberately-invalid') &&
        !outcome.resolved && classification === 'token-rejected';
      report.cases.push({ kind, projectId: info.projectId, model: info.model, requests, tokenState,
        httpStatus: response?.status() ?? 'no-server-response', classification, reason, negativeTokenRejectionVerified: Boolean(passed) });
      if (!passed) process.exitCode = 1;
    } finally { await context.close(); }
  }
  await mkdir('output', { recursive: true });
  await writeFile('output/p0-enforcement.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
