import { createRoot } from 'react-dom/client';
import { lazy, Suspense } from 'react';
import { hostedAppOrigin } from './firebase-config';
import './style.css';

const LocalProbe = import.meta.env.DEV ? lazy(() => import('./LocalProbe')) : null;
const CloudProbe = import.meta.env.DEV ? lazy(() => import('./CloudProbe')) : null;
const LocalCheck = lazy(() => import('./LocalCheck'));

function App() {
  const path = location.pathname;
  if (import.meta.env.PROD || path === '/check.html') return <Suspense fallback={<main className="p-8">Loading SafeNest…</main>}><LocalCheck /></Suspense>;
  return <main className="mx-auto max-w-4xl px-6 py-12">
    <header className="mb-10 flex flex-wrap items-center justify-between gap-4">
      <a className="brand" href="/">SafeNest <span className="text-sm font-normal">P0 integration lab</span></a>
      <nav className="flex gap-5" aria-label="Probes"><a href="/local.html">Local image probe</a><a href="/cloud.html">Cloud enum probe</a></nav>
    </header>
    <Suspense fallback={<p>Loading probe…</p>}>
      {path === '/local.html' && LocalProbe ? <LocalProbe /> : path === '/cloud.html' && CloudProbe ? <CloudProbe /> : <>
        <p className="eyebrow">PRIVATE DEVELOPMENT · P0</p><h1>Verify the boundaries first.</h1>
        <p>This lab tests Firebase AI Logic on this machine. It is not the completed SafeNest app.</p>
        <a className="card mt-8" href="/check.html"><h2>Start a room check</h2><p>Try the P1 local photo review. Your work stays in this tab.</p></a>
        <div className="mt-8 grid gap-5 sm:grid-cols-2">
          <a className="card" href="/local.html"><h2>Local image probe</h2><p>Prepare the model, pass a synthetic image probe, then inspect an authorized bathroom or hallway photo.</p></a>
          <a className="card" href="/cloud.html"><h2>Cloud enum probe</h2><p>Preview a small generic hazard payload and test App Check before one cloud planning call.</p></a>
        </div>
        <p className="mt-6">P0 integration and the bounded v1 contract have been reviewed on this machine. Model observations still need human review. The owner accepted skipping a fresh offline check after the model switch.</p>
      </>}
    </Suspense>
  </main>;
}

if (hostedAppOrigin && location.origin !== hostedAppOrigin) location.replace(new URL('/check.html', hostedAppOrigin).href);
else if (import.meta.env.PROD && location.pathname !== '/check.html') location.replace('/check.html');
else createRoot(document.getElementById('root')!).render(<App />);
