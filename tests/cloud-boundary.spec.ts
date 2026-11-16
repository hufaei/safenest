import { expect, test } from '@playwright/test';

test('the real SDK sends the fixed cloud model, JSON constraint and only generic dynamic input', async ({ page }) => {
  const captured: { url: string; body: { generationConfig?: Record<string, unknown>; contents: { parts: Record<string, string>[] }[] } }[] = [];
  await page.route('https://**/*', async route => {
    const request = route.request();
    if (request.url().startsWith('https://firebasevertexai.googleapis.com/') && request.method() === 'POST') {
      captured.push({ url: request.url(), body: request.postDataJSON() });
      return route.fulfill({ json: { candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify({ schemaVersion: 1, tasks: [{
        ref: 'h1', roomType: 'HALLWAY', priority: 1, action: 'Move the cable out of the walkway.',
        reason: 'The confirmed cable crosses the walkway.', supplies: ['Cable clips'], assistance: 'SELF',
      }] }) }] }, finishReason: 'STOP' }] } });
    }
    return route.abort();
  });
  await page.goto('/cloud.html');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Generate one cloud plan' }).click();
  await expect(page.getByRole('status')).toHaveText('Accepted');
  expect(captured).toHaveLength(1);
  expect(captured[0].url).toContain('/models/gemini-3.5-flash-lite:generateContent');
  const body = captured[0].body;
  expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', maxOutputTokens: 2048,
    responseJsonSchema: { type: 'object', required: ['schemaVersion', 'tasks'] } });
  expect(body.contents[0].parts).toHaveLength(2);
  expect(JSON.parse(body.contents[0].parts[1].text)).toEqual({ schemaVersion: 1,
    hazards: [{ ref: 'h1', roomType: 'HALLWAY', hazardCode: 'CABLE_TRIP' }] });
  expect(body.contents[0].parts.every((part: Record<string, unknown>) => Object.keys(part).join() === 'text')).toBe(true);
});
