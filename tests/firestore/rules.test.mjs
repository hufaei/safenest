import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDocFromServer, getDocsFromServer, query, serverTimestamp, setDoc,
  setLogLevel, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';

const boardId = 'Owner_10000000-0000-4000-8000-000000000001';
const tokenA = 'AAAAAAAAAAAAAAAAAAAAAA';
const tokenB = 'BBBBBBBBBBBBBBBBBBBBBB';
const tokenC = 'CCCCCCCCCCCCCCCCCCCCCC';
let env;
let owner;
let alice;
let bob;

before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
  setLogLevel('silent');
  env = await initializeTestEnvironment({ projectId: 'demo-safenest', firestore: {
    host: '127.0.0.1', port: 8080, rules: await readFile('firestore.rules', 'utf8'),
  } });
  owner = env.authenticatedContext('Owner').firestore();
  alice = env.authenticatedContext('Alice').firestore();
  bob = env.authenticatedContext('Bob').firestore();
});
beforeEach(() => env.clearFirestore());
after(() => env?.cleanup());

const board = db => doc(db, 'boards', boardId);
const deletion = db => doc(db, 'boardDeletions', boardId);
const member = (db, uid) => doc(board(db), 'members', uid);
const invite = (db, token) => doc(board(db), 'invites', token);
const task = (db, index) => doc(board(db), 'tasks', `t${index}`);
const scoped = (db, name, epoch) => query(collection(board(db), name), where('boardCreatedAt', '==', epoch));

// Simulate an administrator removing the parent outside the application.
const omitDeletionReceipt = () => env.withSecurityRulesDisabled(context => deleteDoc(board(context.firestore())));

function taskData(index, extras = {}) {
  return {
    sourceHazard: { roomRef: 'r1', roomType: 'HALLWAY', hazardCode: 'CABLE_TRIP' },
    title: 'Move the cable clear of the walkway', reason: 'A clear route is easier to navigate.',
    priority: 1, supplies: [], assistance: 'SELF', displayOrder: index,
    boardCreatedAt: serverTimestamp(), status: 'OPEN', assigneeUid: null, updatedAt: serverTimestamp(),
    ...extras,
  };
}

async function publish(db, count = 1, indices = [1], extras = {}) {
  const batch = writeBatch(db);
  batch.set(board(db), { ownerUid: 'Owner', taskCount: count, createdAt: serverTimestamp(), deletedAt: null });
  for (const index of indices) batch.set(task(db, index), taskData(index, extras));
  await batch.commit();
  return (await getDocFromServer(board(db))).data().createdAt;
}

function issue(token, epoch) {
  return setDoc(invite(owner, token), {
    boardCreatedAt: epoch, createdAt: serverTimestamp(), revokedAt: null, usedBy: null, usedAt: null,
  });
}

function redeem(db, uid, token, epoch, parts = ['invite', 'member'], extras = {}) {
  const batch = writeBatch(db);
  if (parts.includes('invite')) batch.update(invite(db, token), { usedBy: uid, usedAt: serverTimestamp() });
  if (parts.includes('member')) batch.set(member(db, uid), {
    boardCreatedAt: epoch, inviteId: token, joinedAt: serverTimestamp(), ...extras,
  });
  return batch.commit();
}

function change(db, status, assigneeUid) {
  return updateDoc(task(db, 1), { status, assigneeUid, updatedAt: serverTimestamp() });
}

test('a creator may check an unused own ID and atomically publish the full six-task board', async () => {
  assert.equal((await assertSucceeds(getDocFromServer(board(owner)))).exists(), false);
  await assertFails(getDocFromServer(board(alice)));
  await assertFails(publish(alice));
  await assertFails(publish(owner, 2, [1]));
  await assertFails(publish(owner, 1, [1, 2]));
  await assertFails(publish(owner, 1, [1], { privatePhoto: 'synthetic-private-value' }));
  await assertFails(publish(owner, 1, [1], { supplies: ['Tape', false] }));
  for (const title of [' ', '\u00A0', '\t\u3000\uFEFF']) {
    await assertFails(publish(owner, 1, [1], { title }));
  }
  assert.equal((await getDocFromServer(board(owner))).exists(), false);

  const epoch = await assertSucceeds(publish(owner, 6, [1, 2, 3, 4, 5, 6], { reason: 'Mark the A//B labels.' }));
  const tasks = await assertSucceeds(getDocsFromServer(scoped(owner, 'tasks', epoch)));
  assert.deepEqual(tasks.docs.map(entry => entry.id), ['t1', 't2', 't3', 't4', 't5', 't6']);
  await assertFails(getDocsFromServer(collection(owner, 'boards')));
  await assertFails(getDocsFromServer(scoped(alice, 'tasks', epoch)));
  await assertFails(publish(owner, 6, [1, 2, 3, 4, 5, 6]));
  await assertFails(setDoc(task(owner, 7), taskData(7)));
  await assertFails(updateDoc(task(owner, 1), { title: 'Different action' }));
});

test('joining requires consuming one current invitation in the same commit', async () => {
  const epoch = await publish(owner);
  await issue(tokenA, epoch);
  await issue(tokenB, epoch);
  await issue(tokenC, epoch);
  await updateDoc(invite(owner, tokenB), { revokedAt: serverTimestamp() });
  await env.withSecurityRulesDisabled(async context => {
    await updateDoc(invite(context.firestore(), tokenC), { createdAt: Timestamp.fromMillis(Date.now() - 25 * 60 * 60 * 1000) });
  });

  await assertFails(getDocFromServer(invite(alice, tokenA)));
  await assertFails(getDocsFromServer(scoped(alice, 'invites', epoch)));
  await assertFails(redeem(alice, 'Alice', tokenA, epoch, ['member']));
  await assertFails(redeem(alice, 'Alice', tokenA, epoch, ['invite']));
  await assertFails(redeem(alice, 'Bob', tokenA, epoch));
  await assertFails(redeem(alice, 'Alice', tokenA, epoch, ['invite', 'member'], { role: 'OWNER' }));
  await assertFails(redeem(alice, 'Alice', tokenB, epoch));
  await assertFails(redeem(alice, 'Alice', tokenC, epoch));

  const joins = await Promise.allSettled([
    redeem(alice, 'Alice', tokenA, epoch), redeem(bob, 'Bob', tokenA, epoch),
  ]);
  assert.equal(joins.filter(result => result.status === 'fulfilled').length, 1);
  const winner = joins[0].status === 'fulfilled' ? alice : bob;
  const winnerUid = winner === alice ? 'Alice' : 'Bob';
  assert.equal((await getDocFromServer(invite(owner, tokenA))).data().usedBy, winnerUid);
  assert.equal((await getDocFromServer(board(winner))).data().ownerUid, 'Owner');
  await assertFails(getDocsFromServer(scoped(winner, 'invites', epoch)));
  assert.equal((await getDocsFromServer(scoped(owner, 'invites', epoch))).size, 3);

  await deleteDoc(member(owner, winnerUid));
  await assertFails(getDocFromServer(board(winner)));
  await assertFails(redeem(winner, winnerUid, tokenA, epoch));
});

test('only one concurrent claimant wins and task changes respect current membership', async () => {
  const epoch = await publish(owner);
  await issue(tokenA, epoch);
  await issue(tokenB, epoch);
  await redeem(alice, 'Alice', tokenA, epoch);
  await redeem(bob, 'Bob', tokenB, epoch);

  const claims = await Promise.allSettled([change(alice, 'CLAIMED', 'Alice'), change(bob, 'CLAIMED', 'Bob')]);
  assert.equal(claims.filter(result => result.status === 'fulfilled').length, 1);
  const winner = claims[0].status === 'fulfilled' ? alice : bob;
  const winnerUid = winner === alice ? 'Alice' : 'Bob';
  const other = winner === alice ? bob : alice;
  assert.equal((await getDocFromServer(task(owner, 1))).data().assigneeUid, winnerUid);
  await assertFails(change(other, 'DONE', winnerUid));
  await assertFails(change(owner, 'DONE', winnerUid));
  await assertFails(change(owner, 'OPEN', null));

  await deleteDoc(member(owner, winnerUid));
  await assertFails(change(winner, 'DONE', winnerUid));
  await assertSucceeds(change(owner, 'OPEN', null));
  await assertSucceeds(change(owner, 'CLAIMED', 'Owner'));
  await assertSucceeds(change(owner, 'DONE', 'Owner'));
  await assertFails(change(owner, 'OPEN', null));
});

test('the deleted flag blocks family access while the creator can clean up', async () => {
  const epoch = await publish(owner);
  await issue(tokenA, epoch);
  await redeem(alice, 'Alice', tokenA, epoch);
  await assertFails(deleteDoc(board(owner)));
  await updateDoc(board(owner), { deletedAt: serverTimestamp() });
  await assertFails(getDocFromServer(board(alice)));
  await assertFails(getDocFromServer(task(alice, 1)));
  await assertFails(getDocsFromServer(scoped(alice, 'tasks', epoch)));
  await assertFails(change(owner, 'CLAIMED', 'Owner'));
  await assertFails(issue(tokenB, epoch));
  assert.equal((await getDocsFromServer(scoped(owner, 'tasks', epoch))).size, 1);
  await deleteDoc(task(owner, 1));
  await deleteDoc(member(owner, 'Alice'));
  await deleteDoc(invite(owner, tokenA));
  const batch = writeBatch(owner);
  batch.set(deletion(owner), { deletedAt: serverTimestamp() });
  batch.delete(board(owner));
  await assertSucceeds(batch.commit());
  assert.equal((await getDocFromServer(board(owner))).exists(), false);
});

test('subdocuments left by an early parent deletion never authorize a recreated board', async () => {
  const oldEpoch = await publish(owner, 2, [1, 2]);
  await issue(tokenA, oldEpoch);
  await issue(tokenB, oldEpoch);
  await redeem(alice, 'Alice', tokenA, oldEpoch);
  await updateDoc(board(owner), { deletedAt: serverTimestamp() });
  await deleteDoc(task(owner, 1));
  await omitDeletionReceipt();
  const newEpoch = await publish(owner);
  assert.ok(!newEpoch.isEqual(oldEpoch));
  assert.equal((await getDocsFromServer(scoped(owner, 'tasks', newEpoch))).size, 1);
  await assertFails(getDocFromServer(board(alice)));
  await assertFails(getDocFromServer(task(owner, 2)));
  await assertFails(getDocFromServer(invite(owner, tokenA)));
  await assertFails(redeem(bob, 'Bob', tokenB, oldEpoch));
  await assertFails(redeem(bob, 'Bob', tokenB, newEpoch));

  await issue(tokenC, newEpoch);
  await assertSucceeds(redeem(alice, 'Alice', tokenC, newEpoch));
  assert.equal((await getDocFromServer(member(owner, 'Alice'))).data().inviteId, tokenC);
});

test('a full-size board can be recreated without reading orphaned slots', async () => {
  const indices = [1, 2, 3, 4, 5, 6];
  const oldEpoch = await publish(owner, 6, indices);
  await updateDoc(board(owner), { deletedAt: serverTimestamp() });
  await omitDeletionReceipt();

  const newEpoch = await publish(owner, 6, indices);
  assert.equal((await getDocsFromServer(scoped(owner, 'tasks', newEpoch))).size, 6);
  await assertFails(getDocsFromServer(scoped(owner, 'tasks', oldEpoch)));
});

const savedTask = {
  sourceHazard: { roomRef: 'r1', roomType: 'HALLWAY', hazardCode: 'CABLE_TRIP' },
  title: 'Move the cable clear of the walkway', reason: 'A clear route is easier to navigate.',
  priority: 1, supplies: [], assistance: 'SELF', displayOrder: 1,
};

test('repository retry after a committed publish preserves the original tasks and their progress', async () => {
  const { createBoardRepository } = await import('../../src/board-repository.ts');
  const repository = createBoardRepository(owner, 'Owner');
  await repository.publish(boardId, [savedTask]);
  await change(owner, 'CLAIMED', 'Owner');
  await repository.publish(boardId, [{ ...savedTask, title: 'Later preview text' }]);

  const saved = (await getDocFromServer(task(owner, 1))).data();
  assert.equal(saved.title, savedTask.title);
  assert.equal(saved.status, 'CLAIMED');
  assert.equal(saved.assigneeUid, 'Owner');
});

test('a stale publication cannot recreate a board after the owner finishes deletion', async () => {
  const { createBoardRepository } = await import('../../src/board-repository.ts');
  const repository = createBoardRepository(owner, 'Owner');
  await repository.publish(boardId, [savedTask]);
  const epoch = (await getDocFromServer(board(owner))).data().createdAt;

  await repository.deleteBoard(boardId, epoch);

  await assert.rejects(repository.publish(boardId, [savedTask]), { name: 'BoardDeletedError' });
  await assertFails(publish(owner));
  assert.equal((await getDocFromServer(board(owner))).exists(), false);
  const receipt = (await getDocFromServer(deletion(owner))).data();
  assert.deepEqual(Object.keys(receipt), ['deletedAt']);
  assert.ok(receipt.deletedAt instanceof Timestamp);
});

test('the owner can read a deletion receipt but can write it only with physical board deletion', async () => {
  await assertFails(setDoc(deletion(owner), { deletedAt: serverTimestamp() }));
  const epoch = await publish(owner);
  await updateDoc(board(owner), { deletedAt: serverTimestamp() });
  await assertFails(deleteDoc(board(owner)));
  await assertFails(setDoc(deletion(owner), { deletedAt: serverTimestamp() }));

  const { createBoardRepository } = await import('../../src/board-repository.ts');
  await createBoardRepository(owner, 'Owner').deleteBoard(boardId, epoch);

  assert.equal((await assertSucceeds(getDocFromServer(deletion(owner)))).exists(), true);
  await assertFails(getDocFromServer(deletion(alice)));
  await assertFails(getDocsFromServer(collection(owner, 'boardDeletions')));
  await assertFails(updateDoc(deletion(owner), { deletedAt: serverTimestamp() }));
  await assertFails(deleteDoc(deletion(owner)));
});

test('repository resumes deletion after a published board is marked and partially cleaned', async () => {
  const { createBoardRepository } = await import('../../src/board-repository.ts');
  const repository = createBoardRepository(owner, 'Owner');
  const epoch = await publish(owner, 2, [1, 2]);
  await issue(tokenA, epoch);
  await redeem(alice, 'Alice', tokenA, epoch);
  await updateDoc(board(owner), { deletedAt: serverTimestamp() });
  await deleteDoc(task(owner, 1));

  await repository.deleteBoard(boardId, epoch);
  await repository.deleteBoard(boardId, epoch);

  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    assert.equal((await getDocFromServer(board(db))).exists(), false);
    for (const name of ['tasks', 'members', 'invites']) {
      assert.equal((await getDocsFromServer(collection(board(db), name))).size, 0);
    }
  });
});

test('a stale deletion action cannot tombstone a new board at the same ID', async () => {
  const { createBoardRepository } = await import('../../src/board-repository.ts');
  const repository = createBoardRepository(owner, 'Owner');
  const previous = await publish(owner);
  await omitDeletionReceipt();
  const current = await publish(owner);

  await assert.rejects(repository.deleteBoard(boardId, previous), /changed/);

  const active = (await getDocFromServer(board(owner))).data();
  assert.equal(active.deletedAt, null);
  assert.ok(active.createdAt.isEqual(current));
  assert.equal((await getDocsFromServer(scoped(owner, 'tasks', current))).size, 1);
});

test('a stale task action cannot change a new task in the same slot', async () => {
  const { createBoardRepository } = await import('../../src/board-repository.ts');
  const repository = createBoardRepository(owner, 'Owner');
  const previous = await publish(owner);
  await omitDeletionReceipt();
  const current = await publish(owner);

  await assertFails(repository.changeTask(boardId, 't1', 'claim', previous));
  assert.equal((await getDocFromServer(task(owner, 1))).data().status, 'OPEN');
  await assertSucceeds(repository.changeTask(boardId, 't1', 'claim', current));
  assert.equal((await getDocFromServer(task(owner, 1))).data().status, 'CLAIMED');
});
