import { parsePlan, validateCloudInput, type CloudPlanInput } from './contracts';
import type { CloudPlanResult } from './improvement-plan';

export type PlanMessage<Input = CloudPlanInput, Result = CloudPlanResult> =
  | { kind: 'safenest:plan-ready'; nonce: string }
  | { kind: 'safenest:plan-request'; nonce: string; input: Input }
  | { kind: 'safenest:plan-result'; nonce: string; result: Result }
  | { kind: 'safenest:plan-error'; nonce: string; code: 'INVALID_INPUT' | 'CLOUD_FAILED' };

function hasFields<Field extends string>(value: unknown, ...fields: Field[]): value is Record<Field, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

export function readPlanMessage(value: unknown, nonce: string): PlanMessage<unknown, unknown> | undefined {
  if (typeof value !== 'object' || value === null || !('kind' in value) || !('nonce' in value) || value.nonce !== nonce) return;
  const kind = value.kind;
  switch (kind) {
    case 'safenest:plan-ready':
      if (hasFields(value, 'kind', 'nonce')) return { kind, nonce };
      break;
    case 'safenest:plan-request':
      if (hasFields(value, 'kind', 'nonce', 'input')) return { kind, nonce, input: value.input };
      break;
    case 'safenest:plan-result':
      if (hasFields(value, 'kind', 'nonce', 'result')) return { kind, nonce, result: value.result };
      break;
    case 'safenest:plan-error':
      if (hasFields(value, 'kind', 'nonce', 'code') && (value.code === 'INVALID_INPUT' || value.code === 'CLOUD_FAILED')) {
        return { kind, nonce, code: value.code };
      }
  }
}

export function validatePlanRequest(value: unknown): CloudPlanInput {
  const input = validateCloudInput(value);
  if (Object.keys((value as CloudPlanInput).hazards).length !== input.hazards.length) throw new Error('INVALID_INPUT');
  for (const [index, hazard] of input.hazards.entries()) {
    if (hazard?.ref !== `h${index + 1}`) throw new Error('INVALID_INPUT');
  }
  return input;
}

export function validatePlanResult(value: unknown, input: CloudPlanInput): CloudPlanResult {
  if (!hasFields(value, 'output', 'source', 'elapsedMs') || value.source !== 'in_cloud'
    || typeof value.elapsedMs !== 'number' || !Number.isSafeInteger(value.elapsedMs) || value.elapsedMs < 0) {
    throw new Error('CLOUD_FAILED');
  }
  return { output: parsePlan(JSON.stringify(value.output), input), source: value.source, elapsedMs: value.elapsedMs };
}
