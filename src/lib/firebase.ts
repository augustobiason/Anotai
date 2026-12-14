import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import bundledFirebaseConfig from '../../firebase-applet-config.json';
import { isSandboxSessionActive } from '../utils/rbac';

function readEnvVar(key: string): string {
  try {
    const val = (import.meta as { env?: Record<string, unknown> }).env?.[key];
    return typeof val === 'string' ? val.trim() : '';
  } catch {
    return '';
  }
}

const firebaseConfig = {
  apiKey: readEnvVar('VITE_FIREBASE_API_KEY') || bundledFirebaseConfig.apiKey || '',
  authDomain: readEnvVar('VITE_FIREBASE_AUTH_DOMAIN') || bundledFirebaseConfig.authDomain || '',
  projectId: readEnvVar('VITE_FIREBASE_PROJECT_ID') || bundledFirebaseConfig.projectId || '',
  storageBucket:
    readEnvVar('VITE_FIREBASE_STORAGE_BUCKET') || bundledFirebaseConfig.storageBucket || '',
  messagingSenderId:
    readEnvVar('VITE_FIREBASE_MESSAGING_SENDER_ID') ||
    bundledFirebaseConfig.messagingSenderId ||
    '',
  appId: readEnvVar('VITE_FIREBASE_APP_ID') || bundledFirebaseConfig.appId || '',
  measurementId:
    readEnvVar('VITE_FIREBASE_MEASUREMENT_ID') || bundledFirebaseConfig.measurementId || '',
};

const firestoreDatabaseId = (
  readEnvVar('VITE_FIREBASE_FIRESTORE_DATABASE_ID') ||
  (bundledFirebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  ''
).trim();

export const firebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const db =
  firestoreDatabaseId && firestoreDatabaseId !== '(default)'
    ? getFirestore(firebaseApp, firestoreDatabaseId)
    : getFirestore(firebaseApp);
export const auth = getAuth(firebaseApp);

export const authPersistenceReady: Promise<void> =
  typeof window !== 'undefined'
    ? setPersistence(auth, browserLocalPersistence).catch(() => {
        // Fallback gracefully if storage is restricted
      })
    : Promise.resolve();

export const googleLoginProvider = new GoogleAuthProvider();
googleLoginProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_CONFIGURED = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.projectId &&
    firebaseConfig.projectId !== 'remixed-project-id' &&
    firebaseConfig.appId
);

export function formatUnauthorizedDomainMessage(): string {
  const host =
    typeof window !== 'undefined' && window.location.hostname
      ? window.location.hostname
      : '';
  const projectId = firebaseConfig.projectId || '';
  if (host && projectId) {
    return `O domínio "${host}" ainda não está autorizado na autenticação Firebase (projeto "${projectId}"). Adicione-o em Firebase Console > Authentication > Settings > Authorized domains.`;
  }
  if (host) {
    return `O domínio "${host}" ainda não está autorizado na autenticação Firebase. Adicione-o em Firebase Console > Authentication > Settings > Authorized domains.`;
  }
  return 'Este domínio ainda não está autorizado na autenticação Firebase. Adicione-o em Firebase Console > Authentication > Settings > Authorized domains.';
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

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
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  if (
    typeof window === 'undefined' ||
    !navigator.onLine ||
    !FIREBASE_CONFIGURED ||
    isSandboxSessionActive()
  ) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.toLowerCase().includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
