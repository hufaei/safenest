import { browserLocalPersistence, connectAuthEmulator, initializeAuth, signInAnonymously } from 'firebase/auth';
import { initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache } from 'firebase/firestore';
import { boardEnabled, boardEmulatorEnabled } from './board-links';
import { createBoardRepository } from './board-repository';
import { firebaseAppForCloud } from './firebase';

export { boardEnabled, boardUrl, isBoardId } from './board-links';

let services: Awaited<ReturnType<typeof connectServices>> | undefined;
let connection: Promise<{ uid: string; repo: ReturnType<typeof createBoardRepository> }> | undefined;

async function connectServices() {
  const useEmulators = import.meta.env.DEV && boardEmulatorEnabled;
  const app = useEmulators
    ? initializeApp({ projectId: 'demo-safenest', apiKey: 'demo-safenest' }, 'safenest-board')
    : await firebaseAppForCloud();
  const auth = initializeAuth(app, { persistence: browserLocalPersistence });
  const db = initializeFirestore(app, { localCache: memoryLocalCache() });
  if (useEmulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  return { auth, db };
}

export async function connectBoard() {
  if (!boardEnabled) throw new Error('Family Board is unavailable in this preview.');
  if (!navigator.locks) throw new Error('This browser cannot coordinate Family Board sign-in.');
  connection ??= navigator.locks.request('safenest:board-auth', async () => {
    // Avoid losing ownership when the publishing frame closes or two tabs sign in at once.
    const storageProbe = 'safenest:board-auth-storage-check';
    localStorage.setItem(storageProbe, '1');
    localStorage.removeItem(storageProbe);
    const { auth, db } = services ??= await connectServices();
    await auth.authStateReady();
    const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
    return { uid: user.uid, repo: createBoardRepository(db, user.uid) };
  }).catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}
