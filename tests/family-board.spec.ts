import { errors, expect, test, type Page, type Request } from '@playwright/test';

const firestoreOrigin = 'http://127.0.0.1:8080';
const authOrigin = 'http://127.0.0.1:9099';
const authSignupUrl = /^http:\/\/127\.0\.0\.1:9099\/[^?]+\/accounts:signUp(?:\?|$)/;
const privateEvidence = 'SYNTHETIC_PRIVATE_SUPPORT_OBSERVATION';
const professionalAction = 'Ask a professional to check support.';
const cableAction = 'Move the cable away from the walkway.';
const supportReason = 'Support strength requires an on-site check.';
const cableReason = 'Keep the walking path clear.';
const cloudPlan = { schemaVersion: 1, tasks: [
  { ref: 'h2', roomType: 'HALLWAY', priority: 2, assistance: 'SELF', action: cableAction,
    reason: cableReason, supplies: ['Cable clips'] },
  { ref: 'h1', roomType: 'BATHROOM', priority: 1, assistance: 'PROFESSIONAL_CHECK', action: professionalAction,
    reason: supportReason, supplies: [] },
] };

function isEmulator(request: Request) {
  return [firestoreOrigin, authOrigin].includes(new URL(request.url()).origin);
}

async function openSharingPreview(page: Page) {
  await page.route('https://**/*', route => {
    const url = route.request().url();
    if (url.startsWith('https://content-firebaseappcheck.googleapis.com/')) {
      const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
      return route.fulfill({ json: { token: `synthetic.${payload}.signature`, ttl: '3600s' } });
    }
    if (url.startsWith('https://firebasevertexai.googleapis.com/')) {
      return route.fulfill({ json: { candidates: [{ content: { role: 'model',
        parts: [{ text: JSON.stringify(cloudPlan) }] }, finishReason: 'STOP' }] } });
    }
    return route.abort();
  });
  await page.addInitScript(evidence => {
    Object.defineProperty(window, 'LanguageModel', { value: {
      availability: async () => 'available',
      create: async () => ({ destroy() {}, prompt: async () => JSON.stringify({
        schemaVersion: 1, observations: [{ hazardCode: 'SUPPORT_CHECK', certainty: 'NEEDS_CHECK', evidence }],
        limitations: [],
      }) }),
    } });
  }, privateEvidence);
  await page.goto('/check.html');
  await page.getByRole('button', { name: 'Start a room check' }).click();
  const roomPhoto = page.getByLabel('Room photo', { exact: true });
  await expect(roomPhoto).toBeEnabled();
  const photo = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    canvas.getContext('2d')!.fillRect(0, 0, 32, 32);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const file = { name: 'synthetic-private-filename.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') };
  await roomPhoto.setInputFiles(file);
  await page.getByRole('button', { name: 'Check this photo', exact: true }).click();
  await expect(page.getByText(privateEvidence, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await page.getByRole('button', { name: 'Add another room' }).click();
  await page.getByLabel('Room type').selectOption('HALLWAY');
  await roomPhoto.setInputFiles(file);
  await page.getByRole('button', { name: 'Add a missed item' }).click();
  await page.getByLabel('Item category').selectOption('CABLE_TRIP');
  await page.getByRole('button', { name: 'Add to my list' }).click();
  await page.getByRole('button', { name: 'View my summary' }).click();
  await page.getByLabel('Moving around at night').check();
  await page.getByRole('button', { name: 'Review cloud input' }).click();
  await page.getByRole('button', { name: 'Confirm and generate plan' }).click();
  await page.getByRole('button', { name: 'Preview what would be shared' }).click();
}

test.describe('P3 on the local Firebase emulators', () => {
  test.skip(process.env.SAFENEST_TEST_BOARD !== '1', 'Start the demo Firebase emulators and set SAFENEST_TEST_BOARD=1.');

  test('publishes the preview after server confirmation and syncs guest completion across browsers', async ({
    page, browser, request,
  }) => {
    const emulatorRequests: { path: string; body: string; frame: string }[] = [];
    page.on('request', req => {
      if (isEmulator(req)) emulatorRequests.push({ path: req.url(), body: req.postData() ?? '', frame: req.frame().url() });
    });
    await openSharingPreview(page);
    const preview = page.getByRole('region', { name: 'Sharing preview' });
    const actions = preview.getByRole('list', { name: 'Actions to share' }).getByRole('listitem');
    await expect(page.getByRole('list', { name: 'Recommended actions' })).toHaveCount(0);
    await expect(actions).toHaveCount(2);
    await expect(actions.nth(0)).toContainText(professionalAction);
    await expect(actions.nth(0)).toContainText(supportReason);
    await expect(actions.nth(1)).toContainText(cableAction);
    await expect(actions.nth(1)).toContainText(cableReason);
    await expect(actions.nth(1)).toContainText('Cable clips');
    await expect(actions.nth(1)).toContainText('Room 2 (Hallway)');
    await expect(actions.nth(1)).toContainText('From your local review · Hallway 1');
    await expect(preview.getByText(privateEvidence, { exact: true })).toHaveCount(0);
    expect(emulatorRequests).toHaveLength(0);

    const publish = preview.getByRole('button', { name: 'Publish to Family Board', exact: true });
    const boardLink = page.getByRole('link', { name: 'Open Family Board', exact: true });
    let releaseAuth!: () => void;
    const holdAuth = new Promise<void>(resolve => { releaseAuth = resolve; });
    await page.route(authSignupUrl, async route => {
      await holdAuth;
      await route.continue();
    });
    try {
      const signup = page.waitForRequest(authSignupUrl);
      await publish.click();
      await signup;
      await page.getByLabel('Moving around at night').uncheck();
    } finally {
      releaseAuth();
    }
    await expect(page.locator('iframe[src^="/board.html"]')).toHaveCount(0);
    await expect(boardLink).toHaveCount(0);
    expect(emulatorRequests.some(entry => entry.path.startsWith(firestoreOrigin))).toBe(false);
    await page.unroute(authSignupUrl);
    await page.getByRole('button', { name: 'Preview what would be shared' }).click();

    let allowFirestore!: () => void;
    const holdFirestore = new Promise<void>(resolve => { allowFirestore = resolve; });
    await page.route(`${firestoreOrigin}/**`, async route => {
      await holdFirestore;
      await route.continue();
    });
    try {
      await expect(publish).toBeEnabled();
      await publish.click();
      await expect.poll(() => emulatorRequests.some(entry => entry.path.startsWith(firestoreOrigin))).toBe(true);
      await expect(boardLink).toHaveCount(0);
      await expect(preview.getByRole('status')).toBeVisible();
    } finally {
      allowFirestore();
    }
    await expect(boardLink).toBeVisible();
    await expect(preview.getByRole('link', { name: 'Open Family Board', exact: true })).toBeFocused();
    await expect(boardLink).toBeInViewport();
    expect(emulatorRequests.every(entry => new URL(entry.frame).pathname !== '/check.html')).toBe(true);
    const observedPublication = emulatorRequests.map(entry => `${entry.path}\n${decodeURIComponent(entry.body)}`).join('\n');
    expect(observedPublication).not.toMatch(/SYNTHETIC_PRIVATE_SUPPORT_OBSERVATION|synthetic-private-filename|data:image|inlineData|localEvidence|observationId|roomId|NIGHT_WALKING/);

    const boardUrl = new URL((await boardLink.getAttribute('href'))!, page.url());
    expect(boardUrl.pathname).toBe('/board.html');
    expect(boardUrl.hash).toBe('');
    const boardId = boardUrl.searchParams.get('board');
    expect(boardId).toBeTruthy();
    await preview.getByRole('button', { name: 'Close sharing preview', exact: true }).click();
    await expect(boardLink).toBeFocused();
    await page.getByLabel('Moving around at night').check();
    await expect(page.getByRole('button', { name: 'Preview what would be shared', exact: true })).toHaveCount(0);
    await expect(boardLink).toHaveAttribute('href', boardUrl.pathname + boardUrl.search);
    // The local emulator admin token lets the test inspect the complete stored projection.
    const persisted = await request.get(`${firestoreOrigin}/v1/projects/demo-safenest/databases/(default)/documents/boards/${boardId}/tasks`, {
      headers: { Authorization: 'Bearer owner' },
    });
    expect(persisted.ok()).toBe(true);
    const { documents } = await persisted.json() as { documents: { fields: Record<string, unknown> }[] };
    expect(documents.map(({ fields }) => fields)).toEqual([
      {
        title: { stringValue: professionalAction }, reason: { stringValue: supportReason },
        priority: { integerValue: '1' }, assistance: { stringValue: 'PROFESSIONAL_CHECK' },
        supplies: { arrayValue: {} }, displayOrder: { integerValue: '1' },
        sourceHazard: { mapValue: { fields: {
          roomRef: { stringValue: 'r1' }, roomType: { stringValue: 'BATHROOM' }, hazardCode: { stringValue: 'SUPPORT_CHECK' },
        } } },
        status: { stringValue: 'OPEN' }, assigneeUid: { nullValue: null },
        boardCreatedAt: { timestampValue: expect.any(String) }, updatedAt: { timestampValue: expect.any(String) },
      },
      {
        title: { stringValue: cableAction }, reason: { stringValue: cableReason },
        priority: { integerValue: '2' }, assistance: { stringValue: 'SELF' },
        supplies: { arrayValue: { values: [{ stringValue: 'Cable clips' }] } }, displayOrder: { integerValue: '2' },
        sourceHazard: { mapValue: { fields: {
          roomRef: { stringValue: 'r2' }, roomType: { stringValue: 'HALLWAY' }, hazardCode: { stringValue: 'CABLE_TRIP' },
        } } },
        status: { stringValue: 'OPEN' }, assigneeUid: { nullValue: null },
        boardCreatedAt: { timestampValue: expect.any(String) }, updatedAt: { timestampValue: expect.any(String) },
      },
    ]);

    const owner = await page.context().newPage();
    await owner.goto(boardUrl.href);
    await expect(owner.getByRole('heading', { name: 'Family Board', exact: true })).toBeVisible();
    await expect(owner.getByRole('progressbar')).toBeVisible();
    const inviteFamily = owner.getByRole('button', { name: 'Invite family', exact: true });
    await expect(inviteFamily).toBeInViewport();
    await inviteFamily.click();
    const inviteLink = owner.getByRole('textbox', { name: 'Invite link', exact: true });
    await expect(inviteLink).toHaveValue(new RegExp(`#.+`));
    const invite = new URL(await inviteLink.inputValue());
    expect(invite.origin + invite.pathname + invite.search).toBe(boardUrl.href);
    expect(invite.hash).toBeTruthy();

    const guestBrowser = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      const guest = await guestBrowser.newPage();
      const external: string[] = [];
      const guestResources: string[] = [];
      await guest.route('https://**/*', route => {
        external.push(route.request().url());
        return route.abort();
      });
      guest.on('request', req => { guestResources.push(new URL(req.url()).pathname); });
      await guest.goto(invite.href);
      await expect(guest.getByText(professionalAction, { exact: true })).toHaveCount(0);
      await expect(guest.getByText(/invited to help/i)).toBeVisible();
      await guest.getByRole('button', { name: 'Join Family Board', exact: true }).click();
      await expect(guest).toHaveURL(boardUrl.href);
      await expect(guest.getByText(professionalAction, { exact: true })).toBeVisible();
      await expect(guest.getByText(cableAction, { exact: true })).toBeVisible();
      await expect(guest.getByText(/Room 2 \(Hallway\)/)).toBeVisible();
      await expect(guest.getByText(/From your local review/)).toHaveCount(0);
      await expect(guest.getByRole('button', { name: 'Invite family', exact: true })).toHaveCount(0);
      const task = guest.getByRole('listitem').filter({ hasText: professionalAction });
      await expect(task.getByText('Ask a professional to check on site.', { exact: true })).toBeVisible();
      await expect(task.getByText(supportReason, { exact: true })).toBeHidden();
      await task.getByText('Task details', { exact: true }).click();
      await expect(task.getByText(supportReason, { exact: true })).toBeVisible();
      const claim = guest.getByRole('button', { name: 'Claim', exact: true }).first();
      await expect(guest.getByRole('status')).toHaveText('Synced');
      await guestBrowser.setOffline(true);
      try {
        await expect(guest.getByRole('status')).toContainText(/offline/i);
        await expect(claim).toBeDisabled();
      } finally {
        await guestBrowser.setOffline(false);
      }
      await expect(claim).toBeEnabled();
      await claim.focus();
      await guest.keyboard.press('Enter');
      await expect(guest.getByRole('button', { name: 'Mark done', exact: true })).toBeFocused();
      await guest.keyboard.press('Enter');
      await expect(task.getByRole('heading', { name: professionalAction, exact: true })).toBeFocused();
      await expect(owner.getByText('Completed', { exact: true })).toBeVisible();
      await owner.reload();
      await expect(owner.getByText('Completed', { exact: true })).toBeVisible();
      await guest.reload();
      await expect(guest.getByText('Completed', { exact: true })).toBeVisible();

      owner.on('dialog', dialog => void dialog.accept());
      await owner.getByText('Access settings', { exact: true }).click();
      await owner.getByRole('button', { name: /^Remove member / }).click();
      await expect(guest.getByRole('alert')).toContainText(/unavailable/i);
      await expect(guest.getByText(professionalAction, { exact: true })).toHaveCount(0);

      await inviteFamily.click();
      await expect(inviteLink).toHaveValue(/#invite=/);
      await guest.goto(await inviteLink.inputValue());
      await guest.getByRole('button', { name: 'Join Family Board', exact: true }).click();
      await expect(guest).toHaveURL(boardUrl.href);
      await expect(guest.getByText('Completed', { exact: true })).toBeVisible();

      await owner.getByRole('button', { name: 'Delete board', exact: true }).click();
      await expect(owner.getByText('Family Board deleted.', { exact: true })).toBeVisible();
      await expect(guest.getByRole('alert')).toContainText(/unavailable/i);

      expect(external).toHaveLength(0);
      expect(guestResources.some(path => /(?:\/check\.html|\/examples\/|\/plan-transport\.html|\/src\/(LocalCheck|device|image)\.|firebase_ai\.js)/.test(path))).toBe(false);
    } finally {
      await guestBrowser.close();
      await owner.close();
    }
  });

  test('a lost publication acknowledgment cannot bring back a deleted board', async ({ page }) => {
    await page.clock.install();
    await page.addInitScript(() => {
      if (window !== window.top) return;
      window.addEventListener('message', event => {
        if (event.origin === location.origin && event.data?.kind === 'safenest:board-published') {
          document.documentElement.dataset.confirmationHeld = 'true';
          event.stopImmediatePropagation();
        }
      }, true);
    });
    await openSharingPreview(page);
    await page.getByRole('button', { name: 'Publish to Family Board', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-confirmation-held', 'true');
    const boardId = await page.evaluate(() => sessionStorage.getItem('safenest:recent-family-board'));
    expect(boardId).toBeTruthy();

    const owner = await page.context().newPage();
    try {
      await owner.goto(`/board.html?board=${boardId}`);
      await expect(owner.getByText(professionalAction, { exact: true })).toBeVisible();
      owner.on('dialog', dialog => void dialog.accept());
      await owner.getByText('Access settings', { exact: true }).click();
      await owner.getByRole('button', { name: 'Delete board', exact: true }).click();
      await expect(owner.getByText('Family Board deleted.', { exact: true })).toBeVisible();

      await page.clock.fastForward(21_000);
      const retry = page.getByRole('button', { name: 'Retry same publication', exact: true });
      await expect(retry).toBeFocused();
      await retry.click();
      await expect(page.getByRole('alert')).toContainText(/board (?:was|has been) deleted/i);
      await expect(retry).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Open Family Board', exact: true })).toHaveCount(0);
      await owner.reload();
      await expect(owner.getByRole('alert')).toContainText(/unavailable/i);
    } finally {
      await owner.close();
    }
  });

  test('two initial board tabs share one anonymous browser identity', async ({ context, page }) => {
    const second = await context.newPage();
    let releaseSignup!: () => void;
    const holdSignup = new Promise<void>(resolve => { releaseSignup = resolve; });
    let signups = 0;
    await context.route(authSignupUrl, async route => {
      signups++;
      await holdSignup;
      await route.continue();
    });
    const board = `/board.html?board=Unused_${crypto.randomUUID()}`;
    try {
      await page.goto(board);
      await expect.poll(() => signups).toBe(1);
      const overlappingSignup = second.waitForRequest(authSignupUrl, { timeout: 2000 }).catch(error => {
        if (!(error instanceof errors.TimeoutError)) throw error;
      });
      await second.goto(board);
      await overlappingSignup;
    } finally {
      releaseSignup();
    }
    await expect(page.getByRole('alert')).toContainText(/unavailable/i);
    await expect(second.getByRole('alert')).toContainText(/unavailable/i);
    expect(signups).toBe(1);
  });
});
