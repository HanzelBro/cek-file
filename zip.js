// Membaca dan membuat arsip ZIP. APK, dokumen Office baru, dan JAR juga berformat ZIP.

import { FileError, inflate, view } from './common.js';

const MAX_DIRECTORY = 64 * 1024 * 1024;

/** Daftar isi ZIP, atau null kalau penutup arsipnya tidak ada (bukan ZIP atau terpotong). */
export async function listZip(blob) {
  const tail = await view(blob, Math.max(0, blob.size - 65557), blob.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return null;

  const dirStart = tail.getUint32(end + 16, true);
  const dir = await view(blob, dirStart, dirStart + Math.min(tail.getUint32(end + 12, true), MAX_DIRECTORY));
  const decoder = new TextDecoder();
  const entries = [];
  for (let p = 0; p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50;) {
    const nameLength = dir.getUint16(p + 28, true);
    const available = Math.min(nameLength, dir.byteLength - p - 46);
    entries.push({
      name: decoder.decode(new Uint8Array(dir.buffer, p + 46, available)),
      flags: dir.getUint16(p + 8, true),
      method: dir.getUint16(p + 10, true),
      time: dir.getUint32(p + 12, true),
      crc: dir.getUint32(p + 16, true),
      packed: dir.getUint32(p + 20, true),
      size: dir.getUint32(p + 24, true),
      offset: dir.getUint32(p + 42, true),
    });
    p += 46 + nameLength + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
  }
  // Jumlah yang tercatat berbeda berarti sebagian daftar tidak terbaca.
  return { entries, complete: (entries.length & 0xffff) === tail.getUint16(end + 10, true) };
}

export const isLocked = (entry) => (entry.flags & 1) !== 0;

/** Posisi data mentah satu isi arsip. RangeError kalau letaknya di luar file. */
export async function rawEntry(blob, entry) {
  const local = await view(blob, entry.offset, entry.offset + 30);
  const start = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
  return { start, packed: blob.slice(start, start + entry.packed) };
}

/** Isi satu file dalam arsip sebagai Blob. Isi yang tidak terkompresi tidak dimuat ke memori. */
export async function openEntry(blob, entry, options) {
  if (isLocked(entry)) throw new RangeError('terkunci');
  const { packed } = await rawEntry(blob, entry);
  if (entry.method === 0) {
    if (packed.size > options.max && !options.partial) throw new RangeError('terlalu besar');
    return packed.slice(0, options.max);
  }
  if (entry.method !== 8) throw new RangeError('kompresi tidak dikenal');
  return new Blob([await inflate(packed, options)]);
}

// ---------- Membuat ZIP ----------

const MAX_ZIP = 0xfffff000; // batas format ZIP biasa, sedikit di bawah 4 GB

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

/** Menyiapkan satu isi arsip. Kalau kompresi tidak membantu, isinya disimpan apa adanya. */
export async function packEntry(name, blob, time = dosTime(new Date())) {
  if (blob.size > MAX_ZIP) throw tooBig();
  let crc = 0xffffffff;
  const checksum = new TransformStream({
    transform(chunk, controller) {
      for (const byte of chunk) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
      controller.enqueue(chunk);
    },
  });
  const deflated = await new Response(blob.stream().pipeThrough(checksum).pipeThrough(new CompressionStream('deflate-raw'))).blob();
  const helps = deflated.size < blob.size;
  return { name, time, crc: ~crc >>> 0, size: blob.size, method: helps ? 8 : 0, data: helps ? deflated : blob };
}

/** Isi arsip lama disalin apa adanya, tanpa dibuka. */
export async function copyEntry(blob, entry) {
  const { packed } = await rawEntry(blob, entry);
  if (packed.size !== entry.packed) throw new RangeError('terpotong');
  return { name: entry.name, time: entry.time, crc: entry.crc, size: entry.size, method: entry.method, data: packed };
}

export function writeZip(parts, type = 'application/zip') {
  const body = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const part of parts) {
    const name = new TextEncoder().encode(part.name);
    // Bagian ini sama persis di depan isi file dan di daftar isi.
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(2, 0x0800, true); // nama file memakai UTF-8
    common.setUint16(4, part.method, true);
    common.setUint32(6, part.time, true);
    common.setUint32(10, part.crc, true);
    common.setUint32(14, part.data.size, true);
    common.setUint32(18, part.size, true);
    common.setUint16(22, name.length, true);
    const location = new DataView(new ArrayBuffer(14));
    location.setUint32(10, offset, true);
    body.push(Uint8Array.of(0x50, 0x4b, 3, 4), common, name, part.data);
    directory.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), common, location, name);
    offset += 30 + name.length + part.data.size;
    directorySize += 46 + name.length;
  }
  if (offset > MAX_ZIP || parts.length > 0xfffe) throw tooBig();
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, parts.length, true);
  end.setUint16(10, parts.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...body, ...directory, end], { type });
}

/** Arsip ZIP berisi satu file. */
export const createZip = async (file) => writeZip([await packEntry(file.name, file, dosTime(new Date(file.lastModified)))]);

const tooBig = () => new FileError('File di atas 4 GB belum bisa diproses di sini.');

function dosTime(date) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  const day = (year - 1980) << 9 | (date.getMonth() + 1) << 5 | date.getDate();
  return (day << 16 | date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1) >>> 0;
}
