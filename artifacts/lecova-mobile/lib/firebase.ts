import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import * as FirebaseAuth from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { Platform } from 'react-native';

type AuthDependencies = NonNullable<Parameters<typeof initializeAuth>[1]>;
type NativeAuthModule = typeof FirebaseAuth & {
  getReactNativePersistence?: (
    storage: typeof AsyncStorage,
  ) => NonNullable<AuthDependencies['persistence']>;
};

const rawConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
};

const requiredConfig = [
  rawConfig.apiKey,
  rawConfig.authDomain,
  rawConfig.projectId,
  rawConfig.appId,
  rawConfig.messagingSenderId,
];

export const firebaseConfigured = requiredConfig.every(
  (value) => typeof value === 'string' && value.trim().length > 0,
);

const firebaseOptions: FirebaseOptions | null = firebaseConfigured
  ? {
      apiKey: rawConfig.apiKey,
      authDomain: rawConfig.authDomain,
      projectId: rawConfig.projectId,
      appId: rawConfig.appId,
      messagingSenderId: rawConfig.messagingSenderId,
    }
  : null;

const firebaseApp =
  firebaseOptions === null
    ? null
    : getApps().length > 0
      ? getApp()
      : initializeApp(firebaseOptions);

function createAuth(app: NonNullable<typeof firebaseApp>): Auth {
  if (Platform.OS === 'web') {
    return getAuth(app);
  }

  const getNativePersistence = (FirebaseAuth as NativeAuthModule)
    .getReactNativePersistence;
  if (typeof getNativePersistence !== 'function') {
    throw new Error('Firebase React Native persistence is unavailable in this build.');
  }

  try {
    return initializeAuth(app, {
      persistence: getNativePersistence(AsyncStorage),
    });
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'auth/already-initialized'
    ) {
      return getAuth(app);
    }
    throw error;
  }
}

export const auth: Auth | null = firebaseApp ? createAuth(firebaseApp) : null;
export const db: Firestore | null = firebaseApp ? getFirestore(firebaseApp) : null;
