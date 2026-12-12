import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { auth } from '../lib/firebase';

/**
 * Minimum least-privilege Google Workspace scopes provisioned for Anotaí Etapa 4.
 * Note: Google Picker requires both drive.file and drive.metadata.readonly together.
 */
export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
] as const;

let isSigningIn = false;

/**
 * Strictly in-memory OAuth access token cache.
 * NEVER stored in localStorage, sessionStorage, or IndexedDB.
 */
let cachedAccessToken: string | null = null;

function buildProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export interface GoogleWorkspaceUserInfo {
  uid: string;
  email: string;
  displayName: string;
}

function mapUser(user: User): GoogleWorkspaceUserInfo {
  return {
    uid: user.uid,
    email: user.email ?? '',
    displayName: user.displayName ?? user.email ?? 'Conta Google',
  };
}

export function initGoogleWorkspaceAuth(
  onAuthSuccess?: (user: GoogleWorkspaceUserInfo, token: string) => void,
  onAuthDisconnected?: (rememberedEmail?: string | null) => void
): () => void {
  try {
    return onAuthStateChanged(auth, (user: User | null) => {
      if (user) {
        if (cachedAccessToken) {
          onAuthSuccess?.(mapUser(user), cachedAccessToken);
        } else if (!isSigningIn) {
          // Firebase persists the identity, but OAuth access tokens remain memory-only.
          cachedAccessToken = null;
          onAuthDisconnected?.(user.email ?? null);
        }
      } else {
        cachedAccessToken = null;
        onAuthDisconnected?.(null);
      }
    });
  } catch {
    onAuthDisconnected?.(null);
    return () => {};
  }
}

/**
 * Must be triggered by an explicit user click (popup sign-in).
 */
export async function googleWorkspaceSignIn(): Promise<{
  user: GoogleWorkspaceUserInfo;
  accessToken: string;
}> {
  const provider = buildProvider();
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter a autorização de acesso da conta Google.');
    }
    cachedAccessToken = credential.accessToken;
    return {
      user: mapUser(result.user),
      accessToken: cachedAccessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export function getWorkspaceAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearWorkspaceAccessToken(): void {
  cachedAccessToken = null;
}

/**
 * Disconnects Google Workspace API scopes (Calendar/Drive/Gmail) by dropping the
 * in-memory OAuth access token without logging the user out of their Anotaí account.
 */
export async function googleWorkspaceSignOut(): Promise<void> {
  cachedAccessToken = null;
}
