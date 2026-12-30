// Membuat dokumen tiruan untuk tes. Makro di dalamnya hanya teks, tidak pernah dijalankan.
import { deflateSync } from 'node:zlib';
import { zip } from './buat-apk.js';

const SECTOR = 512;

/** Compound File berisi stream: { nama: Buffer }. Stream kecil masuk mini stream, seperti buatan Office. */
export function cfb(streams, { clsid = 0 } = {}) {
  const sectors = [];
  const fat = [];
  const add = (content) => {
    if (content.length === 0) return 0xfffffffe;
    const first = sectors.length;
    for (let p = 0; p < content.length; p += SECTOR) {
      const sector = Buffer.alloc(SECTOR);
      content.copy(sector, 0, p, p + SECTOR);
      sectors.push(sector);
      fat.push(p + SECTOR < content.length ? sectors.length : 0xfffffffe);
    }
    return first;
  };
  const words = (list, fill) => {
    const out = Buffer.alloc(Math.ceil(list.length * 4 / SECTOR) * SECTOR, fill);
    list.forEach((v, i) => out.writeUInt32LE(v >>> 0, i * 4));
    return out;
  };
  const mini = [];
  const miniFat = [];
  const placed = Object.entries(streams).map(([name, content]) => {
    if (content.length >= 4096) return { name, size: content.length, start: add(content) };
    const start = miniFat.length;
    for (let p = 0; p < content.length; p += 64) {
      const block = Buffer.alloc(64);
      content.copy(block, 0, p, p + 64);
      mini.push(block);
      miniFat.push(p + 64 < content.length ? miniFat.length + 1 : 0xfffffffe);
    }
    return { name, size: content.length, start };
  });
  const store = Buffer.concat(mini);
  const storeStart = add(store);
  const miniStart = add(words(miniFat, 0xff));
  const directory = Buffer.concat([{ name: 'Root Entry', type: 5, start: storeStart, size: store.length, clsid }, ...placed].map((e) => {
    const out = Buffer.alloc(128);
    out.write(e.name, 0, 'utf16le');
    out.writeUInt16LE(e.name.length * 2 + 2, 64);
    out[66] = e.type ?? 2;
    out.writeUInt32LE(e.clsid ?? 0, 80);
    out.writeUInt32LE(e.start >>> 0, 116);
    out.writeUInt32LE(e.size, 120);
    return out;
  }));
  const directoryStart = add(directory);
  const fatStart = sectors.length;
  let fatSectors = 1;
  while (fatSectors * 128 < fat.length + fatSectors) fatSectors++;
  for (let i = 0; i < fatSectors; i++) fat.push(0xfffffffd);

  const header = Buffer.alloc(SECTOR);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(header);
  header.writeUInt16LE(9, 30);
  header.writeUInt32LE(directoryStart, 48);
  header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(miniStart >>> 0, 60);
  header.writeUInt32LE(0xfffffffe, 68);
  header.fill(0xff, 76);
  for (let i = 0; i < fatSectors; i++) header.writeUInt32LE(fatStart + i, 76 + i * 4);
  return Buffer.concat([header, ...sectors, words(fat, 0xff)]);
}

/** Satu modul makro: kode sumber dalam kompresi VBA, tanpa pengulangan. */
export function macroModule(code, compiled = 816) {
  const source = Buffer.from(`Attribute VB_Name = "Modul"\r\n${code}`, 'latin1');
  const packed = [];
  for (let p = 0; p < source.length; p += 8) packed.push(0, ...source.subarray(p, p + 8));
  const chunk = Buffer.from(packed);
  const head = Buffer.alloc(3);
  head[0] = 1;
  head.writeUInt16LE(0xb000 | (chunk.length - 1), 1);
  return Buffer.concat([Buffer.alloc(compiled), head, chunk]);
}

export const vba = (code, compiled) => cfb({ _VBA_PROJECT: Buffer.alloc(100), Modul: macroModule(code, compiled) });

export const office = (parts = {}, options) => zip({ '[Content_Types].xml': Buffer.from('<Types/>'), 'word/document.xml': Buffer.from('<w/>'), ...parts }, options);

/** `objects` ditulis langsung; `packed` disimpan di object stream terkompresi. */
export function pdf({ objects = '<</Type/Catalog>>', packed = null, trailer = '' } = {}) {
  const parts = [Buffer.from(`%PDF-1.7\n1 0 obj ${objects} endobj\n`, 'latin1')];
  if (packed !== null) {
    const content = deflateSync(Buffer.from(packed, 'latin1'));
    parts.push(Buffer.from(`2 0 obj <</Type/ObjStm/N 1/First 4/Filter/FlateDecode/Length ${content.length}>>\nstream\r\n`), content, Buffer.from('\nendstream endobj\n'));
  }
  parts.push(Buffer.from(`trailer <<${trailer}>>\n%%EOF`));
  return Buffer.concat(parts);
}
