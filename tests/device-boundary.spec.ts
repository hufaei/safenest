import { expect, test } from '@playwright/test';

// Real Firebase SDK and browser CSP; only Chrome's external nondeterministic model is a test double.
for (const failure of ['missing', 'unavailable', 'download-reject', 'prepare-reject', 'prompt-reject', 'invalid-output'] as const) {
  test(`closes photo access for ${failure}, with no cloud model request`, async ({ page }) => {
    let cloudAttempts = 0;
    await page.route(/https:\/\/.*(googleapis\.com)/, route => {
      if (route.request().url().includes('firebasevertexai')) cloudAttempts++;
      return route.abort();
    });
    await page.addInitScript(kind => {
      if (kind === 'missing') {
        Object.defineProperty(window, 'LanguageModel', { value: undefined, configurable: true });
        return;
      }
      Object.defineProperty(window, 'LanguageModel', { configurable: true, value: {
        availability: async () => kind === 'unavailable' ? 'unavailable' : kind === 'download-reject' ? 'downloadable' : 'available',
        create: async () => {
          if (kind === 'prepare-reject' || kind === 'download-reject') throw new Error('Synthetic preparation failure');
          return {
            prompt: async () => {
              if (kind === 'prompt-reject') throw new Error('Synthetic inference failure');
              return 'not valid JSON';
            },
            destroy() {},
          };
        },
      } });
    }, failure);
    await page.goto('/local.html');
    await page.getByRole('checkbox').check();
    await expect(page.getByLabel('Authorized photo')).toBeDisabled();
    await page.getByRole('button', { name: 'Prepare local model' }).click();
    await expect(page.getByTestId('local-status')).toHaveAttribute('data-state', 'failed');
    await expect(page.getByLabel('Authorized photo')).toBeDisabled();
    expect(cloudAttempts).toBe(0);
  });
}

test('a successful SDK probe opens photo access and a changed provider closes it again', async ({ page }) => {
  let cloudAttempts = 0;
  await page.route('https://**/*', route => { cloudAttempts++; return route.abort(); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'LanguageModel', { configurable: true, value: {
      availability: async () => 'available',
      create: async () => ({ prompt: async () => JSON.stringify({ schemaVersion: 1, observations: [], limitations: [] }), destroy() {} }),
    } });
  });
  await page.goto('/local.html');
  await page.getByRole('button', { name: 'Prepare local model' }).click();
  await expect(page.getByTestId('local-status')).toHaveAttribute('data-state', 'ready');
  await page.getByRole('checkbox').check();
  await expect(page.getByLabel('Authorized photo')).toBeEnabled();
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 1200;
    canvas.getContext('2d')!.fillRect(0, 0, 1600, 1200);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Authorized photo').setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
  await expect(page.getByRole('button', { name: 'Run local image check' })).toBeEnabled();
  const preview = page.getByRole('img', { name: 'Local re-encoded test photo' });
  await expect(preview).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await expect.poll(() => preview.evaluate((element: HTMLImageElement) => [element.naturalWidth, element.naturalHeight]))
    .toEqual([1024, 768]);
  await page.getByRole('button', { name: 'Run local image check' }).click();
  await expect(page.getByTestId('local-status')).toHaveAttribute('data-state', 'ready');
  await page.evaluate(() => Object.defineProperty(window, 'LanguageModel', { value: undefined, configurable: true }));
  await page.getByRole('button', { name: 'Run local image check' }).click();
  await expect(page.getByTestId('local-status')).toHaveAttribute('data-state', 'failed');
  await expect(page.getByLabel('Authorized photo')).toBeDisabled();
  expect(cloudAttempts).toBe(0);
});

test('browser CSP blocks a real SDK cloud attempt containing only a synthetic image', async ({ page }) => {
  let requestsReachingNetwork = 0;
  await page.route('https://**/*', route => {
    requestsReachingNetwork++;
    return route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'LanguageModel', { value: undefined, configurable: true });
  });
  await page.goto('/local.html');
  const result = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', event => {
      violations.push(event.blockedURI);
    });
    const fixturePath = '/tests/fixtures/sdk-egress.ts';
    const { attemptSyntheticCloudEgress } = await import(/* @vite-ignore */ fixturePath);
    let rejected = false;
    try {
      await attemptSyntheticCloudEgress();
    } catch { rejected = true; }
    await new Promise(resolve => setTimeout(resolve, 50));
    return { rejected, violations };
  });
  expect(result.rejected).toBe(true);
  expect(result.violations.some(url => url.startsWith('https://firebasevertexai.googleapis.com/'))).toBe(true);
  expect(requestsReachingNetwork).toBe(0);
});
