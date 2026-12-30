// Membaca format lama Microsoft (Compound File), dipakai oleh .doc, .xls, .ppt, .msi, dan
// wadah makro di dokumen Office baru. Isinya mirip disket kecil: ada folder dan file di dalamnya.

import { view } from './common.js';

const FREE = 0xfffffffa; // nilai sektor di atas ini berarti "tidak ada lanjutan"

/** Penanda jenis di folder utama, tanpa memuat seluruh file. Installer bisa berukuran ratusan MB. */
export async function rootClass(blob) {
  const header = await view(blob, 0, 512);
  if (header.byteLength < 512) return null;
  const root = (header.getUint32(48, true) + 1) * 2 ** header.getUint16(30, true);
  const entry = await view(blob, root, root + 128);
  return entry.byteLength === 128 ? entry.getUint32(80, true) : null;
}

export function readCfb(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorSize = 1 << data.getUint16(30, true);
  if (sectorSize !== 512 && sectorSize !== 4096) throw new RangeError('ukuran sektor salah');
  const at = (sector) => (sector + 1) * sectorSize;
  const perSector = sectorSize / 4;

  // Letak tabel sektor: 109 yang pertama di header, sisanya berantai.
  const tables = [];
  for (let i = 0; i < 109; i++) tables.push(data.getUint32(76 + i * 4, true));
  let next = data.getUint32(68, true);
  for (let guard = 0; next < FREE && guard < bytes.length / sectorSize; guard++) {
    for (let i = 0; i < perSector - 1; i++) tables.push(data.getUint32(at(next) + i * 4, true));
    next = data.getUint32(at(next) + sectorSize - 4, true);
  }
  const fat = (sector) => data.getUint32(at(tables[Math.floor(sector / perSector)]) + (sector % perSector) * 4, true);

  const chain = (start, size, follow, position, unit, source) => {
    const parts = [];
    let total = 0;
    for (let s = start; s < FREE && total < size; s = follow(s)) {
      const from = position(s);
      const part = source.subarray(from, from + Math.min(unit, size - total));
      if (part.length === 0) throw new RangeError('sektor di luar file');
      parts.push(part);
      total += part.length;
      if (total > source.length) throw new RangeError('sektor berputar');
    }
    const out = new Uint8Array(total);
    let p = 0;
    for (const part of parts) { out.set(part, p); p += part.length; }
    return out;
  };
  const big = (start, size) => chain(start, size, fat, at, sectorSize, bytes);

  const directory = big(data.getUint32(48, true), bytes.length);
  const dir = new DataView(directory.buffer);
  const entries = [];
  for (let p = 0; p + 128 <= directory.length; p += 128) {
    const type = directory[p + 66];
    if (type !== 1 && type !== 2 && type !== 5) continue;
    const length = Math.max(0, Math.min(64, dir.getUint16(p + 64, true)) - 2);
    entries.push({
      name: new TextDecoder('utf-16le').decode(directory.subarray(p, p + length)),
      type, start: dir.getUint32(p + 116, true), size: dir.getUint32(p + 120, true),
    });
  }
  const root = entries.find((e) => e.type === 5);
  if (!root) throw new RangeError('tanpa folder utama');

  // File kecil disimpan bersama di dalam folder utama, dengan tabelnya sendiri.
  let mini = null;
  const small = (start, size) => {
    if (!mini) {
      const table = big(data.getUint32(60, true), bytes.length);
      mini = { table: new DataView(table.buffer), store: big(root.start, root.size) };
    }
    return chain(start, size, (s) => mini.table.getUint32(s * 4, true), (s) => s * 64, 64, mini.store);
  };
  const cutoff = data.getUint32(56, true);

  return {
    streams: entries.filter((e) => e.type === 2).map(({ name, start, size }) => ({
      name, read: () => (size === 0 ? new Uint8Array() : size < cutoff ? small(start, size) : big(start, size)),
    })),
  };
}
