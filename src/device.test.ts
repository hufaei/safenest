import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalDeviceError } from './local-diagnostics';

// These tests isolate SDK response boundaries that Chrome's model stub cannot supply (source/text failures).
const sdk = vi.hoisted(() => ({ initialize: vi.fn(), generate: vi.fn() }));
vi.mock('firebase/ai', () => ({
  getAI: () => ({}), GoogleAIBackend: class {},
  getGenerativeModel: () => ({ initializeDeviceModel: sdk.initialize, generateContent: sdk.generate }),
  InferenceMode: { ONLY_ON_DEVICE: 'only_on_device' }, InferenceSource: { ON_DEVICE: 'on_device' },
}));
vi.mock('./firebase', () => ({ firebaseApp: () => ({}) }));

const valid = JSON.stringify({ schemaVersion: 1, observations: [], limitations: [] });
const response = (text = valid, source: unknown = 'on_device') => ({ response: { inferenceSource: source, text: () => text } });
const privateFailure = () => Object.assign(new Error('PRIVATE_SENTINEL'), { cause: 'PRIVATE_SENTINEL' });

beforeEach(() => {
  vi.resetModules();
  sdk.initialize.mockReset().mockResolvedValue(undefined);
  sdk.generate.mockReset().mockResolvedValue(response());
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('LanguageModel', { availability: async () => 'available', create() {} });
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ fillRect() {}, beginPath() {}, moveTo() {}, bezierCurveTo() {}, stroke() {} }),
    toDataURL: () => 'data:image/jpeg;base64,synthetic',
  }) });
});
afterEach(() => vi.unstubAllGlobals());

async function rejection(promise: Promise<unknown>) {
  let rejected: unknown;
  try { await promise; } catch (error) { rejected = error; }
  expect(rejected).toBeInstanceOf((await import('./local-diagnostics')).LocalDeviceError);
  expect(String(rejected) + JSON.stringify(rejected)).not.toContain('PRIVATE_SENTINEL');
  expect(rejected).not.toHaveProperty('cause');
  return rejected as LocalDeviceError;
}

describe('sanitized local SDK phase boundaries', () => {
  it('distinguishes availability and model preparation failures without retaining provider exceptions', async () => {
    const device = await import('./device');
    vi.stubGlobal('LanguageModel', { availability: async () => { throw privateFailure(); }, create() {} });
    expect((await rejection(device.prepareDevice(() => {}))).diagnostic)
      .toEqual({ operation: 'PREPARATION', stage: 'AVAILABILITY', rule: 'UNEXPECTED_FAILURE' });
    vi.stubGlobal('LanguageModel', { availability: async () => 'available', create() {} });
    sdk.initialize.mockRejectedValue(Object.assign(privateFailure(), { name: 'NotSupportedError' }));
    expect((await rejection(device.prepareDevice(() => {}))).diagnostic)
      .toEqual({ operation: 'PREPARATION', stage: 'SDK_INITIALIZATION', rule: 'NOT_SUPPORTED' });
    expect(sdk.generate).not.toHaveBeenCalled();
  });

  it('labels a failed SDK generation during the synthetic probe before opening photos', async () => {
    const device = await import('./device');
    sdk.generate.mockRejectedValue(privateFailure());
    const failure = await rejection(device.prepareDevice(() => {}));
    expect(failure.diagnostic).toEqual({ operation: 'SYNTHETIC_PROBE', stage: 'INFERENCE', rule: 'UNEXPECTED_FAILURE' });
    expect(failure.code).toBe('LOCAL_CHECK_FAILED');
    expect((await rejection(device.inspectPhoto('data:image/jpeg;base64,synthetic', 'HALLWAY'))).diagnostic.rule).toBe('NOT_READY');
    expect(sdk.generate).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, 'in_cloud', 'PRIVATE_SENTINEL'])('rejects an untrusted source without reading its text (%#)', async source => {
    const device = await import('./device');
    await device.prepareDevice(() => {});
    const text = vi.fn(() => valid);
    sdk.generate.mockResolvedValue({ response: { inferenceSource: source, text } });
    const failure = await rejection(device.inspectPhoto('data:image/jpeg;base64,synthetic', 'HALLWAY'));
    expect(failure.diagnostic).toEqual({ operation: 'PHOTO', stage: 'SOURCE', rule: 'SOURCE_MISMATCH' });
    expect(failure.code).toBe('LOCAL_CHECK_FAILED');
    expect(text).not.toHaveBeenCalled();
  });

  it('distinguishes text reading from JSON and semantic validation at the photo boundary', async () => {
    const device = await import('./device');
    const cases = [
      { result: { response: { inferenceSource: 'on_device', text: () => { throw privateFailure(); } } },
        issue: { stage: 'TEXT_READING', rule: 'UNEXPECTED_FAILURE' } },
      { result: response('PRIVATE_SENTINEL invalid JSON'), issue: { stage: 'JSON_PARSE', rule: 'JSON_SYNTAX', path: '$' } },
      { result: response(JSON.stringify({ schemaVersion: 1, observations: [{ hazardCode: 'POSSIBLE_SLIP', certainty: 'VISIBLE', evidence: 'PRIVATE_SENTINEL' }], limitations: [] })),
        issue: { stage: 'VALIDATION', rule: 'CATEGORY_CERTAINTY', path: '$.observations[0].certainty' } },
    ];
    for (const { result, issue } of cases) {
      sdk.generate.mockResolvedValue(response());
      await device.prepareDevice(() => {});
      sdk.generate.mockResolvedValue(result);
      const failure = await rejection(device.inspectPhoto('data:image/jpeg;base64,synthetic', 'HALLWAY'));
      expect(failure.diagnostic).toEqual({ operation: 'PHOTO', ...issue });
      expect(failure.code).toBe('INVALID_LOCAL_RESULT');
    }
  });
});
