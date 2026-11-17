export type LocalOperation = 'PREPARATION' | 'SYNTHETIC_PROBE' | 'PHOTO';
const stages = ['AVAILABILITY', 'SDK_INITIALIZATION', 'SYNTHETIC_IMAGE', 'INFERENCE', 'SOURCE', 'TEXT_READING', 'JSON_PARSE', 'VALIDATION', 'UNKNOWN'] as const;
const rules = ['UNEXPECTED_FAILURE', 'NOT_SUPPORTED', 'INVALID_STATE', 'ABORTED', 'UNSUPPORTED', 'UNAVAILABLE', 'PROVIDER_CHANGED', 'NOT_READY', 'SOURCE_MISMATCH',
  'RAW_LENGTH', 'JSON_SYNTAX', 'OBJECT', 'KEYS', 'SCHEMA_VERSION', 'ARRAY', 'ARRAY_COUNT', 'ENUM', 'STRING', 'NONBLANK',
  'TEXT_LENGTH', 'CATEGORY_CERTAINTY'] as const;
export type LocalIssue = {
  stage: typeof stages[number]; rule: typeof rules[number]; path?: string; actual?: number; limit?: number;
};
export type LocalDiagnostic = LocalIssue & { operation: LocalOperation };

// These errors retain only fixed diagnostics, never the rejected output or original exception.
export class LocalResultError extends Error {
  constructor(readonly issue: LocalIssue) { super('The local response did not pass validation.'); }
}
export class LocalDeviceError extends Error {
  readonly code: 'INVALID_LOCAL_RESULT' | 'LOCAL_CHECK_FAILED';
  constructor(readonly diagnostic: LocalDiagnostic) {
    super('The local check did not finish.');
    this.code = ['TEXT_READING', 'JSON_PARSE', 'VALIDATION'].includes(diagnostic.stage) ? 'INVALID_LOCAL_RESULT' : 'LOCAL_CHECK_FAILED';
  }
}

export function localDiagnostic(error: unknown, operation: LocalOperation, stage: LocalIssue['stage'] = 'UNKNOWN'): LocalDiagnostic {
  const issue = error instanceof LocalDeviceError ? error.diagnostic : error instanceof LocalResultError ? error.issue : undefined;
  if (!issue || !stages.includes(issue.stage) || !rules.includes(issue.rule)) {
    const names = { NotSupportedError: 'NOT_SUPPORTED', InvalidStateError: 'INVALID_STATE', AbortError: 'ABORTED' } as const;
    if (error instanceof Error && Object.hasOwn(names, error.name)) {
      return { operation, stage, rule: names[error.name as keyof typeof names] };
    }
    return { operation, stage, rule: 'UNEXPECTED_FAILURE' };
  }
  const diagnostic: LocalDiagnostic = { operation, stage: issue.stage, rule: issue.rule };
  if (error instanceof LocalDeviceError && ['PREPARATION', 'SYNTHETIC_PROBE', 'PHOTO'].includes(error.diagnostic.operation)) {
    diagnostic.operation = error.diagnostic.operation;
  }
  // Only known schema positions can become paths; unknown property names never leave the parser.
  if (typeof issue.path === 'string' && /^(\$|\$\.schemaVersion|\$\.observations(?:\[[0-5]\](?:\.(?:hazardCode|evidence|certainty))?)?|\$\.limitations(?:\[[0-2]\])?)$/.test(issue.path)) {
    diagnostic.path = issue.path;
  }
  if (['RAW_LENGTH', 'ARRAY_COUNT', 'TEXT_LENGTH'].includes(issue.rule)) {
    for (const key of ['actual', 'limit'] as const) {
      const value = issue[key];
      if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) diagnostic[key] = Math.min(value, 1_000_000);
    }
  }
  return diagnostic;
}

export function localDeviceError(error: unknown, operation: LocalOperation, stage: LocalIssue['stage']) {
  return new LocalDeviceError(localDiagnostic(error, operation, stage));
}
