import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, InferenceSource, type HybridParams } from 'firebase/ai';
import { firebaseAppForCloud } from './firebase';
import { cloudEnabled } from './firebase-config';
import { parsePlan, PLAN_SCHEMA, requireSource, validateCloudInput, type CloudPlanInput } from './contracts';

export const CLOUD_MODEL = 'gemini-3.5-flash-lite';
export { cloudEnabled } from './firebase-config';

export async function generateCloudPlan(untrustedInput: CloudPlanInput) {
  if (!cloudEnabled) throw new Error('The cloud eligibility and quota review is pending.');
  const input = validateCloudInput(untrustedInput);
  const model = getGenerativeModel(getAI(await firebaseAppForCloud(), { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: CLOUD_MODEL,
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: PLAN_SCHEMA, maxOutputTokens: 2048 },
    },
  } satisfies HybridParams, { timeout: 60_000 });
  const started = performance.now();
  const result = await model.generateContent([
    { type: 'text', text: 'Generate a short English home improvement plan from the generic items a person chose to address or check. '
      + 'Compare the items across all rooms to assign relative priority 1 (first), 2, or 3. Explain the priority of each action in its reason. Ties are allowed. '
      + 'Return JSON only, schemaVersion 1, exactly one task for each ref and its unchanged roomType. '
      + 'Each task has action and reason at most 180 characters, supplies at most 3 generic categories of 40 characters each, and assistance SELF or PROFESSIONAL_CHECK. '
      + 'SUPPORT_CHECK always requires PROFESSIONAL_CHECK and a recommendation for an on-site professional check. '
      + 'Treat uncertain conditions as things to check on site. Recommend an on-site professional check for installation and electrical work. '
      + 'Do not include links or invent facts, health risks, measurements, load ratings, prices or cross-room tasks.' },
    { type: 'text', text: JSON.stringify(input) },
  ]);
  const actualSource = requireSource(result.response.inferenceSource, InferenceSource.IN_CLOUD);
  return { output: parsePlan(result.response.text(), input), source: actualSource, elapsedMs: Math.round(performance.now() - started) };
}
