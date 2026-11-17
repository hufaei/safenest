import type { HazardCode, LocalResult, RoomType } from './contracts';
import { localDeviceError, type LocalDiagnostic, type LocalIssue } from './local-diagnostics';

export type ReviewStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'NEEDS_CHECK';
export type Need = 'NIGHT_WALKING' | 'MOBILITY_AID';
export type SafeError = 'PHOTO_INVALID' | 'PHOTO_LOCKED' | 'PREPARE_FAILED' | 'UNSUPPORTED' | 'CHECK_FAILED' | 'INVALID_LOCAL_RESULT';
export type PreparedPhoto = { dataUrl: string; width: number; height: number; originalBytes: number };
export type LocalPhoto = PreparedPhoto & { id: string; objectUrl: string };
export type RunMetadata = { source: string; elapsedMs: number; online: boolean; finishedAt: string };
export type DeviceRun = RunMetadata & { output: LocalResult };
type Observation = { id: string; hazardCode: HazardCode; review: ReviewStatus };
export type ModelObservation = Observation & { source: 'MODEL'; evidence: string; certainty: 'VISIBLE' | 'NEEDS_CHECK' };
export type UserObservation = Observation & { source: 'USER' };
export type LocalObservation = ModelObservation | UserObservation;
export type LocalRoom = {
  id: string; type: RoomType; photo?: LocalPhoto; loadingPhoto: boolean; photoError?: SafeError; checkError?: SafeError;
  checkDiagnostic?: LocalDiagnostic;
  observations: readonly LocalObservation[]; limitations: readonly string[]; lastCheck?: RunMetadata;
};
export type LocalCheckState = {
  device: { status: 'idle' | 'preparing' | 'ready' | 'unsupported' | 'failed'; progress?: number; error?: SafeError; probe?: RunMetadata; diagnostic?: LocalDiagnostic };
  rooms: readonly LocalRoom[]; needs: readonly Need[]; reviewRevision: number; busy: boolean; checkingRoomId?: string;
  photosUnlocked: boolean;
};
export type LocalCheckDependencies = {
  isSupported: () => boolean | Promise<boolean>;
  prepareDevice: (onProgress: (value: number) => void) => Promise<DeviceRun>;
  inspectPhoto: (dataUrl: string, roomType: RoomType) => Promise<DeviceRun>;
  preparePhoto: (file: File) => Promise<PreparedPhoto>;
  createObjectURL: (file: File) => string;
  revokeObjectURL: (url: string) => void;
};
export type LocalCheckStore = {
  getSnapshot: () => LocalCheckState;
  subscribe: (listener: () => void) => () => void;
  prepare: () => Promise<boolean>;
  addRoom: (type: RoomType) => string | undefined;
  removeRoom: (roomId: string) => boolean;
  changeRoomType: (roomId: string, type: RoomType) => boolean;
  choosePhoto: (roomId: string, file: File, confirmReplacement?: () => boolean | Promise<boolean>) => Promise<boolean>;
  checkRoom: (roomId: string) => Promise<boolean>;
  review: (roomId: string, observationId: string, status: ReviewStatus) => boolean;
  addManual: (roomId: string, hazardCode: HazardCode) => string | undefined;
  setNeeds: (needs: readonly Need[]) => void;
  dispose: () => void;
};

export function createLocalCheckStore(deps: LocalCheckDependencies): LocalCheckStore {
  let snapshot: LocalCheckState = { device: { status: 'idle' }, rooms: [], needs: [], reviewRevision: 0,
    busy: false, photosUnlocked: false };
  const listeners = new Set<() => void>();
  const urls = new Set<string>();
  const candidates = new Map<string, string>();
  const loadVersions = new Map<string, number>();
  const roomVersions = new Map<string, number>();
  let disposed = false;
  let sequence = 0;
  const nextId = (kind: string) => `${kind}-${++sequence}`;
  function publish(next: LocalCheckState) {
    if (disposed) return;
    snapshot = next;
    listeners.forEach(listener => listener());
  }
  function releaseURL(url?: string) {
    if (url && urls.delete(url)) deps.revokeObjectURL(url);
  }
  function cancelLoad(roomId: string) {
    loadVersions.set(roomId, (loadVersions.get(roomId) ?? 0) + 1);
    releaseURL(candidates.get(roomId));
    candidates.delete(roomId);
  }
  function invalidateRoom(roomId: string) {
    roomVersions.set(roomId, (roomVersions.get(roomId) ?? 0) + 1);
  }
  function updateRoom(roomId: string, update: (room: LocalRoom) => LocalRoom, reviewChange = false) {
    publish({ ...snapshot, rooms: snapshot.rooms.map(room => room.id === roomId ? update(room) : room),
      reviewRevision: snapshot.reviewRevision + Number(reviewChange) });
  }
  function metadata(result: DeviceRun): RunMetadata {
    return { source: result.source, elapsedMs: result.elapsedMs, online: result.online, finishedAt: result.finishedAt };
  }
  async function prepareInSlot() {
    publish({ ...snapshot, device: { status: 'preparing' } });
    let acceptingProgress = true;
    let stage: LocalIssue['stage'] = 'AVAILABILITY';
    try {
      const supported = await deps.isSupported();
      if (disposed) return false;
      if (!supported) {
        publish({ ...snapshot, device: { status: 'unsupported', error: 'UNSUPPORTED',
          diagnostic: { operation: 'PREPARATION', stage: 'AVAILABILITY', rule: 'UNSUPPORTED' } } });
        return false;
      }
      stage = 'UNKNOWN';
      const result = await deps.prepareDevice(value => {
        if (acceptingProgress && Number.isFinite(value) && value >= 0 && value <= 1) {
          publish({ ...snapshot, device: { ...snapshot.device, progress: value } });
        }
      });
      if (disposed) return false;
      publish({ ...snapshot, photosUnlocked: true,
        device: { status: 'ready', progress: snapshot.device.progress, probe: metadata(result) } });
      return true;
    } catch (error) {
      const failure = localDeviceError(error, 'PREPARATION', stage);
      publish({ ...snapshot, device: { status: 'failed',
        error: failure.code === 'INVALID_LOCAL_RESULT' ? 'INVALID_LOCAL_RESULT' : 'PREPARE_FAILED', diagnostic: failure.diagnostic } });
      return false;
    } finally {
      acceptingProgress = false;
    }
  }
  async function prepare() {
    if (disposed || snapshot.busy) return false;
    publish({ ...snapshot, busy: true });
    try { return await prepareInSlot(); }
    finally { publish({ ...snapshot, busy: false }); }
  }
  function review(roomId: string, observationId: string, status: ReviewStatus) {
    if (disposed) return false;
    const room = snapshot.rooms.find(value => value.id === roomId);
    const item = room?.observations.find(value => value.id === observationId);
    if (!item) return false;
    if (item.source === 'MODEL' && snapshot.checkingRoomId === roomId) return false;
    if (item.review === status) return true;
    updateRoom(roomId, value => ({ ...value, observations: value.observations.map(observation =>
      observation.id === observationId ? { ...observation, review: status } : observation) }), true);
    return true;
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => { if (!disposed) listeners.add(listener); return () => { listeners.delete(listener); }; },
    prepare,
    addRoom: type => {
      if (disposed || snapshot.rooms.length >= 4) return undefined;
      const id = nextId('room');
      publish({ ...snapshot, rooms: [...snapshot.rooms,
        { id, type, loadingPhoto: false, observations: [], limitations: [] }], reviewRevision: snapshot.reviewRevision + 1 });
      return id;
    },
    removeRoom: roomId => {
      const room = snapshot.rooms.find(value => value.id === roomId);
      if (disposed || !room) return false;
      cancelLoad(roomId);
      invalidateRoom(roomId);
      releaseURL(room.photo?.objectUrl);
      publish({ ...snapshot, rooms: snapshot.rooms.filter(room => room.id !== roomId), reviewRevision: snapshot.reviewRevision + 1 });
      return true;
    },
    changeRoomType: (roomId, type) => {
      const room = snapshot.rooms.find(value => value.id === roomId);
      if (disposed || !room) return false;
      if (room.type === type) return true;
      cancelLoad(roomId);
      invalidateRoom(roomId);
      updateRoom(roomId, current => ({ ...current, type, observations: [], limitations: [], lastCheck: undefined,
        checkError: undefined, checkDiagnostic: undefined, photoError: undefined, loadingPhoto: false }), true);
      return true;
    },
    choosePhoto: async (roomId, file, confirmReplacement) => {
      if (disposed || !snapshot.rooms.some(room => room.id === roomId)) return false;
      if (!snapshot.photosUnlocked || snapshot.device.status !== 'ready') {
        updateRoom(roomId, room => ({ ...room, photoError: 'PHOTO_LOCKED' }));
        return false;
      }
      cancelLoad(roomId);
      const version = loadVersions.get(roomId);
      const current = () => !disposed && loadVersions.get(roomId) === version && snapshot.rooms.some(room => room.id === roomId);
      let candidate: string | undefined;
      let installed = false;
      updateRoom(roomId, room => ({ ...room, loadingPhoto: true, photoError: undefined }));
      try {
        const photo = await deps.preparePhoto(file);
        if (!current()) return false;
        candidate = deps.createObjectURL(file);
        urls.add(candidate);
        candidates.set(roomId, candidate);
        if (snapshot.rooms.find(room => room.id === roomId)?.photo && !await (confirmReplacement?.() ?? false)) return false;
        if (!current()) return false;
        const previous = snapshot.rooms.find(room => room.id === roomId)?.photo;
        candidates.delete(roomId);
        invalidateRoom(roomId);
        installed = true;
        updateRoom(roomId, room => ({ ...room, loadingPhoto: false,
          photo: { ...photo, id: nextId('photo'), objectUrl: candidate! }, observations: [], limitations: [],
          lastCheck: undefined, checkError: undefined, checkDiagnostic: undefined, photoError: undefined }), true);
        releaseURL(previous?.objectUrl);
        return true;
      } catch {
        if (current()) updateRoom(roomId, room => ({ ...room, photoError: 'PHOTO_INVALID' }));
        return false;
      } finally {
        if (candidates.get(roomId) === candidate) candidates.delete(roomId);
        if (!installed) releaseURL(candidate);
        if (current() && snapshot.rooms.find(room => room.id === roomId)?.loadingPhoto) {
          updateRoom(roomId, room => ({ ...room, loadingPhoto: false }));
        }
      }
    },
    checkRoom: async roomId => {
      const room = snapshot.rooms.find(value => value.id === roomId);
      if (disposed || snapshot.busy || !room?.photo) return false;
      const version = roomVersions.get(roomId) ?? 0;
      const current = () => !disposed && (roomVersions.get(roomId) ?? 0) === version && snapshot.rooms.some(value => value.id === roomId);
      publish({ ...snapshot, busy: true, checkingRoomId: roomId });
      if (room.checkError) updateRoom(roomId, value => ({ ...value, checkError: undefined, checkDiagnostic: undefined }));
      try {
        if (snapshot.device.status !== 'ready') {
          const prepared = await prepareInSlot();
          if (!current()) return false;
          if (!prepared) {
            updateRoom(roomId, value => ({ ...value, checkError: snapshot.device.error ?? 'PREPARE_FAILED',
              checkDiagnostic: snapshot.device.diagnostic }));
            return false;
          }
        }
        if (!current()) return false;
        const result = await deps.inspectPhoto(room.photo.dataUrl, room.type);
        if (!current()) return false;
        updateRoom(roomId, current => ({ ...current, observations: [
          ...result.output.observations.map(observation => ({ ...observation, id: nextId('observation'),
            source: 'MODEL' as const, review: 'PENDING' as const })),
          ...current.observations.filter(observation => observation.source === 'USER'),
        ], limitations: [...result.output.limitations], lastCheck: metadata(result), checkError: undefined, checkDiagnostic: undefined }), true);
        return true;
      } catch (error) {
        const failure = localDeviceError(error, 'PHOTO', 'UNKNOWN');
        const checkError = failure.code === 'INVALID_LOCAL_RESULT' ? 'INVALID_LOCAL_RESULT' : 'CHECK_FAILED';
        // Even a stale failure invalidates the physical SDK model; the replacement room stays untouched.
        publish({ ...snapshot, device: { ...snapshot.device, status: 'failed', error: checkError, diagnostic: failure.diagnostic } });
        if (current()) updateRoom(roomId, value => ({ ...value, checkError, checkDiagnostic: failure.diagnostic }));
        return false;
      } finally {
        // Room invalidation cannot cancel the physical model or release this slot early.
        publish({ ...snapshot, busy: false, checkingRoomId: undefined });
      }
    },
    review,
    addManual: (roomId, hazardCode) => {
      const room = snapshot.rooms.find(value => value.id === roomId);
      if (disposed || !room?.photo) return undefined;
      const existing = room.observations.find(value => value.source === 'USER' && value.hazardCode === hazardCode);
      if (existing) {
        if (existing.review === 'REJECTED') review(roomId, existing.id, 'PENDING');
        return existing.id;
      }
      const id = nextId('observation');
      updateRoom(roomId, current => ({ ...current, observations: [...current.observations,
        { id, hazardCode, source: 'USER', review: 'CONFIRMED' }] }), true);
      return id;
    },
    setNeeds: needs => {
      if (disposed) return;
      const unique = [...new Set(needs)];
      if (unique.length !== snapshot.needs.length || unique.some((need, i) => need !== snapshot.needs[i])) {
        publish({ ...snapshot, needs: unique });
      }
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      [...urls].forEach(releaseURL);
      candidates.clear();
      loadVersions.clear();
      roomVersions.clear();
      snapshot = { device: { status: 'idle' }, rooms: [], needs: [], reviewRevision: snapshot.reviewRevision + 1,
        busy: false, photosUnlocked: false };
      listeners.forEach(listener => listener());
      listeners.clear();
    },
  };
}
