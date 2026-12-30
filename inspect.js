// Mengenali jenis file dari isinya, lalu memilih pemeriksaan yang sesuai.

import { FileError, toText, view } from './common.js';
import { readApk } from './apk.js';
import { rootClass } from './cfb.js';
import { readExe } from './exe.js';
import { readOoxml, scanCfb } from './office.js';
import { readPdf } from './pdf.js';
import { isLocked, listZip, openEntry } from './zip.js';
import {
  assess, assessCommand, assessExe, assessInstaller, assessOffice, assessOther, assessPdf, assessZip,
  isProgramName, nestedArchive, plainName, withMismatch,
} from './rules.js';

const HEAD = 2048;
const MAX_CFB = 200 * 1024 * 1024;
const MAX_ITEMS = 1000; // isi ZIP yang diperiksa
const MAX_ITEM = 100 * 1024 * 1024;
const MAX_TOTAL = 150 * 1024 * 1024;
const MSI = 0x000c1084;

const LABELS = {
  apk: 'Aplikasi Android (APK)', exe: 'Program Windows (EXE)', installer: 'Installer Windows', pdf: 'PDF',
  office: 'Dokumen Office', rtf: 'Dokumen RTF', zip: 'Arsip ZIP', arsip: 'Arsip', gambar: 'Gambar', media: 'Audio atau video',
  skrip: 'Skrip', pintasan: 'Pintasan Windows', jar: 'Program Java', disk: 'File disk', html: 'Halaman web',
};

// Akhiran nama yang isinya bisa dipastikan, dan jenis isi yang wajar untuknya.
const EXPECTED = [
  [/\.pdf$/, ['pdf']],
  [/\.(?:docx?|docm|dotx?|dotm|xlsx?|xlsm|xlsb|xltx?|xltm|pptx?|pptm|ppsx?|ppsm|odt|ods|odp)$/, ['office', 'rtf']],
  [/\.rtf$/, ['rtf']],
  [/\.zip$/, ['zip', 'office', 'jar']],
  [/\.(?:rar|7z)$/, ['arsip']],
  [/\.(?:jpe?g|png|gif|webp|heic|avif)$/, ['gambar']],
  [/\.(?:mp4|mov|3gp|mkv|webm)$/, ['media']],
  [/\.apk$/, ['apk']],
  [/\.exe$/, ['exe']],
  [/\.msi$/, ['installer']],
];
const SCRIPT = /\.(?:com|pif|bat|cmd|vbs|vbe|js|jse|wsf|wsh|hta|ps1|url|reg|cpl|chm)$/;
const DISK = /\.(?:iso|img|vhdx?)$/;
const SHELL = /cmd\.exe|powershell|pwsh|mshta|wscript|cscript|rundll32|regsvr32|certutil/i;

/** Memeriksa satu file. Hasilnya `{ kind, label, verdict, findings, facts }`. */
export async function inspect(blob, name) {
  if (blob.size === 0) throw new FileError('File ini kosong. Mungkin unduhannya belum selesai.');
  return examine(blob, name, false);
}

async function examine(blob, name, nested) {
  const lower = plainName(name).toLowerCase().trim();
  const content = signature(new Uint8Array(await blob.slice(0, HEAD).arrayBuffer()));
  const done = (kind, result, facts = []) => {
    const label = LABELS[kind];
    const expected = EXPECTED.find(([pattern]) => pattern.test(lower))?.[1];
    // Program yang menyamar sudah punya tanda sendiri yang lebih jelas.
    const mismatch = expected && !expected.includes(kind) && result.findings[0]?.title !== 'Menyamar sebagai dokumen';
    return { kind, label: label ?? 'Tidak dikenali', facts, ...(mismatch ? withMismatch(result, label) : result) };
  };

  if (content === 'exe') return done('exe', assessExe(nested ? {} : await readExe(blob), name));

  // Android mencari daftar isi ZIP dari belakang, jadi APK tetap sah walau awalnya bukan ZIP.
  const zip = content === 'zip' || lower.endsWith('.apk') ? await listZip(blob) : null;
  if (zip) return examineZip(blob, name, zip, nested, done);
  if (content === 'zip') throw new FileError('Arsip ini rusak atau terpotong. Unduh ulang sebelum dibuka.');

  if (content === 'pdf') return done('pdf', assessPdf(await readPdf(blob)));
  if (content === 'cfb') return examineCfb(blob, name, done);
  if (content === 'pintasan') {
    const text = toText(await blob.slice(0, 1024 * 1024).arrayBuffer()).replaceAll('\0', '');
    return done('pintasan', assessCommand('pintasan', name, { runsShell: SHELL.test(text) }));
  }
  if (SCRIPT.test(lower)) return done('skrip', assessCommand('skrip', name));
  if (DISK.test(lower) || await isDisk(blob)) return done('disk', assessCommand('disk', name));
  if (content === 'html') return done('html', assessCommand('html', name));
  if (content === null && /\.(?:apk|exe|scr)$/.test(lower)) {
    throw new FileError('Isi file ini bukan aplikasi, atau unduhannya belum selesai. Jangan dibuka kalau pengirimnya tidak jelas.');
  }
  if (content === 'arsip' && nested) return done('arsip', nestedArchive());
  return done(content, assessOther(content));
}

/** Jenis file dari byte pertamanya, atau null kalau tidak dikenal. */
export function signature(head) {
  const text = toText(head);
  const starts = (...marks) => marks.some((mark) => text.startsWith(mark));
  if (starts('MZ')) return 'exe';
  if (starts('PK\x03\x04', 'PK\x05\x06')) return 'zip';
  if (starts('\xd0\xcf\x11\xe0')) return 'cfb';
  if (starts('L\0\0\0\x01\x14\x02\0')) return 'pintasan';
  if (starts('{\\rtf')) return 'rtf';
  if (text.slice(0, 1029).includes('%PDF-')) return 'pdf';
  if (starts('Rar!\x1a\x07', '7z\xbc\xaf') || (head[0] === 0x1f && head[1] === 0x8b)) return 'arsip';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'gambar';
  if (text.slice(1, 4) === 'PNG' || starts('GIF8') || (starts('RIFF') && text.slice(8, 12) === 'WEBP')) return 'gambar';
  if (text.slice(4, 8) === 'ftyp') return /^(?:hei|hev|mif1|msf1|avi)/.test(text.slice(8, 12)) ? 'gambar' : 'media';
  if (starts('RIFF', 'OggS', 'ID3', 'fLaC') || toHex(head, 4) === '1a45dfa3' || (head[0] === 0xff && head[1] >= 0xe0)) {
    return head[0] === 0xff && head[1] === 0xfe ? null : 'media'; // FF FE adalah awal teks UTF-16
  }
  if (/^\W{0,3}\s*(?:<!--[^]*?-->\s*)*<(?:!doctype html|html|head|body|script|iframe)\b/i.test(text)) return 'html';
  return null;
}

const toHex = (bytes, length) => Array.from(bytes.subarray(0, length), (b) => b.toString(16).padStart(2, '0')).join('');

async function isDisk(blob) {
  return toText(await blob.slice(32769, 32774).arrayBuffer()) === 'CD001';
}

async function examineCfb(blob, name, done) {
  if (await rootClass(blob) === MSI) return done('installer', assessInstaller(name));
  if (blob.size > MAX_CFB) return done('office', assessOffice({ unreadable: true }));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    return done('office', assessOffice(scanCfb(bytes)));
  } catch (error) {
    if (error instanceof RangeError) return done('office', assessOffice({ unreadable: true }));
    throw error;
  }
}

async function examineZip(blob, name, { entries, complete }, nested, done) {
  const names = new Set(entries.map((e) => e.name));
  if (names.has('AndroidManifest.xml')) {
    const apk = await readApk(blob);
    return done('apk', assess(apk, name), [
      ['ID aplikasi', apk.packageName || 'Tidak tercantum'],
      ['Versi', apk.versionName || 'Tidak tercantum'],
      ['Jumlah izin', String(apk.permissions.length)],
    ]);
  }
  if (names.has('AppxManifest.xml') || names.has('AppxMetadata/AppxBundleManifest.xml')) return done('installer', assessInstaller(name));
  if (names.has('[Content_Types].xml') || (names.has('mimetype') && names.has('content.xml'))) {
    return done('office', assessOffice(await readOoxml(blob, entries)));
  }
  if (names.has('META-INF/MANIFEST.MF') && entries.some((e) => e.name.endsWith('.class'))) return done('jar', assessCommand('jar', name));
  if (nested) return done('zip', nestedArchive());

  const files = entries.filter((e) => !e.name.endsWith('/'));
  const items = [];
  const lockedPrograms = [];
  let locked = false;
  let skipped = !complete || files.length === 0 || files.length > MAX_ITEMS;
  let budget = MAX_TOTAL;
  for (const entry of files.slice(0, MAX_ITEMS)) {
    const base = entry.name.split(/[\\/]/).at(-1);
    if (isLocked(entry)) {
      locked = true;
      if (isProgramName(base)) lockedPrograms.push(base);
      continue;
    }
    if (entry.size === 0) continue;
    try {
      let item = await openEntry(blob, entry, { max: HEAD, partial: true });
      // Hanya jenis yang diperiksa mendalam yang perlu dibuka utuh.
      if (['zip', 'pdf', 'cfb', 'pintasan'].includes(signature(new Uint8Array(await item.arrayBuffer())))) {
        const max = Math.min(MAX_ITEM, entry.method === 0 ? MAX_ITEM : budget);
        item = await openEntry(blob, entry, { max });
        if (entry.method !== 0) budget -= item.size;
      }
      items.push({ name: base, ...await examine(item, base, true) });
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof TypeError || error instanceof FileError)) throw error;
      skipped = true;
    }
  }
  return done('zip', assessZip({ items, locked, lockedPrograms, skipped }), [['Jumlah file di dalam', String(files.length)]]);
}
