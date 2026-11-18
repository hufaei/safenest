import { useEffect, useRef, useState } from 'react';
import type { ShareTask } from './board-contract';
import { isBoardId } from './board-links';

const recentBoardKey = 'safenest:recent-family-board';
const confirmedDeletion = Symbol('confirmed board deletion');

export function recentBoardId() {
  try {
    const id = sessionStorage.getItem(recentBoardKey);
    return isBoardId(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

function publishThroughFrame(
  tasks: readonly ShareTask[], previousId: string | undefined, canSend: () => boolean,
  onSend: (id: string) => void, signal: AbortSignal,
) {
  return new Promise<string>((resolve, reject) => {
    const nonce = crypto.randomUUID();
    const hash = new URLSearchParams({ publish: nonce, ...(previousId && { board: previousId }) });
    const origin = location.origin;
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.referrerPolicy = 'no-referrer';
    frame.src = `/board.html#${hash}`;
    let sentId: string | undefined;
    const timer = window.setTimeout(fail, 20_000);

    function cleanup() {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      signal.removeEventListener('abort', fail);
      frame.remove();
    }

    function fail() {
      cleanup();
      reject(new Error('Publication could not be confirmed.'));
    }

    function receive(event: MessageEvent) {
      const target = frame.contentWindow;
      const message = event.data;
      if (!target || event.source !== target || event.origin !== origin || !message || message.nonce !== nonce) return;
      if (message.kind === 'safenest:board-error') return fail();
      if (message.kind === 'safenest:board-ready' && !sentId) {
        const boardId: unknown = message.boardId;
        if (!isBoardId(boardId) || (previousId && previousId !== boardId) || !canSend()) return fail();
        sentId = boardId;
        onSend(boardId);
        try { target.postMessage({ kind: 'safenest:board-publish', nonce, boardId, tasks }, origin); }
        catch { fail(); }
      } else if (sentId && message.boardId === sentId) {
        if (message.kind === 'safenest:board-published') {
          cleanup();
          resolve(sentId);
        } else if (message.kind === 'safenest:board-deleted') {
          cleanup();
          reject(confirmedDeletion);
        }
      }
    }

    if (signal.aborted) return fail();
    signal.addEventListener('abort', fail, { once: true });
    window.addEventListener('message', receive);
    document.body.append(frame);
  });
}

type PublicationState =
  | { status: 'idle' | 'unavailable' | 'deleted' }
  | { status: 'sending'; tasks: readonly ShareTask[] }
  | { status: 'retry'; tasks: readonly ShareTask[]; boardId: string }
  | { status: 'published'; boardId: string; tasks: readonly ShareTask[] };

export function useBoardPublication() {
  const [state, setState] = useState<PublicationState>({ status: 'idle' });
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function publish(tasks: readonly ShareTask[], canSend: () => boolean) {
    if (pending.current || state.status === 'published' || state.status === 'deleted' || !canSend()) return;
    if (state.status === 'retry') tasks = state.tasks;
    let attemptedId = state.status === 'retry' ? state.boardId : undefined;
    const request = new AbortController();
    pending.current = request;
    setState({ status: 'sending', tasks });
    try {
      const boardId = await publishThroughFrame(tasks, attemptedId, canSend, id => {
        attemptedId = id;
        try { sessionStorage.setItem(recentBoardKey, id); } catch { /* The in-tab retry still has the ID. */ }
      }, request.signal);
      if (!request.signal.aborted) setState({ status: 'published', boardId, tasks });
    } catch (error) {
      if (request.signal.aborted) return;
      if (error === confirmedDeletion) {
        try {
          if (sessionStorage.getItem(recentBoardKey) === attemptedId) sessionStorage.removeItem(recentBoardKey);
        } catch { /* A blocked storage API does not change the server result. */ }
        setState({ status: 'deleted' });
      } else {
        setState(attemptedId ? { status: 'retry', boardId: attemptedId, tasks } : { status: 'unavailable' });
      }
    } finally {
      pending.current = null;
    }
  }

  return { state, publish };
}
