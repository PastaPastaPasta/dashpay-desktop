// Export a QR matrix (level L from dw-uri) as a PNG image with optional address caption (#1420),
// matching Dash Core's Save Image / Copy Image affordances.

import type { Backend } from "../api/backend";
import type { QrMatrix } from "../api/generated/types";
import { bytesToBase64, saveBase64 } from "../app/files";

const QUIET = 4;

/** Safe default filename for a saved payment QR PNG. */
export function qrImageFilename(address: string): string {
  const safe = address.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "payment";
  return `dash-qr-${safe}.png`;
}

/** Whether the runtime clipboard supports writing PNG images. */
export function canCopyQrImage(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem === "function"
  );
}

// ---------------------------------------------------------------- pure PNG fallback (1-bit/grayscale)

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32(out: Uint8Array, offset: number, value: number): void {
  out[offset] = (value >>> 24) & 0xff;
  out[offset + 1] = (value >>> 16) & 0xff;
  out[offset + 2] = (value >>> 8) & 0xff;
  out[offset + 3] = value & 0xff;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32(out, 0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  writeU32(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Zlib stream using uncompressed stored blocks (RFC 1950 / 1951): deterministic, zero deps. */
function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blocks = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let offset = 0;
  for (let i = 0; i < blocks; i++) {
    const len = Math.min(maxBlock, raw.length - offset);
    const last = i === blocks - 1 ? 1 : 0;
    out[pos++] = last;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(offset, offset + len), pos);
    pos += len;
    offset += len;
  }
  writeU32(out, pos, adler32(raw));
  return out;
}

/** Encodes `matrix` (with its 4-module quiet zone) as a crisp grayscale PNG without requiring Canvas. */
export function encodeQrPngFallback(matrix: QrMatrix, scale = 8): Uint8Array {
  const sideModules = matrix.size + 2 * QUIET;
  const width = sideModules * scale;
  const height = width;
  const stride = 1 + width;
  const raw = new Uint8Array(stride * height);
  raw.fill(0xff);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter type 0 (None)
    const my = Math.floor(y / scale) - QUIET;
    if (my < 0 || my >= matrix.size) continue;
    for (let x = 0; x < width; x++) {
      const mx = Math.floor(x / scale) - QUIET;
      if (mx >= 0 && mx < matrix.size && matrix.modules[my * matrix.size + mx]) {
        raw[y * stride + 1 + x] = 0x00;
      }
    }
  }

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = new Uint8Array(13);
  writeU32(ihdrData, 0, width);
  writeU32(ihdrData, 4, height);
  ihdrData[8] = 8; // 8-bit grayscale
  ihdrData[9] = 0; // grayscale
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const ihdr = pngChunk("IHDR", ihdrData);
  const idat = pngChunk("IDAT", zlibStore(raw));
  const iend = pngChunk("IEND", new Uint8Array(0));
  const out = new Uint8Array(sig.length + ihdr.length + idat.length + iend.length);
  let p = 0;
  for (const part of [sig, ihdr, idat, iend]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/** Renders `matrix` and an optional address caption onto a white PNG canvas; falls back to
 * `encodeQrPngFallback` when Canvas 2D is unavailable (e.g. headless unit tests). */
export async function renderQrPng(matrix: QrMatrix, caption?: string): Promise<Uint8Array> {
  const sideModules = matrix.size + 2 * QUIET;
  const scale = Math.max(4, Math.floor(320 / sideModules));
  if (typeof document !== "undefined") {
    const qrPx = sideModules * scale;
    const text = caption?.trim() ?? "";
    const fontSize = 13;
    const lineHeight = 18;
    const padX = 16;
    const maxCharsPerLine = Math.max(20, Math.floor((qrPx - padX * 2) / (fontSize * 0.62)));
    const lines: string[] = [];
    if (text) {
      for (let i = 0; i < text.length; i += maxCharsPerLine) lines.push(text.slice(i, i + maxCharsPerLine));
    }
    const captionHeight = lines.length > 0 ? lines.length * lineHeight + 16 : 0;
    const canvas = document.createElement("canvas");
    canvas.width = qrPx;
    canvas.height = qrPx + captionHeight;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "black";
      for (let y = 0; y < matrix.size; y++) {
        for (let x = 0; x < matrix.size; x++) {
          if (matrix.modules[y * matrix.size + x]) {
            ctx.fillRect((x + QUIET) * scale, (y + QUIET) * scale, scale, scale);
          }
        }
      }
      if (lines.length > 0) {
        ctx.font = `${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        lines.forEach((line, idx) => {
          ctx.fillText(line, canvas.width / 2, qrPx + 4 + idx * lineHeight);
        });
      }
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (blob) return new Uint8Array(await blob.arrayBuffer());
    }
  }
  return encodeQrPngFallback(matrix, scale);
}

/** Synchronously encodes `matrix` to a crisp PNG byte array (suitable for drag-out payloads). */
export function encodeQrPng(matrix: QrMatrix): Uint8Array {
  return encodeQrPngFallback(matrix, Math.max(4, Math.floor(320 / (matrix.size + 2 * QUIET))));
}

/** Synchronously encodes `matrix` as a `data:image/png;base64,...` URL for drag-out payloads. */
export function qrPngDataUrl(matrix: QrMatrix): string {
  return `data:image/png;base64,${bytesToBase64(encodeQrPng(matrix))}`;
}

/** Saves the QR PNG (with optional address caption) through the native Save Image dialog. */
export async function saveQrImage(
  backend: Pick<Backend, "saveFileAs">,
  matrix: QrMatrix,
  address: string,
  caption = address,
): Promise<string | null> {
  const bytes = await renderQrPng(matrix, caption);
  return saveBase64(backend, "qrImage", qrImageFilename(address), bytesToBase64(bytes));
}

/** Copies the QR PNG (with optional address caption) to the system clipboard. */
export async function copyQrImage(matrix: QrMatrix, caption?: string): Promise<void> {
  if (!canCopyQrImage()) throw new Error("Image clipboard is not available.");
  const bytes = await renderQrPng(matrix, caption);
  const copyBytes = new Uint8Array(bytes.byteLength);
  copyBytes.set(bytes);
  const blob = new Blob([copyBytes.buffer], { type: "image/png" });
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}
