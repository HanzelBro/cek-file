// Membaca AndroidManifest.xml dari file APK, sepenuhnya di perangkat pengguna.
// APK adalah arsip ZIP, dan manifest di dalamnya memakai format XML biner Android (AXML).
// Malware sering merusak format ini dengan sengaja agar gagal dibaca alat pemeriksa, padahal Android
// tetap bisa memasangnya. Karena itu pembaca ini toleran, dan kejanggalan dicatat di `tampered`.

import { FileError, inflate } from './common.js';
import { isLocked, listZip, rawEntry } from './zip.js';

const MAX_MANIFEST = 20 * 1024 * 1024;

export async function readApk(blob) {
  const { bytes, tampered: zipTampered } = await extractManifest(blob);
  const { elements, tampered: xmlTampered } = parseAxml(bytes);
  return { ...summarize(elements), tampered: zipTampered || xmlTampered };
}

async function extractManifest(blob) {
  const zip = await listZip(blob);
  if (!zip) throw new FileError('File ini bukan APK, atau unduhannya belum selesai. Jangan dibuka kalau pengirimnya tidak jelas.');
  const entry = zip.entries.find((e) => e.name === 'AndroidManifest.xml');
  if (!entry) throw new FileError('File ini bukan aplikasi Android. Tidak ada daftar izin di dalamnya.');

  const damaged = () => new FileError('File APK rusak atau terpotong.');
  const { start, packed } = await rawEntry(blob, entry).catch((error) => {
    throw error instanceof RangeError ? damaged() : error;
  });

  // Android mengabaikan tanda "terenkripsi" dan metode kompresi yang tidak dikenal; keduanya tidak wajar.
  const tampered = isLocked(entry) || (entry.method !== 0 && entry.method !== 8);
  if (entry.method !== 0) {
    try {
      return { bytes: await inflate(packed, { max: MAX_MANIFEST }), tampered };
    } catch (error) {
      if (error instanceof RangeError) {
        throw new FileError('Daftar izin di file ini terlalu besar untuk ukuran wajar. Jangan pasang file ini.');
      }
      if (entry.method === 8) throw damaged();
    }
  }
  const stored = blob.slice(start, start + Math.min(entry.size, MAX_MANIFEST));
  return { bytes: new Uint8Array(await stored.arrayBuffer()), tampered };
}

// ---------- XML biner Android ----------

// Nama atribut bisa dikosongkan oleh malware, jadi ID resource-nya yang dipercaya.
const ATTRIBUTE_IDS = {
  0x01010001: 'label', 0x01010003: 'name', 0x01010006: 'permission',
  0x0101020c: 'minSdkVersion', 0x0101021c: 'versionName', 0x01010270: 'targetSdkVersion',
};

export function parseAxml(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.byteLength < 8) throw new FileError('Daftar izin di file ini kosong atau rusak.');
  let tampered = data.getUint16(0, true) !== 0x0003;
  let strings = () => '';
  let ids = [];
  const elements = [];
  const path = [];

  for (let p = 8; p + 8 <= data.byteLength;) {
    const type = data.getUint16(p, true);
    const headerSize = data.getUint16(p + 2, true);
    const size = data.getUint32(p + 4, true);
    if (size < 8 || p + size > data.byteLength) { tampered = true; break; }

    try {
      if (type === 0x0001) {
        strings = stringPool(data, p, size);
      } else if (type === 0x0180) {
        ids = Array.from({ length: (size - headerSize) >> 2 }, (_, i) => data.getUint32(p + headerSize + i * 4, true));
      } else if (type === 0x0102) {
        const body = p + headerSize;
        const element = { name: strings(data.getUint32(body + 4, true)), parent: path.at(-1) ?? null, attributes: {} };
        const first = body + data.getUint16(body + 8, true);
        const stride = data.getUint16(body + 10, true) || 20;
        const count = data.getUint16(body + 12, true);
        for (let i = 0; i < count; i++) {
          const a = first + i * stride;
          const nameIndex = data.getUint32(a + 4, true);
          const key = ATTRIBUTE_IDS[ids[nameIndex]] ?? strings(nameIndex);
          const valueType = data.getUint8(a + 15);
          const value = data.getUint32(a + 16, true);
          element.attributes[key] = valueType === 0x03 ? strings(value) : valueType >= 0x10 && valueType <= 0x1f ? value : null;
        }
        elements.push(element);
        path.push(element);
      } else if (type === 0x0103) {
        path.pop();
      } else if (type !== 0x0100 && type !== 0x0101 && type !== 0x0104) {
        tampered = true;
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      tampered = true;
    }
    p += size;
  }
  return { elements, tampered };
}

function stringPool(data, start, size) {
  const count = data.getUint32(start + 8, true);
  const utf8 = (data.getUint32(start + 16, true) & 0x100) !== 0;
  const base = start + data.getUint32(start + 20, true);
  const offsets = start + data.getUint16(start + 2, true);
  const end = start + size;
  const decoder = new TextDecoder(utf8 ? 'utf-8' : 'utf-16le');
  const cache = new Map();

  return (index) => {
    if (index >= count) return '';
    if (cache.has(index)) return cache.get(index);
    let p = base + data.getUint32(offsets + index * 4, true);
    let length;
    if (utf8) {
      p += data.getUint8(p) & 0x80 ? 2 : 1; // panjang dalam karakter, tidak dipakai
      length = data.getUint8(p++);
      if (length & 0x80) length = ((length & 0x7f) << 8) | data.getUint8(p++);
    } else {
      length = data.getUint16(p, true);
      p += 2;
      if (length & 0x8000) { length = ((length & 0x7fff) << 16) | data.getUint16(p, true); p += 2; }
      length *= 2;
    }
    if (p + length > end) throw new RangeError('string di luar batas');
    const text = decoder.decode(new Uint8Array(data.buffer, data.byteOffset + p, length));
    cache.set(index, text);
    return text;
  };
}

// ---------- Ringkasan manifest ----------

function summarize(elements) {
  const manifest = elements.find((e) => e.name === 'manifest');
  if (!manifest) throw new FileError('Daftar izin di file ini tidak bisa dibaca. Anggap berbahaya dan jangan dipasang.');
  const sdk = elements.find((e) => e.name === 'uses-sdk')?.attributes ?? {};
  const number = (v) => (typeof v === 'number' ? v : null);
  const names = (test) => [...new Set(elements.filter(test).map((e) => e.attributes.name).filter(Boolean))];

  return {
    packageName: manifest.attributes.package || '',
    versionName: typeof manifest.attributes.versionName === 'string' ? manifest.attributes.versionName : '',
    // Tanpa targetSdkVersion, Android memakai minSdkVersion, lalu 1.
    targetSdk: number(sdk.targetSdkVersion) ?? number(sdk.minSdkVersion) ?? 1,
    permissions: names((e) => e.name.startsWith('uses-permission')),
    // Izin yang wajib dimiliki pemanggil komponen, misalnya BIND_ACCESSIBILITY_SERVICE pada layanan aksesibilitas.
    componentPermissions: [...new Set(elements
      .filter((e) => e.name === 'service' || e.name === 'receiver')
      .map((e) => e.attributes.permission).filter(Boolean))],
    // Bagian tambahan dari paket XAPK/APKS. Wajar kalau tidak punya ikon sendiri.
    isSplit: Boolean(manifest.attributes.split),
    hasLauncher: elements.some((e) => e.name === 'category' && /\.(LEANBACK_)?LAUNCHER$/.test(e.attributes.name ?? '')),
  };
}
