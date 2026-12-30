// Mencari makro dan isi berisiko lain di dokumen Office, format baru maupun lama.
// Isi dokumennya sendiri tidak dibaca.

import { toText } from './common.js';
import { readCfb } from './cfb.js';
import { isLocked, openEntry } from './zip.js';

const EMPTY_MODULE = 2000; // modul kosong buatan Office sekitar 800 byte
const MAX_PART = 50 * 1024 * 1024;
const PROGRAM = /\.(?:exe|scr|com|pif|bat|cmd|vbs|vbe|js|jse|wsf|hta|ps1|lnk|msi|jar)\0/i;

// Nama makro yang dijalankan Office saat dokumen dibuka atau ditutup.
const AUTO_RUN = /\bSub\s+(?:Auto_?(?:Open|Close|Exec|Exit|New)|Document_?(?:Open|Close|New)|Workbook_(?:Open|Activate|BeforeClose|WindowActivate)|\w+_(?:Painted|Layout))\b/i;

// Dokumen sering punya wadah makro yang kosong: hanya baris Attribute dan Option.
const HAS_CODE = /^(?!\s*(?:Attribute|Option)\b)[ \t]*[^\s'].*$/im;

const empty = () => ({ macro: false, autoRun: false, unreadable: false, remoteTemplate: false, attachment: false, program: false, locked: false });

/** Dokumen Office baru (.docx, .xlsm, ...) dan OpenDocument. `entries` adalah daftar isi ZIP. */
export async function readOoxml(blob, entries) {
  const found = empty();
  for (const entry of entries) {
    const { name } = entry;
    if (isLocked(entry)) { found.locked = true; continue; }
    const read = async () => new Uint8Array(await (await openEntry(blob, entry, { max: MAX_PART })).arrayBuffer());
    const text = async () => new TextDecoder().decode(await read());
    try {
      if (/(?:^|\/)vbaProject\.bin$/i.test(name)) {
        merge(found, scanCfb(await read()));
      } else if (/^xl\/macrosheets\/./i.test(name) || /^(?:Basic|Scripts)\/.+\/./.test(name)) {
        found.macro = true;
      } else if (/^xl\/workbook\.xml$/i.test(name)) {
        if (/_xlnm\.Auto_(?:Open|Close)/i.test(await text())) found.autoRun = true;
      } else if (/settings\.xml\.rels$/i.test(name)) {
        for (const [tag] of (await text()).matchAll(/<Relationship\b[^>]*>/gi)) {
          if (/attachedTemplate/i.test(tag) && /Target\s*=\s*["']\s*(?:https?:|\\\\|file:\/\/[^/])/i.test(tag)) found.remoteTemplate = true;
        }
      } else if (/\/embeddings\/[^/]+\.bin$/i.test(name)) {
        merge(found, scanCfb(await read()));
      } else if (name === 'META-INF/manifest.xml') {
        if (/encryption-data/.test(await text())) found.locked = true;
      }
    } catch (error) {
      if (!isDamage(error)) throw error;
      found.unreadable = true;
      if (/vbaProject/i.test(name)) found.macro = true;
    }
  }
  if (!found.macro) found.autoRun = false;
  return found;
}

/** Dokumen Office lama (.doc, .xls, .ppt), atau dokumen baru yang dikunci kata sandi. */
export function scanCfb(bytes) {
  const found = empty();
  const { streams } = readCfb(bytes);
  let modules = 0;
  for (const { name, read } of streams) {
    if (name === 'EncryptedPackage') { found.locked = true; continue; }
    try {
      if (name === 'Workbook' || name === 'Book') {
        merge(found, scanWorkbook(read()));
      } else if (name === '\x01Ole10Native') {
        found.attachment = true;
        if (PROGRAM.test(toText(read().subarray(0, 4096)))) found.program = true;
      } else if (!/^(?:WordDocument|\dTable|Data|Pictures|PowerPoint Document|\x05.*)$/.test(name)) {
        const module = macroSource(read());
        if (module) {
          const { code, compiledSize } = module;
          modules++;
          if (HAS_CODE.test(code)) found.macro = true;
          // Kode sumbernya kosong, tetapi hasil olahannya besar: sumbernya sengaja dihapus.
          else if (compiledSize > EMPTY_MODULE) found.macro = found.unreadable = true;
          if (AUTO_RUN.test(code)) found.autoRun = true;
        }
      }
    } catch (error) {
      if (!isDamage(error)) throw error;
      found.unreadable = true;
    }
  }
  // Ada proyek makro, tetapi kode sumbernya hilang: bisa jadi sengaja dihapus.
  if (modules === 0 && streams.some((s) => s.name === '_VBA_PROJECT')) found.macro = found.unreadable = true;
  return found;
}

const isDamage = (error) => error instanceof RangeError || error instanceof TypeError;

function merge(target, source) {
  for (const key of Object.keys(source)) target[key] ||= source[key];
}

/** Makro Excel gaya lama (XLM) tersimpan sebagai lembar khusus, bukan sebagai kode VBA. */
function scanWorkbook(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = empty();
  let autoName = false;
  for (let p = 0; p + 4 <= bytes.length;) {
    const type = data.getUint16(p, true);
    const size = data.getUint16(p + 2, true);
    const body = p + 4;
    if (type === 0 && size === 0) break;
    if (type === 0x2f) found.locked = true;
    if (type === 0x85 && size > 5 && bytes[body + 5] === 1) found.macro = true;
    // Nama bawaan nomor 1 adalah Auto_Open, nomor 2 Auto_Close.
    if (type === 0x18 && size > 15 && bytes[body] & 0x20 && [1, 2].includes(bytes[body + 15])) autoName = true;
    p = body + size;
  }
  found.autoRun = found.macro && autoName;
  return found;
}

/** Kode sumber makro disimpan terkompresi, selalu diawali baris "Attribute". */
function macroSource(bytes) {
  const mark = toText(bytes).indexOf('\0Attribut');
  if (mark < 3 || bytes[mark - 3] !== 1) return null;
  return { code: toText(decompressVba(bytes.subarray(mark - 3))), compiledSize: mark - 3 };
}

export function decompressVba(input) {
  const out = [];
  let p = 1;
  while (p + 2 <= input.length) {
    const header = input[p] | (input[p + 1] << 8);
    if ((header >> 12 & 7) !== 3) break;
    const end = Math.min(input.length, p + (header & 0xfff) + 3);
    p += 2;
    if (!(header & 0x8000)) { while (p < end) out.push(input[p++]); continue; }
    const start = out.length;
    while (p < end) {
      const flags = input[p++];
      for (let bit = 0; bit < 8 && p < end; bit++) {
        if (!(flags >> bit & 1)) { out.push(input[p++]); continue; }
        if (p + 2 > end) return Uint8Array.from(out);
        const token = input[p] | (input[p + 1] << 8);
        p += 2;
        let bits = 4;
        while (1 << bits < out.length - start) bits++;
        const length = (token & (0xffff >> bits)) + 3;
        const offset = (token >> (16 - bits)) + 1;
        if (offset > out.length) throw new RangeError('makro rusak');
        for (let i = 0; i < length; i++) out.push(out[out.length - offset]);
      }
    }
  }
  return Uint8Array.from(out);
}
