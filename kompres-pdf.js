// Mengecilkan gambar di dalam PDF. Teks, tautan, dan susunan halamannya tidak disentuh.

import { FileError, inflate, toText } from './common.js';
import { fitDocument, shrinkImage } from './foto.js';
import { EXIF, PROFILE, readJpeg, withoutSegments } from './jpeg.js';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from './pustaka/pdf-lib.min.js';

const MAX_PDF = 200 * 1024 * 1024;
const MAX_PIXELS = 100_000_000;
const name = (text) => PDFName.of(text);

export async function compressPdf(file, choice, onProgress) {
  if (file.size > MAX_PDF) throw new FileError('PDF di atas 200 MB belum bisa dikecilkan di sini.');
  return fitDocument(await openPdf(new Uint8Array(await file.arrayBuffer()), encodeImage, onProgress), choice);
}

/** `encode(gambar, pilihan)` menghasilkan `{ bytes, width, height }` atau null. */
export async function openPdf(bytes, encode, onProgress = () => {}) {
  // Menulis ulang file membuat tanda tangannya tidak sah, termasuk e-meterai.
  if (toText(bytes).includes('/ByteRange')) {
    throw new FileError('PDF ini punya tanda tangan digital atau e-meterai. Mengecilkannya akan merusak keabsahannya, jadi filenya dibiarkan.');
  }
  let document;
  try {
    document = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: true });
    document.getPageCount();
  } catch {
    throw new FileError('PDF ini rusak atau susunannya tidak biasa, jadi tidak bisa dikecilkan.');
  }
  if (document.isEncrypted) throw new FileError('PDF ini dikunci. Buka kuncinya dulu, lalu coba lagi.');

  const { context } = document;
  const images = findImages(context);
  return async (options) => {
    for (const [i, image] of images.entries()) {
      onProgress(i + 1, images.length);
      const picture = await readImage(image);
      const result = picture && await encode(picture, options);
      if (!result || result.bytes.length > image.stream.contents.length * 0.95) {
        context.assign(image.ref, image.stream);
        continue;
      }
      const dict = image.stream.dict.clone(context);
      dict.set(name('Filter'), name('DCTDecode'));
      dict.delete(name('DecodeParms'));
      dict.set(name('Width'), PDFNumber.of(result.width));
      dict.set(name('Height'), PDFNumber.of(result.height));
      dict.set(name('BitsPerComponent'), PDFNumber.of(8));
      if (image.channels === 1) dict.set(name('ColorSpace'), name('DeviceRGB')); // browser selalu menyimpan JPG berwarna
      context.assign(image.ref, PDFRawStream.of(dict, result.bytes));
    }
    const saved = await document.save({ addDefaultPage: false, updateFieldAppearances: false });
    return { blob: new Blob([saved], { type: 'application/pdf' }), images: images.length };
  };
}

function findImages(context) {
  const streams = context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream);
  // Lapisan transparansi harus tetap persis seperti aslinya.
  const masks = new Set(streams.flatMap(([, { dict }]) => [dict.get(name('SMask')), dict.get(name('Mask'))])
    .filter((value) => value instanceof PDFRef).map(String));

  return streams.flatMap(([ref, stream]) => {
    const { dict } = stream;
    const get = (key) => dict.lookup(name(key));
    if (get('Subtype') !== name('Image') || masks.has(String(ref))) return [];
    if (['ImageMask', 'Decode', 'SMaskInData'].some((key) => dict.has(name(key))) || get('Mask') instanceof PDFArray) return [];
    if (get('SMask')?.dict?.has(name('Matte'))) return [];

    const filters = asList(get('Filter'));
    const filter = filters.length === 1 ? filters[0] : null;
    const parameters = asList(get('DecodeParms')).find((value) => value instanceof PDFDict);
    const parameter = (key, fallback) => parameters?.lookup(name(key))?.asNumber?.() ?? fallback;
    const width = get('Width')?.asNumber?.();
    const height = get('Height')?.asNumber?.();
    const channels = countChannels(get('ColorSpace'));
    if (!width || !height || !channels || width * height > MAX_PIXELS) return [];
    if (get('BitsPerComponent')?.asNumber?.() !== 8) return [];

    const image = { ref, stream, width, height, channels };
    if (filter === name('DCTDecode')) return parameters ? [] : [{ ...image, jpeg: true }];
    const predictor = parameter('Predictor', 1);
    const plain = predictor === 1 || (predictor >= 10 && parameter('Colors', 1) === channels
      && parameter('Columns', 1) === width && parameter('BitsPerComponent', 8) === 8);
    return filter === name('FlateDecode') && plain ? [{ ...image, predicted: predictor >= 10 }] : [];
  });
}

const asList = (value) => (value instanceof PDFArray ? value.asArray().map((item) => value.context.lookup(item)) : value ? [value] : []);

/** Jumlah saluran warna: 3 untuk RGB, 1 untuk abu-abu. Ruang warna lain, misalnya CMYK, dibiarkan. */
function countChannels(space) {
  const [kind, detail] = asList(space);
  if (kind === name('DeviceRGB') || kind === name('CalRGB')) return 3;
  if (kind === name('DeviceGray') || kind === name('CalGray')) return 1;
  if (kind === name('ICCBased')) {
    const count = detail?.dict?.lookup(name('N'))?.asNumber?.();
    if (count === 1 || count === 3) return count;
  }
  return null;
}

async function readImage({ stream, width, height, channels, jpeg, predicted }) {
  if (jpeg) {
    return readJpeg(stream.contents)?.components === channels ? { jpeg: withoutSegments(stream.contents, [EXIF, PROFILE]) } : null;
  }
  const row = width * channels;
  const size = height * (row + (predicted ? 1 : 0));
  try {
    const bytes = await inflate(new Blob([stream.contents]), { format: 'deflate', max: size, partial: true });
    if (bytes.length < size) return null;
    return { pixels: predicted ? undoPredictor(bytes, row, channels) : bytes, width, height, channels };
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return null;
    throw error;
  }
}

/** Tiap baris disimpan sebagai selisih dari tetangganya, sama seperti di PNG. */
export function undoPredictor(bytes, row, channels) {
  const out = new Uint8Array(bytes.length / (row + 1) * row);
  for (let y = 0, from = 0, to = 0; from < bytes.length; y++) {
    const kind = bytes[from++];
    for (let x = 0; x < row; x++, from++, to++) {
      const left = x >= channels ? out[to - channels] : 0;
      const up = y ? out[to - row] : 0;
      const corner = y && x >= channels ? out[to - row - channels] : 0;
      let guess = 0;
      if (kind === 1) guess = left;
      else if (kind === 2) guess = up;
      else if (kind === 3) guess = (left + up) >> 1;
      else if (kind === 4) {
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[to] = bytes[from] + guess;
    }
  }
  return out;
}

async function encodeImage({ jpeg, pixels, width, height, channels }, options) {
  if (jpeg) return shrinkImage(jpeg, { ...options, raw: true });
  const image = new ImageData(width, height);
  for (let i = 0, p = 0; i < image.data.length; i += 4, p += channels) {
    image.data[i] = pixels[p];
    image.data[i + 1] = pixels[p + (channels === 3 ? 1 : 0)];
    image.data[i + 2] = pixels[p + (channels === 3 ? 2 : 0)];
    image.data[i + 3] = 255;
  }
  return shrinkImage(image, { ...options, raw: true });
}
