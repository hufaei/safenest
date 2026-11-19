import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const appCheckOrigins = 'https://firebaseappcheck.googleapis.com https://content-firebaseappcheck.googleapis.com https://firebaseinstallations.googleapis.com';
const recaptcha = 'https://www.google.com/recaptcha/';
const root = fileURLToPath(new URL('.', import.meta.url));

function readOrigin(value: string | undefined) {
  const origin = value?.trim();
  if (!origin) return undefined;
  const url = new URL(origin);
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (origin !== url.origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Set each hosted origin to an HTTPS origin without a path.');
  }
  return origin;
}

export default defineConfig(({ command, mode, isPreview }) => {
  const hosted = command === 'build';
  const env = hosted ? loadEnv(mode, root, 'VITE_') : {};
  const appOrigin = readOrigin(env.VITE_SAFENEST_APP_ORIGIN);
  const attestationOrigin = readOrigin(env.VITE_APPCHECK_ATTESTATION_ORIGIN);
  if (env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY?.trim() || appOrigin || attestationOrigin) {
    if (!appOrigin || !attestationOrigin || appOrigin === attestationOrigin) {
      throw new Error('Hosted App Check requires two distinct origins.');
    }
  }

  return {
    plugins: [react(), tailwindcss(), {
      name: 'safenest-service-csp',
      transformIndexHtml(_html, { filename }) {
        const page = basename(filename);
        const verifier = page === 'attestation.html';
        const board = page === 'board.html';
        if (!verifier && !board && page !== 'plan-transport.html') return;
        let services: string;
        if (verifier) services = `${appCheckOrigins} ${recaptcha}`;
        else if (board) services = hosted
          ? 'https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com'
          : 'http://127.0.0.1:8080 http://127.0.0.1:9099';
        else services = hosted ? 'https://firebasevertexai.googleapis.com' : `${appCheckOrigins} https://firebasevertexai.googleapis.com`;

        const scripts = verifier && hosted
          ? `'self' ${recaptcha} https://www.gstatic.com/recaptcha/`
          : hosted ? "'self'" : "'self' 'unsafe-inline'";
        const frames = verifier && hosted
          ? `${recaptcha} https://recaptcha.google.com/recaptcha/`
          : attestationOrigin || "'none'";
        const policy = [
          "default-src 'none'",
          `script-src ${scripts}`,
          "style-src 'self' 'unsafe-inline'",
          `connect-src 'self' ${services}`,
          `frame-src ${frames}`,
          "base-uri 'none'",
          "form-action 'none'",
          "object-src 'none'",
        ].join('; ');
        return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }];
      },
    }],
    optimizeDeps: { include: ['firebase/auth', 'firebase/firestore'] },
    define: {
      __SAFENEST_APPCHECK_DEBUG_TOKEN__: JSON.stringify(command === 'serve' && !isPreview
        ? loadEnv(mode, root, 'SAFENEST_').SAFENEST_APPCHECK_DEBUG_TOKEN?.trim() || ''
        : ''),
    },
    build: { rollupOptions: { input: {
      index: fileURLToPath(new URL('./index.html', import.meta.url)),
      check: fileURLToPath(new URL('./check.html', import.meta.url)),
      planTransport: fileURLToPath(new URL('./plan-transport.html', import.meta.url)),
      board: fileURLToPath(new URL('./board.html', import.meta.url)),
      attestation: fileURLToPath(new URL('./attestation.html', import.meta.url)),
    } } },
  };
});
