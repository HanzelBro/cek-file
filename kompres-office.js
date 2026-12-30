// Mengecilkan gambar di dalam dokumen Office dan OpenDocument. Bagian lain disalin apa adanya.

import { FileError } from './common.js';
import { fitDocument, shrinkImage } from './foto.js';
import { EXIF, readJpeg, withOrientation, withoutSegments } from './jpeg.js';
import { copyEntry, isLocked, openEntry, packEntry, writeZip } from './zip.js';

const MAX_IMAGE = 100 * 1024 * 1024;
const MAX_XML = 20 * 1024 * 1024;
const TYPES = '[Content_Types].xml';

export const isOffice = ({ entries }) => {
  const names = new Set(entries.map((entry) => entry.name));
  return !names.has('AndroidManifest.xml') && !names.has('AppxManifest.xml')
    && (names.has(TYPES) || (names.has('mimetype') && names.has('content.xml')));
};

export async function compressOffice(file, zip, choice, onProgress) {
  return fitDocument(await openOffice(file, zip, encodeImage, onProgress), choice);
}

/** `encode({ bytes, png }, pilihan)` menghasilkan Blob JPG atau null. */
export async function openOffice(file, { entries, complete }, encode, onProgress = () => {}) {
  if (!complete || entries.some((entry) => entry.name.includes('\ufffd'))) throw damaged();
  if (entries.some((entry) => isLocked(entry))) throw new FileError('Dokumen ini dikunci. Buka kuncinya dulu, lalu coba lagi.');
  if (entries.some((entry) => /^_xmlsignatures\/|^META-INF\/documentsignatures/.test(entry.name))) {
    throw new FileError('Dokumen ini punya tanda tangan digital. Mengecilkannya akan merusak keabsahannya, jadi filenya dibiarkan.');
  }

  const read = async (entry, max) => new Uint8Array(await (await openEntry(file, entry, { max })).arrayBuffer());
  const text = async (entry) => new TextDecoder().decode(await read(entry, MAX_XML));
  try {
    const typesEntry = entries.find((entry) => entry.name === TYPES);
    const types = typesEntry ? await text(typesEntry) : '';
    const relations = new Map();
    if (typesEntry) for (const entry of entries) if (entry.name.endsWith('.rels')) relations.set(entry, await text(entry));

    // PNG hanya bisa menjadi JPG kalau semua rujukan ke namanya bisa ikut diganti.
    const canRename = (path) => {
      const base = path.split('/').at(-1);
      return /^(?:word|ppt|xl)\/media\/[\w-]+\.png$/i.test(path) && /<Types\b[^>]*>/.test(types) && !types.includes(base)
        && [...relations.values()].some((relation) => reference(base).test(relation))
        && !entries.some((entry) => entry.name === renamed(path));
    };
    const images = entries.filter((entry) => entry.size <= MAX_IMAGE
      && (/(?:media|Pictures)\/[^/]+\.jpe?g$/i.test(entry.name) || canRename(entry.name)));

    return async (options) => {
      const replaced = new Map();
      const names = [];
      for (const [i, entry] of images.entries()) {
        onProgress(i + 1, images.length);
        const png = /\.png$/i.test(entry.name);
        const blob = await encode({ bytes: await read(entry, MAX_IMAGE), png }, options);
        if (!blob || blob.size > entry.packed * 0.95) continue;
        replaced.set(entry, await packEntry(png ? renamed(entry.name) : entry.name, blob, entry.time));
        if (png) names.push(entry.name.split('/').at(-1));
      }
      if (names.length) {
        for (const [entry, original] of relations) {
          const changed = names.reduce((result, base) => result.replace(reference(base), (_, before, after) => before + renamed(base) + after), original);
          if (changed !== original) replaced.set(entry, await packEntry(entry.name, new Blob([changed]), entry.time));
        }
        if (!/Extension\s*=\s*["']jpeg["']/i.test(types)) {
          const changed = types.replace(/<Types\b[^>]*>/, (tag) => `${tag}<Default Extension="jpeg" ContentType="image/jpeg"/>`);
          replaced.set(typesEntry, await packEntry(TYPES, new Blob([changed]), typesEntry.time));
        }
      }
      const parts = [];
      for (const entry of entries) parts.push(replaced.get(entry) ?? await copyEntry(file, entry));
      return { blob: writeZip(parts, file.type), images: images.length };
    };
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) throw damaged();
    throw error;
  }
}

const damaged = () => new FileError('Dokumen ini rusak atau susunannya tidak biasa, jadi tidak bisa dikecilkan.');
const renamed = (path) => path.replace(/\.png$/i, '-png.jpeg');
const reference = (base) => new RegExp(`(["'/])${base.replaceAll('.', '\\.')}(["'])`, 'g');

async function encodeImage({ bytes, png }, options) {
  if (png) {
    const result = await shrinkImage(new Blob([bytes], { type: 'image/png' }), options);
    return result && new Blob([result.bytes]);
  }
  const info = readJpeg(bytes);
  if (!info || info.components === 4) return null;
  const result = await shrinkImage(withoutSegments(bytes, [EXIF]), options);
  // Arah fotonya dipertahankan, supaya tampilannya di dokumen tidak berputar.
  return result && withOrientation(result.bytes, info.orientation);
}
