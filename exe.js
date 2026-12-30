// Membaca susunan program Windows (format PE), sepenuhnya di perangkat pengguna.
// EXE tidak punya daftar izin, jadi yang bisa dilihat hanya sedikit: ada tidaknya tanda tangan
// digital, dan apakah program meminta hak administrator. Isi programnya tidak dinilai.

import { FileError, view } from './common.js';

const MANIFEST_TYPE = 24; // RT_MANIFEST
const MAX_MANIFEST = 1024 * 1024;

export async function readExe(blob) {
  try {
    return await read(blob);
  } catch (error) {
    if (error instanceof RangeError) throw new FileError('File EXE ini rusak atau terpotong. Jangan dijalankan.');
    throw error;
  }
}

async function read(blob) {
  const pe = (await view(blob, 0, 64)).getUint32(60, true);
  const header = await view(blob, pe, pe + 24);
  if (header.getUint32(0, true) !== 0x00004550) throw new RangeError('bukan PE');
  const sectionCount = header.getUint16(6, true);
  const optionalSize = header.getUint16(20, true);

  const optional = await view(blob, pe + 24, pe + 24 + optionalSize);
  const magic = optional.getUint16(0, true);
  if (magic !== 0x10b && magic !== 0x20b) throw new RangeError('header tidak dikenal');
  const directories = magic === 0x20b ? 112 : 96;
  const directory = (index) => {
    const p = directories + index * 8;
    if (index >= optional.getUint32(directories - 4, true) || p + 8 > optional.byteLength) return { at: 0, size: 0 };
    return { at: optional.getUint32(p, true), size: optional.getUint32(p + 4, true) };
  };

  const table = await view(blob, pe + 24 + optionalSize, pe + 24 + optionalSize + sectionCount * 40);
  const sections = Array.from({ length: sectionCount }, (_, i) => ({
    address: table.getUint32(i * 40 + 12, true),
    size: table.getUint32(i * 40 + 16, true),
    offset: table.getUint32(i * 40 + 20, true),
  }));

  // Untuk tanda tangan, isinya adalah posisi di file, bukan alamat memori.
  const certificate = directory(4);
  return {
    signed: certificate.at > 0 && certificate.size > 8 && certificate.at + certificate.size <= blob.size,
    wantsAdmin: /<(?:\w+:)?requestedExecutionLevel\b[^>]*\blevel\s*=\s*["'](?:requireAdministrator|highestAvailable)["']/i
      .test(await readManifest(blob, sections, directory(2).at)),
  };
}

/** Manifest hanya petunjuk tambahan. Kalau tidak ada atau rusak, hasilnya teks kosong. */
async function readManifest(blob, sections, address) {
  const toOffset = (rva) => {
    const section = sections.find((s) => rva >= s.address && rva < s.address + s.size);
    if (!section) throw new RangeError('alamat di luar file');
    return rva - section.address + section.offset;
  };
  try {
    if (!address) return '';
    const root = toOffset(address);
    // Tiga tingkat folder: jenis, nama, bahasa. Bit tertinggi menandai subfolder.
    const open = async (offset, id) => {
      const head = await view(blob, root + offset, root + offset + 16);
      const count = head.getUint16(12, true) + head.getUint16(14, true);
      const entries = await view(blob, root + offset + 16, root + offset + 16 + count * 8);
      for (let i = 0; i < count; i++) {
        if (id === undefined || entries.getUint32(i * 8, true) === id) return entries.getUint32(i * 8 + 4, true) & 0x7fffffff;
      }
      return null;
    };
    const type = await open(0, MANIFEST_TYPE);
    if (type === null) return '';
    const leafStart = root + await open(await open(type));
    const leaf = await view(blob, leafStart, leafStart + 8);
    const start = toOffset(leaf.getUint32(0, true));
    const bytes = await blob.slice(start, start + Math.min(leaf.getUint32(4, true), MAX_MANIFEST)).arrayBuffer();
    const utf16 = new Uint8Array(bytes)[0] === 0xff;
    return new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes);
  } catch (error) {
    if (error instanceof RangeError) return '';
    throw error;
  }
}
