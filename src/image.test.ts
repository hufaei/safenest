import { expect, it } from 'vitest';
import { imageSize } from './image';

function png(width: number, height: number) {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer); view.setUint32(16, width); view.setUint32(20, height);
  return bytes;
}
it('reads JPEG and PNG size before the browser decoder allocates an image', () => {
  expect(imageSize(png(1024, 768), 'image/png')).toEqual({ width: 1024, height: 768 });
  expect(imageSize(new Uint8Array([255, 216, 255, 224, 0, 4, 0, 0, 255, 192, 0, 11, 8, 3, 0, 4, 0, 1, 1, 17, 0]), 'image/jpeg'))
    .toEqual({ width: 1024, height: 768 });
});
it.each([
  [png(0, 5), 'image/png'], [png(8193, 1), 'image/png'], [png(5000, 5000), 'image/png'],
  [png(1024, 768), 'image/jpeg'], [new Uint8Array([255, 216, 255, 224, 255, 255]), 'image/jpeg'],
  [new Uint8Array(1), 'image/png'], [png(10, 10), 'image/svg+xml'],
])('rejects oversized, truncated or misleading image headers (%#)', (bytes, type) => {
  expect(() => imageSize(bytes as Uint8Array, type as string)).toThrow();
});
