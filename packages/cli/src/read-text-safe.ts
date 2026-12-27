/**
 * BOM-safe text decoder and file reader.
 * Handles UTF-8 (with or without BOM), UTF-16 LE BOM (PowerShell 5.1 `>` redirects),
 * and UTF-16 BE BOM without failing JSON or line-oriented parsers.
 */
import { open as fsOpen } from 'node:fs/promises';

export const DEFAULT_MAX_READ_BYTES = 16 * 1024 * 1024;
export const MAX_ROBOTS_FILE_BYTES = 1 * 1024 * 1024;
export const MAX_ADS_FILE_BYTES = 256 * 1024;

export function stripLeadingBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

export function decodeTextBuffer(input: Uint8Array | Buffer): string {
  const buf = Buffer.isBuffer(input)
    ? input
    : Buffer.from(input.buffer, input.byteOffset, input.byteLength);

  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = buf.subarray(2);
    const evenLen = body.length - (body.length % 2);
    const swapped = Buffer.allocUnsafe(evenLen);
    for (let i = 0; i < evenLen; i += 2) {
      swapped[i] = body[i + 1] ?? 0;
      swapped[i + 1] = body[i] ?? 0;
    }
    return swapped.toString('utf16le');
  }
  return buf.toString('utf8');
}

export async function readTextSafe(
  filePath: string,
  maxBytes: number = DEFAULT_MAX_READ_BYTES,
): Promise<string> {
  const handle = await fsOpen(filePath, 'r');
  try {
    const info = await handle.stat();
    if (info.size > maxBytes) {
      throw new Error(
        `File '${filePath}' exceeds maximum allowed size (${info.size} bytes > ${maxBytes} bytes).`,
      );
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = Math.min(64 * 1024, Math.max(1, maxBytes + 1));
    const buf = Buffer.allocUnsafe(chunkSize);
    while (true) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead === 0) {
        break;
      }
      total += bytesRead;
      if (total > maxBytes) {
        throw new Error(`File '${filePath}' exceeds maximum allowed size (> ${maxBytes} bytes).`);
      }
      chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
    }
    return decodeTextBuffer(Buffer.concat(chunks, total));
  } finally {
    await handle.close();
  }
}
