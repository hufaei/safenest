import { expect, test, type Page } from '@playwright/test';

const input = { schemaVersion: 1, hazards: [{ ref: 'h1', roomType: 'HALLWAY', hazardCode: 'CABLE_TRIP' }] };
const output = { schemaVersion: 1, tasks: [{ ref: 'h1', roomType: 'HALLWAY', priority: 1,
  action: 'Move the cable out of the walkway.', reason: 'The confirmed cable crosses the walkway.',
  supplies: ['Cable clips'], assistance: 'SELF' }] };

async function controlCloud(page: Page, response = output, appCheckBarrier?: Promise<void>) {
  const traffic: string[] = [];
  const modelRequests: { frame: string; appCheck?: string; body: { contents: { parts: { text: string }[] }[] } }[] = [];
  await page.route('https://**/*', async route => {
    const request = route.request();
    traffic.push(request.url());
    if (request.url().startsWith('https://content-firebaseappcheck.googleapis.com/') && request.method() === 'POST') {
      const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
      await appCheckBarrier;
      return route.fulfill({ json: { token: `synthetic.${payload}.signature`, ttl: '3600s' } });
    }
    if (request.url().startsWith('https://firebasevertexai.googleapis.com/') && request.method() === 'POST') {
      modelRequests.push({ frame: request.frame().url(), appCheck: request.headers()['x-firebase-appcheck'], body: request.postDataJSON() });
      return route.fulfill({ json: { candidates: [{ content: { role: 'model',
        parts: [{ text: JSON.stringify(response) }] }, finishReason: 'STOP' }] } });
    }
    return route.abort();
  });
  return { traffic, modelRequests };
}

function trySend(page: Page, revoke = false) {
  return page.evaluate(async ({ input, revoke }) => {
    const path = '/src/plan-transport.ts';
    const { requestCloudPlan } = await import(/* @vite-ignore */ path);
    let allowed = true;
    const pending = requestCloudPlan(input, () => allowed, new AbortController().signal);
    const frameStarted = Boolean(document.querySelector('iframe'));
    if (revoke) allowed = false;
    try { return { result: await pending, frameStarted }; }
    catch (error) { return { error: (error as Error).message, frameStarted }; }
  }, { input, revoke });
}

test('only the consented frame sends one generic SDK request and returns the validated cloud result', async ({ page }) => {
  const { traffic, modelRequests } = await controlCloud(page);
  await page.goto('/check.html');
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(traffic).toHaveLength(0);
  expect(await trySend(page)).toEqual({ frameStarted: true, result: {
    output, source: 'in_cloud', elapsedMs: expect.any(Number),
  } });
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(modelRequests).toHaveLength(1);
  expect(new URL(modelRequests[0].frame).pathname).toBe('/plan-transport.html');
  expect(modelRequests[0].appCheck).toMatch(/^synthetic\./);
  const parts = modelRequests[0].body.contents[0].parts;
  expect(parts.map(part => Object.keys(part))).toEqual([['text'], ['text']]);
  expect(JSON.parse(parts[1].text)).toEqual(input);
});

test('consent revoked before the ready message causes no cloud or App Check request', async ({ page }) => {
  const { traffic } = await controlCloud(page);
  await page.goto('/check.html');
  expect(await trySend(page, true)).toEqual({ frameStarted: true, error: 'CONSENT_CHANGED' });
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(traffic).toHaveLength(0);
});

test('aborting while App Check is pending removes the frame and prevents the model request', async ({ page }) => {
  let finishAppCheck!: () => void;
  const holdAppCheck = new Promise<void>(resolve => { finishAppCheck = resolve; });
  const { traffic, modelRequests } = await controlCloud(page, output, holdAppCheck);
  await page.goto('/check.html');
  const pending = page.evaluate(async input => {
    const path = '/src/plan-transport.ts';
    const { requestCloudPlan } = await import(/* @vite-ignore */ path);
    const control = new AbortController();
    window.addEventListener('test-abort-plan', () => control.abort(), { once: true });
    try { await requestCloudPlan(input, () => true, control.signal); return 'completed'; }
    catch (error) { return (error as Error).message; }
  }, input);

  let framesOnAbort: number;
  try {
    await expect.poll(() => traffic.some(url => url.startsWith('https://content-firebaseappcheck.googleapis.com/'))).toBe(true);
    framesOnAbort = await page.evaluate(() => {
      window.dispatchEvent(new Event('test-abort-plan'));
      return document.querySelectorAll('iframe').length;
    });
  } finally { finishAppCheck(); }
  expect(await pending).toBe('CONSENT_CHANGED');
  expect(framesOnAbort).toBe(0);
  await page.waitForLoadState('networkidle');
  expect(modelRequests).toHaveLength(0);
});

test('a cloud plan with a mismatched room reaches the parent as a fixed error', async ({ page }) => {
  const { modelRequests } = await controlCloud(page, { ...output,
    tasks: [{ ...output.tasks[0], roomType: 'BATHROOM', action: 'SYNTHETIC_PRIVATE_RESPONSE' }] });
  await page.goto('/check.html');
  expect(await trySend(page)).toEqual({ frameStarted: true, error: 'CLOUD_FAILED' });
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(modelRequests).toHaveLength(1);
});

test('a silent frame times out without outbound traffic', async ({ page }) => {
  const { traffic } = await controlCloud(page);
  await page.route('**/plan-transport.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.clock.install();
  await page.goto('/check.html');
  const pending = trySend(page);
  await expect(page.locator('iframe')).toHaveCount(1);
  await page.clock.fastForward(60_000);
  expect(await pending).toEqual({ frameStarted: true, error: 'FRAME_TIMEOUT' });
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(traffic).toHaveLength(0);
});

test('a response with the wrong nonce is ignored and the attempt expires without retrying', async ({ page }) => {
  const { traffic } = await controlCloud(page);
  await page.route('**/plan-transport.html', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
    <body><script>
      const nonce = location.hash.slice(1);
      window.addEventListener('message', ({ data }) => {
        if (data.kind !== 'safenest:plan-request') return;
        document.body.dataset.received = Number(document.body.dataset.received || 0) + 1;
        parent.postMessage({ kind: 'safenest:plan-error', nonce: crypto.randomUUID(), code: 'CLOUD_FAILED' }, location.origin);
      });
      parent.postMessage({ kind: 'safenest:plan-ready', nonce }, location.origin);
    </script></body>` }));
  await page.clock.install();
  await page.goto('/check.html');
  const pending = trySend(page);
  await expect(page.frameLocator('iframe').locator('body')).toHaveAttribute('data-received', '1');
  await page.clock.fastForward(70_000);
  expect(await pending).toEqual({ frameStarted: true, error: 'RESPONSE_TIMEOUT' });
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(traffic).toHaveLength(0);
});

for (const invalid of ['a noncanonical reference', 'an extra array property'] as const) {
  test(`the child rejects ${invalid} before using the SDK`, async ({ page }) => {
    const { traffic } = await controlCloud(page);
    await page.goto('/check.html');
    const message = await page.evaluate(({ input, invalid }) => new Promise((resolve, reject) => {
      if (invalid === 'a noncanonical reference') input.hazards[0].ref = 'not-canonical';
      else Object.assign(input.hazards, { evidence: 'SYNTHETIC_PRIVATE_OBSERVATION' });
      const frame = document.createElement('iframe');
      const nonce = crypto.randomUUID();
      const origin = location.origin;
      const timer = setTimeout(() => reject(new Error('Waiting for the child timed out.')), 5000);
      window.addEventListener('message', function receive(event) {
        if (event.origin !== origin || event.source !== frame.contentWindow || event.data?.nonce !== nonce) return;
        if (event.data.kind === 'safenest:plan-ready') {
          frame.contentWindow?.postMessage({ kind: 'safenest:plan-request', nonce, input }, origin);
        } else {
          clearTimeout(timer);
          window.removeEventListener('message', receive);
          frame.remove();
          resolve(event.data);
        }
      });
      frame.hidden = true;
      frame.src = `/plan-transport.html#${nonce}`;
      document.body.append(frame);
    }), { input, invalid });
    expect(message).toEqual({ kind: 'safenest:plan-error', nonce: expect.any(String), code: 'INVALID_INPUT' });
    expect(traffic).toHaveLength(0);
  });
}
