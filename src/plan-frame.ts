import { generateCloudPlan } from './cloud';
import type { CloudPlanInput } from './contracts';
import { readPlanMessage, validatePlanRequest, type PlanMessage } from './plan-messages';

const parentWindow = window.parent;
const origin = location.origin;
const nonce = location.hash.slice(1);

if (parentWindow !== window && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(nonce)) {
  window.addEventListener('message', receive);
  send({ kind: 'safenest:plan-ready', nonce });
}

function send(message: PlanMessage) {
  parentWindow.postMessage(message, origin);
}

async function receive(event: MessageEvent) {
  if (event.origin !== origin || event.source !== parentWindow) return;
  const message = readPlanMessage(event.data, nonce);
  if (message?.kind !== 'safenest:plan-request') return;
  window.removeEventListener('message', receive);

  let input: CloudPlanInput;
  try { input = validatePlanRequest(message.input); }
  catch { return send({ kind: 'safenest:plan-error', nonce, code: 'INVALID_INPUT' }); }

  try {
    const result = await generateCloudPlan(input);
    send({ kind: 'safenest:plan-result', nonce, result });
  } catch { send({ kind: 'safenest:plan-error', nonce, code: 'CLOUD_FAILED' }); }
}
