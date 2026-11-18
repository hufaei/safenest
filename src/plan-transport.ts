import type { CloudPlanInput } from './contracts';
import type { CloudPlanResult } from './improvement-plan';
import { readPlanMessage, validatePlanRequest, validatePlanResult, type PlanMessage } from './plan-messages';

const READY_TIMEOUT_MS = 5_000;
const RESPONSE_TIMEOUT_MS = 65_000;

export async function requestCloudPlan(
  untrustedInput: CloudPlanInput,
  canSend: () => boolean,
  signal: AbortSignal,
): Promise<CloudPlanResult> {
  function hasConsent() {
    try { return !signal.aborted && canSend() === true && !signal.aborted; }
    catch { return false; }
  }

  if (!hasConsent()) throw new Error('CONSENT_CHANGED');
  let input: CloudPlanInput;
  try { input = validatePlanRequest(untrustedInput); }
  catch { throw new Error('INVALID_INPUT'); }

  const origin = location.origin;
  const nonce = crypto.randomUUID();
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.referrerPolicy = 'no-referrer';
  frame.src = `/plan-transport.html#${nonce}`;

  return new Promise((resolve, reject) => {
    const request = { kind: 'safenest:plan-request', nonce, input } satisfies PlanMessage;
    let sent = false;
    let timer = window.setTimeout(() => fail('FRAME_TIMEOUT'), READY_TIMEOUT_MS);

    function cleanUp() {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', abort);
      frame.remove();
    }

    function fail(code: string) {
      cleanUp();
      reject(new Error(code));
    }

    function abort() {
      fail('CONSENT_CHANGED');
    }

    function receive(event: MessageEvent) {
      const target = frame.contentWindow;
      if (!target || event.origin !== origin || event.source !== target) return;
      const message = readPlanMessage(event.data, nonce);
      if (!sent && message?.kind === 'safenest:plan-ready') {
        try {
          if (!hasConsent()) return fail('CONSENT_CHANGED');
          target.postMessage(request, origin);
        } catch { return fail('CLOUD_FAILED'); }
        sent = true;
        clearTimeout(timer);
        timer = window.setTimeout(() => fail('RESPONSE_TIMEOUT'), RESPONSE_TIMEOUT_MS);
        return;
      }
      if (!sent) return;
      if (message?.kind === 'safenest:plan-error') return fail(message.code);
      if (message?.kind === 'safenest:plan-result') {
        try {
          const result = validatePlanResult(message.result, input);
          cleanUp();
          resolve(result);
        } catch { fail('CLOUD_FAILED'); }
      }
    }

    window.addEventListener('message', receive);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) return abort();
    try { document.body.append(frame); }
    catch { fail('FRAME_TIMEOUT'); }
  });
}
