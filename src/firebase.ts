import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from 'firebase/app-check';

declare const __SAFENEST_APPCHECK_DEBUG_TOKEN__: string;

let app: FirebaseApp | undefined;
let appCheck: AppCheck | undefined;

export function firebaseApp() {
  if (app) return app;
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID;
  if (!apiKey || !projectId || !appId) throw new Error('Firebase configuration is missing.');
  if (!import.meta.env.DEV || !['localhost', '127.0.0.1'].includes(location.hostname)) {
    throw new Error('P0 supports private localhost development only.');
  }
  app = initializeApp({ apiKey, projectId, appId });
  // A private non-VITE config may supply a fixed dev token; builds always receive an empty value.
  (self as typeof self & { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
    __SAFENEST_APPCHECK_DEBUG_TOKEN__ || true;
  appCheck = initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider('unused-in-local-debug-mode'),
    isTokenAutoRefreshEnabled: false,
  });
  return app;
}

export async function checkAppCheck() {
  firebaseApp();
  if (!appCheck) throw new Error('App Check is not initialized.');
  const result = await getToken(appCheck, false);
  const payload = JSON.parse(atob(result.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
  return { checkedAt: new Date().toISOString(), expiresAt: payload.exp ? new Date(payload.exp * 1000).toISOString() : 'unknown',
    autoRefresh: false };
}
