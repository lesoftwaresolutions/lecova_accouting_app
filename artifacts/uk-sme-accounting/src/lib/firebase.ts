import { initializeApp, type FirebaseApp } from 'firebase/app';
import { browserLocalPersistence, getAuth, setPersistence, type Auth } from 'firebase/auth';

/**
 * Firebase web configuration. These values are public client identifiers (not
 * secrets); access to data is enforced by the LECOVA API, which verifies every
 * Firebase ID token and the invite list server-side.
 */
const env = import.meta.env;
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY ?? env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID ?? env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  appId: env.VITE_FIREBASE_APP_ID ?? env.EXPO_PUBLIC_FIREBASE_APP_ID,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
};

export const firebaseConfigured = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);

/** Local development only: lets you sign in by email against an API started with AUTH_DEV_BYPASS=true. */
export const devBypassAvailable = env.DEV && env.VITE_AUTH_DEV_BYPASS === 'true';

let app: FirebaseApp | null = null;
let auth: Auth | null = null;

export function firebaseAuth(): Auth | null {
  if (!firebaseConfigured) return null;
  if (!auth) {
    app = initializeApp(config);
    auth = getAuth(app);
    void setPersistence(auth, browserLocalPersistence);
  }
  return auth;
}
