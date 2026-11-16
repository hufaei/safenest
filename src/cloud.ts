import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, InferenceSource, type HybridParams } from 'firebase/ai';
import { firebaseApp } from './firebase';
import { parsePlan, PLAN_SCHEMA, requireSource, validateCloudInput, type CloudPlanInput } from './contracts';

export const CLOUD_MODEL = 'gemini-3.5-flash-lite';
export const cloudEnabled = import.meta.env.VITE_P0_CLOUD_ENABLED === 'true';

export async function generateCloudPlan(untrustedInput: CloudPlanInput) {
  if (!cloudEnabled) throw new Error('The cloud eligibility and quota review is pending.');
  const input = validateCloudInput(untrustedInput);
  const model = getGenerativeModel(getAI(firebaseApp(), { backend: new GoogleAIBackend() }), {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: CLOUD_MODEL,
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: PLAN_SCHEMA, maxOutputTokens: 2048 },
    },
  } satisfies HybridParams, { timeout: 60_000 });
  const started = performance.now();
  const result = await model.generateContent([
    { type: 'text', text: 'Generate a short English home improvement plan from the following human-confirmed generic hazards. Return JSON only, schemaVersion 1, exactly one task for each ref and its unchanged roomType. Rank priority 1 (first), 2, or 3. Each task has action and reason at most 180 characters, supplies at most 3 generic categories of 40 characters each, and assistance SELF or PROFESSIONAL_CHECK. Do not invent facts, health risks, measurements, load ratings, prices, purchase links or cross-room tasks. For installation, electrical work or uncertain supports recommend on-site professional checking. These enums contain no photographs or private observations.' },
    { type: 'text', text: JSON.stringify(input) },
  ]);
  const actualSource = result.response.inferenceSource;
  requireSource(actualSource, InferenceSource.IN_CLOUD);
  return { output: parsePlan(result.response.text(), input), source: actualSource, elapsedMs: Math.round(performance.now() - started) };
}
