import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { firebaseApp } from './firebase';
import { attestationOrigin, hostedAppOrigin, recaptchaSiteKey } from './firebase-config';

const parent = window.parent;
if (window.isSecureContext && recaptchaSiteKey && hostedAppOrigin && parent !== window &&
    location.origin === attestationOrigin && attestationOrigin !== hostedAppOrigin) {
  window.addEventListener('message', attest);
}

async function attest(event: MessageEvent) {
  const origin = hostedAppOrigin;
  const key = recaptchaSiteKey;
  if (!origin || !key || event.origin !== origin || event.source !== parent ||
      event.data?.kind !== 'safenest:attest' || typeof event.data.nonce !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(event.data.nonce)) return;
  window.removeEventListener('message', attest);
  const { nonce } = event.data;
  try {
    const appCheck = initializeAppCheck(firebaseApp(), { provider: new ReCaptchaEnterpriseProvider(key) });
    const { token } = await getToken(appCheck, true);
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    const expireTimeMillis = payload.exp * 1000;
    if (!Number.isSafeInteger(expireTimeMillis) || expireTimeMillis <= Date.now()) throw new Error();
    parent.postMessage({ kind: 'safenest:attested', nonce, token, expireTimeMillis }, origin);
  } catch {
    parent.postMessage({ kind: 'safenest:attestation-failed', nonce }, origin);
  }
}
