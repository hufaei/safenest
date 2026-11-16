import { expect, test } from '@playwright/test';

const configuredToken = '11111111-1111-4111-8111-111111111111';
for (const path of ['/local.html', '/cloud.html']) {
  test(`the configured dev token survives page reload and exchanges through CSP on ${path}`, async ({ page }) => {
    let exchanges = 0;
    let configuredValueUsed = true;
    await page.route('https://**/*', route => {
      const request = route.request();
      if (request.url().startsWith('https://content-firebaseappcheck.googleapis.com/') && request.method() === 'POST') {
        exchanges++;
        configuredValueUsed &&= request.postDataJSON().debug_token === configuredToken;
        const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
        return route.fulfill({ json: { token: `synthetic.${payload}.signature`, ttl: '3600s' } });
      }
      return route.abort();
    });
    await page.goto(path);
    await page.getByRole('button', { name: 'Check App Check token' }).click();
    await expect.poll(() => exchanges).toBe(1);
    await expect(page.getByTestId('app-check-result')).toContainText('expiresAt');
    await page.reload();
    await page.getByRole('button', { name: 'Check App Check token' }).click();
    await expect(page.getByTestId('app-check-result')).toContainText('expiresAt');
    expect(exchanges).toBe(1);
    expect(configuredValueUsed).toBe(true);
    expect(await page.getByTestId('app-check-result').textContent()).not.toContain(configuredToken);
  });
}

test('a rejected exchange shows only its safe code and HTTP status', async ({ page }) => {
  await page.route('https://**/*', route => route.request().url().startsWith('https://content-firebaseappcheck.googleapis.com/')
    ? route.fulfill({ status: 403, json: { error: { message: 'SYNTHETIC_PRIVATE_SERVER_MESSAGE' } } })
    : route.abort());
  await page.goto('/local.html');
  await page.getByRole('button', { name: 'Check App Check token' }).click();
  await expect(page.getByTestId('app-check-result')).toContainText('appCheck/fetch-status-error');
  await expect(page.getByTestId('app-check-result')).toContainText('403');
  await expect(page.getByTestId('app-check-result')).not.toContainText('SYNTHETIC_PRIVATE_SERVER_MESSAGE');
});
