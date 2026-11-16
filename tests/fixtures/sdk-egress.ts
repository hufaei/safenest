import { initializeApp } from 'firebase/app';
import { getAI, getGenerativeModel, InferenceMode, GoogleAIBackend } from 'firebase/ai';

export async function attemptSyntheticCloudEgress() {
  const app = initializeApp({ apiKey: 'synthetic-not-a-key', projectId: 'synthetic-not-a-project', appId: 'synthetic' }, 'unsafe-sdk-characterization');
  const model = getGenerativeModel(getAI(app, { backend: new GoogleAIBackend() }), { mode: InferenceMode.ONLY_ON_DEVICE });
  await model.generateContent([{ type: 'inlineData', inlineData: { mimeType: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5WQAAAAASUVORK5CYII=' } }]);
}
