import { useEffect, useState, useSyncExternalStore, type ChangeEvent, type ReactNode } from 'react';
import { HAZARD_CODES, type HazardCode, type RoomType } from './contracts';
import { inspectPhoto, isDeviceSupported, prepareDevice } from './device';
import { preparePhoto } from './image';
import { createImprovementPlanStore } from './improvement-plan';
import { createLocalCheckStore, type LocalCheckState, type LocalObservation, type LocalRoom, type ReviewStatus } from './local-check';
import { requestCloudPlan } from './plan-transport';
import ImprovementPlan from './ImprovementPlan';
import LocalFailureDetails from './LocalFailureDetails';
import './check.css';

const titles: Record<HazardCode, string> = {
  RUG_TRIP: 'Rug or mat to check', CABLE_TRIP: 'Cable in a walking area', BLOCKED_PATH: 'Blocked walking path',
  POSSIBLE_SLIP: 'Check floor grip', POOR_LIGHTING: 'Check lighting', SUPPORT_CHECK: 'Check support',
};
const statusLabels: Record<ReviewStatus, string> = {
  PENDING: 'To review', CONFIRMED: 'Kept', REJECTED: 'Removed', NEEDS_CHECK: 'Check later',
};
const roomName = (room: LocalRoom, rooms: readonly LocalRoom[]) =>
  `${room.type === 'BATHROOM' ? 'Bathroom' : 'Hallway'} ${rooms.filter(r => r.type === room.type).findIndex(r => r.id === room.id) + 1}`;

function HouseMark() {
  return <svg width="26" height="28" viewBox="0 0 26 28" fill="none" aria-hidden="true"><path d="M3 12 13 3l10 9v12H3V12Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /><path d="m8 16 3 3 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function DeviceStatus({ state, retry, hasRoomRecovery }: { state: LocalCheckState; retry: () => void; hasRoomRecovery: boolean }) {
  const { device } = state;
  if (device.status === 'ready' || device.status === 'idle' || (device.status === 'failed' && hasRoomRecovery)) return null;
  return <section className="check-notice" role="status" data-testid="device-state" data-state={device.status}>
    <h2>{device.status === 'preparing' ? 'Getting this browser ready' : device.status === 'unsupported' ? 'This browser can’t check photos' : device.diagnostic?.operation !== 'PHOTO' ? 'We couldn’t finish getting ready' : device.error === 'INVALID_LOCAL_RESULT' ? 'The photo result couldn’t be used' : 'Let’s get this browser ready again'}</h2>
    <p>{device.status === 'preparing'
      ? 'SafeNest prepares a local photo check before you add a photo. The first setup may take a little while.'
      : device.status === 'unsupported'
        ? 'Use a supported desktop Chrome browser with the on-device image model available.'
        : device.error === 'INVALID_LOCAL_RESULT'
          ? 'The result didn’t pass the required format or content checks. Use Try again to prepare this browser before your next photo check. Your photos and review work are kept.'
          : 'Use Try again to prepare this browser. Any photos and review work already here have been kept.'}</p>
    {device.status === 'preparing' && (device.progress === undefined
      ? <progress aria-label="Preparing this browser" />
      : <><progress aria-label="Preparing this browser" max={1} value={device.progress} /><span className="check-small"> Download progress: {Math.round(device.progress * 100)}%</span></>)}
    {device.status === 'failed' && <button className="check-secondary" disabled={state.busy} onClick={retry}>Try again</button>}
    <LocalFailureDetails diagnostic={device.diagnostic} />
  </section>;
}

function Observation({ item, disabled, review }: { item: LocalObservation; disabled: boolean; review: (status: ReviewStatus) => void }) {
  return <article className="check-item" id={`observation-${item.id}`} tabIndex={-1}>
    <div className="check-item-heading"><h3>{titles[item.hazardCode]}</h3><span className={`check-status status-${item.review.toLowerCase()}`}>{statusLabels[item.review]}</span></div>
    {item.source === 'MODEL' ? <>
      <p>{item.evidence}</p>
      {item.certainty === 'NEEDS_CHECK' && <p className="check-small check-caution">Needs an on-site check. A photo cannot establish the actual condition.</p>}
    </> : <><p className="check-small check-origin">Added by you</p><p>This item has not been assessed from the photo.</p></>}
    {item.review === 'REJECTED'
      ? <button className="check-text-button" disabled={disabled} onClick={() => review('PENDING')}>Restore to review</button>
      : <div className="check-review-actions" aria-label="Keep this item in your list?">
        <button disabled={disabled} aria-pressed={item.review === 'CONFIRMED'} onClick={() => review('CONFIRMED')}>Keep</button>
        <button disabled={disabled} aria-pressed={false} onClick={() => review('REJECTED')}>Not relevant</button>
        <button disabled={disabled} aria-pressed={item.review === 'NEEDS_CHECK'} onClick={() => review('NEEDS_CHECK')}>Check later</button>
      </div>}
  </article>;
}

function Panel({ children }: { children: ReactNode }) { return <section className="check-panel">{children}</section>; }

export default function LocalCheck() {
  const [store] = useState(() => createLocalCheckStore({
    prepareDevice, inspectPhoto, preparePhoto, isSupported: isDeviceSupported,
    createObjectURL: file => URL.createObjectURL(file), revokeObjectURL: url => URL.revokeObjectURL(url),
  }));
  const [planner] = useState(() => createImprovementPlanStore(store, requestCloudPlan));
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [started, setStarted] = useState(false);
  const [activeId, setActiveId] = useState<string>();
  const [summary, setSummary] = useState(false);
  const [examples, setExamples] = useState(false);
  const [exampleError, setExampleError] = useState(false);
  const [loadingExample, setLoadingExample] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState<HazardCode>('RUG_TRIP');
  const [removedOpen, setRemovedOpen] = useState(false);
  const room = state.rooms.find(r => r.id === activeId) ?? state.rooms[0];

  useEffect(() => () => { planner.dispose(); store.dispose(); }, [planner, store]);
  const hasWork = state.rooms.some(r => r.photo || r.observations.length);
  useEffect(() => {
    if (!hasWork) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasWork]);
  useEffect(() => { setManualOpen(false); setRemovedOpen(false); setExampleError(false); }, [room?.id]);

  async function prepare() {
    if (await store.prepare()) {
      if (!store.getSnapshot().rooms.length) setActiveId(store.addRoom('BATHROOM'));
    }
  }
  function begin(withExample: boolean) {
    setStarted(true); setExamples(withExample); void prepare();
  }
  function addRoom() {
    const id = store.addRoom('BATHROOM');
    if (id) { setActiveId(id); setSummary(false); setExamples(false); }
  }
  function backToRooms(roomId?: string) {
    planner.closePreview();
    planner.closeSharingPreview();
    if (roomId) setActiveId(roomId);
    setSummary(false);
  }
  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = '';
    if (file && room) await store.choosePhoto(room.id, file, () => window.confirm('Replace this photo? Its suggestions and items you added will be removed.'));
  }
  async function loadExample(type: RoomType) {
    if (!room || loadingExample) return;
    const target = room;
    setLoadingExample(true); setExampleError(false);
    try {
      const name = type === 'BATHROOM' ? 'bathroom' : 'hallway';
      const response = await fetch(`/examples/${name}.jpg`);
      if (!response.ok) throw new Error('Example unavailable');
      const file = new File([await response.blob()], `${name}.jpg`, { type: 'image/jpeg' });
      const current = store.getSnapshot().rooms.find(r => r.id === target.id);
      if (!current || current.type !== target.type || current.photo?.id !== target.photo?.id) return;
      const accepted = await store.choosePhoto(target.id, file, () => window.confirm('Use this example instead? This room’s photo and review will be replaced.'));
      if (accepted) { store.changeRoomType(target.id, type); setExamples(false); }
    } catch { setExampleError(true); }
    finally { setLoadingExample(false); }
  }
  function changeType(type: RoomType) {
    if (!room || type === room.type) return;
    if ((room.observations.length || room.lastCheck) && !window.confirm('Change this room type? Its suggestions and items you added will be removed. The photo will stay.')) return;
    store.changeRoomType(room.id, type);
  }
  function checkAgain() {
    if (room && window.confirm('Check this photo again? New suggestions will need review. Items you added will stay. Your current review is kept if the check fails.')) void store.checkRoom(room.id);
  }
  function addManual() {
    if (!room) return;
    const id = store.addManual(room.id, manualCode);
    setManualOpen(false);
    if (id) {
      requestAnimationFrame(() => document.getElementById(`observation-${id}`)?.focus());
    }
  }
  const busyRoom = room && state.checkingRoomId === room.id;
  const photoLocked = state.device.status !== 'ready' || room?.loadingPhoto || loadingExample;
  const activeItems = room?.observations.filter(item => item.review !== 'REJECTED') ?? [];
  const removed = room?.observations.filter(item => item.review === 'REJECTED') ?? [];
  const observations = state.rooms.flatMap(r => r.observations);
  const keptCount = observations.filter(o => o.review === 'CONFIRMED').length;
  const laterCount = observations.filter(o => o.review === 'NEEDS_CHECK').length;
  const pendingCount = observations.filter(o => o.review === 'PENDING').length;
  const openReviewCounts = [laterCount > 0 && `${laterCount} to review later`, pendingCount > 0 && `${pendingCount} not reviewed`].filter(Boolean).join(' · ');

  return <div className="check-app">
    <header className="check-header"><a className="check-brand" href="/check.html"><HouseMark />SafeNest</a><span className="check-private"><span /> Local photo review</span></header>
    <main className="check-main">
      {!started ? <div className="check-welcome">
        <div className="check-intro"><p className="check-eyebrow">A LITTLE CLARITY, ROOM BY ROOM</p><h1>Make room for<br /><em>safer everyday living.</em></h1>
          <p className="check-lead">Find things to address or check in a room photo. You decide what belongs on your list.</p>
          <div className="check-start-actions"><button onClick={() => begin(false)}>Start a room check <span aria-hidden="true">↗</span></button><button className="check-secondary" onClick={() => begin(true)}>Try an example</button></div>
          <p className="check-small">For bathrooms and hallways · Supported desktop Chrome</p>
        </div>
        <div className="check-welcome-art" aria-hidden="true"><div className="check-paper"><span className="check-paper-label">YOUR ROOM CHECK</span><div className="check-house-drawing"><HouseMark /></div><div className="check-paper-row"><span>01</span> Add a room photo</div><div className="check-paper-row"><span>02</span> Review what stands out</div><div className="check-paper-row"><span>03</span> Keep what matters</div><div className="check-paper-footer">A starting point. Your judgment matters.</div></div></div>
        <div className="check-welcome-notes"><div><h2>Your photos stay local</h2><p>Photos and observations stay in this tab. Browser setup and security checks may use the internet.</p></div><div><h2>You make the call</h2><p>Suggestions need your review. An empty list does not mean a room is safe.</p></div><div><h2>No need to start from scratch</h2><p>Try a bathroom or hallway example, using the same live photo check.</p></div></div>
      </div> : <>
        <div className="check-page-title"><div><p className="check-eyebrow">{summary ? 'YOUR CHECK, AT A GLANCE' : 'ONE ROOM AT A TIME'}</p><h1>{summary ? 'Your local review' : 'Let’s look a little closer.'}</h1></div><span className="check-room-count">{state.rooms.length} / 4 rooms</span></div>
        <DeviceStatus state={state} retry={() => void prepare()} hasRoomRecovery={!summary && !!room?.checkError} />
        {!state.rooms.length && state.device.status === 'preparing' && <p className="check-preparing-note">Your next step is to choose a room and add one photo.</p>}
        {state.rooms.length > 0 && <>
          {!summary && <nav className="check-room-nav" aria-label="Rooms">{state.rooms.map(r => <button key={r.id} aria-current={r.id === room?.id ? 'page' : undefined} onClick={() => { setActiveId(r.id); setExamples(false); }}>{roomName(r, state.rooms)}{r.observations.some(o => o.review === 'PENDING') && <span className="check-nav-dot" aria-label="Has items to review" />}</button>)}<button className="check-add-room" disabled={state.rooms.length >= 4} onClick={addRoom}>Add another room <span aria-hidden="true">＋</span></button></nav>}
          {summary ? <>
            <p className="check-lead check-summary-lead">{keptCount ? `${keptCount} ${keptCount === 1 ? 'item' : 'items'} kept for attention or an on-site check.` : 'No items kept yet. You can return to any room to review or add an item.'} This is your local record, not a safety assessment.</p>
            {openReviewCounts && <p className="check-small mb-6">{openReviewCounts}. These items are awaiting your decision and are not counted as kept.</p>}
            <div className="check-summary-grid">{state.rooms.map(r => <article className="check-panel" key={r.id}><div className="check-item-heading"><h2>{roomName(r, state.rooms)}</h2><button className="check-text-button" onClick={() => backToRooms(r.id)}>Edit room</button></div>
              {!r.lastCheck && !r.checkError && <p className="check-small">{r.photo ? 'Photo not checked yet.' : 'No photo added yet.'}</p>}
              {r.checkError && <p className="check-small check-caution">{r.checkDiagnostic?.operation !== 'PHOTO' ? 'Preparation for the latest check failed.' : r.checkError === 'INVALID_LOCAL_RESULT' ? 'The latest photo result couldn’t be used.' : 'The latest photo check failed.'} Your photo and review work are kept.</p>}
              {r.observations.filter(o => o.review !== 'REJECTED').map(o => <div className="check-summary-item" key={o.id}><span>{titles[o.hazardCode]}</span><span className={`check-status status-${o.review.toLowerCase()}`}>{statusLabels[o.review]}</span></div>)}
              {r.lastCheck && !r.observations.length && <p>No suggestions from this check. This does not establish that the room is safe.</p>}
            </article>)}</div>
            <Panel><h2>Anything to keep in mind? <span className="check-optional">Optional</span></h2><p>These preferences stay local and help order actions of equal priority.</p><div className="check-needs">{(['NIGHT_WALKING', 'MOBILITY_AID'] as const).map(need => <label key={need}><input type="checkbox" checked={state.needs.includes(need)} onChange={event => store.setNeeds(event.target.checked ? [...state.needs, need] : state.needs.filter(n => n !== need))} />{need === 'NIGHT_WALKING' ? 'Moving around at night' : 'Using a walking aid'}</label>)}</div></Panel>
            <ImprovementPlan planner={planner} rooms={state.rooms} titles={titles}
              enabled={import.meta.env.DEV && import.meta.env.VITE_P0_CLOUD_ENABLED === 'true'}
              roomLabel={id => {
                const sourceRoom = state.rooms.find(candidate => candidate.id === id);
                return sourceRoom ? roomName(sourceRoom, state.rooms) : 'Room';
              }} />
            <div className="check-summary-actions"><button className="check-secondary" onClick={() => backToRooms()}>Back to rooms</button><button disabled={state.rooms.length >= 4} onClick={addRoom}>Add another room</button></div>
          </> : room && <>
            <div className="check-workspace">
              <div className="check-photo-column"><Panel>
                <div className="check-item-heading"><label className="check-room-type">Room type<select value={room.type} onChange={e => changeType(e.target.value as RoomType)}><option value="BATHROOM">Bathroom</option><option value="HALLWAY">Hallway</option></select></label><button className="check-text-button check-remove" onClick={() => { if (window.confirm('Remove this room? Its photo and review work will be removed from this tab.')) store.removeRoom(room.id); }}>Remove room</button></div>
                {room.photo && <figure className="check-photo"><img src={room.photo.objectUrl} alt="Room photo" /><figcaption>Original photo · only in this tab</figcaption></figure>}
                <div className={`check-dropzone ${room.photo ? 'has-photo' : ''}`} onDragOver={event => { event.preventDefault(); }} onDrop={event => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file && !photoLocked) void store.choosePhoto(room.id, file, () => window.confirm('Replace this photo? Its suggestions and items you added will be removed.')); }}>
                  {!room.photo && <><span className="check-upload-symbol" aria-hidden="true">＋</span><h2>Add one room photo</h2><p>Choose a photo or drop it here.</p></>}
                  <label className="check-file-label">{room.photo ? 'Choose a replacement photo' : 'Choose a photo'}<input aria-label="Room photo" type="file" accept="image/jpeg,image/png" disabled={photoLocked} onChange={e => void choosePhoto(e)} /></label>
                  {!room.photo && <p className="check-small">JPEG or PNG · up to 10 MiB and 16 MP</p>}
                </div>
                {room.loadingPhoto && <p className="check-small" role="status">Getting your photo ready…</p>}
                {room.photoError && <p className="check-error" role="alert">This photo couldn’t be added. Choose a valid JPEG or PNG, up to 10 MiB and 16 MP, with neither side over 8192 pixels. Your previous photo and review are kept.</p>}
                <button className="check-text-button check-example-toggle" disabled={photoLocked} onClick={() => setExamples(!examples)}>{examples ? 'Hide examples' : 'Try an example'}</button>
                {examples && <div className="check-example-picker"><p className="check-small">Public-domain photos. Suggestions are generated when you check the photo.</p><div><button className="check-secondary" disabled={photoLocked} onClick={() => void loadExample('BATHROOM')}>Use bathroom example</button><button className="check-secondary" disabled={photoLocked} onClick={() => void loadExample('HALLWAY')}>Use hallway example</button></div><a href="/examples/ATTRIBUTION.md" target="_blank" rel="noreferrer">Photo credits</a></div>}
                {exampleError && <p className="check-error" role="alert">The example couldn’t be loaded. Try again; your current photo and review are kept.</p>}
                <div className="check-run-action">{room.checkError ? <button disabled={state.busy || room.loadingPhoto} onClick={() => void store.checkRoom(room.id)}>Retry check</button>
                  : room.lastCheck ? <button className="check-secondary" disabled={state.busy || room.loadingPhoto} onClick={checkAgain}>Check again</button>
                    : <button disabled={!room.photo || state.busy || room.loadingPhoto || state.device.status !== 'ready'} onClick={() => void store.checkRoom(room.id)}>Check this photo <span aria-hidden="true">↗</span></button>}</div>
                {busyRoom && <p role="status">Checking this photo locally… Your previous review is kept until a new result is ready.</p>}
                {room.lastCheck && <details className="check-details"><summary>{busyRoom || room.checkError ? 'About the previous successful check' : 'About this check'}</summary><p className="check-small">Actual source: {room.lastCheck.source} · {room.lastCheck.elapsedMs.toLocaleString()} ms<br />{new Date(room.lastCheck.finishedAt).toLocaleString('en')}<br />Only the listed features are covered. Steps and level changes are outside the automatic categories.</p></details>}
              </Panel></div>
              <section className="check-findings" aria-label="Review suggestions"><div className="check-findings-title"><p className="check-eyebrow">YOUR JUDGMENT MATTERS</p><h2>What belongs on your list?</h2><p>Keep an item you want to address or check. Choose Check later if you haven’t decided yet. Keeping an item does not confirm a danger.</p></div>
                {room.checkError && <div className="check-notice check-error" role="alert" data-error={room.checkError}><h3>{room.checkDiagnostic?.operation !== 'PHOTO' ? 'The browser couldn’t get ready for this check' : room.checkError === 'INVALID_LOCAL_RESULT' ? 'The photo result couldn’t be used' : 'The photo check didn’t finish'}</h3><p>{room.checkDiagnostic?.operation === 'SYNTHETIC_PROBE' ? 'The synthetic preparation test failed before the photo check. ' : room.checkDiagnostic?.operation === 'PREPARATION' ? 'Browser preparation failed before the photo check. ' : room.checkError === 'INVALID_LOCAL_RESULT' ? 'The suggestions didn’t pass the required format or content checks. ' : ''}Your photo and review work are kept. Use Retry check to prepare this browser again and check the same photo.</p><LocalFailureDetails diagnostic={room.checkDiagnostic} /></div>}
                {room.lastCheck && (busyRoom || room.checkError) && <p className="check-small">Previous check</p>}
                {activeItems.map(item => <Observation key={item.id} item={item} disabled={!!busyRoom} review={status => store.review(room.id, item.id, status)} />)}
                {!room.lastCheck && !activeItems.length && !room.checkError && !busyRoom && (!room.photo || state.device.status === 'ready') && <div className="check-empty" role="status" aria-label="Photo check status"><span aria-hidden="true">↗</span><h3>{room.photo ? 'Ready when you are' : 'Your photo is the starting point'}</h3><p>{room.photo ? 'Check this photo, then compare each suggestion with what you can see.' : 'Add a photo on the left. You’ll review each suggestion here.'}</p></div>}
                {room.lastCheck && !activeItems.length && <div className="check-empty"><h3>{removed.length ? 'No items on your list' : 'No suggestions from this check'}</h3><p>A photo check can miss things. You can add an item yourself; an empty list does not mean the room is safe.</p></div>}
                {!!room.limitations.length && <details className="check-details check-limitations"><summary>What this photo couldn’t establish</summary><ul>{room.limitations.map((text, i) => <li key={i}>{text}</li>)}</ul></details>}
                {room.photo && <div className="check-manual"><button className="check-text-button" disabled={!!busyRoom || room.loadingPhoto} onClick={() => setManualOpen(!manualOpen)}>Add a missed item <span aria-hidden="true">＋</span></button>{manualOpen && <div className="check-manual-form"><p>Choose something you want to address or check. It will be marked as added by you.</p><label>Item category<select value={manualCode} onChange={e => setManualCode(e.target.value as HazardCode)}>{HAZARD_CODES.map(code => <option key={code} value={code}>{titles[code]}</option>)}</select></label><button className="check-secondary" onClick={addManual}>Add to my list</button></div>}</div>}
                {!!removed.length && <div className="check-removed"><button className="check-text-button" onClick={() => setRemovedOpen(!removedOpen)}>{removedOpen ? 'Hide removed items' : 'Show removed items'}</button>{removedOpen && removed.map(item => <Observation key={item.id} item={item} disabled={!!busyRoom} review={status => store.review(room.id, item.id, status)} />)}</div>}
              </section>
            </div>
            <div className="check-bottom-actions"><p>Nothing here is a complete assessment of the room.</p><button className="check-secondary" onClick={() => setSummary(true)}>View my summary <span aria-hidden="true">→</span></button></div>
          </>}
        </>}
        {state.rooms.length === 0 && state.photosUnlocked && <button onClick={addRoom}>Add a room</button>}
      </>}
      <footer className="check-footer"><p>Your work stays in this tab. Reloading or leaving may lose it.</p><span>Private development preview</span></footer>
    </main>
  </div>;
}
