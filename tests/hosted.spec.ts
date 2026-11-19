import { expect, test } from '@playwright/test';

const appOrigin = 'http://127.0.0.1:5180';
const attestationOrigin = 'http://localhost:5180';
const verificationUrl = `${attestationOrigin}/attestation.html`;

function syntheticToken(claims: Record<string, string | number>) {
  return `synthetic.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
}

for (const verified of [true, false]) {
  test(verified ? 'the hosted verifier is isolated from review and attests plans and boards'
    : 'a hosted plan preserves the review and sends nothing to the model when App Check fails', async ({ page }) => {
    const evidence = 'SYNTHETIC_LOCAL_OBSERVATION';
    const issuedAt = Math.floor(Date.now() / 1000);
    const appCheckToken = syntheticToken({ iat: issuedAt, exp: issuedAt + 3600 });
    const uid = 'SyntheticBoardOwner';
    const traffic: { url: string; frame: string }[] = [];
    const plan = { schemaVersion: 1, tasks: [{
      ref: 'h1', roomType: 'BATHROOM', priority: 1, assistance: 'SELF',
      action: 'Move the cable out of the walkway.', reason: 'Keep the walking area clear.', supplies: [],
    }] };

    await page.addInitScript(localEvidence => {
      Object.defineProperty(window, 'LanguageModel', { value: {
        availability: async () => 'available',
        create: async () => ({ destroy() {}, prompt: async () => JSON.stringify({
          schemaVersion: 1, observations: [{ hazardCode: 'CABLE_TRIP', certainty: 'VISIBLE', evidence: localEvidence }],
          limitations: [],
        }) }),
      } });
    }, evidence);
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === appOrigin || url.origin === attestationOrigin) return route.continue();
      traffic.push({ url: url.href, frame: request.frame().url() });
      if (url.href === 'https://www.google.com/recaptcha/enterprise.js?render=explicit') {
        return route.fulfill({ contentType: 'application/javascript', body: `
          window.grecaptcha = { enterprise: {
            ready(callback) { callback(); },
            render(container, options) { this.onSuccess = options.callback; return 1; },
            execute() {
              for (const ancestor of [window.parent, window.top]) {
                try { void ancestor.document; }
                catch (error) { if (error.name === 'SecurityError') continue; }
                throw new Error('The verifier can access an ancestor document.');
              }
              this.onSuccess();
              return Promise.resolve('isolated-synthetic-attestation');
            },
          } };
        ` });
      }
      if (url.origin === 'https://content-firebaseappcheck.googleapis.com' &&
          url.pathname.endsWith(':exchangeRecaptchaEnterpriseToken')) {
        expect(request.postDataJSON()).toMatchObject({ recaptcha_enterprise_token: 'isolated-synthetic-attestation' });
        return verified
          ? route.fulfill({ json: { token: appCheckToken, ttl: '3600s' } })
          : route.fulfill({ status: 403, json: { error: { message: 'Synthetic App Check rejection' } } });
      }
      if (url.origin === 'https://firebasevertexai.googleapis.com') {
        return route.fulfill({ json: { candidates: [{ content: { role: 'model',
          parts: [{ text: JSON.stringify(plan) }] }, finishReason: 'STOP' }] } });
      }
      if (url.origin === 'https://identitytoolkit.googleapis.com' && url.pathname === '/v1/accounts:signUp') {
        const idToken = syntheticToken({ sub: uid, iat: issuedAt, exp: issuedAt + 3600, auth_time: issuedAt });
        return route.fulfill({ json: { localId: uid, idToken, refreshToken: 'synthetic-refresh', expiresIn: '3600' } });
      }
      if (url.origin === 'https://identitytoolkit.googleapis.com' && url.pathname === '/v1/accounts:lookup') {
        return route.fulfill({ json: { users: [{ localId: uid }] } });
      }
      return route.abort();
    });

    await page.goto(`${attestationOrigin}/check.html`);
    await expect(page).toHaveURL(`${appOrigin}/check.html`);
    await page.goto('/attestation.html');
    expect(traffic).toEqual([]);
    await page.goto('/');
    await expect(page).toHaveURL(/\/check\.html$/);
    await page.getByRole('button', { name: 'Try an example' }).click();
    await page.getByRole('button', { name: 'Use bathroom example' }).click();
    await page.getByRole('button', { name: 'Check this photo' }).click();
    await expect(page.getByText(evidence, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await page.getByRole('button', { name: 'View my summary' }).click();
    await page.getByRole('button', { name: 'Review cloud input' }).click();
    expect(traffic).toEqual([]);

    if (!verified) {
      await page.getByRole('button', { name: 'Confirm and generate plan' }).click();
      await expect(page.getByRole('alert')).toContainText('cloud plan couldn’t be generated');
      await expect(page.getByRole('heading', { name: 'Your local review' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Review cloud input' })).toBeEnabled();
      expect(traffic.length).toBeGreaterThan(0);
      expect(traffic.every(({ frame }) => frame === verificationUrl)).toBe(true);
      return;
    }

    const cloudRequest = page.waitForRequest(req => req.url().startsWith('https://firebasevertexai.googleapis.com/'));
    await page.getByRole('button', { name: 'Confirm and generate plan' }).click();
    const planned = await cloudRequest;
    expect(planned.headers()['x-firebase-appcheck']).toBe(appCheckToken);
    const parts = planned.postDataJSON().contents[0].parts;
    expect(parts.map((part: object) => Object.keys(part))).toEqual([['text'], ['text']]);
    expect(JSON.parse(parts[1].text)).toEqual({ schemaVersion: 1, hazards: [
      { ref: 'h1', roomType: 'BATHROOM', hazardCode: 'CABLE_TRIP' },
    ] });

    await page.getByRole('button', { name: 'Preview what would be shared' }).click();
    const signupRequest = page.waitForRequest(req => req.url().startsWith('https://identitytoolkit.googleapis.com/v1/accounts:signUp'));
    const firestoreRequest = page.waitForRequest(req => req.url().startsWith('https://firestore.googleapis.com/'), { timeout: 10_000 });
    await page.getByRole('button', { name: 'Publish to Family Board' }).click();
    const [signup, firestore] = await Promise.all([signupRequest, firestoreRequest]);
    expect(signup.headers()['x-firebase-appcheck']).toBe(appCheckToken);
    expect(new URL(signup.frame().url()).pathname).toBe('/board.html');
    expect(new URL(firestore.frame().url()).pathname).toBe('/board.html');
    const embeddedHeaders = new URLSearchParams(firestore.postData() ?? '').get('headers');
    expect(embeddedHeaders).toContain(`x-firebase-appcheck:${appCheckToken}`);
    expect(traffic.some(({ url, frame }) => url === planned.url() && frame.startsWith(`${appOrigin}/plan-transport.html#`))).toBe(true);
    expect(traffic.filter(({ url }) => url.includes('recaptcha/enterprise.js') ||
      url.includes(':exchangeRecaptchaEnterpriseToken')).every(({ frame }) => frame === verificationUrl)).toBe(true);
    expect(traffic.some(({ url }) => url.includes(':exchangeDebugToken'))).toBe(false);
  });
}
