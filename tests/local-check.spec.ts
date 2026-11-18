import { expect, test, type Page } from '@playwright/test';

const cable = { hazardCode: 'CABLE_TRIP', evidence: 'A cable crosses the walking area.', certainty: 'VISIBLE' };

async function controlledBrowser(page: Page) {
  await page.route('https://**/*', route => route.abort());
  await page.addInitScript(() => {
    const control = { fail: false, invalidOutput: false, preparationFails: false, availabilityFails: false, calls: 0, nextEvidence: 'A cable crosses the walking area.' };
    Object.assign(window, { checkControl: control });
    Object.defineProperty(window, 'LanguageModel', { configurable: true, value: {
      availability: async () => { if (control.availabilityFails) throw new Error('PRIVATE_SENTINEL availability failure'); return 'available'; },
      create: async () => {
        if (control.preparationFails) throw new Error('PRIVATE_SENTINEL preparation failure');
        return { destroy() {}, prompt: async () => {
          control.calls++;
          if (control.fail) throw new Error('PRIVATE_SENTINEL model failure');
          if (control.invalidOutput) return JSON.stringify({ schemaVersion: 1, observations: [{
            hazardCode: 'POSSIBLE_SLIP', evidence: 'PRIVATE_SYNTHETIC_DETAIL', certainty: 'VISIBLE',
          }], limitations: [] });
          return JSON.stringify({ schemaVersion: 1, observations: [{
            hazardCode: 'CABLE_TRIP', evidence: control.nextEvidence, certainty: 'VISIBLE',
          }], limitations: ['Other parts of the room are outside the photo.'] });
        } };
      },
    } });
  });
}

async function photo(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 1200;
    canvas.getContext('2d')!.fillRect(0, 0, 1600, 1200);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return { name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

async function start(page: Page) {
  await controlledBrowser(page);
  await page.goto('/check.html');
  await expect(page.getByLabel('Room photo')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start a room check' }).click();
  await expect(page.getByLabel('Room photo')).toBeEnabled();
}

async function inspect(page: Page) {
  await page.getByLabel('Room photo').setInputFiles(await photo(page));
  await expect(page.getByRole('button', { name: 'Check this photo', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Check this photo', exact: true }).click();
  await expect(page.getByText(cable.evidence, { exact: true })).toBeVisible();
}

test('a first room can be reviewed and supplemented, with independent same-type rooms and a local summary', async ({ page }) => {
  await start(page);
  await inspect(page);
  const modelItem = page.getByRole('article').filter({ hasText: cable.evidence });
  await expect(modelItem.getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await modelItem.getByRole('button', { name: 'Keep', exact: true }).click();
  await expect(modelItem.getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Add a missed item' }).click();
  await page.getByLabel('Item category').selectOption('POOR_LIGHTING');
  await page.getByRole('button', { name: 'Add to my list' }).click();
  const manualItem = page.getByRole('article').filter({ hasText: 'Added by you' });
  await expect(manualItem).toHaveCount(1);
  await expect(manualItem.getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await modelItem.getByRole('button', { name: 'Not relevant' }).click();
  await page.getByRole('button', { name: 'Show removed items' }).click();
  await page.getByRole('button', { name: 'Restore to review' }).click();
  await expect(modelItem.getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Add another room' }).click();
  await expect(page.getByLabel('Room photo')).toBeEnabled();
  await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /Bathroom 1/ }).click();
  await expect(manualItem).toHaveCount(1);
  await page.getByRole('button', { name: 'View my summary' }).click();
  await expect(page.getByRole('heading', { name: 'Your local review' })).toBeVisible();
  await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Bathroom 1' }) })).toContainText('Check lighting');
  await page.getByLabel('Moving around at night').check();
  await page.getByLabel('Using a walking aid').check();
  await expect(page.getByLabel('Moving around at night')).toBeChecked();
  await expect(page.getByLabel('Using a walking aid')).toBeChecked();
  const leaving = page.waitForEvent('dialog');
  const navigation = page.getByRole('link', { name: 'SafeNest', exact: true }).click();
  const warning = await leaving;
  expect(warning.type()).toBe('beforeunload');
  await warning.dismiss();
  await navigation;
  await expect(page.getByRole('heading', { name: 'Your local review' })).toBeVisible();
});

test('invalid replacements and failed rechecks preserve the previous review, then retry recovers in one action', async ({ page }) => {
  await start(page);
  await inspect(page);
  await page.getByRole('article').filter({ hasText: cable.evidence }).getByRole('button', { name: 'Keep', exact: true }).click();
  const original = await page.getByRole('img', { name: 'Room photo' }).getAttribute('src');
  await page.getByLabel('Room photo', { exact: true }).setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await expect(page.getByRole('img', { name: 'Room photo' })).toHaveAttribute('src', original!);
  await expect(page.getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'true');
  page.on('dialog', dialog => dialog.accept());
  await page.evaluate(() => { (window as unknown as { checkControl: { fail: boolean } }).checkControl.fail = true; });
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry check' })).toBeVisible();
  await expect(page.getByText('About the previous successful check', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    const control = (window as unknown as { checkControl: { fail: boolean; nextEvidence: string } }).checkControl;
    control.fail = false; control.nextEvidence = 'The latest cable suggestion.';
  });
  await page.getByRole('button', { name: 'Retry check' }).click();
  await expect(page.getByText('The latest cable suggestion.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('examples use the same photo check and real SDK path instead of preset findings', async ({ page }) => {
  await controlledBrowser(page);
  await page.goto('/check.html');
  await page.getByRole('button', { name: 'Try an example', exact: true }).click();
  await page.getByRole('button', { name: 'Use bathroom example' }).click();
  await expect(page.getByRole('img', { name: 'Room photo' })).toBeVisible();
  await expect(page.getByText(cable.evidence, { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Check this photo', exact: true }).click();
  await expect(page.getByText(cable.evidence, { exact: true })).toBeVisible();
});

test('preparation can recover from another room after a check fails', async ({ page }) => {
  await start(page);
  await inspect(page);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await page.getByRole('button', { name: 'Add another room' }).click();
  await page.getByLabel('Room photo').setInputFiles(await photo(page));
  const status = page.getByRole('status', { name: 'Photo check status' });
  await expect(status).toContainText('Ready when you are');
  await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /Bathroom 1/ }).click();
  page.on('dialog', dialog => dialog.accept());
  await page.evaluate(() => { (window as unknown as { checkControl: { fail: boolean } }).checkControl.fail = true; });
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry check' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /Bathroom 2/ }).click();
  await expect(page.getByLabel('Room photo')).toBeDisabled();
  await expect(status).toHaveCount(0);
  await page.evaluate(() => { (window as unknown as { checkControl: { fail: boolean } }).checkControl.fail = false; });
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByLabel('Room photo')).toBeEnabled();
  await expect(status).toContainText('Ready when you are');
  await inspect(page);
  await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /Bathroom 1/ }).click();
  await expect(page.getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

for (const failure of ['request', 'invalid-output'] as const) test(`a failed first check shows its recovery state and keeps manual work through retry (${failure})`, async ({ page }) => {
  await start(page);
  await page.getByLabel('Room photo').setInputFiles(await photo(page));
  await expect(page.getByRole('button', { name: 'Check this photo', exact: true })).toBeEnabled();
  const suggestions = page.getByRole('region', { name: 'Review suggestions' });
  await expect(suggestions.getByRole('status', { name: 'Photo check status' })).toBeVisible();
  await page.evaluate(kind => {
    const control = (window as unknown as { checkControl: { fail: boolean; invalidOutput: boolean } }).checkControl;
    control.fail = kind === 'request'; control.invalidOutput = kind === 'invalid-output';
  }, failure);
  await page.getByRole('button', { name: 'Check this photo', exact: true }).click();
  await expect(suggestions.getByRole('alert')).toBeVisible();
  await expect(suggestions.getByRole('alert')).toHaveAttribute('data-error', failure === 'request' ? 'CHECK_FAILED' : 'INVALID_LOCAL_RESULT');
  const details = suggestions.getByRole('alert').locator('details');
  await expect(details).not.toHaveAttribute('open');
  await details.getByText('Development preview: latest failed attempt', { exact: true }).click();
  await expect(details).toContainText('"operation": "PHOTO"');
  await expect(details).toContainText(failure === 'request' ? '"stage": "INFERENCE"' : '"rule": "CATEGORY_CERTAINTY"');
  await expect(suggestions.getByRole('status', { name: 'Photo check status' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('PRIVATE_SYNTHETIC_DETAIL');
  await expect(page.locator('body')).not.toContainText('PRIVATE_SENTINEL');
  await page.getByRole('button', { name: 'Add a missed item' }).click();
  await page.getByLabel('Item category').selectOption('SUPPORT_CHECK');
  await page.getByRole('button', { name: 'Add to my list' }).click();
  await page.evaluate(() => {
    const control = (window as unknown as { checkControl: { fail: boolean; invalidOutput: boolean } }).checkControl;
    control.fail = false; control.invalidOutput = false;
  });
  await page.getByRole('button', { name: 'Retry check' }).click();
  await expect(page.getByText(cable.evidence, { exact: true })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Added by you' }).getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(suggestions.getByRole('alert')).toHaveCount(0);
});

for (const failure of ['availability', 'probe'] as const) test(`retry reports ${failure} failure before another photo call and retains the review`, async ({ page }) => {
  await start(page);
  await inspect(page);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await page.getByRole('button', { name: 'Add a missed item' }).click();
  await page.getByRole('button', { name: 'Add to my list' }).click();
  const original = await page.getByRole('img', { name: 'Room photo' }).getAttribute('src');
  page.on('dialog', dialog => dialog.accept());
  await page.evaluate(() => { (window as unknown as { checkControl: { fail: boolean } }).checkControl.fail = true; });
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  const alert = page.getByRole('region', { name: 'Review suggestions' }).getByRole('alert');
  await expect(alert).toHaveAttribute('data-error', 'CHECK_FAILED');
  const callsBeforeRetry = await page.evaluate(() => (window as unknown as { checkControl: { calls: number } }).checkControl.calls);
  await page.evaluate(kind => {
    const control = (window as unknown as { checkControl: { fail: boolean; invalidOutput: boolean; availabilityFails: boolean } }).checkControl;
    control.fail = false;
    control.availabilityFails = kind === 'availability';
    control.invalidOutput = kind === 'probe';
  }, failure);
  await page.getByRole('button', { name: 'Retry check' }).click();
  await expect(alert).toHaveAttribute('data-error', failure === 'availability' ? 'PREPARE_FAILED' : 'INVALID_LOCAL_RESULT');
  const details = alert.locator('details');
  await expect(details).not.toHaveAttribute('open');
  await details.getByText('Development preview: latest failed attempt', { exact: true }).click();
  await expect(details).toContainText(failure === 'availability' ? '"operation": "PREPARATION"' : '"operation": "SYNTHETIC_PROBE"');
  await expect(details).toContainText(failure === 'availability' ? '"stage": "AVAILABILITY"' : '"rule": "CATEGORY_CERTAINTY"');
  expect(await page.evaluate(() => (window as unknown as { checkControl: { calls: number } }).checkControl.calls))
    .toBe(callsBeforeRetry + Number(failure === 'probe'));
  await expect(page.getByRole('img', { name: 'Room photo' })).toHaveAttribute('src', original!);
  await expect(page.getByRole('article').filter({ hasText: cable.evidence }).getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('article').filter({ hasText: 'Added by you' }).getByRole('button', { name: 'Keep', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('About the previous successful check', { exact: true })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('PRIVATE_SENTINEL');
  await expect(page.locator('body')).not.toContainText('PRIVATE_SYNTHETIC_DETAIL');
});

for (const unavailable of ['missing', 'unavailable'] as const) test(`a ${unavailable} browser model cannot open the photo entry`, async ({ page }) => {
  await page.addInitScript(kind => Object.defineProperty(window, 'LanguageModel', { configurable: true, value: kind === 'missing' ? undefined : {
    availability: async () => 'unavailable', create: async () => { throw new Error('Must not create an unavailable model'); },
  } }), unavailable);
  await page.goto('/check.html');
  await page.getByRole('button', { name: 'Start a room check' }).click();
  await expect(page.getByTestId('device-state')).toHaveAttribute('data-state', 'unsupported');
  await expect(page.getByLabel('Room photo')).toHaveCount(0);
});

test('the product document blocks an actual SDK cloud attempt while allowing its local example image', async ({ page }) => {
  let externalRequests = 0;
  await page.route('https://**/*', route => { externalRequests++; return route.abort(); });
  await page.addInitScript(() => Object.defineProperty(window, 'LanguageModel', { configurable: true, value: undefined }));
  await page.goto('/check.html');
  await expect(page.getByRole('button', { name: 'Start a room check' })).toBeVisible();
  const result = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', event => violations.push(event.blockedURI));
    const fixture = '/tests/fixtures/sdk-egress.ts';
    const { attemptSyntheticCloudEgress } = await import(/* @vite-ignore */ fixture);
    let rejected = false;
    try { await attemptSyntheticCloudEgress(); } catch { rejected = true; }
    const example = new Image(); example.src = '/examples/bathroom.jpg';
    await example.decode();
    await new Promise(resolve => setTimeout(resolve, 50));
    return { rejected, violations, exampleWidth: example.naturalWidth };
  });
  expect(result.rejected).toBe(true);
  expect(result.violations.some(url => url.startsWith('https://firebasevertexai.googleapis.com/'))).toBe(true);
  expect(result.exampleWidth).toBeGreaterThan(0);
  expect(externalRequests).toBe(0);
});

test('the summary sends exactly the approved items and reorders the plan locally', async ({ page }) => {
  await start(page);
  const requests: unknown[] = [];
  await page.route('https://firebasevertexai.googleapis.com/**', async route => {
    const body = route.request().postDataJSON();
    requests.push(body.contents[0].parts);
    const output = { schemaVersion: 1, tasks: [
      { ref: 'h2', roomType: 'BATHROOM', priority: 2, action: 'Check the floor grip.', reason: 'Grip may need attention.', supplies: [], assistance: 'SELF' },
      { ref: 'h1', roomType: 'BATHROOM', priority: 2, action: 'Move the cable.', reason: 'Clear the walking area.', supplies: ['Cable clips'], assistance: 'SELF' },
    ] };
    await route.fulfill({ json: { candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(output) }] }, finishReason: 'STOP' }] } });
  });
  await inspect(page);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await page.getByRole('button', { name: 'Add another room' }).click();
  await page.getByLabel('Room photo').setInputFiles(await photo(page));
  await page.getByRole('button', { name: 'Add a missed item' }).click();
  await page.getByLabel('Item category').selectOption('POSSIBLE_SLIP');
  await page.getByRole('button', { name: 'Add to my list' }).click();
  await page.getByRole('button', { name: 'View my summary' }).click();
  await page.getByRole('button', { name: 'Review cloud input' }).click();
  const preview = page.getByRole('region', { name: 'Review cloud input' });
  await expect(preview).toContainText('Cable in a walking area');
  await expect(preview).toContainText('Check floor grip');
  await preview.getByText('Exact cloud input', { exact: true }).click();
  const approvedInput = JSON.parse(await preview.locator('pre').innerText());
  expect(approvedInput).toEqual({ schemaVersion: 1, hazards: [
    { ref: 'h1', roomType: 'BATHROOM', hazardCode: 'CABLE_TRIP' },
    { ref: 'h2', roomType: 'BATHROOM', hazardCode: 'POSSIBLE_SLIP' },
  ] });
  expect(requests).toEqual([]);
  await preview.getByRole('button', { name: 'Confirm and generate plan' }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  const actions = page.getByRole('list', { name: 'Recommended actions' }).getByRole('listitem');
  await expect(actions).toHaveCount(2);
  await expect(actions.nth(0)).toContainText('Bathroom 2');
  await expect(actions.nth(1)).toContainText('Bathroom 1');
  expect(requests).toEqual([[{ text: expect.any(String) }, { text: expect.any(String) }]]);
  const [, input] = requests[0] as { text: string }[];
  expect(JSON.parse(input.text)).toEqual(approvedInput);
  await page.getByRole('button', { name: 'Preview what would be shared' }).click();
  const sharing = page.getByRole('region', { name: 'Sharing preview' });
  await expect(sharing).toContainText('Move the cable.');
  await page.getByLabel('Moving around at night').check();
  await expect(sharing).toHaveCount(0);
  await expect(actions.nth(0)).toContainText('Move the cable.');
  expect(requests).toHaveLength(1);
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Bathroom 1' }) }).getByRole('button', { name: 'Edit room' }).click();
  await page.getByRole('button', { name: 'Check later', exact: true }).click();
  await page.getByRole('button', { name: 'View my summary' }).click();
  await expect(actions).toHaveCount(0);
});

test('the confirmation panel can cancel during App Check and keep the review', async ({ page }) => {
  await start(page);
  let releaseAppCheck!: () => void;
  let finishAppCheck!: () => void;
  const holdAppCheck = new Promise<void>(resolve => { releaseAppCheck = resolve; });
  const appCheckFinished = new Promise<void>(resolve => { finishAppCheck = resolve; });
  let appCheckRequests = 0;
  let modelRequests = 0;
  await page.route('https://content-firebaseappcheck.googleapis.com/**', async route => {
    appCheckRequests++;
    await holdAppCheck;
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    try { await route.fulfill({ json: { token: `synthetic.${payload}.signature`, ttl: '3600s' } }); }
    finally { finishAppCheck(); }
  });
  await page.route('https://firebasevertexai.googleapis.com/**', route => {
    modelRequests++;
    return route.abort();
  });
  await inspect(page);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await page.getByRole('button', { name: 'View my summary' }).click();
  const reviewCloudInput = page.getByRole('button', { name: 'Review cloud input' });
  await reviewCloudInput.click();
  const preview = page.getByRole('region', { name: 'Review cloud input' });
  try {
    await preview.getByRole('button', { name: 'Confirm and generate plan' }).click();
    await expect.poll(() => appCheckRequests).toBe(1);
    const cancel = preview.getByRole('button', { name: 'Cancel plan request' });
    await expect(cancel).toBeEnabled({ timeout: 1500 });
    await cancel.click();
    await expect(page.locator('iframe')).toHaveCount(0);
  } finally { releaseAppCheck(); }
  await appCheckFinished;
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Improvement plan' }).getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(/^1 item kept for attention/)).toBeVisible();
  await expect(reviewCloudInput).toBeFocused();
  expect(modelRequests).toBe(0);
});

test('the six-item selector distinguishes kept items with the same category in the same room', async ({ page }) => {
  await start(page);
  await inspect(page);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  for (const code of ['CABLE_TRIP', 'RUG_TRIP', 'BLOCKED_PATH', 'POSSIBLE_SLIP', 'POOR_LIGHTING', 'SUPPORT_CHECK']) {
    await page.getByRole('button', { name: 'Add a missed item' }).click();
    await page.getByLabel('Item category').selectOption(code);
    await page.getByRole('button', { name: 'Add to my list' }).click();
  }
  await page.getByRole('button', { name: 'View my summary' }).click();
  const choices = page.getByRole('group', { name: 'Choose up to six kept items for this plan' });
  await expect(choices.getByRole('checkbox')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Review cloud input' })).toBeDisabled();
  const manual = choices.getByRole('checkbox', { name: /Cable in a walking area.*Added by you/ });
  const suggested = choices.getByRole('checkbox', { name: /Cable in a walking area.*A cable crosses the walking area/ });
  await expect(manual).toBeVisible({ timeout: 1500 });
  await suggested.check();
  for (const name of ['Rug or mat to check', 'Blocked walking path', 'Check floor grip', 'Check lighting', 'Check support']) {
    await choices.getByRole('checkbox', { name: new RegExp(name) }).check();
  }
  await expect(manual).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Review cloud input' })).toBeEnabled();
  await expect(page.locator('iframe')).toHaveCount(0);
});
