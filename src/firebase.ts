import { initializeApp, type FirebaseApp } from 'firebase/app';
import { CustomProvider, getToken, initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from 'firebase/app-check';
import { requestAppCheckToken } from './app-check-bridge';
import { firebaseConfig, hasFirebaseConfig, hostedServices, privateDev } from './firebase-config';

declare const __SAFENEST_APPCHECK_DEBUG_TOKEN__: string;

let app: FirebaseApp | undefined;
let appCheck: AppCheck | undefined;

export function firebaseApp() {
  if (!hasFirebaseConfig) throw new Error('Firebase configuration is missing.');
  if (import.meta.env.DEV && !privateDev) {
    throw new Error('Development Firebase configuration requires localhost.');
  }
  return app ??= initializeApp(firebaseConfig);
}

function firebaseAppWithAppCheck() {
  if (!privateDev && !hostedServices) throw new Error('App Check configuration is missing.');
  const configuredApp = firebaseApp();
  if (privateDev) {
    // A private non-VITE config may supply a fixed dev token; builds always receive an empty value.
    (self as typeof self & { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      __SAFENEST_APPCHECK_DEBUG_TOKEN__ || true;
  }
  appCheck ??= initializeAppCheck(configuredApp, {
    provider: hostedServices
      ? new CustomProvider({ getToken: requestAppCheckToken })
      : new ReCaptchaEnterpriseProvider('unused-in-local-debug-mode'),
    isTokenAutoRefreshEnabled: hostedServices,
  });
  return configuredApp;
}

export async function firebaseAppForCloud() {
  const configuredApp = firebaseAppWithAppCheck();
  if (hostedServices && appCheck) await getToken(appCheck);
  return configuredApp;
}

export async function checkAppCheck() {
  if (!privateDev) throw new Error('The App Check probe requires localhost development.');
  firebaseAppWithAppCheck();
  if (!appCheck) throw new Error('App Check is not initialized.');
  const result = await getToken(appCheck, false);
  const payload = JSON.parse(atob(result.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
  return { checkedAt: new Date().toISOString(), expiresAt: payload.exp ? new Date(payload.exp * 1000).toISOString() : 'unknown',
    autoRefresh: false };
}
