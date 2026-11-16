// Development-only test fixture. Never imported by an application entry or included in a build.
import { initializeApp } from 'firebase/app';
import { CustomProvider, initializeAppCheck } from 'firebase/app-check';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, type HybridParams } from 'firebase/ai';
import { CLOUD_MODEL, cloudEnabled } from '../../src/cloud';

export const info = { enabled: cloudEnabled, projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID, model: CLOUD_MODEL };

export async function runNegativeTokenProbe(kind: 'missing' | 'invalid') {
  if (!cloudEnabled || !import.meta.env.DEV) throw new Error('Cloud review gate is closed.');
  if ((self as typeof self & { FIREBASE_APPCHECK_DEBUG_TOKEN?: unknown }).FIREBASE_APPCHECK_DEBUG_TOKEN) {
    throw new Error('A debug provider contaminated this context.');
  }
  const app = initializeApp({
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  }, `enforcement-${kind}`);
  if (kind === 'invalid') {
    initializeAppCheck(app, { provider: new CustomProvider({ getToken: async () => ({
      token: 'safenest-p0-deliberately-invalid-token', expireTimeMillis: Date.now() + 3_600_000,
    }) }), isTokenAutoRefreshEnabled: false });
  }
  const model = getGenerativeModel(getAI(app, { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: { model: CLOUD_MODEL, generationConfig: { maxOutputTokens: 32 } },
  } satisfies HybridParams, { timeout: 30_000 });
  try {
    const result = await model.generateContent([{ type: 'text', text: 'Non-sensitive App Check enforcement probe. Reply OK.' }]);
    return { resolved: true, source: result.response.inferenceSource ?? 'unknown' };
  } catch { return { resolved: false, source: 'unknown' }; }
}
