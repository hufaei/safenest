import { describe, expect, it, vi } from 'vitest';
import { HAZARD_CODES, type CloudPlanInput, type HazardCode } from './contracts';
import { confirmedPlanItems, createImprovementPlanStore, type CloudPlanResult } from './improvement-plan';
import { createLocalCheckStore } from './local-check';

function localCheck() {
  const run = {
    output: { schemaVersion: 1 as const, observations: [
      { hazardCode: 'POOR_LIGHTING' as const, evidence: 'private lighting evidence', certainty: 'NEEDS_CHECK' as const },
      { hazardCode: 'CABLE_TRIP' as const, evidence: 'private cable evidence', certainty: 'VISIBLE' as const },
      { hazardCode: 'POSSIBLE_SLIP' as const, evidence: 'private floor evidence', certainty: 'NEEDS_CHECK' as const },
      { hazardCode: 'SUPPORT_CHECK' as const, evidence: 'private support evidence', certainty: 'NEEDS_CHECK' as const },
    ], limitations: ['private boundary'] },
    source: 'on_device', elapsedMs: 1, online: false, finishedAt: '2026-11-17T10:00:00.000Z',
  };
  return createLocalCheckStore({
    isSupported: () => true, prepareDevice: async () => run, inspectPhoto: async () => run,
    preparePhoto: async () => ({ dataUrl: 'data:image/jpeg;base64,PRIVATE', width: 10, height: 10, originalBytes: 1 }),
    createObjectURL: () => 'blob:private-photo', revokeObjectURL: () => {},
  });
}

async function addRoom(local: ReturnType<typeof localCheck>, codes: readonly HazardCode[] = []) {
  if (!local.getSnapshot().photosUnlocked) await local.prepare();
  const roomId = local.addRoom('BATHROOM')!;
  await local.choosePhoto(roomId, new File(['private'], 'private-filename.jpg', { type: 'image/jpeg' }));
  return { roomId, ids: codes.map(code => local.addManual(roomId, code)!) };
}

function cloudResult(input: CloudPlanInput, priorities: readonly number[] = []): CloudPlanResult {
  return { output: { schemaVersion: 1, tasks: input.hazards.map(({ ref, roomType, hazardCode }, i) => ({
    ref, roomType, priority: priorities[i] ?? 2,
    action: `Action for ${ref}`, reason: `Reason for ${ref}`, supplies: ['task light'],
    assistance: hazardCode === 'SUPPORT_CHECK' ? 'PROFESSIONAL_CHECK' : 'SELF',
  })) }, source: 'in_cloud', elapsedMs: 1 };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('plan consent and review state', () => {
  it('previews and sends only confirmed category fields after explicit consent', async () => {
    const local = localCheck();
    const { roomId } = await addRoom(local);
    await local.checkRoom(roomId);
    const [lighting, pending, later, rejected] = local.getSnapshot().rooms[0].observations;
    local.review(roomId, later.id, 'NEEDS_CHECK');
    local.review(roomId, rejected.id, 'REJECTED');
    const send = vi.fn(async (input: CloudPlanInput, canSend: () => boolean) => {
      expect(canSend()).toBe(true);
      return cloudResult(input);
    });
    const plan = createImprovementPlanStore(local, send);
    expect(plan.openPreview()).toBe(false);
    expect(await plan.generate()).toBe(false);

    local.review(roomId, lighting.id, 'CONFIRMED');
    const manual = local.addManual(roomId, 'RUG_TRIP')!;
    local.setNeeds(['NIGHT_WALKING']);
    expect(confirmedPlanItems(local.getSnapshot().rooms)).toEqual([
      { observationId: lighting.id, roomId, roomType: 'BATHROOM', hazardCode: 'POOR_LIGHTING' },
      { observationId: manual, roomId, roomType: 'BATHROOM', hazardCode: 'RUG_TRIP' },
    ]);
    expect(plan.toggleItem(pending.id)).toBe(false);
    expect(plan.toggleItem(lighting.id)).toBe(false);
    expect(await plan.generate()).toBe(false);
    expect(plan.openPreview()).toBe(true);
    const input = { schemaVersion: 1, hazards: [
      { ref: 'h1', roomType: 'BATHROOM', hazardCode: 'POOR_LIGHTING' },
      { ref: 'h2', roomType: 'BATHROOM', hazardCode: 'RUG_TRIP' },
    ] };
    expect(plan.getSnapshot().preview?.input).toEqual(input);
    expect(send).not.toHaveBeenCalled();
    expect(await plan.generate()).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith(input, expect.any(Function), expect.any(AbortSignal));
  });

  it('requires an explicit selection above six and maps same-type rooms separately', async () => {
    const local = localCheck();
    const first = await addRoom(local, HAZARD_CODES);
    const second = await addRoom(local, ['RUG_TRIP']);
    const send = vi.fn(async (input: CloudPlanInput) => cloudResult(input));
    const plan = createImprovementPlanStore(local, send);
    expect(plan.getSnapshot().selection).toEqual([]);
    expect(plan.openPreview()).toBe(false);
    const [included, ...remaining] = first.ids;
    const [sameCategory] = second.ids;
    for (const id of [sameCategory, ...remaining]) expect(plan.toggleItem(id)).toBe(true);
    expect(plan.toggleItem(included)).toBe(false);
    expect(plan.toggleItem(remaining[0])).toBe(true);
    expect(plan.toggleItem(included)).toBe(true);
    expect(plan.openPreview()).toBe(true);
    const preview = plan.getSnapshot().preview!;
    expect(preview.items.map(item => item.observationId)).toEqual([included, ...remaining.slice(1), sameCategory]);
    expect(preview.input.hazards.map(hazard => hazard.ref)).toEqual(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
    expect(await plan.generate()).toBe(true);
    const actions = plan.getSnapshot().draft!.actions;
    expect(new Set(actions.map(action => action.roomRef)).size).toBe(2);
    expect(actions.filter(action => action.item.hazardCode === 'RUG_TRIP').map(action => [action.roomRef, action.item.roomId]))
      .toEqual([['r1', first.roomId], ['r2', second.roomId]]);
    expect(confirmedPlanItems(local.getSnapshot().rooms)).toHaveLength(7);
  });

  it('blocks a stale delivery after a review change during transport preparation', async () => {
    const local = localCheck();
    const { roomId, ids: [id] } = await addRoom(local, ['RUG_TRIP']);
    const ready = deferred<void>();
    const deliver = vi.fn(cloudResult);
    const aborted = vi.fn();
    const plan = createImprovementPlanStore(local, async (input: CloudPlanInput, canSend: () => boolean, signal: AbortSignal) => {
      signal?.addEventListener('abort', aborted);
      await ready.promise;
      if (!canSend()) throw new Error('Stale');
      return deliver(input);
    });
    plan.openPreview();
    const generating = plan.generate();
    local.review(roomId, id, 'NEEDS_CHECK');
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(plan.getSnapshot()).toMatchObject({ busy: true, preview: undefined });
    ready.resolve();
    expect(await generating).toBe(false);
    expect(deliver).not.toHaveBeenCalled();
    expect(plan.getSnapshot()).toMatchObject({ busy: false, draft: undefined, error: 'STALE' });
  });

  it('discards an already delivered reply after selection changes and holds the slot until it settles', async () => {
    const local = localCheck();
    const { ids: [first, second] } = await addRoom(local, HAZARD_CODES);
    await addRoom(local, ['RUG_TRIP']);
    const pending = deferred<CloudPlanResult>();
    const send = vi.fn((input: CloudPlanInput, canSend: () => boolean, _signal: AbortSignal) => {
      expect(canSend()).toBe(true);
      expect(input.hazards).toHaveLength(1);
      return pending.promise;
    });
    const plan = createImprovementPlanStore(local, send);
    plan.toggleItem(first);
    plan.openPreview();
    const input = plan.getSnapshot().preview!.input;
    const generating = plan.generate();
    expect(await plan.generate()).toBe(false);
    const revision = local.getSnapshot().reviewRevision;
    plan.toggleItem(second);
    expect(send.mock.calls[0]?.[2]).toHaveProperty('aborted', true);
    expect(local.getSnapshot().reviewRevision).toBe(revision);
    expect(plan.getSnapshot()).toMatchObject({ busy: true, preview: undefined, selection: [first, second] });
    expect(plan.openPreview()).toBe(false);
    pending.resolve(cloudResult(input));
    expect(await generating).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(plan.getSnapshot()).toMatchObject({ busy: false, draft: undefined, error: 'STALE' });
    expect(plan.openSharingPreview()).toBe(false);
    expect(plan.openPreview()).toBe(true);
    expect(plan.getSnapshot().preview?.input.hazards).toHaveLength(2);
  });

  it.each(['closePreview', 'dispose'] as const)('revokes transport consent on %s but keeps it active across needs changes', async invalidate => {
    const local = localCheck();
    await addRoom(local, ['RUG_TRIP']);
    const pending = deferred<CloudPlanResult>();
    const onAbort = vi.fn();
    const send = vi.fn((_input: CloudPlanInput, canSend: () => boolean, signal: AbortSignal) => {
      signal?.addEventListener('abort', () => onAbort(canSend()));
      return pending.promise;
    });
    const plan = createImprovementPlanStore(local, send);
    plan.openPreview();
    const generating = plan.generate();
    const [input, canSend, signal] = send.mock.calls[0];
    local.setNeeds(['NIGHT_WALKING']);
    expect(canSend()).toBe(true);
    expect(signal).toHaveProperty('aborted', false);
    plan[invalidate]();
    expect(onAbort).toHaveBeenCalledExactlyOnceWith(false);
    pending.resolve(cloudResult(input));
    expect(await generating).toBe(false);
    expect(plan.getSnapshot().draft).toBeUndefined();
    expect(plan.getSnapshot().error).toBeUndefined();
  });

  it('rejects an invalid cloud response without affecting local review and requires a fresh confirmation to retry', async () => {
    const local = localCheck();
    await addRoom(local, ['RUG_TRIP', 'CABLE_TRIP']);
    const before = local.getSnapshot();
    const send = vi.fn(async (input: CloudPlanInput) => cloudResult(input));
    send.mockImplementationOnce(async input => {
      const result = cloudResult(input);
      result.output.tasks[1].ref = 'h1';
      return result;
    });
    const plan = createImprovementPlanStore(local, send);
    plan.openPreview();
    expect(await plan.generate()).toBe(false);
    expect(plan.getSnapshot()).toMatchObject({ busy: false, error: 'FAILED' });
    expect(plan.getSnapshot().draft).toBeUndefined();
    expect(local.getSnapshot()).toBe(before);
    expect(await plan.generate()).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    plan.openPreview();
    expect(await plan.generate()).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('ranks across rooms by cloud priority and any local need, preserving response order on ties', async () => {
    const local = localCheck();
    const first = await addRoom(local, ['SUPPORT_CHECK', 'POOR_LIGHTING', 'POSSIBLE_SLIP']);
    await addRoom(local, ['CABLE_TRIP', 'RUG_TRIP']);
    const send = vi.fn(async (input: CloudPlanInput) => {
      const result = cloudResult(input, [2, 2, 1, 3, 2]);
      const [first, second, ...rest] = result.output.tasks;
      result.output.tasks = [second, first, ...rest];
      return result;
    });
    const plan = createImprovementPlanStore(local, send);
    const order = () => plan.getSnapshot().draft?.actions.map(action => action.ref);
    plan.openPreview();
    expect(await plan.generate()).toBe(true);
    expect(order()).toEqual(['h3', 'h2', 'h1', 'h5', 'h4']);
    expect(plan.openSharingPreview()).toBe(true);
    local.setNeeds(['NIGHT_WALKING']);
    expect(order()).toEqual(['h3', 'h2', 'h5', 'h1', 'h4']);
    expect(plan.getSnapshot().sharingPreview).toBe(false);
    local.setNeeds(['NIGHT_WALKING', 'MOBILITY_AID']);
    expect(order()).toEqual(['h3', 'h2', 'h1', 'h5', 'h4']);
    local.setNeeds(['MOBILITY_AID']);
    expect(order()).toEqual(['h3', 'h1', 'h5', 'h2', 'h4']);
    local.setNeeds([]);
    expect(order()).toEqual(['h3', 'h2', 'h1', 'h5', 'h4']);
    expect(send).toHaveBeenCalledTimes(1);

    expect(plan.openSharingPreview()).toBe(true);
    local.changeRoomType(first.roomId, 'HALLWAY');
    expect(plan.getSnapshot()).toMatchObject({ draft: undefined, sharingPreview: false });
    expect(plan.openSharingPreview()).toBe(false);
  });
});
