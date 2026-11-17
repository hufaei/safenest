import type { LocalDiagnostic } from './local-diagnostics';

export default function LocalFailureDetails({ diagnostic }: { diagnostic?: LocalDiagnostic }) {
  if (!import.meta.env.DEV || !diagnostic) return null;
  const operation = diagnostic.operation === 'PHOTO' ? 'Photo check'
    : diagnostic.operation === 'SYNTHETIC_PROBE' ? 'Synthetic probe (before photo check)' : 'Browser preparation (before photo check)';
  return <details className="check-details mt-4"><summary>Development preview: latest failed attempt</summary>
    <p>{operation} · stage: {diagnostic.stage === 'INFERENCE' ? 'SDK generation' : diagnostic.stage}</p>
    <pre>{JSON.stringify({ operation: diagnostic.operation, stage: diagnostic.stage, rule: diagnostic.rule,
      path: diagnostic.path, actual: diagnostic.actual, limit: diagnostic.limit }, null, 2)}</pre>
  </details>;
}
