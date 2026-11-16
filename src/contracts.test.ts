import { describe, expect, it } from 'vitest';
import { cloudInput, parseLocalResult, parsePlan, requireSource, validateCloudInput } from './contracts';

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
  it.each(['POSSIBLE_SLIP', 'POOR_LIGHTING', 'SUPPORT_CHECK'])('requires on-site checking for %s', hazardCode => {
    const observation = { ...local.observations[0], hazardCode, certainty: 'NEEDS_CHECK' };
    const result = { ...local, observations: [observation] };
    expect(parseLocalResult(JSON.stringify(result))).toEqual(result);
    expect(() => parseLocalResult(JSON.stringify({ ...result, observations: [{ ...observation, certainty: 'VISIBLE' }] }))).toThrow();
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
    { ...local, extra: 'unexpected' },
    { ...local, observations: [{ ...local.observations[0], hazardCode: 'UNKNOWN' }] },
    { ...local, observations: [{ ...local.observations[0], evidence: 'x'.repeat(161) }] },
    { ...local, observations: [{ ...local.observations[0], certainty: 'CERTAIN' }] },
    { ...local, observations: Array(7).fill(local.observations[0]) },
    { ...local, limitations: Array(4).fill('Unknown') },
    { ...local, limitations: ['x'.repeat(121)] },
    { ...local, schemaVersion: 2 },
  ])('rejects invalid local structures (%#)', value => {
    expect(() => parseLocalResult(JSON.stringify(value))).toThrow();
  });
  it.each(['not JSON', '```json\n{}\n```', ' '.repeat(6001)])('rejects malformed or oversized raw output', value => {
    expect(() => parseLocalResult(value)).toThrow();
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
