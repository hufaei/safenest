export const boardEnabled = import.meta.env.DEV && import.meta.env.VITE_P3_EMULATOR === 'true'
  && ['127.0.0.1', 'localhost'].includes(location.hostname);

const uuidShape = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const boardIdShape = new RegExp(`^[A-Za-z0-9]{1,128}_${uuidShape}$`);
export const publicationNonceShape = new RegExp(`^${uuidShape}$`);

export function isBoardId(value: unknown): value is string {
  return typeof value === 'string' && boardIdShape.test(value);
}

export function boardUrl(id: string): string {
  return `/board.html?board=${encodeURIComponent(id)}`;
}
