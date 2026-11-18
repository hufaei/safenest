import type { ReactNode } from 'react';
import type { ShareTask } from './board-contract';
import type { HazardCode } from './contracts';

export const hazardTitles: Record<HazardCode, string> = {
  RUG_TRIP: 'Rug or mat to check', CABLE_TRIP: 'Cable in a walking area', BLOCKED_PATH: 'Blocked walking path',
  POSSIBLE_SLIP: 'Check floor grip', POOR_LIGHTING: 'Check lighting', SUPPORT_CHECK: 'Check support',
};

const priorities = ['High priority', 'Medium priority', 'Low priority'];

export default function SharedTaskDetails({ task, badge, compact, headingId, assignee }: {
  task: ShareTask;
  badge?: ReactNode;
  compact?: boolean;
  headingId?: string;
  assignee?: string;
}) {
  const { roomRef, roomType, hazardCode } = task.sourceHazard;
  const room = roomType === 'BATHROOM' ? 'Bathroom' : 'Hallway';
  const priority = priorities[task.priority - 1];
  const supplies = task.supplies.length > 0 && <p className="check-small">Suggested supplies · {task.supplies.join(', ')}</p>;
  const professionalCheck = task.assistance === 'PROFESSIONAL_CHECK' &&
    <p className={compact ? 'board-professional-check' : 'check-small check-caution'}>
      Ask a professional to check on site.
    </p>;

  if (compact) return <>
    <div className="check-item-heading board-task-heading">
      <h3 id={headingId} tabIndex={-1}>{task.title}</h3>{badge}
    </div>
    <p className="board-task-meta">Room {roomRef.slice(1)} ({room}) <span aria-hidden="true">·</span> {priority}</p>
    {assignee && <p className="board-task-assignee">{assignee}</p>}
    {professionalCheck}
    <details className="board-task-details">
      <summary aria-label={`Task details for ${task.title}`}>Task details</summary>
      <p>{hazardTitles[hazardCode]}</p>
      <p>{task.reason}</p>
      {supplies}
    </details>
  </>;

  return <>
    <div className="check-item-heading">
      <h3>{task.title}</h3>{badge ?? <span className="check-status status-pending">{priority}</span>}
    </div>
    <p className="check-small">
      Room {roomRef.slice(1)} ({room}) · {hazardTitles[hazardCode]}{badge && ` · ${priority}`}
    </p>
    <p>{task.reason}</p>
    {professionalCheck}
    {supplies}
  </>;
}
