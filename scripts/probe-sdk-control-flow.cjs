/**
 * Read-only Firebase 13.3.0 browser SDK safety probe.
 * Run: npm run test:sdk
 * Downloads ONLY the two published JavaScript files from gstatic into memory.
 * Evaluated SDK receives a fake browser LanguageModel and a fetch replacement.
 * No application/cloud credentials, private photos, or cloud inference requests.
 * This tests the real browser SDK with fake browser APIs, not real Chrome AI.
 */
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const base = 'https://www.gstatic.com/firebasejs/13.3.0/';
const files = [
  ['firebase-app.js', 'b2c16199a1b65cda4d2f17e6d7707858c0e1264ee2a076058ed4d4509c61f68c'],
  ['firebase-ai.js', '75cdb2a8b4276628d116ace62fb8b84e3574d92678d86eb2042d35c282afb586']
];
const syntheticPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5WQAAAAASUVORK5CYII=';
const cases = [
  'missing', 'unavailable', 'downloadable-reject-fast',
  'downloadable-reject-delayed', 'available-create-reject',
  'available-prompt-reject', 'available-success'
];

async function main() {
  const sources = await Promise.all(files.map(async ([name, expectedHash]) => {
    // This host fetch exists only outside the VM and only loads SDK source.
    const response = await fetch(base + name);
    if (!response.ok) throw new Error(`SDK source download failed: ${response.status}`);
    const source = await response.text();
    const sha256 = crypto.createHash('sha256').update(source).digest('hex');
    assert.equal(sha256, expectedHash, `Unexpected source bytes for ${name}`);
    console.log(JSON.stringify({ source: base + name, sha256 }));
    return source;
  }));

  let unhandled = [];
  // Capture the intentionally simulated immediately-rejected create() race.
  const onUnhandled = error => unhandled.push(error.message);
  process.on('unhandledRejection', onUnhandled);
  try {
    for (const kind of cases) {
      const networkAttempts = [];
      const calls = { availability: 0, create: 0, prompt: 0 };
      unhandled = [];
      const provider = {
        async availability() {
          calls.availability++;
          return kind === 'unavailable' ? 'unavailable'
            : kind.startsWith('downloadable') ? 'downloadable' : 'available';
        },
        async create() {
          calls.create++;
          if (kind === 'downloadable-reject-delayed') {
            await new Promise(resolve => setTimeout(resolve, 1));
          }
          if (kind.includes('reject') && !kind.includes('prompt')) {
            throw new Error('synthetic create failure');
          }
          return {
            async prompt() {
              calls.prompt++;
              if (kind === 'available-prompt-reject') {
                throw new Error('synthetic prompt failure');
              }
              return '{"safe":true}';
            },
            destroy() {}
          };
        }
      };
      const sandbox = {
        console, setTimeout, clearTimeout, AbortController, AbortSignal,
        Headers, Request, Response, ReadableStream, TransformStream,
        TextEncoder, TextDecoder, URL, URLSearchParams, Uint8Array, atob, btoa,
        crypto: crypto.webcrypto,
        createImageBitmap: async () => ({ syntheticBitmap: true }),
        // The SDK NEVER receives the real host network fetch.
        fetch: async (url, options) => {
          if (String(url).startsWith('data:')) {
            const bytes = Uint8Array.from(atob(String(url).split(',')[1]), c => c.charCodeAt(0));
            return new Response(bytes);
          }
          networkAttempts.push({
            url: String(url), method: options?.method,
            containsSyntheticImage: String(options?.body).includes(syntheticPng)
          });
          // Synthetic response; no HTTP request is issued.
          return new Response(JSON.stringify({ candidates: [{
            content: { role: 'model', parts: [{ text: 'stubbed-cloud' }] },
            finishReason: 'STOP'
          }] }), { headers: { 'Content-Type': 'application/json' } });
        }
      };
      sandbox.window = sandbox;
      if (kind !== 'missing') sandbox.LanguageModel = provider;
      const context = vm.createContext(sandbox);
      const appModule = new vm.SourceTextModule(sources[0], { context });
      const aiModule = new vm.SourceTextModule(sources[1], { context });
      await appModule.link(() => { throw new Error('Unexpected Firebase App import'); });
      await aiModule.link(specifier => {
        assert.equal(specifier, base + 'firebase-app.js');
        return appModule;
      });
      await appModule.evaluate();
      await aiModule.evaluate();
      const app = appModule.namespace.initializeApp({
        apiKey: 'synthetic-not-a-key', projectId: 'synthetic-not-a-project',
        appId: 'synthetic-not-an-app'
      }, kind);
      const ai = aiModule.namespace;
      const model = ai.getGenerativeModel(ai.getAI(app, { backend: new ai.GoogleAIBackend() }), {
        mode: ai.InferenceMode.ONLY_ON_DEVICE,
        onDeviceParams: {
          createOptions: {
            expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }],
            expectedOutputs: [{ type: 'text', languages: ['en'] }]
          },
          promptOptions: { responseConstraint: { type: 'object' } }
        }
      });
      let initialization = 'resolved';
      let generation = 'skipped';
      try { await model.initializeDeviceModel(() => {}); }
      catch (error) { initialization = 'rejected:' + error.message; }
      if (initialization === 'resolved') {
        try {
          const result = await model.generateContent([
            { type: 'text', text: 'SYNTHETIC_CANARY' },
            { type: 'inlineData', inlineData: { mimeType: 'image/png', data: syntheticPng } }
          ]);
          generation = 'resolved:' + result.response.inferenceSource;
        } catch (error) { generation = 'rejected:' + error.message; }
      }
      await new Promise(resolve => setImmediate(resolve));
      if (kind === 'missing') {
        assert.equal(initialization, 'resolved');
        assert.equal(generation, 'resolved:in_cloud');
        assert.equal(networkAttempts.length, 1);
        assert.equal(networkAttempts[0].containsSyntheticImage, true);
      } else {
        assert.equal(networkAttempts.length, 0);
      }
      if (kind === 'available-success') assert.equal(generation, 'resolved:on_device');
      if (kind === 'downloadable-reject-fast') {
        assert.equal(initialization, 'resolved');
        assert.deepEqual(unhandled, ['synthetic create failure']);
      }
      console.log(JSON.stringify({ kind, initialization, generation, calls,
        interceptedNetworkAttempts: networkAttempts, unhandledRejections: unhandled }));
    }
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
