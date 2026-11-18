import type { PlanAction } from './improvement-plan';
import { parsePlan, validateCloudInput, type HazardCode, type RoomType, type Plan } from './contracts';

export type ShareTask = {
  title: string;
  reason: string;
  priority: number;
  supplies: readonly string[];
  assistance: Plan['tasks'][number]['assistance'];
  sourceHazard: { roomRef: string; roomType: RoomType; hazardCode: HazardCode };
  displayOrder: number;
};

export function projectSharedTasks(actions: readonly PlanAction[]): readonly ShareTask[] {
  return validateSharedTasks(actions.map((action, index) => ({
    sourceHazard: { roomRef: action.roomRef, roomType: action.item.roomType, hazardCode: action.item.hazardCode },
    title: action.action, reason: action.reason, priority: action.priority, supplies: action.supplies,
    assistance: action.assistance, displayOrder: index + 1,
  })));
}

function fields(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw new Error('Invalid shared task fields.');
  }
  return value as Record<string, unknown>;
}

export function validateSharedTasks(value: unknown): readonly ShareTask[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6 || Object.keys(value).length !== value.length) {
    throw new Error('Invalid shared task count.');
  }
  const roomTypes = new Map<string, unknown>();
  const entries = Array.from(value, (item: unknown, index) => {
    const task = fields(item, ['title', 'reason', 'priority', 'supplies', 'assistance', 'sourceHazard', 'displayOrder']);
    const { roomRef, roomType, hazardCode } = fields(task.sourceHazard, ['roomRef', 'roomType', 'hazardCode']);
    if (typeof roomRef !== 'string' || !/^r[1-4]$/.test(roomRef) ||
      (roomTypes.has(roomRef) && roomTypes.get(roomRef) !== roomType) || task.displayOrder !== index + 1) {
      throw new Error('Invalid shared room or order.');
    }
    roomTypes.set(roomRef, roomType);
    const ref = `h${index + 1}`;
    return {
      roomRef, hazard: { ref, roomType, hazardCode },
      planTask: { ref, roomType, priority: task.priority, action: task.title, reason: task.reason,
        supplies: task.supplies, assistance: task.assistance },
    };
  });
  const input = validateCloudInput({ schemaVersion: 1, hazards: entries.map(entry => entry.hazard) });
  const plan = parsePlan(JSON.stringify({ schemaVersion: 1, tasks: entries.map(entry => entry.planTask) }), input);
  return Object.freeze(plan.tasks.map((task, index) => Object.freeze({
    sourceHazard: Object.freeze({ roomRef: entries[index].roomRef, roomType: task.roomType,
      hazardCode: input.hazards[index].hazardCode }),
    title: task.action, reason: task.reason, priority: task.priority, supplies: Object.freeze(task.supplies),
    assistance: task.assistance, displayOrder: index + 1,
  })));
}
