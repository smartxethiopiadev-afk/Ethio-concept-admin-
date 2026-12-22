import crypto from 'crypto';
import jpeg from 'jpeg-js';
import {PNG} from 'pngjs';

export const DUPLICATE_DHASH_THRESHOLD = 8; // Hamming distance <= 8 / 64 bits (~87.5%+ similarity)

export function normalizeTxRef(ref: string | null | undefined): string {
  if (!ref) return '';
  return String(ref)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .trim();
}

export interface ReceiptHashes {
  sha256: string;
  dhash: string | null;
}

interface DecodedRgba {
  width: number;
  height: number;
  data: Uint8Array | Buffer;
}

function decodeImageToRgba(buffer: Buffer, contentType?: string | null): DecodedRgba | null {
  const mime = String(contentType || '').toLowerCase();
  const isPng =
    mime.includes('png') ||
    (buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47);
  const isJpeg =
    mime.includes('jpeg') ||
    mime.includes('jpg') ||
    (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff);

  try {
    if (isPng) {
      const png = PNG.sync.read(buffer);
      return {width: png.width, height: png.height, data: png.data};
    }
    if (isJpeg) {
      const decoded = jpeg.decode(buffer, {useTArray: true, maxMemoryUsageInMB: 64});
      if (decoded?.width && decoded?.height && decoded?.data) {
        return {width: decoded.width, height: decoded.height, data: decoded.data};
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Computes a 64-bit perceptual difference hash (dHash) by downsampling to 9x8
 * grayscale using area averaging and comparing adjacent horizontal pixels.
 * Resilient to resizing, JPEG re-compression, and minor Telegram compression.
 */
function computeDhashFromRgba(img: DecodedRgba): string | null {
  const {width, height, data} = img;
  if (width < 9 || height < 8) return null;

  const targetW = 9;
  const targetH = 8;
  const gray: number[] = new Array(targetW * targetH).fill(0);

  for (let ty = 0; ty < targetH; ty++) {
    const y0 = Math.floor((ty * height) / targetH);
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / targetH));
    for (let tx = 0; tx < targetW; tx++) {
      const x0 = Math.floor((tx * width) / targetW);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / targetW));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * width + x) * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          sum += 0.299 * r + 0.587 * g + 0.114 * b;
          count++;
        }
      }
      gray[ty * targetW + tx] = count > 0 ? sum / count : 0;
    }
  }

  let bits = '';
  for (let y = 0; y < targetH; y++) {
    for (let x = 0; x < targetW - 1; x++) {
      bits += gray[y * targetW + x] > gray[y * targetW + x + 1] ? '1' : '0';
    }
  }

  // Convert 64-bit string to 16-char lowercase hex
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export function computeReceiptHashes(
  buffer: Buffer,
  contentType?: string | null
): ReceiptHashes {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const rgba = decodeImageToRgba(buffer, contentType);
  const dhash = rgba ? computeDhashFromRgba(rgba) : null;
  return {sha256, dhash};
}

export function hammingDistanceHex(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b || a.length !== 16 || b.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    const na = parseInt(a[i], 16);
    const nb = parseInt(b[i], 16);
    if (Number.isNaN(na) || Number.isNaN(nb)) return 64;
    let x = na ^ nb;
    while (x) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

export function dHashSimilarityPct(distance: number): number {
  const clamped = Math.max(0, Math.min(64, distance));
  return Math.round(((64 - clamped) / 64) * 100);
}
