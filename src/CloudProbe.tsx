import { useRef, useState } from 'react';
import { cloudInput, HAZARD_CODES, ROOM_TYPES, type HazardCode, type RoomType } from './contracts';
import { CLOUD_MODEL, cloudEnabled, generateCloudPlan } from './cloud';
import AppCheckPanel from './AppCheckPanel';

export default function CloudProbe() {
  const [room, setRoom] = useState<RoomType>('HALLWAY');
  const [code, setCode] = useState<HazardCode>('CABLE_TRIP');
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState('Not run');
  const [result, setResult] = useState<Awaited<ReturnType<typeof generateCloudPlan>>>();
  const busy = useRef(false);
  const input = cloudInput([{ ref: 'h1', roomType: room, hazardCode: code, confirmed: true }]);
  function invalidate() { setConfirmed(false); setResult(undefined); setStatus('Not run'); }
  return <>
    <p className="eyebrow">CLOUD ENUM PROBE · ONLY IN CLOUD</p><h1>Preview one generic hazard.</h1>
    <p>This P0 probe accepts a manually confirmed enum. It has no photo input. Free-tier content may be used to improve Google products and reviewed by humans; submit no personal, sensitive or confidential information.</p>
    <section className="card mt-6 space-y-5">
      <p>Fixed model: <strong>{CLOUD_MODEL}</strong>. Cloud gate: {cloudEnabled ? 'enabled locally' : 'pending eligibility, billing and quota review'}.</p>
      <div className="flex flex-wrap gap-5">
        <label>Room type <select value={room} disabled={status === 'Running'} onChange={e => { setRoom(e.target.value as RoomType); invalidate(); }}>{ROOM_TYPES.map(v => <option key={v}>{v}</option>)}</select></label>
        <label>Hazard code <select value={code} disabled={status === 'Running'} onChange={e => { setCode(e.target.value as HazardCode); invalidate(); }}>{HAZARD_CODES.map(v => <option key={v}>{v}</option>)}</select></label>
      </div>
      <h2>Exact dynamic cloud input</h2><pre>{JSON.stringify(input, null, 2)}</pre>
      <p className="text-sm">Sent alongside a fixed English instruction and output schema. No photograph, URL, Base64, observation text, room name or private needs are included.</p>
      <label className="flex items-start gap-3"><input type="checkbox" checked={confirmed} disabled={status === 'Running'} onChange={e => setConfirmed(e.target.checked)} />I confirm this generic hazard and have reviewed this cloud input and purpose.</label>
      <button disabled={!cloudEnabled || !confirmed || status === 'Running'} onClick={async () => {
        if (busy.current) return;
        busy.current = true; setStatus('Running'); setResult(undefined);
        try { setResult(await generateCloudPlan(input)); setStatus('Accepted'); }
        catch { setStatus('Failed — source unknown. Inspect the response privately; retry only by clicking again.'); }
        finally { busy.current = false; }
      }}>Generate one cloud plan</button>
      <p role="status">{status}</p>
      {result && <><p>Actual source: {result.source} · {result.elapsedMs} ms</p><pre>{JSON.stringify(result.output, null, 2)}</pre></>}
    </section>
    <AppCheckPanel />
    <p className="mt-6 text-sm">App Check server rejection must be tested separately in a fresh context without cached credentials. There are no automatic model retries.</p>
  </>;
}
