import { parsePlan, requireSource, type CloudPlanInput, type HazardCode, type Plan, type RoomType } from './contracts';
import type { LocalCheckStore, LocalRoom, Need } from './local-check';

export type PlanItem = { observationId: string; roomId: string; roomType: RoomType; hazardCode: HazardCode };
export type CloudPlanResult = { output: Plan; source: 'in_cloud'; elapsedMs: number };
export type PlanAction = Plan['tasks'][number] & { item: PlanItem; roomRef: string };
type PlanPreview = { input: CloudPlanInput; items: readonly PlanItem[]; reviewRevision: number };
type PlanDraft = { reviewRevision: number; actions: readonly PlanAction[]; source: 'in_cloud'; elapsedMs: number };
export type ImprovementPlanState = {
  selection: readonly string[];
  preview?: PlanPreview;
  draft?: PlanDraft;
  busy: boolean;
  error?: 'FAILED' | 'STALE';
  sharingPreview: boolean;
};

const MAX_ITEMS = 6;
const needsMatch: Record<Need, readonly HazardCode[]> = {
  NIGHT_WALKING: ['POOR_LIGHTING', 'BLOCKED_PATH', 'RUG_TRIP', 'CABLE_TRIP'],
  MOBILITY_AID: ['BLOCKED_PATH', 'RUG_TRIP', 'CABLE_TRIP', 'SUPPORT_CHECK'],
};

export function confirmedPlanItems(rooms: readonly LocalRoom[]): PlanItem[] {
  return rooms.flatMap(room => room.observations.filter(item => item.review === 'CONFIRMED').map(item => ({
    observationId: item.id, roomId: room.id, roomType: room.type, hazardCode: item.hazardCode,
  })));
}

function rankDraft(draft: PlanDraft, needs: readonly Need[]): PlanDraft {
  const matches = (item: PlanItem) => needs.some(need => needsMatch[need].includes(item.hazardCode));
  return { ...draft, actions: [...draft.actions].sort((a, b) =>
    a.priority - b.priority || Number(matches(b.item)) - Number(matches(a.item))) };
}

export function createImprovementPlanStore(
  local: Pick<LocalCheckStore, 'getSnapshot' | 'subscribe'>,
  send: (input: CloudPlanInput, canSend: () => boolean, signal: AbortSignal) => Promise<CloudPlanResult>,
) {
  let snapshot: ImprovementPlanState = { selection: [], busy: false, sharingPreview: false };
  let localState = local.getSnapshot();
  let originalDraft: PlanDraft | undefined;
  let activeRequest: AbortController | undefined;
  let disposed = false;
  const listeners = new Set<() => void>();

  function publish(next: ImprovementPlanState) {
    if (disposed) return;
    snapshot = next;
    listeners.forEach(listener => listener());
  }

  function invalidate(selection: readonly string[]) {
    activeRequest?.abort();
    originalDraft = undefined;
    const error = snapshot.preview || snapshot.draft || snapshot.busy ? 'STALE' : undefined;
    publish({ selection, busy: snapshot.busy, draft: undefined, preview: undefined, sharingPreview: false, error });
  }

  const unsubscribeLocal = local.subscribe(() => {
    const previous = localState;
    localState = local.getSnapshot();
    if (localState.reviewRevision !== previous.reviewRevision) {
      const confirmed = confirmedPlanItems(localState.rooms);
      const selection = confirmed.length > MAX_ITEMS
        ? snapshot.selection.filter(id => confirmed.some(item => item.observationId === id)) : [];
      invalidate(selection);
    } else if (localState.needs !== previous.needs && originalDraft) {
      publish({ ...snapshot, draft: rankDraft(originalDraft, localState.needs), sharingPreview: false });
    }
  });

  async function generate() {
    const { preview, busy } = snapshot;
    if (disposed || busy || !preview) return false;
    const controller = new AbortController();
    activeRequest = controller;
    const canSend = () => !disposed && !controller.signal.aborted && snapshot.preview === preview &&
      local.getSnapshot().reviewRevision === preview.reviewRevision;
    publish({ ...snapshot, busy: true, error: undefined, sharingPreview: false });
    let draft: PlanDraft | undefined;
    try {
      if (canSend()) {
        const result = await send(preview.input, canSend, controller.signal);
        if (canSend()) {
          requireSource(result.source, 'in_cloud');
          if (!Number.isFinite(result.elapsedMs) || result.elapsedMs < 0) throw new Error('Invalid plan duration.');
          const output = parsePlan(JSON.stringify(result.output), preview.input);
          const roomIds = [...new Set(preview.items.map(item => item.roomId))];
          const actions = output.tasks.map(task => {
            const index = preview.input.hazards.findIndex(hazard => hazard.ref === task.ref);
            const item = preview.items[index];
            return { ...task, item, roomRef: `r${roomIds.indexOf(item.roomId) + 1}` };
          });
          draft = { reviewRevision: preview.reviewRevision, actions, source: result.source, elapsedMs: result.elapsedMs };
        }
      }
    } catch {
      // Provider and validation failures share the same safe public error.
    }

    const current = canSend();
    activeRequest = undefined;
    if (!current || !draft) {
      publish({ ...snapshot, busy: false, preview: undefined, error: current ? 'FAILED' : snapshot.error });
      return false;
    }
    originalDraft = draft;
    publish({ ...snapshot, busy: false, preview: undefined, draft: rankDraft(draft, localState.needs) });
    return true;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      if (!disposed) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    toggleItem: (id: string) => {
      if (disposed) return false;
      const confirmed = confirmedPlanItems(local.getSnapshot().rooms);
      if (confirmed.length <= MAX_ITEMS || !confirmed.some(item => item.observationId === id)) return false;
      const selection = snapshot.selection;
      const selected = selection.includes(id);
      if (!selected && selection.length >= MAX_ITEMS) return false;
      invalidate(selected ? selection.filter(value => value !== id) : [...selection, id]);
      return true;
    },
    openPreview: () => {
      if (disposed || snapshot.busy) return false;
      const { rooms, reviewRevision } = local.getSnapshot();
      const confirmed = confirmedPlanItems(rooms);
      const items = confirmed.length <= MAX_ITEMS ? confirmed
        : confirmed.filter(item => snapshot.selection.includes(item.observationId));
      if (items.length === 0) return false;
      const input: CloudPlanInput = { schemaVersion: 1, hazards: items.map(({ roomType, hazardCode }, index) =>
        Object.freeze({ ref: `h${index + 1}`, roomType, hazardCode })) };
      Object.freeze(input.hazards);
      items.forEach(item => Object.freeze(item));
      const preview = Object.freeze({ input: Object.freeze(input), items: Object.freeze(items), reviewRevision });
      publish({ ...snapshot, preview, error: undefined, sharingPreview: false });
      return true;
    },
    closePreview: () => {
      if (disposed || !snapshot.preview) return false;
      activeRequest?.abort();
      publish({ ...snapshot, preview: undefined, error: undefined });
      return true;
    },
    generate,
    openSharingPreview: () => {
      if (disposed || snapshot.busy || snapshot.preview || !snapshot.draft ||
        snapshot.draft.reviewRevision !== local.getSnapshot().reviewRevision) return false;
      publish({ ...snapshot, sharingPreview: true });
      return true;
    },
    closeSharingPreview: () => {
      if (disposed || !snapshot.sharingPreview) return false;
      publish({ ...snapshot, sharingPreview: false });
      return true;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      activeRequest?.abort();
      unsubscribeLocal();
      originalDraft = undefined;
      snapshot = { selection: [], busy: false, sharingPreview: false };
      listeners.forEach(listener => listener());
      listeners.clear();
    },
  };
}
