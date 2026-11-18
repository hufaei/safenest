import { LocalResultError, type LocalIssue } from './local-diagnostics';

// P0 v1 contract. Bounds limit accepted data; model observations still require human review.
export const HAZARD_CODES = ['RUG_TRIP', 'CABLE_TRIP', 'BLOCKED_PATH', 'POSSIBLE_SLIP', 'POOR_LIGHTING', 'SUPPORT_CHECK'] as const;
export const ROOM_TYPES = ['BATHROOM', 'HALLWAY'] as const;
export type HazardCode = typeof HAZARD_CODES[number];
export type RoomType = typeof ROOM_TYPES[number];
export type Hazard = { ref: string; roomType: RoomType; hazardCode: HazardCode };
export type CloudPlanInput = { schemaVersion: 1; hazards: Hazard[] };
export type LocalResult = { schemaVersion: 1; observations: {
  hazardCode: HazardCode; evidence: string; certainty: 'VISIBLE' | 'NEEDS_CHECK';
}[]; limitations: string[] };
export type Plan = { schemaVersion: 1; tasks: {
  ref: string; roomType: RoomType; priority: number; action: string; reason: string;
  supplies: string[]; assistance: 'SELF' | 'PROFESSIONAL_CHECK';
}[] };

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid or excessive structured data.');
}
function object(value: unknown): Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: string[]) {
  check(Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key)));
}
function list(value: unknown, max: number, min = 0): unknown[] {
  check(Array.isArray(value) && value.length >= min && value.length <= max);
  return value;
}
function string(value: unknown, max: number): string {
  check(typeof value === 'string' && value.trim().length > 0 && value.length <= max);
  return value;
}
function oneOf<T extends string>(value: unknown, values: readonly T[]): T {
  check(typeof value === 'string' && values.includes(value as T));
  return value as T;
}
function ref(value: unknown): string {
  const result = string(value, 32);
  check(/^[a-z][a-z0-9_-]*$/.test(result));
  return result;
}
function json(text: string): Record<string, unknown> {
  check(text.length <= 6000);
  return object(JSON.parse(text));
}

export function validateCloudInput(value: unknown): CloudPlanInput {
  const root = object(value);
  keys(root, ['schemaVersion', 'hazards']);
  check(root.schemaVersion === 1);
  const hazards = list(root.hazards, 6, 1).map(item => {
    const h = object(item);
    keys(h, ['ref', 'roomType', 'hazardCode']);
    return { ref: ref(h.ref), roomType: oneOf(h.roomType, ROOM_TYPES), hazardCode: oneOf(h.hazardCode, HAZARD_CODES) };
  });
  check(new Set(hazards.map(h => h.ref)).size === hazards.length);
  return { schemaVersion: 1, hazards };
}

export function cloudInput(value: unknown): CloudPlanInput {
  const hazards = list(value, 6).filter(item => {
    const entry = object(item);
    check(typeof entry.confirmed === 'boolean');
    return entry.confirmed;
  }).map(item => {
    const h = object(item);
    return { ref: h.ref, roomType: h.roomType, hazardCode: h.hazardCode };
  });
  return validateCloudInput({ schemaVersion: 1, hazards });
}

export function parseLocalResult(text: string): LocalResult {
  function valid(ok: unknown, rule: LocalIssue['rule'], path: string, actual?: number, limit?: number): asserts ok {
    if (!ok) throw new LocalResultError({ stage: 'VALIDATION', rule, path, actual, limit });
  }
  function localObject(value: unknown, path: string): Record<string, unknown> {
    valid(value !== null && typeof value === 'object' && !Array.isArray(value), 'OBJECT', path);
    return value as Record<string, unknown>;
  }
  function localKeys(value: Record<string, unknown>, expected: string[], path: string) {
    valid(Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key)), 'KEYS', path);
  }
  function localList(value: unknown, max: number, path: string): unknown[] {
    valid(Array.isArray(value), 'ARRAY', path);
    valid(value.length <= max, 'ARRAY_COUNT', path, value.length, max);
    return value;
  }
  function localString(value: unknown, max: number, path: string): string {
    valid(typeof value === 'string', 'STRING', path);
    valid(value.trim().length > 0, 'NONBLANK', path);
    valid(value.length <= max, 'TEXT_LENGTH', path, value.length, max);
    return value;
  }
  function localEnum<T extends string>(value: unknown, values: readonly T[], path: string): T {
    valid(typeof value === 'string' && values.includes(value as T), 'ENUM', path);
    return value as T;
  }
  valid(typeof text === 'string', 'STRING', '$');
  valid(text.length <= 6000, 'RAW_LENGTH', '$', text.length, 6000);
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new LocalResultError({ stage: 'JSON_PARSE', rule: 'JSON_SYNTAX', path: '$' }); }
  const root = localObject(value, '$');
  localKeys(root, ['schemaVersion', 'observations', 'limitations'], '$');
  valid(root.schemaVersion === 1, 'SCHEMA_VERSION', '$.schemaVersion');
  const observations = localList(root.observations, 6, '$.observations').map((item, i) => {
    const path = `$.observations[${i}]`;
    const o = localObject(item, path);
    localKeys(o, ['hazardCode', 'evidence', 'certainty'], path);
    const hazardCode = localEnum(o.hazardCode, HAZARD_CODES, `${path}.hazardCode`);
    const certainty = localEnum(o.certainty, ['VISIBLE', 'NEEDS_CHECK'] as const, `${path}.certainty`);
    // Appearance cannot establish friction, usable illumination or support strength.
    valid(certainty === 'NEEDS_CHECK' || !['POSSIBLE_SLIP', 'POOR_LIGHTING', 'SUPPORT_CHECK'].includes(hazardCode),
      'CATEGORY_CERTAINTY', `${path}.certainty`);
    return { hazardCode, evidence: localString(o.evidence, 160, `${path}.evidence`), certainty };
  });
  return { schemaVersion: 1, observations,
    limitations: localList(root.limitations, 3, '$.limitations').map((item, i) => localString(item, 120, `$.limitations[${i}]`)) };
}

export function requireSource<Source extends 'on_device' | 'in_cloud'>(actual: unknown, expected: Source): Source {
  check(actual === expected);
  return expected;
}

function planText(value: unknown, max: number): string {
  const text = string(value, max);
  check(!/:\/\/|(?:^|[\s(<])\/\/\S|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i.test(text));
  return text;
}

export function parsePlan(text: string, untrustedInput: unknown): Plan {
  const input = validateCloudInput(untrustedInput);
  const root = json(text);
  keys(root, ['schemaVersion', 'tasks']);
  check(root.schemaVersion === 1);
  const tasks = list(root.tasks, 6, 1).map(item => {
    const t = object(item);
    keys(t, ['ref', 'roomType', 'priority', 'action', 'reason', 'supplies', 'assistance']);
    const source = input.hazards.find(h => h.ref === t.ref);
    check(source && source.roomType === t.roomType);
    check(t.priority === 1 || t.priority === 2 || t.priority === 3);
    const assistance = oneOf(t.assistance, ['SELF', 'PROFESSIONAL_CHECK'] as const);
    check(source.hazardCode !== 'SUPPORT_CHECK' || assistance === 'PROFESSIONAL_CHECK');
    return { ref: source.ref, roomType: source.roomType, priority: t.priority,
      action: planText(t.action, 180), reason: planText(t.reason, 180),
      supplies: list(t.supplies, 3).map(item => planText(item, 40)), assistance };
  });
  check(tasks.length === input.hazards.length && new Set(tasks.map(t => t.ref)).size === tasks.length);
  return { schemaVersion: 1, tasks };
}

const textSchema = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
export const LOCAL_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['schemaVersion', 'observations', 'limitations'],
  properties: {
    schemaVersion: { type: 'integer', const: 1 },
    observations: { type: 'array', maxItems: 6, items: {
      type: 'object', additionalProperties: false, required: ['hazardCode', 'evidence', 'certainty'],
      properties: { hazardCode: { type: 'string', enum: HAZARD_CODES }, evidence: { ...textSchema(160), pattern: '\\S' },
        certainty: { type: 'string', enum: ['VISIBLE', 'NEEDS_CHECK'] } },
      anyOf: [
        { properties: { hazardCode: { enum: ['RUG_TRIP', 'CABLE_TRIP', 'BLOCKED_PATH'] }, certainty: { enum: ['VISIBLE', 'NEEDS_CHECK'] } } },
        { properties: { hazardCode: { enum: ['POSSIBLE_SLIP', 'POOR_LIGHTING', 'SUPPORT_CHECK'] }, certainty: { const: 'NEEDS_CHECK' } } },
      ],
    } },
    limitations: { type: 'array', maxItems: 3, items: { ...textSchema(120), pattern: '\\S' } },
  },
};
export const PLAN_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['schemaVersion', 'tasks'],
  properties: {
    schemaVersion: { type: 'integer', const: 1 },
    tasks: { type: 'array', minItems: 1, maxItems: 6, items: {
      type: 'object', additionalProperties: false,
      required: ['ref', 'roomType', 'priority', 'action', 'reason', 'supplies', 'assistance'],
      properties: { ref: textSchema(32), roomType: { type: 'string', enum: ROOM_TYPES },
        priority: { type: 'integer', enum: [1, 2, 3] }, action: textSchema(180), reason: textSchema(180),
        supplies: { type: 'array', maxItems: 3, items: textSchema(40) },
        assistance: { type: 'string', enum: ['SELF', 'PROFESSIONAL_CHECK'] } },
    } },
  },
};
