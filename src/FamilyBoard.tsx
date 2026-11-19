import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { Timestamp } from 'firebase/firestore';
import { boardEnabled, boardUrl, connectBoard, isBoardId } from './board-client';
import { hostedServices } from './firebase-config';
import type { BoardInvite, BoardMember, BoardRecord, BoardTask, InviteProof, TaskStatus } from './board-repository';
import HouseMark from './HouseMark';
import SharedTaskDetails from './SharedTaskDetails';
import './family-board.css';

type Session = Awaited<ReturnType<typeof connectBoard>>;
type BoardRoute = { boardId: string; invitation?: InviteProof };
type Live<T> = { value?: T; current: boolean };
type Perform = (operation: () => Promise<void>, failure: string) => void;
type TaskAction = Parameters<Session['repo']['changeTask']>[2];
type TaskFocus = { taskId: string; expected: TaskStatus; updatedAt: Timestamp; trigger: HTMLButtonElement };

function readRoute(): BoardRoute | null {
  const url = new URL(location.href);
  const boardId = url.searchParams.get('board');
  if (!isBoardId(boardId) || url.searchParams.getAll('board').length !== 1) return null;
  if (!url.hash) return { boardId };
  const fragment = new URLSearchParams(url.hash.slice(1));
  const token = fragment.get('invite');
  const epoch = /^(\d{1,12})\.(\d{1,9})$/.exec(fragment.get('epoch') ?? '');
  if (fragment.size !== 2 || !token || !/^[A-Za-z0-9_-]{22}$/.test(token) || !epoch) return null;
  try {
    return { boardId, invitation: { token, boardCreatedAt: new Timestamp(Number(epoch[1]), Number(epoch[2])) } };
  } catch {
    return null;
  }
}

function inviteUrl(boardId: string, { token, boardCreatedAt }: InviteProof) {
  const url = new URL(boardUrl(boardId), location.origin);
  url.hash = new URLSearchParams({ invite: token, epoch: `${boardCreatedAt.seconds}.${boardCreatedAt.nanoseconds}` }).toString();
  return url.href;
}

function remember<T>(previous: Live<T>, value: T, current: boolean): Live<T> {
  return { value: current ? value : previous.value, current };
}

const stateLabels: Record<TaskStatus, string> = { OPEN: 'Open', CLAIMED: 'Claimed', DONE: 'Completed' };
const inviteLifetime = 24 * 60 * 60 * 1000;
const offlineStatus = 'Offline. Waiting to reconnect…';
const inviteHelp = 'Ask the person who shared this board for a new invitation.';

function observeNetwork(listener: () => void) {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

const isOnline = () => navigator.onLine;

function expiresAt(invite: BoardInvite) {
  return invite.createdAt.toMillis() + inviteLifetime;
}

function ActiveBoard({ boardId, board, current, online, session, busy, perform, removeBoard, onAccessLost }: {
  boardId: string;
  board: BoardRecord;
  current: boolean;
  online: boolean;
  session: Session;
  busy: boolean;
  perform: Perform;
  removeBoard: () => void;
  onAccessLost: () => void;
}) {
  const { repo, uid } = session;
  const owner = board.ownerUid === uid;
  const { seconds, nanoseconds } = board.createdAt;
  const [tasks, setTasks] = useState<Live<BoardTask[]>>({ current: false });
  const [members, setMembers] = useState<Live<BoardMember[]>>({ current: false });
  const [invites, setInvites] = useState<Live<BoardInvite[]>>({ current: false });
  const [membership, setMembership] = useState<Live<boolean>>({ value: owner, current: owner });
  const [latestInvite, setLatestInvite] = useState<InviteProof>();
  const [clipboardStatus, setClipboardStatus] = useState('');
  const [now, setNow] = useState(Date.now);
  const taskFocus = useRef<TaskFocus | null>(null);

  useEffect(() => {
    function cancelMovedFocus(event: Event) {
      if (taskFocus.current && event.target !== taskFocus.current.trigger && event.target !== document.body) {
        taskFocus.current = null;
      }
    }
    const cancelOnPointer = () => { taskFocus.current = null; };
    document.addEventListener('focusin', cancelMovedFocus);
    document.addEventListener('pointerdown', cancelOnPointer);
    return () => {
      document.removeEventListener('focusin', cancelMovedFocus);
      document.removeEventListener('pointerdown', cancelOnPointer);
    };
  }, []);

  useEffect(() => {
    const epoch = new Timestamp(seconds, nanoseconds);
    const stopTasks = repo.watchTasks(boardId, epoch, (rows, live) => setTasks(old => remember(old, rows, live)), onAccessLost);
    if (owner) {
      const stopMembers = repo.watchMembers(boardId, epoch, (rows, live) => setMembers(old => remember(old, rows, live)), onAccessLost);
      const stopInvites = repo.watchInvites(boardId, epoch, (rows, live) => {
        if (live) setNow(Date.now());
        setInvites(old => remember(old, rows, live));
      }, onAccessLost);
      return () => { stopTasks(); stopMembers(); stopInvites(); };
    }
    const stopMembership = repo.watchMembership(boardId, epoch, (active, live) => {
      if (live && !active) onAccessLost();
      setMembership(old => remember(old, active, live));
    }, onAccessLost);
    return () => { stopTasks(); stopMembership(); };
  }, [repo, boardId, seconds, nanoseconds, owner, onAccessLost]);

  useEffect(() => {
    const deadlines = invites.value?.filter(invite => !invite.usedBy && !invite.revokedAt).map(expiresAt) ?? [];
    const next = deadlines.filter(deadline => deadline > now).reduce((earliest, deadline) => Math.min(earliest, deadline), Infinity);
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [invites.value, now]);

  const ready = online && current && membership.current && tasks.current;
  const mayWrite = ready && !busy;
  const inviteUnavailable = invites.value?.some(invite => invite.token === latestInvite?.token &&
    (invite.usedBy || invite.revokedAt || now >= expiresAt(invite)));
  const sharedLink = latestInvite && !inviteUnavailable ? inviteUrl(boardId, latestInvite) : undefined;
  const visibleTasks = membership.value ? tasks.value : undefined;
  const completed = visibleTasks?.filter(task => task.status === 'DONE').length;
  const progress = completed === undefined ? 'Loading tasks…' : `${completed} of ${board.taskCount} tasks complete`;
  const syncState = !online ? 'offline' : mayWrite ? 'ready' : 'pending';

  useEffect(() => {
    const handoff = taskFocus.current;
    if (!mayWrite || !handoff) return;
    const task = tasks.value?.find(item => item.id === handoff.taskId);
    if (!task || (task.status !== handoff.expected && task.updatedAt.isEqual(handoff.updatedAt))) return;
    taskFocus.current = null;
    if (task.status !== handoff.expected || (task.status === 'CLAIMED' && task.assigneeUid !== uid)) return;
    if (document.activeElement !== document.body && document.activeElement !== handoff.trigger) return;
    const destination = task.status === 'CLAIMED' ? 'complete' : task.status === 'OPEN' ? 'claim' : 'title';
    document.getElementById(`board-task-${task.id}-${destination}`)?.focus();
  }, [mayWrite, tasks.value, uid]);

  function changeTask(task: BoardTask, action: TaskAction, event: MouseEvent<HTMLButtonElement>) {
    const trigger = event.currentTarget;
    const fromKeyboard = event.detail === 0;
    perform(async () => {
      const expected = action === 'claim' ? 'CLAIMED' : action === 'complete' ? 'DONE' : 'OPEN';
      taskFocus.current = fromKeyboard ? { taskId: task.id, expected, updatedAt: task.updatedAt, trigger } : null;
      try {
        await repo.changeTask(boardId, task.id, action, board.createdAt);
      } catch (error) {
        taskFocus.current = null;
        throw error;
      }
    }, 'The task could not be updated. Check its latest status and try again.');
  }

  async function copyInvite() {
    if (!sharedLink) return;
    try {
      await navigator.clipboard.writeText(sharedLink);
      setClipboardStatus('Invite link copied.');
    } catch {
      setClipboardStatus('Select the link to copy it manually.');
    }
  }

  return <>
    <div className="board-toolbar">
      <div className="board-progress">
        <p>{progress}</p>
        <progress aria-label="Family board progress" aria-valuetext={progress} max={board.taskCount} value={completed} />
        <p className="board-sync" role="status" data-state={syncState}>
          {syncState === 'offline' ? offlineStatus : syncState === 'pending' ? 'Waiting for server confirmation…' : 'Synced'}
        </p>
      </div>
      {owner && <button className="board-invite" disabled={!mayWrite} onClick={() => perform(async () => {
        const proof = await repo.issueInvite(boardId, board.createdAt);
        setLatestInvite(proof);
        setClipboardStatus('');
      }, 'The invitation could not be created. Try again.')}>Invite family</button>}
    </div>
    {owner && sharedLink && <div className="board-invite-link">
      <label htmlFor="family-invite-link">Invite link</label>
      <p id="family-invite-link-help">One person can use this link within 24 hours.</p>
      <div className="board-invite-copy">
        <input id="family-invite-link" readOnly value={sharedLink}
          aria-describedby="family-invite-link-help" onFocus={event => event.currentTarget.select()} />
        <button className="check-secondary" type="button" onClick={() => void copyInvite()}>Copy invite link</button>
      </div>
      {clipboardStatus && <p className="board-copy-status" aria-live="polite">{clipboardStatus}</p>}
    </div>}
    {visibleTasks && <ol className="board-task-list" aria-label="Shared tasks">
      {visibleTasks.map(task => {
        const assignedToMe = task.status === 'CLAIMED' && task.assigneeUid === uid;
        const left = owner && task.status === 'CLAIMED' && !assignedToMe && members.current &&
          !members.value?.some(member => member.uid === task.assigneeUid);
        const taskId = `board-task-${task.id}`;
        const assignee = task.assigneeUid && (task.assigneeUid === uid ? 'you'
          : task.assigneeUid === board.ownerUid ? 'the creator' : `member ${task.assigneeUid.slice(-6)}`);
        return <li className="board-task check-item" key={task.id}>
          <SharedTaskDetails task={task} compact headingId={`${taskId}-title`}
            assignee={assignee ? `${task.status === 'DONE' ? 'Completed by' : 'Assigned to'} ${assignee}` : undefined}
            badge={<span className="board-task-status" data-status={task.status}>
              {stateLabels[task.status]}
            </span>} />
          {(task.status === 'OPEN' || assignedToMe || left) && <div className="board-task-actions">
            {task.status === 'OPEN' && <button className="check-secondary" id={`${taskId}-claim`}
              disabled={!mayWrite} onClick={event => changeTask(task, 'claim', event)}>Claim</button>}
            {assignedToMe && <>
              <button id={`${taskId}-complete`} disabled={!mayWrite}
                onClick={event => changeTask(task, 'complete', event)}>Mark done</button>
              <button className="check-secondary" disabled={!mayWrite} onClick={event => changeTask(task, 'release', event)}>Release claim</button>
            </>}
            {left && <button className="check-secondary" disabled={!mayWrite} onClick={event => changeTask(task, 'release-former-member', event)}>
              Release former member’s claim
            </button>}
          </div>}
        </li>;
      })}
    </ol>}
    {owner && <section className="board-access check-panel" aria-label="Family access">
      <details>
        <summary>Access settings</summary>
        <p>Reopen this board in the same browser to manage access.</p>
        <ul aria-label="Members">{members.value?.map(member => {
          const label = member.uid.slice(-6);
          return <li className="mt-2" key={member.uid}>
            Member {label}{' '}
            <button className="check-text-button" aria-label={`Remove member ${label}`} disabled={!mayWrite || !members.current}
              onClick={() => {
                if (window.confirm(`Remove member ${label} from this board?`)) {
                  perform(() => repo.removeMember(boardId, member.uid, board.createdAt), 'Member access could not be removed. Try again.');
                }
              }}>Remove</button>
          </li>;
        })}</ul>
        <ul aria-label="Invitations">{invites.value?.map(invite => {
          const expired = now >= expiresAt(invite);
          const canRevoke = !invite.usedBy && !invite.revokedAt;
          return <li className="mt-2" key={invite.token}>
            {invite.usedBy ? 'Used' : invite.revokedAt ? 'Revoked' : expired ? 'Expired' : 'Issued'} · {invite.createdAt.toDate().toLocaleString()}{' '}
            {canRevoke && <button className="check-text-button" disabled={!mayWrite || !invites.current} onClick={() => {
              perform(async () => {
                await repo.revokeInvite(boardId, invite.token, board.createdAt);
                if (latestInvite?.token === invite.token) setLatestInvite(undefined);
              }, 'The invitation could not be revoked. Try again.');
            }}>Revoke invite</button>}
          </li>;
        })}</ul>
        <button className="check-secondary board-delete" disabled={!online || !current || busy} onClick={() => {
          if (window.confirm('Delete the Family Board and its shared tasks? Family access ends immediately.')) removeBoard();
        }}>Delete board</button>
      </details>
    </section>}
  </>;
}

function ConnectedBoard({ boardId, session, online }: { boardId: string; session: Session; online: boolean }) {
  const [board, setBoard] = useState<Live<BoardRecord | null>>({ current: false });
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleted, setDeleted] = useState(false);
  const pending = useRef(false);
  const onAccessLost = useCallback(() => setUnavailable(true), []);

  useEffect(() => session.repo.watchBoard(boardId,
    (record, live) => setBoard(old => remember(old, record, live)), onAccessLost), [session, boardId, onAccessLost]);

  const perform: Perform = (operation, failure) => {
    if (pending.current || !isOnline()) return;
    pending.current = true;
    setBusy(true);
    setError('');
    void operation().catch(() => setError(failure)).finally(() => {
      pending.current = false;
      setBusy(false);
    });
  };

  function removeBoard() {
    const epoch = board.value?.createdAt;
    if (!epoch) return;
    perform(async () => {
      await session.repo.deleteBoard(boardId, epoch);
      setDeleted(true);
    }, 'The board could not finish deleting. Try again.');
  }

  if (deleted) return <p role="status">Family Board deleted.</p>;
  if (unavailable || board.value === null) return <section className="check-panel board-welcome" role="alert">
    <h2>Family Board unavailable.</h2>
    <p>{inviteHelp} If you created the board, open it in the browser where you published it.</p>
  </section>;
  if (!board.value) return <p role="status">{online ? 'Loading Family Board…' : offlineStatus}</p>;
  return <>
    {error && <p className="check-error" role="alert">{error}</p>}
    {board.value.deletedAt
      ? <section className="check-panel">
        <h2>Finish deleting the board</h2>
        <p>Family access is closed. Continue to remove any remaining shared tasks and invitations.</p>
        {(!online || busy) && <p role="status">{online ? 'Waiting for server confirmation…' : offlineStatus}</p>}
        <button disabled={!online || busy || !board.current} onClick={removeBoard}>Continue deletion</button>
      </section>
      : <ActiveBoard key={`${board.value.createdAt.seconds}.${board.value.createdAt.nanoseconds}`}
        boardId={boardId} board={board.value} session={session} current={board.current} online={online} busy={busy}
        perform={perform} removeBoard={removeBoard} onAccessLost={onAccessLost} />}
  </>;
}

function OpenBoard({ route, online }: { route: BoardRoute; online: boolean }) {
  const { boardId, invitation } = route;
  const [attempt, setAttempt] = useState(invitation ? 0 : 1);
  const [session, setSession] = useState<Session>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (attempt === 0) return;
    let active = true;
    void connectBoard().then(async connection => {
      if (!active) return;
      if (invitation) {
        await connection.repo.redeem(boardId, invitation);
        if (!active) return;
        history.replaceState(null, '', boardUrl(boardId));
      }
      setSession(connection);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt, boardId, invitation]);

  if (session) return <ConnectedBoard boardId={boardId} session={session} online={online} />;
  if (attempt > 0 && !failed) return <p role="status">{!online ? offlineStatus
    : invitation ? 'Joining Family Board…' : 'Loading Family Board…'}</p>;
  return <section className="check-panel board-welcome">
    {invitation && <h2>You’re invited to help</h2>}
    {invitation && !failed && <p>Join this family safety checklist to see the tasks and choose one to work on.</p>}
    {failed && <p className="check-error" role="alert">{invitation
      ? `This invitation couldn’t be used. ${inviteHelp}`
      : 'The board could not be loaded. Try again.'}</p>}
    {!online && <p role="status">{offlineStatus}</p>}
    <button disabled={!online} onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>
      {invitation ? 'Join Family Board' : 'Try again'}
    </button>
  </section>;
}

export default function FamilyBoard() {
  const [navigation, setNavigation] = useState(() => ({ route: readRoute(), revision: 0 }));
  const online = useSyncExternalStore(observeNetwork, isOnline);

  useEffect(() => {
    function openLink() {
      const route = readRoute();
      setNavigation(previous => ({ route, revision: previous.revision + 1 }));
    }
    window.addEventListener('hashchange', openLink);
    return () => window.removeEventListener('hashchange', openLink);
  }, []);

  return <div className="check-app">
    <header className="check-header"><span className="check-brand"><HouseMark />SafeNest</span></header>
    <main className="check-main board-main">
      <h1 className="board-title">Family Board</h1>
      {!boardEnabled ? <p role="alert">Family Board is unavailable in this preview.</p>
        : navigation.route ? <OpenBoard key={navigation.revision} route={navigation.route} online={online} />
        : <section className="check-panel board-welcome" role="alert">
          <h2>This link couldn’t be opened.</h2>
          <p>{inviteHelp}</p>
        </section>}
      {hostedServices && <p className="check-small">This site is protected by reCAPTCHA.</p>}
    </main>
  </div>;
}
