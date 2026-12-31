import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function syncAdminLockToFirestore(params: {
  uid: string;
  email: string;
  name: string;
}): Promise<void> {
  const lockRef = doc(db, 'adminLock', 'primary');
  const adminRef = doc(db, 'admins', params.uid);

  try {
    const existingLock = await getDoc(lockRef);
    if (!existingLock.exists()) {
      const batch = writeBatch(db);
      batch.set(lockRef, {
        ownerUid: params.uid,
        claimedAt: serverTimestamp(),
      });
      batch.set(adminRef, {
        uid: params.uid,
        email: params.email.slice(0, 254),
        name: (params.name || 'Vault Admin').slice(0, 120),
        claimedAt: serverTimestamp(),
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'adminLock/primary');
  }
}

export async function syncVaultSnapshotToFirestore(params: {
  uid: string;
  vaultName: string;
  activeUsers: number;
  publishedFiles: number;
  pendingRequests: number;
}): Promise<void> {
  const snapshotPath = `vaultBackups/${params.uid}/snapshots/latest`;
  try {
    await setDoc(doc(db, 'vaultBackups', params.uid, 'snapshots', 'latest'), {
      ownerUid: params.uid,
      vaultName: params.vaultName.slice(0, 80) || 'Keystone Vault',
      activeUsers: Math.max(0, Math.floor(params.activeUsers)),
      publishedFiles: Math.max(0, Math.floor(params.publishedFiles)),
      pendingRequests: Math.max(0, Math.floor(params.pendingRequests)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, snapshotPath);
  }
}
