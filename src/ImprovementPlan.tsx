import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { projectSharedTasks } from './board-contract';
import { boardEnabled, boardUrl } from './board-links';
import { hostedServices } from './firebase-config';
import type { useBoardPublication } from './board-publish';
import type { HazardCode } from './contracts';
import { confirmedPlanItems, type createImprovementPlanStore, type PlanAction } from './improvement-plan';
import type { LocalRoom } from './local-check';
import SharedTaskDetails from './SharedTaskDetails';

type SourceLabels = {
  roomLabel: (roomId: string) => string;
  titles: Record<HazardCode, string>;
};

const priorityLabels = ['High priority', 'Medium priority', 'Low priority'];

function ActionList({ actions, label, roomLabel, titles }: SourceLabels & {
  actions: readonly PlanAction[];
  label: string;
}) {
  return <ol className="check-plan-list" aria-label={label}>
    {actions.map(action => <li className="check-item" key={action.ref}>
      <div className="check-item-heading">
        <h3>{action.action}</h3><span className="check-status status-pending">{priorityLabels[action.priority - 1]}</span>
      </div>
      <p className="check-small">{roomLabel(action.item.roomId)} · {titles[action.item.hazardCode]}</p>
      <p>{action.reason}</p>
      {action.assistance === 'PROFESSIONAL_CHECK' && <p className="check-small check-caution">Ask a professional to check on site.</p>}
      {action.supplies.length > 0 && <p className="check-small">Suggested supplies · {action.supplies.join(', ')}</p>}
    </li>)}
  </ol>;
}

export default function ImprovementPlan({ planner, publication, rooms, enabled, roomLabel, titles }: SourceLabels & {
  planner: ReturnType<typeof createImprovementPlanStore>;
  publication: ReturnType<typeof useBoardPublication>;
  rooms: readonly LocalRoom[];
  enabled: boolean;
}) {
  const { selection, preview, draft, busy, error, sharingPreview } = useSyncExternalStore(planner.subscribe, planner.getSnapshot);
  const approvedTasks = useMemo(() => draft && sharingPreview ? projectSharedTasks(draft.actions) : undefined, [draft, sharingPreview]);
  const { state: publishState } = publication;
  const outstanding = publishState.status === 'sending' || publishState.status === 'retry';
  const sharingPublished = publishState.status === 'published' && sharingPreview;
  const sharedTasks = outstanding || sharingPublished ? publishState.tasks : approvedTasks;
  const items = confirmedPlanItems(rooms);
  const cloudHeading = useRef<HTMLHeadingElement>(null);
  const sharingHeading = useRef<HTMLHeadingElement>(null);
  const cloudTrigger = useRef<HTMLButtonElement>(null);
  const sharingTrigger = useRef<HTMLButtonElement>(null);
  const publicationFooter = useRef<HTMLDivElement>(null);
  const publicationAction = useRef<HTMLAnchorElement>(null);
  const recoveryAction = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (preview) cloudHeading.current?.focus(); }, [preview]);
  useEffect(() => {
    const heading = sharingHeading.current;
    if (!sharingPreview || !heading) return;
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
  }, [sharingPreview]);
  useEffect(() => {
    const active = document.activeElement;
    if (active === document.body || publicationFooter.current?.contains(active)) {
      (publicationAction.current ?? recoveryAction.current)?.focus({ preventScroll: true });
    }
  }, [publishState.status]);

  const publicationOutcome = publishState.status === 'published'
    ? <p role="status">Family Board published.</p>
    : publishState.status === 'deleted' ? <p role="alert">This Family Board was deleted.</p> : null;
  const nextAction = publishState.status === 'published'
    ? <a ref={publicationAction} className="check-share-primary" href={boardUrl(publishState.boardId)}
        target="_blank" rel="noopener">Open Family Board</a>
    : publishState.status === 'deleted'
      ? <a ref={publicationAction} className="check-share-primary" href="/check.html">Start a new room check</a> : null;

  if (sharedTasks) return <section className="check-panel check-plan check-share" aria-labelledby="sharing-preview-heading">
    <header>
      <h2 id="sharing-preview-heading" ref={sharingHeading} tabIndex={-1}>Sharing preview</h2>
      <p>{sharingPublished ? 'Family Board shows' : 'Family members will see'} these {sharedTasks.length} {sharedTasks.length === 1 ? 'task' : 'tasks'} in this order.
        {' '}Photos, observations and preferences stay in this tab.</p>
    </header>
    <ol className="check-plan-list" aria-label="Actions to share">{sharedTasks.map(task =>
      <li className="check-item" key={task.displayOrder}>
        <SharedTaskDetails task={task} />
        {!outstanding && !sharingPublished && draft && <p className="check-small">
          From your local review · {roomLabel(draft.actions[task.displayOrder - 1].item.roomId)}
        </p>}
      </li>,
    )}</ol>
    <div className="check-share-footer" ref={publicationFooter}>
      {publicationOutcome}
      {hostedServices && !sharingPublished && <p className="check-small">This site is protected by reCAPTCHA.</p>}
      {publishState.status === 'sending' && <p role="status">Waiting for server confirmation…</p>}
      {publishState.status === 'retry' && <p className="check-error" role="alert">
        Publication hasn’t been confirmed. Retry to check the same board and publish this list if needed.
      </p>}
      {publishState.status === 'unavailable' && <p className="check-error" role="alert">Family Board couldn’t start. Try publishing again.</p>}
      <div className="check-plan-actions">
        {nextAction}
        {boardEnabled && approvedTasks && !outstanding && !nextAction &&
          <button ref={publishState.status === 'unavailable' ? recoveryAction : undefined} onClick={() => void publication.publish(approvedTasks, () => {
            const current = planner.getSnapshot();
            return current.sharingPreview && current.draft === draft;
          })}>Publish to Family Board</button>}
        {publishState.status === 'retry' && <button ref={recoveryAction} onClick={() => void publication.publish(publishState.tasks, () => true)}>
          Retry same publication
        </button>}
        {!outstanding && <button className="check-secondary" onClick={() => {
          if (planner.closeSharingPreview()) requestAnimationFrame(() => (sharingTrigger.current ?? publicationAction.current)?.focus());
        }}>Close sharing preview</button>}
      </div>
    </div>
  </section>;

  return <section className="check-panel check-plan" aria-labelledby="improvement-plan-heading">
    <h2 id="improvement-plan-heading">Improvement plan</h2>
    {!items.length && <p>Keep an item in your room review to include it in a plan.</p>}
    {!!items.length && !enabled && <p>Cloud planning is unavailable in this preview. You can still review your rooms.</p>}
    {enabled && items.length > 6 && <fieldset className="check-plan-choices">
      <legend>Choose up to six kept items for this plan</legend>
      <p className="check-small" aria-live="polite">{selection.length} of 6 selected</p>
      {items.map(item => {
        const selected = selection.includes(item.observationId);
        const matchingItems = items.filter(candidate => candidate.roomId === item.roomId && candidate.hazardCode === item.hazardCode);
        const localItem = matchingItems.length > 1 ? rooms.find(room => room.id === item.roomId)?.observations.find(
          observation => observation.id === item.observationId) : undefined;
        return <label key={item.observationId}>
          <input type="checkbox" checked={selected} disabled={!selected && selection.length >= 6}
            onChange={() => planner.toggleItem(item.observationId)} />
          <span>{roomLabel(item.roomId)} · {titles[item.hazardCode]}
            {localItem && <small className="check-plan-choice-note">Item {matchingItems.indexOf(item) + 1} · {localItem.source === 'USER' ? 'Added by you' : localItem.evidence}</small>}
          </span>
        </label>;
      })}
    </fieldset>}
    {error && <p className="check-error" role="alert">{error === 'STALE'
      ? 'The review or selection changed. Review the current items to generate a plan.'
      : 'The cloud plan couldn’t be generated. Your room review is kept. Review the cloud input to try again.'}</p>}
    {busy && <p role="status">Generating your cloud plan…</p>}
    {preview && <section className="check-plan-preview" aria-label="Review cloud input">
      <h3 ref={cloudHeading} tabIndex={-1}>Review cloud input</h3>
      <p>The cloud model uses room types and item categories to prioritize actions. Photos, observation text, room numbers and preferences stay here.</p>
      <ul>{preview.items.map(item => <li key={item.observationId}>{roomLabel(item.roomId)} · {titles[item.hazardCode]}</li>)}</ul>
      <details className="check-details"><summary>Exact cloud input</summary><pre>{JSON.stringify(preview.input, null, 2)}</pre></details>
      <p className="check-small">Google may use free-tier content to improve its products and may have people review it.</p>
      {hostedServices && <p className="check-small">This site is protected by reCAPTCHA.</p>}
      <div className="check-plan-actions">
        <button disabled={busy} onClick={() => void planner.generate()}>Confirm and generate plan</button>
        <button className="check-secondary" onClick={() => {
          if (planner.closePreview()) requestAnimationFrame(() => cloudTrigger.current?.focus());
        }}>{busy ? 'Cancel plan request' : 'Back to summary'}</button>
      </div>
    </section>}
    {draft && <>
      <p className="check-small">Cloud plan · Check conditions on site before acting.</p>
      <ActionList actions={draft.actions} label="Recommended actions" roomLabel={roomLabel} titles={titles} />
      <details className="check-details"><summary>About this plan</summary><p className="check-small">Actual source · {draft.source} · {draft.elapsedMs.toLocaleString()} ms</p></details>
    </>}
    <div className="check-plan-actions">
      {enabled && items.length > 0 && !preview && <button ref={cloudTrigger} className={draft ? 'check-secondary' : undefined}
        disabled={busy || (items.length > 6 && !selection.length)} onClick={planner.openPreview}>Review cloud input</button>}
      {draft && !nextAction && <button ref={sharingTrigger} className="check-secondary" disabled={busy || !!preview}
        onClick={planner.openSharingPreview}>Preview what would be shared</button>}
    </div>
    {nextAction && <div className="check-plan-share-result" ref={publicationFooter}>{publicationOutcome}{nextAction}</div>}
  </section>;
}
