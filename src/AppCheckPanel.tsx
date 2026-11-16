import { useState } from 'react';
import { checkAppCheck } from './firebase';

export default function AppCheckPanel() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof checkAppCheck>> | string>('Not checked');
  const [busy, setBusy] = useState(false);
  return <section className="card mt-6">
    <h2>Local App Check setup</h2>
    <p>Save your Firebase-console debug token once in the private local development config, or register this browser’s generated token. Both methods are reused automatically. Keep the value private.</p>
    <button className="mt-4" disabled={busy} onClick={async () => {
      setBusy(true);
      try { setStatus(await checkAppCheck()); }
      catch (error) {
        const e = error as { code?: unknown; customData?: { httpStatus?: unknown } } | null;
        const code = typeof e?.code === 'string' && /^appCheck\/[a-z-]+$/.test(e.code) ? e.code : 'setup-error';
        const httpStatus = e?.customData?.httpStatus;
        setStatus(`Token check failed (${code}${typeof httpStatus === 'number' && httpStatus >= 100 && httpStatus <= 599 ? `, HTTP ${httpStatus}` : ''}). Check registration and network access, then retry manually.`);
      }
      finally { setBusy(false); }
    }}>Check App Check token</button>
    <pre className="mt-4" data-testid="app-check-result">{typeof status === 'string' ? status : JSON.stringify(status, null, 2)}</pre>
    <p className="mt-3 text-sm">Auto refresh is disabled for this controlled P0 probe. A token check does not prove AI Logic enforcement.</p>
  </section>;
}
