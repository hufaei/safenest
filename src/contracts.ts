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
  const root = json(text);
  keys(root, ['schemaVersion', 'observations', 'limitations']);
  check(root.schemaVersion === 1);
  const observations = list(root.observations, 6).map(item => {
    const o = object(item);
    keys(o, ['hazardCode', 'evidence', 'certainty']);
    const hazardCode = oneOf(o.hazardCode, HAZARD_CODES);
    const certainty = oneOf(o.certainty, ['VISIBLE', 'NEEDS_CHECK'] as const);
    // Appearance cannot establish friction, usable illumination or support strength.
    check(certainty === 'NEEDS_CHECK' || !['POSSIBLE_SLIP', 'POOR_LIGHTING', 'SUPPORT_CHECK'].includes(hazardCode));
    return { hazardCode, evidence: string(o.evidence, 160), certainty };
  });
  return { schemaVersion: 1, observations, limitations: list(root.limitations, 3).map(item => string(item, 120)) };
}

export function requireSource(actual: unknown, expected: 'on_device' | 'in_cloud'): 'on_device' | 'in_cloud' {
  check(actual === expected);
  return expected;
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
    return { ref: source.ref, roomType: source.roomType, priority: t.priority,
      action: string(t.action, 180), reason: string(t.reason, 180),
      supplies: list(t.supplies, 3).map(item => string(item, 40)),
      assistance: oneOf(t.assistance, ['SELF', 'PROFESSIONAL_CHECK'] as const) };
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
      properties: { hazardCode: { type: 'string', enum: HAZARD_CODES }, evidence: textSchema(160),
        certainty: { type: 'string', enum: ['VISIBLE', 'NEEDS_CHECK'] } },
    } },
    limitations: { type: 'array', maxItems: 3, items: textSchema(120) },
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
