export function classifyRejection(status: number | undefined, body: unknown): 'token-rejected' | 'project-not-ready' | 'unknown' {
  if (![401, 403].includes(status ?? 0) || !body || typeof body !== 'object') return 'unknown';
  const error = (body as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return 'unknown';
  const message = (error as { message?: unknown }).message;
  if (typeof message !== 'string') return 'unknown';
  if (/must\s+(?:first\s+)?enforce|deactivat/i.test(message)) return 'project-not-ready';
  // A docs link or project-level App Check requirement is not token-verification evidence.
  const text = message.trim().replace(/^(?:PERMISSION_DENIED|UNAUTHENTICATED):\s*/i, '');
  const explicitTokenErrors = [
    /^(?:Firebase )?App\s?Check token (?:is|was) (?:invalid|missing|expired)\.?$/i,
    /^(?:Invalid|Missing|Expired) (?:Firebase )?App\s?Check token\.?$/i,
    /^Request (?:is )?missing (?:a )?(?:valid )?(?:Firebase )?App\s?Check token\.?$/i,
  ];
  return explicitTokenErrors.some(pattern => pattern.test(text)) ? 'token-rejected' : 'unknown';
}
