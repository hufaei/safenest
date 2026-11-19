import { createRoot } from 'react-dom/client';
import { validateSharedTasks } from './board-contract';
import { boardEnabled, connectBoard, isBoardId } from './board-client';
import { publicationNonceShape } from './board-links';
import { allocateBoardId, BoardDeletedError } from './board-repository';
import { hostedAppOrigin } from './firebase-config';
import FamilyBoard from './FamilyBoard';
import './style.css';
import './check.css';

async function acceptPublication(nonce: string, previousId: string | null) {
  const origin = location.origin;
  const host = window.parent;
  const send = (kind: string, boardId?: string) => host.postMessage({ kind, nonce, boardId }, origin);
  try {
    if (host.location.origin !== origin || host.location.pathname !== '/check.html') return;
    const { uid, repo } = await connectBoard();
    if (previousId !== null && (!isBoardId(previousId) || !previousId.startsWith(`${uid}_`))) {
      throw new Error('Publication owner has changed.');
    }
    const boardId = previousId ?? allocateBoardId(uid);
    async function receive(event: MessageEvent) {
      if (event.origin !== origin || event.source !== host || !event.data ||
        event.data.nonce !== nonce || event.data.boardId !== boardId || event.data.kind !== 'safenest:board-publish') return;
      window.removeEventListener('message', receive);
      try {
        await repo.publish(boardId, validateSharedTasks(event.data.tasks));
        send('safenest:board-published', boardId);
      } catch (error) {
        if (error instanceof BoardDeletedError) send('safenest:board-deleted', boardId);
        else send('safenest:board-error');
      }
    }
    window.addEventListener('message', receive);
    send('safenest:board-ready', boardId);
  } catch {
    send('safenest:board-error');
  }
}

if (window.parent === window) {
  if (hostedAppOrigin && location.origin !== hostedAppOrigin) {
    location.replace(new URL(`/board.html${location.search}${location.hash}`, hostedAppOrigin).href);
  } else {
    createRoot(document.getElementById('root')!).render(<FamilyBoard />);
  }
} else if (boardEnabled) {
  const hash = new URLSearchParams(location.hash.slice(1));
  const nonce = hash.get('publish');
  if (nonce && publicationNonceShape.test(nonce)) void acceptPublication(nonce, hash.get('board'));
}
