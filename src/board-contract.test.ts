import { describe, expect, it } from 'vitest';
import { projectSharedTasks, validateSharedTasks } from './board-contract';
import type { PlanAction } from './improvement-plan';

const action: PlanAction = {
  ref: 'h2', roomRef: 'r2', roomType: 'BATHROOM', priority: 1,
  action: 'Ask a professional to check the support.',
  reason: 'Support strength needs an on-site check.',
  supplies: ['Support hardware'],
  assistance: 'PROFESSIONAL_CHECK',
  item: {
    observationId: 'private-observation', roomId: 'private-room',
    roomType: 'BATHROOM', hazardCode: 'SUPPORT_CHECK',
  },
};

const shared = {
  title: 'Ask a professional to check the support.',
  reason: 'Support strength needs an on-site check.',
  priority: 1,
  supplies: ['Support hardware'],
  assistance: 'PROFESSIONAL_CHECK',
  sourceHazard: { roomRef: 'r2', roomType: 'BATHROOM', hazardCode: 'SUPPORT_CHECK' },
  displayOrder: 1,
};

describe('shared task projection', () => {
  it('preserves the approved order and source summary while leaving local identifiers out', () => {
    const second: PlanAction = {
      ...action, ref: 'h1', roomRef: 'r1', item: { ...action.item, roomId: 'other-room' },
    };
    expect(projectSharedTasks([action, second])).toEqual([
      shared,
      { ...shared, sourceHazard: { ...shared.sourceHazard, roomRef: 'r1' }, displayOrder: 2 },
    ]);
  });

  it('rejects extra fields, mismatched room types, unsafe text and invalid task order at the sharing boundary', () => {
    for (const tasks of [
      [{ ...shared, localEvidence: 'private' }],
      [{ ...shared, sourceHazard: { ...shared.sourceHazard, roomId: 'private' } }],
      [shared, { ...shared, displayOrder: 2, sourceHazard: { ...shared.sourceHazard, roomType: 'HALLWAY' } }],
      [{ ...shared, assistance: 'SELF' }],
      [{ ...shared, title: 'Open https://example.test' }],
      [{ ...shared, displayOrder: 3 }],
    ]) expect(() => validateSharedTasks(tasks)).toThrow();
  });
});
