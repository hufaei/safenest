import { describe, expect, it } from 'vitest';
import { cloudInput, HAZARD_CODES, LOCAL_SCHEMA, parseLocalResult, parsePlan, requireSource, validateCloudInput } from './contracts';
import { LocalResultError } from './local-diagnostics';

const local = {
  schemaVersion: 1,
  observations: [{ hazardCode: 'CABLE_TRIP', evidence: 'A cable crosses the walkway.', certainty: 'VISIBLE' }],
  limitations: ['The view does not show the full floor.'],
};
const confirmed = [{ ref: 'h1', roomType: 'HALLWAY', hazardCode: 'CABLE_TRIP',
  confirmed: true, evidence: 'PRIVATE OBSERVATION', image: 'PRIVATE IMAGE', roomName: 'PRIVATE NAME' }];
const input = { schemaVersion: 1, hazards: [{ ref: 'h1', roomType: 'HALLWAY', hazardCode: 'CABLE_TRIP' }] };

describe('the local-to-cloud boundary', () => {
  it('projects only confirmed generic hazard fields into a fresh object', () => {
    const result = cloudInput([...confirmed, { ...confirmed[0], ref: 'h2', confirmed: false }]);
    expect(result).toEqual(input);
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
    expect(result.hazards[0]).not.toBe(confirmed[0]);
  });

  it.each([
    [],
    [{ ...confirmed[0], hazardCode: 'UNKNOWN' }],
    [{ ...confirmed[0], roomType: 'Private room name' }],
    [{ ...confirmed[0], ref: 'https://private.example/photo' }],
    [...confirmed, ...confirmed],
    Array.from({ length: 7 }, (_, i) => ({ ...confirmed[0], ref: `h${i}` })),
  ].map(value => ({ value })))('rejects empty, unknown, duplicated or excessive confirmed hazards (%#)', ({ value }) => {
    expect(() => cloudInput(value)).toThrow();
  });
  it.each([
    { ...input, image: 'PRIVATE IMAGE' },
    { ...input, hazards: [{ ...input.hazards[0], evidence: 'PRIVATE OBSERVATION' }] },
    { ...input, schemaVersion: 2 },
  ])('rejects extra fields at the cloud SDK entry boundary (%#)', value => {
    expect(() => validateCloudInput(value)).toThrow();
  });
});

describe('bounded model output', () => {
  it('accepts valid structured local observations', () => {
    expect(parseLocalResult(JSON.stringify(local))).toEqual(local);
  });
  it('accepts exactly nine category/certainty pairs and encodes those same pairs in generation branches', () => {
    const accepted: string[] = [];
    for (const hazardCode of HAZARD_CODES) for (const certainty of ['VISIBLE', 'NEEDS_CHECK']) {
      const result = { ...local, observations: [{ ...local.observations[0], hazardCode, certainty }] };
      if (certainty === 'VISIBLE' && ['POSSIBLE_SLIP', 'POOR_LIGHTING', 'SUPPORT_CHECK'].includes(hazardCode)) {
        expect(() => parseLocalResult(JSON.stringify(result))).toThrow(LocalResultError);
      } else {
        expect(parseLocalResult(JSON.stringify(result))).toEqual(result);
        accepted.push(`${hazardCode}:${certainty}`);
      }
    }
    // Structural evidence for these branches; real Chrome grammar compatibility is a separate check.
    const generated = LOCAL_SCHEMA.properties.observations.items.anyOf.flatMap(({ properties }) =>
      properties.hazardCode.enum.flatMap(code => ('const' in properties.certainty
        ? [properties.certainty.const] : properties.certainty.enum).map(certainty => `${code}:${certainty}`)));
    expect(accepted).toHaveLength(9);
    expect(generated.sort()).toEqual(accepted.sort());
    for (const schema of [LOCAL_SCHEMA.properties.observations.items.properties.evidence, LOCAL_SCHEMA.properties.limitations.items]) {
      expect(new RegExp(schema.pattern).test(' \t\n')).toBe(false);
      expect(new RegExp(schema.pattern).test(' A visible feature. ')).toBe(true);
    }
  });
  it('accepts empty findings without treating them as an all-clear', () => {
    const result = { schemaVersion: 1, observations: [], limitations: [] };
    expect(parseLocalResult(JSON.stringify(result))).toEqual(result);
  });
  it('accepts local output at the agreed count and text bounds', () => {
    const result = { schemaVersion: 1,
      observations: Array.from({ length: 6 }, () => ({ hazardCode: 'CABLE_TRIP', evidence: 'x'.repeat(160), certainty: 'VISIBLE' })),
      limitations: Array(3).fill('x'.repeat(120)) };
    expect(parseLocalResult(JSON.stringify(result))).toEqual(result);
  });
  it.each([
    { value: null, issue: { stage: 'VALIDATION', rule: 'OBJECT', path: '$' } },
    { value: { ...local, PRIVATE_SENTINEL: 'PRIVATE_SENTINEL' }, issue: { rule: 'KEYS', path: '$' } },
    { value: { ...local, observations: [null] }, issue: { rule: 'OBJECT', path: '$.observations[0]' } },
    { value: { ...local, observations: {} }, issue: { rule: 'ARRAY', path: '$.observations' } },
    { value: { ...local, observations: [{ ...local.observations[0], PRIVATE_SENTINEL: true }] }, issue: { rule: 'KEYS', path: '$.observations[0]' } },
    { value: { ...local, observations: [{ ...local.observations[0], hazardCode: 'PRIVATE_SENTINEL' }] }, issue: { rule: 'ENUM', path: '$.observations[0].hazardCode' } },
    { value: { ...local, observations: [{ ...local.observations[0], evidence: 'x'.repeat(161) }] }, issue: { rule: 'TEXT_LENGTH', path: '$.observations[0].evidence', actual: 161, limit: 160 } },
    { value: { ...local, observations: [{ ...local.observations[0], evidence: ' \t\n' }] }, issue: { rule: 'NONBLANK', path: '$.observations[0].evidence' } },
    { value: { ...local, observations: [{ ...local.observations[0], evidence: 42 }] }, issue: { rule: 'STRING', path: '$.observations[0].evidence' } },
    { value: { ...local, observations: [{ ...local.observations[0], certainty: 'PRIVATE_SENTINEL' }] }, issue: { rule: 'ENUM', path: '$.observations[0].certainty' } },
    { value: { ...local, observations: [{ ...local.observations[0], hazardCode: 'POSSIBLE_SLIP' }] }, issue: { rule: 'CATEGORY_CERTAINTY', path: '$.observations[0].certainty' } },
    { value: { ...local, observations: Array(7).fill(local.observations[0]) }, issue: { rule: 'ARRAY_COUNT', path: '$.observations', actual: 7, limit: 6 } },
    { value: { ...local, limitations: Array(4).fill('Unknown') }, issue: { rule: 'ARRAY_COUNT', path: '$.limitations', actual: 4, limit: 3 } },
    { value: { ...local, limitations: ['x'.repeat(121)] }, issue: { rule: 'TEXT_LENGTH', path: '$.limitations[0]', actual: 121, limit: 120 } },
    { value: { ...local, limitations: [' \n'] }, issue: { rule: 'NONBLANK', path: '$.limitations[0]' } },
    { value: { ...local, schemaVersion: 2 }, issue: { rule: 'SCHEMA_VERSION', path: '$.schemaVersion' } },
  ])('rejects invalid local structures with fixed diagnostics (%#)', ({ value, issue }) => {
    let rejected: unknown;
    try { parseLocalResult(JSON.stringify(value)); } catch (error) { rejected = error; }
    expect(rejected).toBeInstanceOf(LocalResultError);
    expect(rejected).toMatchObject({ issue });
    expect(String(rejected) + JSON.stringify(rejected)).not.toContain('PRIVATE_SENTINEL');
    expect(rejected).not.toHaveProperty('cause');
  });
  it.each([
    { text: 'PRIVATE_SENTINEL not JSON', issue: { stage: 'JSON_PARSE', rule: 'JSON_SYNTAX', path: '$' } },
    { text: '```json\n{}\n```', issue: { stage: 'JSON_PARSE', rule: 'JSON_SYNTAX', path: '$' } },
    { text: ' '.repeat(6001), issue: { stage: 'VALIDATION', rule: 'RAW_LENGTH', path: '$', actual: 6001, limit: 6000 } },
  ])('rejects malformed or oversized output without retaining raw parser errors (%#)', ({ text, issue }) => {
    let rejected: unknown;
    try { parseLocalResult(text); } catch (error) { rejected = error; }
    expect(rejected).toBeInstanceOf(LocalResultError);
    expect(rejected).toMatchObject({ issue });
    expect(String(rejected) + JSON.stringify(rejected)).not.toContain('PRIVATE_SENTINEL');
    expect(rejected).not.toHaveProperty('cause');
  });
  it('validates source from the response rather than the requested mode', () => {
    expect(requireSource('on_device', 'on_device')).toBe('on_device');
    for (const source of [undefined, 'in_cloud', 'ON_DEVICE']) {
      expect(() => requireSource(source, 'on_device')).toThrow();
    }
  });
  const task = { ref: 'h1', roomType: 'HALLWAY', priority: 1, action: 'Move the cable out of the walkway.',
    reason: 'The confirmed cable crosses a walking route.', supplies: ['Cable clips'], assistance: 'SELF' };
  it('keeps each cloud action linked to its one confirmed room and ref', () => {
    expect(parsePlan(JSON.stringify({ schemaVersion: 1, tasks: [task] }), cloudInput(confirmed)))
      .toEqual({ schemaVersion: 1, tasks: [task] });
  });
  it('requires a professional check for the confirmed support item', () => {
    const supportInput = cloudInput([{ ...confirmed[0], hazardCode: 'SUPPORT_CHECK' }]);
    const support = { ...task, action: 'Ask about the stability of the support.', reason: 'The support needs an on-site check.', supplies: [] };
    expect(() => parsePlan(JSON.stringify({ schemaVersion: 1, tasks: [support] }), supportInput)).toThrow();
    const professional = { ...support, assistance: 'PROFESSIONAL_CHECK' };
    expect(parsePlan(JSON.stringify({ schemaVersion: 1, tasks: [professional] }), supportInput).tasks).toEqual([professional]);
  });
  it.each([
    ['action', { action: 'Order clips at https://example.invalid/shop.' }],
    ['reason', { reason: 'See [this shop](https://example.invalid) for clips.' }],
    ['supplies', { supplies: ['store.example.invalid/clips'] }],
  ])('rejects links in cloud task %s', (_field, change) => {
    expect(() => parsePlan(JSON.stringify({ schemaVersion: 1, tasks: [{ ...task, ...change }] }), input)).toThrow();
  });
  it('accepts a full six-item plan in model order while preserving every source and room', () => {
    const hazards = Array.from({ length: 6 }, (_, i) => ({ ref: `h${i}`.padEnd(32, 'x'),
      roomType: i % 2 ? 'BATHROOM' : 'HALLWAY', hazardCode: 'CABLE_TRIP' }));
    const fullInput = validateCloudInput({ schemaVersion: 1, hazards });
    const tasks = [...hazards].reverse().map(h => ({ ...task, ref: h.ref, roomType: h.roomType,
      action: 'x'.repeat(180), reason: 'x'.repeat(180), supplies: Array(3).fill('x'.repeat(40)) }));
    const output = { schemaVersion: 1, tasks };
    expect(parsePlan(JSON.stringify(output), fullInput)).toEqual(output);
    expect(() => parsePlan(JSON.stringify({ ...output, tasks: tasks.slice(1) }), fullInput)).toThrow();
    expect(() => parsePlan(JSON.stringify({ ...output, tasks: [...tasks.slice(1), tasks[1]] }), fullInput)).toThrow();
  });
  it.each([
    [{ ...task, ref: 'invented' }],
    [{ ...task, roomType: 'BATHROOM' }],
    [task, task],
    [{ ...task, action: 'x'.repeat(181) }],
    [{ ...task, reason: 'x'.repeat(181) }],
    [{ ...task, supplies: ['x'.repeat(41)] }],
    [{ ...task, supplies: ['a', 'b', 'c', 'd'] }],
    [{ ...task, priority: 0 }],
    [{ ...task, assistance: 'MEDICAL' }],
    [{ ...task, extra: 'private' }],
    [],
  ].map(tasks => ({ tasks })))('rejects invented, merged or excessive tasks (%#)', ({ tasks }) => {
    expect(() => parsePlan(JSON.stringify({ schemaVersion: 1, tasks }), cloudInput(confirmed))).toThrow();
  });
});
