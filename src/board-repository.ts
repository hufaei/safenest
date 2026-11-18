import {
  collection, doc, getDocFromServer, getDocsFromServer, limit, onSnapshot, query, runTransaction, serverTimestamp,
  setDoc, updateDoc, where, writeBatch,
  type DocumentData, type Firestore, type FirestoreError, type QueryDocumentSnapshot, type SnapshotMetadata, type Timestamp,
  type Transaction,
} from 'firebase/firestore';
import type { ShareTask } from './board-contract';

export type BoardRecord = { ownerUid: string; createdAt: Timestamp; taskCount: number; deletedAt: Timestamp | null };
export type TaskStatus = 'OPEN' | 'CLAIMED' | 'DONE';
type TaskRecord = ShareTask & { boardCreatedAt: Timestamp; updatedAt: Timestamp; status: TaskStatus; assigneeUid: string | null };
type MemberRecord = { boardCreatedAt: Timestamp; joinedAt: Timestamp; inviteId: string };
type InviteRecord = { boardCreatedAt: Timestamp; createdAt: Timestamp; usedBy: string | null; usedAt: Timestamp | null; revokedAt: Timestamp | null };
export type BoardTask = TaskRecord & { id: string };
export type BoardMember = MemberRecord & { uid: string };
export type BoardInvite = InviteRecord & { token: string };
export type InviteProof = { token: string; boardCreatedAt: Timestamp };

export class BoardDeletedError extends Error {
  constructor() {
    super('This board was deleted.');
    this.name = 'BoardDeletedError';
  }
}

const statusForAction = { claim: 'CLAIMED', release: 'OPEN', complete: 'DONE', 'release-former-member': 'OPEN' } as const;
type TaskAction = keyof typeof statusForAction;
type ChildCollection = 'tasks' | 'invites' | 'members';
type SynchronizedListener<T> = (value: T, synchronized: boolean) => void;
type OnFailure = (error: FirestoreError) => void;

const observeMetadata = { includeMetadataChanges: true };
const synchronized = (metadata: SnapshotMetadata) => !metadata.fromCache && !metadata.hasPendingWrites;

export function allocateBoardId(uid: string) {
  if (!/^[A-Za-z0-9]{1,128}$/.test(uid)) throw new Error('Unsupported board owner identity.');
  return `${uid}_${crypto.randomUUID()}`;
}

function makeInviteToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createBoardRepository(db: Firestore, uid: string) {
  const board = (boardId: string) => doc(db, 'boards', boardId);
  const deletion = (boardId: string) => doc(db, 'boardDeletions', boardId);
  const child = (boardId: string, name: ChildCollection, childId: string) => doc(board(boardId), name, childId);
  const scoped = (boardId: string, name: ChildCollection, epoch: Timestamp) =>
    query(collection(board(boardId), name), where('boardCreatedAt', '==', epoch));

  async function confirmedBoard(boardId: string): Promise<BoardRecord | null> {
    const result = await getDocFromServer(board(boardId));
    if (!synchronized(result.metadata)) throw new Error('Board is awaiting confirmation.');
    return result.exists() ? result.data() as BoardRecord : null;
  }

  async function isPublished(boardId: string): Promise<boolean> {
    const existing = await confirmedBoard(boardId);
    if (existing) {
      if (existing.ownerUid !== uid) throw new Error('This board cannot be reused.');
      if (existing.deletedAt) throw new BoardDeletedError();
      return true;
    }
    const receipt = await getDocFromServer(deletion(boardId));
    if (!synchronized(receipt.metadata)) throw new Error('Board deletion is awaiting confirmation.');
    if (receipt.exists()) throw new BoardDeletedError();
    return false;
  }

  function writeInGeneration(boardId: string, epoch: Timestamp,
    write: (transaction: Transaction, current: BoardRecord) => void) {
    return runTransaction(db, async transaction => {
      const result = await transaction.get(board(boardId));
      if (!result.exists()) return false;
      const current = result.data() as BoardRecord;
      if (!current.createdAt.isEqual(epoch)) throw new Error('This board changed.');
      write(transaction, current);
      return true;
    });
  }

  function watchRows<T>(boardId: string, name: ChildCollection, epoch: Timestamp,
    project: (row: QueryDocumentSnapshot<DocumentData>) => T, next: SynchronizedListener<T[]>, fail: OnFailure) {
    return onSnapshot(scoped(boardId, name, epoch), observeMetadata,
      result => next(result.docs.map(project), synchronized(result.metadata)), fail);
  }

  return {
    async publish(boardId: string, tasks: readonly ShareTask[]) {
      if (await isPublished(boardId)) return;

      const createdAt = serverTimestamp();
      const batch = writeBatch(db);
      batch.set(board(boardId), { ownerUid: uid, createdAt, taskCount: tasks.length, deletedAt: null });
      for (const task of tasks) {
        batch.set(child(boardId, 'tasks', `t${task.displayOrder}`), {
          ...task, boardCreatedAt: createdAt, status: 'OPEN', assigneeUid: null, updatedAt: createdAt,
        });
      }

      try {
        await batch.commit();
      } catch (error) {
        const published = await isPublished(boardId).catch(statusError => {
          if (statusError instanceof BoardDeletedError) throw statusError;
          throw error;
        });
        if (!published) throw error;
      }
    },

    async issueInvite(boardId: string, epoch: Timestamp): Promise<InviteProof> {
      const current = await confirmedBoard(boardId);
      if (!current || current.ownerUid !== uid || current.deletedAt || !current.createdAt.isEqual(epoch)) {
        throw new Error('This board cannot issue an invitation.');
      }
      const token = makeInviteToken();
      await setDoc(child(boardId, 'invites', token), {
        boardCreatedAt: epoch, createdAt: serverTimestamp(), revokedAt: null, usedBy: null, usedAt: null,
      });
      return { token, boardCreatedAt: epoch };
    },

    revokeInvite: (boardId: string, token: string, epoch: Timestamp) =>
      updateDoc(child(boardId, 'invites', token), { boardCreatedAt: epoch, revokedAt: serverTimestamp() }),

    async redeem(boardId: string, proof: InviteProof) {
      const member = child(boardId, 'members', uid);
      const batch = writeBatch(db);
      batch.set(member, { boardCreatedAt: proof.boardCreatedAt, inviteId: proof.token, joinedAt: serverTimestamp() });
      batch.update(child(boardId, 'invites', proof.token), { usedBy: uid, usedAt: serverTimestamp() });
      try {
        await batch.commit();
      } catch (error) {
        // A response may be lost after the invitation and membership have been committed.
        const result = await getDocFromServer(member).catch(() => null);
        const membership = result?.data() as MemberRecord | undefined;
        if (!result || !synchronized(result.metadata) || membership?.inviteId !== proof.token ||
          !membership.boardCreatedAt.isEqual(proof.boardCreatedAt)) throw error;
      }
    },

    changeTask(boardId: string, taskId: string, action: TaskAction, epoch: Timestamp) {
      const status = statusForAction[action];
      // Rules only accept the existing generation field, so a stale action cannot mutate a reused slot.
      return updateDoc(child(boardId, 'tasks', taskId), {
        boardCreatedAt: epoch, status, assigneeUid: status === 'OPEN' ? null : uid, updatedAt: serverTimestamp(),
      });
    },

    async removeMember(boardId: string, memberUid: string, epoch: Timestamp) {
      await writeInGeneration(boardId, epoch, transaction => {
        transaction.delete(child(boardId, 'members', memberUid));
      });
    },

    async deleteBoard(boardId: string, epoch: Timestamp) {
      const ref = board(boardId);
      const marked = await writeInGeneration(boardId, epoch, (transaction, current) => {
        if (current.ownerUid !== uid) throw new Error('Only the creator can delete this board.');
        if (!current.deletedAt) transaction.update(ref, { deletedAt: serverTimestamp() });
      });
      if (!marked) return;

      for (const name of ['tasks', 'members', 'invites'] as const) {
        while (true) {
          // Keep cleanup batches within the Rules document-access budget.
          const pending = await getDocsFromServer(query(scoped(boardId, name, epoch), limit(8))).catch(async error => {
            if (await confirmedBoard(boardId).catch(() => { throw error; })) throw error;
            return null;
          });
          if (!pending) return;
          if (!synchronized(pending.metadata)) throw new Error('Board cleanup is awaiting confirmation.');
          if (pending.empty) break;
          const cleared = await writeInGeneration(boardId, epoch, transaction => {
            for (const row of pending.docs) transaction.delete(row.ref);
          });
          if (!cleared) return;
        }
      }
      await writeInGeneration(boardId, epoch, transaction => {
        transaction.set(deletion(boardId), { deletedAt: serverTimestamp() });
        transaction.delete(ref);
      });
    },

    watchBoard(boardId: string, next: SynchronizedListener<BoardRecord | null>, fail: OnFailure) {
      return onSnapshot(board(boardId), observeMetadata, result => {
        next(result.exists() ? result.data({ serverTimestamps: 'estimate' }) as BoardRecord : null, synchronized(result.metadata));
      }, fail);
    },

    watchMembership(boardId: string, epoch: Timestamp, next: SynchronizedListener<boolean>, fail: OnFailure) {
      return onSnapshot(child(boardId, 'members', uid), observeMetadata, result => {
        const record = result.data() as MemberRecord | undefined;
        next(record?.boardCreatedAt.isEqual(epoch) ?? false, synchronized(result.metadata));
      }, fail);
    },

    watchTasks(boardId: string, epoch: Timestamp, next: SynchronizedListener<BoardTask[]>, fail: OnFailure) {
      return watchRows(boardId, 'tasks', epoch, row => ({
        ...row.data({ serverTimestamps: 'estimate' }) as TaskRecord, id: row.id,
      }), (tasks, current) => next(tasks.sort((a, b) => a.displayOrder - b.displayOrder), current), fail);
    },

    watchMembers(boardId: string, epoch: Timestamp, next: SynchronizedListener<BoardMember[]>, fail: OnFailure) {
      return watchRows(boardId, 'members', epoch, row => ({ ...row.data() as MemberRecord, uid: row.id }), next, fail);
    },

    watchInvites(boardId: string, epoch: Timestamp, next: SynchronizedListener<BoardInvite[]>, fail: OnFailure) {
      return watchRows(boardId, 'invites', epoch, row => ({
        ...row.data({ serverTimestamps: 'estimate' }) as InviteRecord, token: row.id,
      }), next, fail);
    },
  };
}
