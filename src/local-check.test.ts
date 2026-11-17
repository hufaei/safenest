import { describe, expect, it } from 'vitest';
import { createLocalCheckStore, type LocalCheckDependencies } from './local-check';
import { LocalDeviceError, type LocalDiagnostic } from './local-diagnostics';

const run = {
  output: { schemaVersion: 1 as const, observations: [
    { hazardCode: 'CABLE_TRIP' as const, evidence: 'A cable crosses the route.', certainty: 'VISIBLE' as const },
    { hazardCode: 'POOR_LIGHTING' as const, evidence: 'The visible route looks dim.', certainty: 'NEEDS_CHECK' as const },
  ], limitations: ['The full route is outside the view.'] },
  source: 'on_device', elapsedMs: 28, online: false, finishedAt: '2026-11-17T10:00:00.000Z',
};
const prepared = { dataUrl: 'data:image/jpeg;base64,processed', width: 1024, height: 768, originalBytes: 5000 };
const file = (name = 'room.png') => new File(['synthetic'], name, { type: 'image/png' });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function harness(overrides: Partial<LocalCheckDependencies> = {}) {
  const revoked: string[] = [];
  let url = 0;
  const store = createLocalCheckStore({
    isSupported: () => true,
    prepareDevice: async () => run,
    inspectPhoto: async () => run,
    preparePhoto: async () => prepared,
    createObjectURL: () => `blob:original-${++url}`,
    revokeObjectURL: value => { revoked.push(value); },
    ...overrides,
  });
  return { store, revoked };
}

// These contracts catch room-type merging, a premature photo gate, fabricated progress and leaked errors.
describe('local rooms and device readiness', () => {
  it('keeps four independently identified rooms even when all types are the same', () => {
    const { store } = harness();
    const ids = Array.from({ length: 4 }, () => store.addRoom('BATHROOM'));
    expect(new Set(ids).size).toBe(4);
    expect(ids.every(id => typeof id === 'string')).toBe(true);
    expect(store.addRoom('HALLWAY')).toBeUndefined();
    expect(store.getSnapshot().rooms.map(room => room.type)).toEqual(Array(4).fill('BATHROOM'));
    store.removeRoom(ids[1]!);
    const replacement = store.addRoom('BATHROOM');
    expect(ids).not.toContain(replacement);
    expect(store.getSnapshot().rooms).toHaveLength(4);
  });

  it('unlocks photos only after a successful probe and retains only actual progress callbacks', async () => {
    const probe = deferred<typeof run>();
    let progress!: (value: number) => void;
    const { store } = harness({ prepareDevice: onProgress => { progress = onProgress; return probe.promise; } });
    const id = store.addRoom('HALLWAY')!;
    expect(await store.choosePhoto(id, file())).toBe(false);
    expect(store.getSnapshot().rooms[0].photoError).toBe('PHOTO_LOCKED');
    const preparation = store.prepare();
    expect(store.getSnapshot()).toMatchObject({ busy: true, device: { status: 'preparing' } });
    expect(store.getSnapshot().device.progress).toBeUndefined();
    await Promise.resolve();
    progress(0.37);
    expect(store.getSnapshot().device.progress).toBe(0.37);
    expect(await store.choosePhoto(id, file())).toBe(false);
    probe.resolve(run);
    expect(await preparation).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ photosUnlocked: true, busy: false, device: { status: 'ready', progress: 0.37 } });
    progress(1);
    expect(store.getSnapshot().device.progress).toBe(0.37);
    expect(await store.choosePhoto(id, file())).toBe(true);
    expect(store.getSnapshot().rooms[0].photo).toMatchObject({ ...prepared, objectUrl: 'blob:original-1' });
  });

  it('distinguishes unsupported preparation from a safe preparation failure', async () => {
    for (const supported of [false, true]) {
      const { store } = harness({ isSupported: () => supported,
        prepareDevice: async () => { throw new Error('PRIVATE PROVIDER DETAILS'); } });
      const id = store.addRoom('HALLWAY')!;
      expect(await store.prepare()).toBe(false);
      expect(store.getSnapshot().device).toMatchObject(supported
        ? { status: 'failed', error: 'PREPARE_FAILED' }
        : { status: 'unsupported', error: 'UNSUPPORTED' });
      expect(await store.choosePhoto(id, file())).toBe(false);
      expect(JSON.stringify(store.getSnapshot())).not.toContain('PRIVATE');
    }
  });
});

async function readyRoom(overrides: Partial<LocalCheckDependencies> = {}) {
  const result = harness(overrides);
  const id = result.store.addRoom('HALLWAY')!;
  await result.store.prepare();
  await result.store.choosePhoto(id, file());
  return { ...result, id };
}

// These catch certainty-as-review conflation, model/manual merging and accidental cloud-sized local limits.
describe('observations and human review', () => {
  it('installs model observations as pending without changing the provider certainty or metadata', async () => {
    const { store, id } = await readyRoom();
    expect(await store.checkRoom(id)).toBe(true);
    const room = store.getSnapshot().rooms[0];
    expect(room.observations).toMatchObject([
      { source: 'MODEL', hazardCode: 'CABLE_TRIP', review: 'PENDING', certainty: 'VISIBLE', evidence: 'A cable crosses the route.' },
      { source: 'MODEL', hazardCode: 'POOR_LIGHTING', review: 'PENDING', certainty: 'NEEDS_CHECK' },
    ]);
    expect(new Set([id, room.photo!.id, ...room.observations.map(item => item.id)]).size).toBe(4);
    expect(room.limitations).toEqual(['The full route is outside the view.']);
    expect(room.lastCheck).toEqual({ source: 'on_device', elapsedMs: 28, online: false, finishedAt: '2026-11-17T10:00:00.000Z' });
    const item = room.observations[0];
    for (const status of ['CONFIRMED', 'REJECTED', 'NEEDS_CHECK', 'PENDING'] as const) {
      expect(store.review(id, item.id, status)).toBe(true);
      expect(store.getSnapshot().rooms[0].observations[0]).toMatchObject({ review: status, certainty: 'VISIBLE' });
    }
  });

  it('keeps one manual item per room and code without inventing model evidence or imposing a six-item total', async () => {
    const { store, id } = await readyRoom();
    await store.checkRoom(id);
    const codes = ['RUG_TRIP', 'CABLE_TRIP', 'BLOCKED_PATH', 'POSSIBLE_SLIP', 'POOR_LIGHTING', 'SUPPORT_CHECK'] as const;
    const ids = codes.map(code => store.addManual(id, code));
    expect(ids.every(value => typeof value === 'string')).toBe(true);
    const room = store.getSnapshot().rooms[0];
    expect(room.observations).toHaveLength(8);
    expect(room.observations.filter(item => item.source === 'USER')).toEqual(codes.map((hazardCode, index) => ({
      id: ids[index], source: 'USER', hazardCode, review: 'CONFIRMED',
    })));
    expect(store.addManual(id, 'CABLE_TRIP')).toBe(ids[1]);
    expect(store.getSnapshot().rooms[0].observations).toHaveLength(8);
    store.review(id, ids[1]!, 'REJECTED');
    expect(store.addManual(id, 'CABLE_TRIP')).toBe(ids[1]);
    expect(store.getSnapshot().rooms[0].observations.find(item => item.id === ids[1])?.review).toBe('PENDING');
  });

  it('publishes stable snapshots and changes reviewRevision only for review, room or photo changes', async () => {
    const { store } = harness();
    let notifications = 0;
    const unsubscribe = store.subscribe(() => { notifications++; });
    const before = store.getSnapshot();
    expect(store.getSnapshot()).toBe(before);
    const id = store.addRoom('HALLWAY')!;
    expect(before.rooms).toHaveLength(0);
    expect(notifications).toBe(1);
    const revision = store.getSnapshot().reviewRevision;
    store.setNeeds(['NIGHT_WALKING', 'MOBILITY_AID']);
    expect(store.getSnapshot().needs).toEqual(['NIGHT_WALKING', 'MOBILITY_AID']);
    store.setNeeds(['MOBILITY_AID']);
    expect(store.getSnapshot().needs).toEqual(['MOBILITY_AID']);
    store.setNeeds([]);
    expect(store.getSnapshot().needs).toEqual([]);
    expect(store.getSnapshot().reviewRevision).toBe(revision);
    await store.prepare();
    expect(store.getSnapshot().reviewRevision).toBe(revision);
    await store.choosePhoto(id, file());
    expect(store.getSnapshot().reviewRevision).toBeGreaterThan(revision);
    const afterPhoto = store.getSnapshot();
    const manual = store.addManual(id, 'RUG_TRIP')!;
    expect(store.getSnapshot().reviewRevision).toBe(afterPhoto.reviewRevision + 1);
    expect(afterPhoto.rooms[0].observations).toEqual([]);
    store.review(id, manual, 'REJECTED');
    expect(store.getSnapshot().reviewRevision).toBe(afterPhoto.reviewRevision + 2);
    const count = notifications;
    store.review(id, manual, 'REJECTED');
    store.removeRoom('missing');
    expect(notifications).toBe(count);
    unsubscribe();
    store.addRoom('BATHROOM');
    expect(notifications).toBe(count);
  });
});

// These catch destructive replacement, leaked original URLs and stale preprocessing overwriting newer work.
describe('photo replacement and lifecycle', () => {
  it('keeps legal work on invalid replacement and clears it atomically only after valid replacement consent', async () => {
    const { store, id, revoked } = await readyRoom({ preparePhoto: async value => {
      if (value.name === 'bad.png') throw new Error('PRIVATE FILE DETAILS');
      return { ...prepared, dataUrl: `data:image/jpeg;base64,${value.name}` };
    } });
    await store.checkRoom(id);
    store.addManual(id, 'RUG_TRIP');
    const before = store.getSnapshot().rooms[0];
    let confirmations = 0;
    const consent = () => { confirmations++; return true; };
    expect(await store.choosePhoto(id, file('bad.png'), consent)).toBe(false);
    const invalid = store.getSnapshot().rooms[0];
    expect(invalid.photo).toBe(before.photo);
    expect(invalid.observations).toBe(before.observations);
    expect(invalid.lastCheck).toBe(before.lastCheck);
    expect(invalid.photoError).toBe('PHOTO_INVALID');
    expect(confirmations).toBe(0);
    expect(revoked).toEqual([]);
    expect(JSON.stringify(store.getSnapshot())).not.toContain('PRIVATE');
    expect(await store.choosePhoto(id, file('new.png'), consent)).toBe(true);
    const after = store.getSnapshot().rooms[0];
    expect(confirmations).toBe(1);
    expect(after.photo?.id).not.toBe(before.photo?.id);
    expect(after.photo).toMatchObject({ objectUrl: 'blob:original-2', dataUrl: 'data:image/jpeg;base64,new.png' });
    expect(after.observations).toEqual([]);
    expect(after.limitations).toEqual([]);
    expect(after.lastCheck).toBeUndefined();
    expect(after.checkError).toBeUndefined();
    expect(after.photoError).toBeUndefined();
    expect(revoked).toEqual(['blob:original-1']);
  });

  it('finishes validation before asking for consent and releases a declined candidate', async () => {
    const image = deferred<typeof prepared>();
    const decision = deferred<boolean>();
    const asked = deferred<void>();
    let next = false;
    const { store, id, revoked } = await readyRoom({ preparePhoto: async () => next ? image.promise : prepared });
    store.addManual(id, 'RUG_TRIP');
    const before = store.getSnapshot().rooms[0];
    next = true;
    let confirmations = 0;
    const selection = store.choosePhoto(id, file('new.png'), () => {
      confirmations++; asked.resolve(undefined); return decision.promise;
    });
    expect(confirmations).toBe(0);
    expect(store.getSnapshot().rooms[0].loadingPhoto).toBe(true);
    image.resolve(prepared);
    await Promise.race([asked.promise, selection]);
    expect(confirmations).toBe(1);
    expect(store.getSnapshot().rooms[0].photo).toBe(before.photo);
    expect(store.getSnapshot().rooms[0].observations).toBe(before.observations);
    decision.resolve(false);
    expect(await selection).toBe(false);
    expect(store.getSnapshot().rooms[0]).toMatchObject({ photo: before.photo, observations: before.observations, loadingPhoto: false });
    expect(revoked).toEqual(['blob:original-2']);
  });

  it('preserves the photo when changing type and clears only that room’s derived work', async () => {
    const { store, id, revoked } = await readyRoom();
    const other = store.addRoom('HALLWAY')!;
    await store.choosePhoto(other, file());
    await store.checkRoom(id);
    await store.checkRoom(other);
    store.addManual(id, 'RUG_TRIP');
    const before = store.getSnapshot();
    expect(store.changeRoomType(id, 'BATHROOM')).toBe(true);
    const after = store.getSnapshot();
    expect(after.rooms[0]).toMatchObject({ type: 'BATHROOM', photo: before.rooms[0].photo, observations: [], limitations: [] });
    expect(after.rooms[0].lastCheck).toBeUndefined();
    expect(after.rooms[1]).toBe(before.rooms[1]);
    expect(revoked).toEqual([]);
    const revision = after.reviewRevision;
    store.changeRoomType(id, 'BATHROOM');
    expect(store.getSnapshot().reviewRevision).toBe(revision);
  });

  it('ignores a superseded photo decode failure after a newer selection succeeds', async () => {
    const slow = deferred<typeof prepared>();
    const { store, id, revoked } = await readyRoom({ preparePhoto: async value => value.name === 'slow.png' ? slow.promise : prepared });
    const stale = store.choosePhoto(id, file('slow.png'), () => true);
    expect(await store.choosePhoto(id, file('new.png'), () => true)).toBe(true);
    const installed = store.getSnapshot();
    slow.reject(new Error('PRIVATE STALE DETAILS'));
    expect(await stale).toBe(false);
    expect(store.getSnapshot()).toBe(installed);
    expect(revoked).toEqual(['blob:original-1']);
  });

  it.each(['remove', 'type', 'dispose', 'supersede'] as const)('releases a pending replacement when %s invalidates it', async action => {
    const decision = deferred<boolean>();
    const asked = deferred<void>();
    const { store, id, revoked } = await readyRoom();
    let confirmations = 0;
    const selection = store.choosePhoto(id, file('candidate.png'), () => {
      confirmations++; asked.resolve(undefined); return decision.promise;
    });
    await Promise.race([asked.promise, selection]);
    expect(confirmations).toBe(1);
    if (action === 'remove') store.removeRoom(id);
    if (action === 'type') store.changeRoomType(id, 'BATHROOM');
    if (action === 'dispose') store.dispose();
    if (action === 'supersede') await store.choosePhoto(id, file('newer.png'), () => true);
    expect(revoked).toContain('blob:original-2');
    const current = store.getSnapshot();
    decision.resolve(true);
    expect(await selection).toBe(false);
    expect(store.getSnapshot()).toBe(current);
  });

  it('clears owned private references and URLs on dispose and makes the store unusable', async () => {
    const { store, id, revoked } = await readyRoom();
    await store.checkRoom(id);
    const manual = store.addManual(id, 'RUG_TRIP')!;
    store.setNeeds(['NIGHT_WALKING']);
    store.dispose();
    const disposed = store.getSnapshot();
    expect(disposed).toMatchObject({ rooms: [], needs: [], photosUnlocked: false, device: { status: 'idle' } });
    expect(disposed.device.probe).toBeUndefined();
    expect(revoked).toEqual(['blob:original-1']);
    expect(store.addRoom('HALLWAY')).toBeUndefined();
    expect(await store.prepare()).toBe(false);
    expect(await store.checkRoom(id)).toBe(false);
    expect(await store.choosePhoto(id, file())).toBe(false);
    expect(store.review(id, manual, 'CONFIRMED')).toBe(false);
    store.setNeeds(['MOBILITY_AID']);
    store.dispose();
    expect(store.getSnapshot()).toBe(disposed);
    expect(revoked).toEqual(['blob:original-1']);
  });

  it('keeps photos and reviewed work through successful or failed re-preparation', async () => {
    let supported = true;
    let fail = false;
    const { store, id } = await readyRoom({ isSupported: () => supported, prepareDevice: async () => {
      if (fail) throw new Error('PRIVATE');
      return run;
    } });
    await store.checkRoom(id);
    const manual = store.addManual(id, 'RUG_TRIP')!;
    store.review(id, manual, 'NEEDS_CHECK');
    const before = store.getSnapshot();
    expect(await store.prepare()).toBe(true);
    expect(store.getSnapshot().rooms).toBe(before.rooms);
    fail = true;
    expect(await store.prepare()).toBe(false);
    expect(store.getSnapshot().rooms).toBe(before.rooms);
    expect(await store.choosePhoto(id, file('replacement.png'), () => true)).toBe(false);
    expect(store.getSnapshot().rooms[0].photo).toBe(before.rooms[0].photo);
    expect(store.getSnapshot().rooms[0].observations).toBe(before.rooms[0].observations);
    supported = false;
    expect(await store.prepare()).toBe(false);
    expect(store.getSnapshot().rooms[0].photo).toBe(before.rooms[0].photo);
    expect(store.getSnapshot().rooms[0].observations).toBe(before.rooms[0].observations);
    expect(store.getSnapshot().reviewRevision).toBe(before.reviewRevision);
    expect(store.getSnapshot().photosUnlocked).toBe(true);
  });
});

// These catch rejected-response races, lost human review and accidentally overlapping physical model calls.
describe('inference recovery and concurrency', () => {
  it('locks only the running room’s old model review and retains manual work when a rerun succeeds', async () => {
    const pending = deferred<typeof run>();
    let wait = false;
    const { store, id } = await readyRoom({ inspectPhoto: async (dataUrl, type) => {
      expect(dataUrl).toBe(prepared.dataUrl);
      expect(type).toBe('HALLWAY');
      return wait ? pending.promise : run;
    } });
    const other = store.addRoom('HALLWAY')!;
    await store.choosePhoto(other, file());
    await store.checkRoom(id);
    await store.checkRoom(other);
    const before = store.getSnapshot().rooms[0];
    store.review(id, before.observations[0].id, 'CONFIRMED');
    const manual = store.addManual(id, 'RUG_TRIP')!;
    wait = true;
    const rerun = store.checkRoom(id);
    expect(store.getSnapshot()).toMatchObject({ busy: true, checkingRoomId: id });
    expect(store.review(id, before.observations[0].id, 'REJECTED')).toBe(false);
    expect(store.review(other, store.getSnapshot().rooms[1].observations[0].id, 'CONFIRMED')).toBe(true);
    expect(store.review(id, manual, 'NEEDS_CHECK')).toBe(true);
    const addedDuringRun = store.addManual(id, 'SUPPORT_CHECK')!;
    expect(store.getSnapshot().rooms[0].observations[0].review).toBe('CONFIRMED');
    pending.resolve(run);
    expect(await rerun).toBe(true);
    const after = store.getSnapshot();
    const model = after.rooms[0].observations.filter(item => item.source === 'MODEL');
    expect(model.map(item => item.review)).toEqual(['PENDING', 'PENDING']);
    expect(model.every(item => !before.observations.some(old => old.id === item.id))).toBe(true);
    expect(after.rooms[0].observations.find(item => item.id === manual)?.review).toBe('NEEDS_CHECK');
    expect(after.rooms[0].observations.find(item => item.id === addedDuringRun)?.review).toBe('CONFIRMED');
    expect(after.rooms[1].observations[0].review).toBe('CONFIRMED');
  });

  it('retains all successful work on failure and recovers with one explicit retry action', async () => {
    let inspections = 0;
    let preparations = 0;
    const { store, id } = await readyRoom({ prepareDevice: async () => { preparations++; return run; },
      inspectPhoto: async () => {
        inspections++;
        if (inspections === 2) throw new Error('PRIVATE MODEL RESPONSE');
        return run;
      } });
    await store.checkRoom(id);
    const model = store.getSnapshot().rooms[0].observations[0].id;
    store.review(id, model, 'CONFIRMED');
    const manual = store.addManual(id, 'RUG_TRIP')!;
    const before = store.getSnapshot();
    expect(await store.checkRoom(id)).toBe(false);
    const failed = store.getSnapshot();
    expect(failed.rooms[0].observations).toBe(before.rooms[0].observations);
    expect(failed.rooms[0].lastCheck).toBe(before.rooms[0].lastCheck);
    expect(failed.rooms[0].photo).toBe(before.rooms[0].photo);
    expect(failed.rooms[0].checkError).toBe('CHECK_FAILED');
    expect(failed.device).toMatchObject({ status: 'failed', error: 'CHECK_FAILED' });
    expect(failed.rooms[0].checkDiagnostic).toEqual({ operation: 'PHOTO', stage: 'UNKNOWN', rule: 'UNEXPECTED_FAILURE' });
    expect(failed.device.diagnostic).toEqual(failed.rooms[0].checkDiagnostic);
    expect(failed.reviewRevision).toBe(before.reviewRevision);
    expect(inspections).toBe(2);
    expect(preparations).toBe(1);
    expect(JSON.stringify(failed)).not.toContain('PRIVATE');
    expect(await store.checkRoom(id)).toBe(true);
    expect(inspections).toBe(3);
    expect(preparations).toBe(2);
    expect(store.getSnapshot().rooms[0].checkError).toBeUndefined();
    expect(store.getSnapshot().rooms[0].checkDiagnostic).toBeUndefined();
    expect(store.getSnapshot().device.diagnostic).toBeUndefined();
    expect(store.getSnapshot().rooms[0].observations.find(item => item.id === manual)?.review).toBe('CONFIRMED');
  });

  it.each([true, false])('retains old work when retry preparation fails (supported=%s)', async supportedOnRetry => {
    let supported = true;
    let prepareFails = false;
    let inspectFails = false;
    const { store, id } = await readyRoom({ isSupported: () => supported,
      prepareDevice: async () => { if (prepareFails) throw new Error('PRIVATE'); return run; },
      inspectPhoto: async () => { if (inspectFails) throw new Error('PRIVATE'); return run; } });
    await store.checkRoom(id);
    store.addManual(id, 'RUG_TRIP');
    const before = store.getSnapshot().rooms[0];
    inspectFails = true;
    await store.checkRoom(id);
    supported = supportedOnRetry;
    prepareFails = true;
    expect(await store.checkRoom(id)).toBe(false);
    const after = store.getSnapshot().rooms[0];
    expect(after.observations).toBe(before.observations);
    expect(after.lastCheck).toBe(before.lastCheck);
    expect(after.checkError).toBe(supportedOnRetry ? 'PREPARE_FAILED' : 'UNSUPPORTED');
    expect(after.checkDiagnostic).toEqual(supportedOnRetry
      ? { operation: 'PREPARATION', stage: 'UNKNOWN', rule: 'UNEXPECTED_FAILURE' }
      : { operation: 'PREPARATION', stage: 'AVAILABILITY', rule: 'UNSUPPORTED' });
  });

  it.each([
    { operation: 'PREPARATION', stage: 'SDK_INITIALIZATION', rule: 'NOT_SUPPORTED' },
    { operation: 'SYNTHETIC_PROBE', stage: 'VALIDATION', rule: 'CATEGORY_CERTAINTY', path: '$.observations[0].certainty' },
  ] as const)('identifies a failed retry before photo inference and preserves previous work ($operation)', async diagnostic => {
    let retry = false;
    let inspections = 0;
    const { store, id } = await readyRoom({ prepareDevice: async () => {
      if (retry) throw new LocalDeviceError(diagnostic);
      return run;
    }, inspectPhoto: async () => {
      if (++inspections > 1) throw new LocalDeviceError({ operation: 'PHOTO', stage: 'JSON_PARSE', rule: 'JSON_SYNTAX', path: '$' });
      return run;
    } });
    await store.checkRoom(id);
    store.review(id, store.getSnapshot().rooms[0].observations[0].id, 'CONFIRMED');
    store.addManual(id, 'RUG_TRIP');
    const before = store.getSnapshot().rooms[0];
    await store.checkRoom(id);
    retry = true;
    expect(await store.checkRoom(id)).toBe(false);
    const state = store.getSnapshot();
    expect(inspections).toBe(2);
    expect(state.device.diagnostic).toEqual(diagnostic);
    expect(state.rooms[0].checkDiagnostic).toEqual(diagnostic);
    expect(state.rooms[0].checkError).toBe(diagnostic.stage === 'VALIDATION' ? 'INVALID_LOCAL_RESULT' : 'PREPARE_FAILED');
    expect(state.rooms[0].photo).toBe(before.photo);
    expect(state.rooms[0].observations).toBe(before.observations);
    expect(state.rooms[0].lastCheck).toBe(before.lastCheck);
  });

  it('keeps only whitelisted diagnostic fields in failure snapshots', async () => {
    const diagnostic = { operation: 'PHOTO', stage: 'VALIDATION', rule: 'TEXT_LENGTH',
      path: '$.PRIVATE_SENTINEL', actual: 2_000_000, limit: Infinity, message: 'PRIVATE_SENTINEL' } as unknown as LocalDiagnostic;
    const failure = Object.assign(new LocalDeviceError(diagnostic), { privateDetail: 'PRIVATE_SENTINEL', cause: new Error('PRIVATE_SENTINEL') });
    const { store, id } = await readyRoom({ inspectPhoto: async () => { throw failure; } });
    await store.checkRoom(id);
    expect(store.getSnapshot().rooms[0].checkDiagnostic).toEqual({ operation: 'PHOTO', stage: 'VALIDATION', rule: 'TEXT_LENGTH', actual: 1_000_000 });
    expect(JSON.stringify(store.getSnapshot())).not.toContain('PRIVATE_SENTINEL');
  });

  for (const outcome of ['success', 'error'] as const) {
    it.each(['photo', 'type', 'remove'] as const)(`ignores stale inference ${outcome} after %s without freeing its physical slot early`, async change => {
      const pending = deferred<typeof run>();
      let inspections = 0;
      let preparations = 0;
      const { store, id } = await readyRoom({ prepareDevice: async () => { preparations++; return run; },
        inspectPhoto: async () => { inspections++; return inspections === 1 ? pending.promise : run; } });
      const checking = store.checkRoom(id);
      if (change === 'photo') await store.choosePhoto(id, file('new.png'), () => true);
      if (change === 'type') store.changeRoomType(id, 'BATHROOM');
      let target = id;
      if (change === 'remove') {
        store.removeRoom(id);
        target = store.addRoom('HALLWAY')!;
        await store.choosePhoto(target, file('other.png'));
      }
      store.addManual(target, 'RUG_TRIP');
      const afterChange = store.getSnapshot();
      expect(afterChange.busy).toBe(true);
      expect(await store.checkRoom(target)).toBe(false);
      expect(await store.prepare()).toBe(false);
      expect(inspections).toBe(1);
      expect(preparations).toBe(1);
      if (outcome === 'success') pending.resolve(run);
      else pending.reject(new Error('PRIVATE STALE RESPONSE'));
      expect(await checking).toBe(false);
      expect(store.getSnapshot().busy).toBe(false);
      expect(store.getSnapshot().rooms).toBe(afterChange.rooms);
      expect(store.getSnapshot().reviewRevision).toBe(afterChange.reviewRevision);
      expect(await store.checkRoom(target)).toBe(true);
      expect(inspections).toBe(2);
    });
  }

  it.each(['success', 'error'] as const)('does not republish or retain private work after disposed inference %s', async outcome => {
    const pending = deferred<typeof run>();
    const { store, id } = await readyRoom({ inspectPhoto: () => pending.promise });
    const checking = store.checkRoom(id);
    store.dispose();
    const disposed = store.getSnapshot();
    let updates = 0;
    store.subscribe(() => { updates++; });
    if (outcome === 'success') pending.resolve(run);
    else pending.reject(new Error('PRIVATE'));
    expect(await checking).toBe(false);
    expect(store.getSnapshot()).toBe(disposed);
    expect(updates).toBe(0);
  });

  it('does not start preparation when a support check resolves after disposal', async () => {
    const supported = deferred<boolean>();
    let preparations = 0;
    const { store } = harness({ isSupported: () => supported.promise, prepareDevice: async () => { preparations++; return run; } });
    const preparing = store.prepare();
    store.dispose();
    const disposed = store.getSnapshot();
    supported.resolve(true);
    expect(await preparing).toBe(false);
    expect(preparations).toBe(0);
    expect(store.getSnapshot()).toBe(disposed);
  });

  it('ignores progress and results from a probe disposed while physically running', async () => {
    const pending = deferred<typeof run>();
    const started = deferred<void>();
    let progress!: (value: number) => void;
    const { store } = harness({ prepareDevice: onProgress => { progress = onProgress; started.resolve(undefined); return pending.promise; } });
    const preparing = store.prepare();
    await started.promise;
    store.dispose();
    const disposed = store.getSnapshot();
    progress(0.6);
    pending.resolve(run);
    expect(await preparing).toBe(false);
    expect(store.getSnapshot()).toBe(disposed);
  });
});
