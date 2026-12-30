import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationType = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: { providerId?: string | null; email?: string | null }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const u = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid,
      email: u?.email,
      emailVerified: u?.emailVerified,
      isAnonymous: u?.isAnonymous,
      tenantId: u?.tenantId,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface SignInOutcome {
  user: User | null;
  errorMessage: string | null;
  needsStandaloneBrowser: boolean;
  standaloneUrl: string;
}

export function getStandaloneBrowserUrl(): string {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

export function isEmbeddedPreview(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Signs in with Google via Firebase Auth popup (never signInWithRedirect).
 * Normalizes 127.0.0.1 -> localhost and detects embedded preview / popup-blocked
 * states so the UI can show a clean "Open in Browser to Sign In" link.
 */
export async function signInWithGoogle(): Promise<SignInOutcome> {
  const standaloneUrl = getStandaloneBrowserUrl();

  if (window.location.hostname === '127.0.0.1') {
    window.location.replace(standaloneUrl);
    return {
      user: null,
      errorMessage: null,
      needsStandaloneBrowser: false,
      standaloneUrl,
    };
  }

  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await signInWithPopup(auth, provider);
    return {
      user: credential.user,
      errorMessage: null,
      needsStandaloneBrowser: false,
      standaloneUrl,
    };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';

    const popupIssue =
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain';

    const embedded = isEmbeddedPreview();

    let errorMessage = 'Sign-in could not be completed. Please try again.';
    if (code === 'auth/popup-closed-by-user') {
      errorMessage = embedded
        ? 'Google Sign-In cannot complete inside an embedded preview.'
        : 'Sign-in popup was closed before completing.';
    } else if (code === 'auth/popup-blocked') {
      errorMessage = 'Your browser blocked the Google Sign-In popup.';
    } else if (code === 'auth/unauthorized-domain') {
      errorMessage =
        'This domain is still activating for Google Sign-In. Wait a moment and reload, or open the live site in your browser.';
    }

    return {
      user: null,
      errorMessage,
      needsStandaloneBrowser: embedded || popupIssue,
      standaloneUrl,
    };
  }
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}
