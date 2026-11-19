export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim(),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim(),
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim(),
};

export const hasFirebaseConfig = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);
export const privateDev = import.meta.env.DEV &&
  (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
export const hostedAppOrigin = import.meta.env.PROD ? import.meta.env.VITE_SAFENEST_APP_ORIGIN?.trim() : undefined;
export const attestationOrigin = import.meta.env.PROD ? import.meta.env.VITE_APPCHECK_ATTESTATION_ORIGIN?.trim() : undefined;
export const recaptchaSiteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY?.trim();
export const hostedServices = import.meta.env.PROD && hasFirebaseConfig &&
  Boolean(recaptchaSiteKey && hostedAppOrigin && attestationOrigin &&
    hostedAppOrigin !== attestationOrigin && location.origin === hostedAppOrigin && window.isSecureContext);
export const cloudEnabled = import.meta.env.VITE_P0_CLOUD_ENABLED === 'true' &&
  (privateDev || hostedServices);
