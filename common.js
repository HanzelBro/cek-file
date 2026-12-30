// Dipakai bersama oleh semua pembaca file.

/** Masalah pada file yang pesannya boleh ditampilkan ke pengguna. */
export class FileError extends Error {}

export async function view(blob, start, end) {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

/** Teks dengan satu karakter per byte, supaya posisi di teks sama dengan posisi di file. */
export const toText = (bytes) => new TextDecoder('latin1').decode(bytes);

/**
 * Membuka data terkompresi, paling banyak `max` byte.
 * Kalau lebih: dipotong bila `partial`, selain itu RangeError.
 */
export async function inflate(blob, { format = 'deflate-raw', max, partial = false }) {
  const reader = blob.stream().pipeThrough(new DecompressionStream(format)).getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < max || !partial) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max && !partial) throw new RangeError('terlalu besar');
      chunks.push(value);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  return bytes.length > max ? bytes.subarray(0, max) : bytes;
}

export function make(tag, text, className = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function formatSize(bytes) {
  const mb = bytes / 1024 / 1024;
  return mb >= 1 ? `${mb.toLocaleString('id', { maximumFractionDigits: 1 })} MB` : `${Math.ceil(bytes / 1024)} KB`;
}
