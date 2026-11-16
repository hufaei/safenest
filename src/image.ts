const maxFileBytes = 10 * 1024 * 1024;
const maxPixels = 16_000_000;
function boundedSize(width: number, height: number) {
  if (!width || !height || width > 8192 || height > 8192 || width * height > maxPixels) {
    throw new Error('Image dimensions exceed the P0 limits.');
  }
  return { width, height };
}
export function imageSize(bytes: Uint8Array, type: string): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === 'image/png' && bytes.length >= 24 &&
    [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every((value, i) => bytes[i] === value)) {
    return boundedSize(view.getUint32(16), view.getUint32(20));
  }
  if (type === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset < bytes.length) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 217 || marker === 218 || offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 8) {
        return boundedSize(view.getUint16(offset + 5), view.getUint16(offset + 3));
      }
      offset += length;
    }
  }
  throw new Error('A valid JPEG or PNG header is required.');
}

export async function preparePhoto(file: File) {
  if (!file.size || file.size > maxFileBytes) throw new Error('File exceeds the P0 limit.');
  imageSize(new Uint8Array(await file.arrayBuffer()), file.type);
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    boundedSize(bitmap.width, bitmap.height);
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable.');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    if (dataUrl.length > 2 * 1024 * 1024) throw new Error('Re-encoded image exceeds the P0 limit.');
    return { dataUrl, width: canvas.width, height: canvas.height, originalBytes: file.size };
  } finally { bitmap.close(); }
}
