import type { AppCheckToken } from 'firebase/app-check';
import { attestationOrigin } from './firebase-config';

export function requestAppCheckToken(): Promise<AppCheckToken> {
  const origin = attestationOrigin;
  if (!origin || origin === location.origin) return Promise.reject(new Error('App Check origin is unavailable.'));

  const nonce = crypto.randomUUID();
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'Firebase App Check';
  frame.referrerPolicy = 'no-referrer';
  frame.src = new URL('/attestation.html', origin).href;

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(fail, 12_000);

    function cleanup() {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      frame.remove();
    }

    function fail() {
      cleanup();
      reject(new Error('Could not verify this browser.'));
    }

    function receive(event: MessageEvent) {
      if (event.source !== frame.contentWindow || event.origin !== origin || event.data?.nonce !== nonce) return;
      const { kind, token, expireTimeMillis } = event.data;
      if (kind !== 'safenest:attested' || typeof token !== 'string' || !token ||
          !Number.isSafeInteger(expireTimeMillis) || expireTimeMillis <= Date.now()) return fail();
      cleanup();
      resolve({ token, expireTimeMillis });
    }

    window.addEventListener('message', receive);
    frame.addEventListener('load', () => {
      frame.contentWindow?.postMessage({ kind: 'safenest:attest', nonce }, origin);
    }, { once: true });
    try { document.body.append(frame); }
    catch { fail(); }
  });
}
