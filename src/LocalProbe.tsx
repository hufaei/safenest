import { useRef, useState } from 'react';
import { SDK_VERSION } from 'firebase/app';
import { inspectPhoto, prepareDevice } from './device';
import { preparePhoto } from './image';
import { ROOM_TYPES, type RoomType } from './contracts';
import AppCheckPanel from './AppCheckPanel';
import LocalFailureDetails from './LocalFailureDetails';
import { localDiagnostic, type LocalDiagnostic } from './local-diagnostics';

type Result = Awaited<ReturnType<typeof inspectPhoto>>;
export default function LocalProbe() {
  const [state, setState] = useState<'idle' | 'preparing' | 'ready' | 'running' | 'failed'>('idle');
  const [progress, setProgress] = useState<number>();
  const [room, setRoom] = useState<RoomType>('HALLWAY');
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof preparePhoto>>>();
  const [authorized, setAuthorized] = useState(false);
  const [result, setResult] = useState<Result>();
  const [synthetic, setSynthetic] = useState(true);
  const [diagnostic, setDiagnostic] = useState<LocalDiagnostic>();
  const busy = useRef(false);

  async function prepare() {
    if (busy.current) return;
    busy.current = true; setState('preparing'); setProgress(undefined); setResult(undefined); setPhoto(undefined); setDiagnostic(undefined);
    try { setResult(await prepareDevice(setProgress)); setSynthetic(true); setState('ready'); }
    catch (error) { setDiagnostic(localDiagnostic(error, 'PREPARATION')); setState('failed'); }
    finally { busy.current = false; }
  }
  async function run() {
    if (busy.current || !photo || !authorized || state !== 'ready') return;
    busy.current = true; setState('running'); setResult(undefined); setDiagnostic(undefined);
    try { setResult(await inspectPhoto(photo.dataUrl, room)); setSynthetic(false); setState('ready'); }
    catch (error) { setDiagnostic(localDiagnostic(error, 'PHOTO')); setState('failed'); }
    finally { busy.current = false; }
  }
  return <>
    <p className="eyebrow">LOCAL IMAGE PROBE · ONLY ON DEVICE</p><h1>Test on this Chrome.</h1>
    <p>The first click prepares the SDK model and runs a non-sensitive synthetic image. Authorized photos stay locked until that probe succeeds.</p>
    <section className="card mt-6">
      <div className="flex flex-wrap items-center gap-5">
        <button disabled={state === 'preparing' || state === 'running'} onClick={prepare}>Prepare local model</button>
        <p role="status" data-testid="local-status" data-state={state}>{state === 'failed' ? 'Failed — photo access is closed. Prepare again to retry.' : state}</p>
      </div>
      {progress !== undefined && <p className="mt-4">SDK download progress: {Math.round(progress * 100)}%</p>}
      <p className="mt-4 text-sm">Needs supported desktop Chrome with English image input. A successful preparation Promise alone is not accepted as readiness.</p>
      <LocalFailureDetails diagnostic={diagnostic} />
    </section>
    <section className="card mt-6 space-y-5">
      <h2>Authorized bathroom or hallway photo</h2>
      <p className="text-sm">P0 limits: JPEG/PNG, 10 MiB original, 16 MP decoded, at most 8192 px per side; re-encoded JPEG long edge 1024 px.</p>
      <p className="text-sm">This check covers rugs, cables, blocked paths, possible slipping, lighting and support checks. Steps and level changes are outside its automatic categories. Every observation needs human review; VISIBLE describes a feature, not a confirmed risk. Empty findings do not mean the room is safe.</p>
      <label className="flex items-start gap-3"><input type="checkbox" checked={authorized} disabled={state === 'running'} onChange={e => setAuthorized(e.target.checked)} />I have permission to use this photo for local testing.</label>
      <div className="flex flex-wrap gap-5">
        <label>Room type <select className="ml-3" value={room} disabled={state === 'running'} onChange={e => { setRoom(e.target.value as RoomType); setResult(undefined); }}>
          {ROOM_TYPES.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label className="flex flex-col gap-2">Authorized photo<input type="file" accept="image/jpeg,image/png" disabled={state !== 'ready' || !authorized} onChange={async e => {
          const file = e.target.files?.[0]; e.target.value = ''; if (!file || busy.current) return;
          busy.current = true; setResult(undefined); setPhoto(undefined); setState('running');
          try { setPhoto(await preparePhoto(file)); setState('ready'); } catch { setState('failed'); }
          finally { busy.current = false; }
        }} /></label>
      </div>
      {photo && <img className="max-h-96 rounded-lg object-contain" src={photo.dataUrl} alt="Local re-encoded test photo" />}
      <button disabled={state !== 'ready' || !photo || !authorized} onClick={run}>Run local image check</button>
      <p className="text-sm">For the offline trial, keep this page open after preparation and App Check setup, disconnect the machine, then run again. Do not reload.</p>
    </section>
    <section className="card mt-6" aria-live="polite"><h2>Actual response</h2>
      {result ? <>
        <p>{synthetic ? 'Synthetic probe' : 'Authorized photo'} · source: <strong>{result.source}</strong> · {result.elapsedMs} ms</p>
        <pre className="mt-4">{JSON.stringify(result.output, null, 2)}</pre>
        <details className="mt-4"><summary>Non-sensitive run metadata</summary><pre>{JSON.stringify({
          firebaseSdk: SDK_VERSION, schema: 'p0-v1', source: result.source, elapsedMs: result.elapsedMs,
          onlineIndicator: result.online, finishedAt: result.finishedAt, synthetic,
          observationCount: result.output.observations.length,
          uncertainCount: result.output.observations.filter(o => o.certainty === 'NEEDS_CHECK').length,
          dimensions: photo && !synthetic ? { width: photo.width, height: photo.height, originalBytes: photo.originalBytes } : { width: 512, height: 384 },
        }, null, 2)}</pre></details>
      </> : <p>Source: unknown. No accepted response yet.</p>}
    </section>
    <AppCheckPanel />
    <p className="mt-6 text-sm">This page blocks cloud model connections with a browser policy. App Check, static resources and model management can still use the network. No model generation or Nano version is inferred from the configured cloud model name.</p>
  </>;
}
