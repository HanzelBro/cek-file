// Mengecilkan foto memakai pembaca dan penyimpan gambar bawaan browser.
// Foto digambar ulang ke kanvas, jadi lokasi, tanggal, dan data kamera tidak ikut tersimpan.

import { FileError, toText } from './common.js';

const LOWEST = 0.5; // di bawah ini fotonya mulai kotak-kotak
const HIGHEST = 0.92;
const RESIZED = 0.75;

/** Mutu tertinggi yang masih muat di `limit`. `encode(mutu)` menghasilkan Blob. */
export async function fitQuality(encode, limit) {
  const lowest = await encode(LOWEST);
  if (lowest.size > limit) return { blob: lowest, fits: false };
  const highest = await encode(HIGHEST);
  if (highest.size <= limit) return { blob: highest, fits: true };
  let best = lowest;
  for (let low = LOWEST, high = HIGHEST, i = 0; i < 6; i++) {
    const middle = (low + high) / 2;
    const blob = await encode(middle);
    if (blob.size <= limit) { best = blob; low = middle; } else high = middle;
  }
  return { blob: best, fits: true };
}

/** Skala terbesar yang ditemukan dan muat di `limit`, atau null. `encode(skala)` menghasilkan Blob. */
export async function fitScale(encode, limit) {
  let scale = 1;
  let { size } = await encode(1);
  for (let i = 0; i < 15; i++) {
    scale *= Math.min(0.95, Math.sqrt(limit / size) * 0.98);
    const blob = await encode(scale);
    if (blob.size <= limit) return { blob, scale };
    size = blob.size;
  }
  return null;
}

/**
 * `choice`: `{ limit }` dalam byte, atau `{ quality }` dari 0 sampai 1.
 * Hasil: `{ blob, extension, fits, width, height, smaller, flattened }`. `smaller` berisi pilihan
 * dengan dimensi lebih kecil, hanya kalau mutu terendah pun belum muat.
 */
export async function compressPhoto(file, choice) {
  const head = toText(await file.slice(0, 4096).arrayBuffer());
  if (head.startsWith('GIF8') || /^RIFF[^]{4}WEBP[^]*ANIM/.test(head) || /^.PNG[^]*acTL/.test(head) || head.slice(4, 12) === 'ftypavis') {
    throw new FileError('GIF dan gambar bergerak belum bisa dikecilkan di sini.');
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new FileError(/^ftyp(?:hei|hev|mif1|msf1)/.test(head.slice(4))
      ? 'Browser ini tidak bisa membuka foto HEIC. Simpan dulu sebagai JPG dari aplikasi galeri.'
      : 'Foto ini rusak, terlalu besar, atau jenisnya tidak didukung browser ini.');
  }

  const { width, height } = bitmap;
  const saveOnce = async (canvas, type, quality) => {
    const blob = await save(canvas, type, quality);
    release(canvas);
    return blob;
  };
  const size = (scale) => [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  let canvas = null;
  try {
    const isJpeg = head.startsWith('\u00ff\u00d8');
    canvas = draw(bitmap, ...size(1));
    let type = !isJpeg && hasTransparency(canvas) ? 'image/webp' : 'image/jpeg';
    let flattened = false;
    // Safari tidak bisa menyimpan WebP dan diam-diam menggantinya dengan PNG.
    if (type === 'image/webp' && (await saveOnce(draw(bitmap, 1, 1), type, 0.5)).type !== type) {
      type = 'image/jpeg';
      flattened = true;
    }
    if (type === 'image/jpeg' && !isJpeg) {
      release(canvas);
      canvas = draw(bitmap, ...size(1), '#fff');
    }

    const result = { extension: type === 'image/webp' ? 'webp' : 'jpg', width, height, flattened, fits: true, smaller: null };
    if (choice.quality) return { ...result, blob: await save(canvas, type, choice.quality) };

    const { blob, fits } = await fitQuality((quality) => save(canvas, type, quality), choice.limit);
    if (fits) return { ...result, blob };
    const background = type === 'image/jpeg' ? '#fff' : null;
    const found = await fitScale((scale) => saveOnce(draw(bitmap, ...size(scale), background), type, RESIZED), choice.limit);
    const [newWidth, newHeight] = found ? size(found.scale) : [];
    return { ...result, blob, fits, smaller: found && { blob: found.blob, width: newWidth, height: newHeight } };
  } finally {
    bitmap.close();
    if (canvas) release(canvas);
  }
}

/**
 * Menyimpan ulang satu gambar di dalam dokumen sebagai JPG. Hasilnya null kalau gambar itu tidak bisa
 * dibaca atau punya bagian transparan. `raw`: angka warnanya dipertahankan, karena profil warnanya ada di dokumen.
 */
export async function shrinkImage(source, { quality, scale, raw = false }) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(source, raw ? { colorSpaceConversion: 'none' } : {});
  } catch {
    return null;
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const factor = Math.min(1, Math.max(scale, 400 / longest)); // gambar kecil tidak ikut diperkecil
    const canvas = draw(bitmap, Math.max(1, Math.round(bitmap.width * factor)), Math.max(1, Math.round(bitmap.height * factor)));
    try {
      if (source.type !== 'image/jpeg' && hasTransparency(canvas)) return null;
      const blob = await save(canvas, 'image/jpeg', quality);
      return { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
    } finally {
      release(canvas);
    }
  } finally {
    bitmap.close();
  }
}

/**
 * Mutu gambar di dalam dokumen diturunkan bertahap sampai muat. `build({ quality, scale })` menghasilkan
 * `{ blob, images }`. `smaller` hanya ada kalau resolusi gambarnya juga perlu turun, dan baru dijalankan setelah pengguna setuju.
 */
export async function fitDocument(build, choice) {
  if (choice.quality) return { ...await build({ quality: choice.quality, scale: 1 }), fits: true };
  const attempt = async (steps) => {
    let result;
    for (const step of steps) {
      result = await build(step);
      if (result.blob.size <= choice.limit) return { ...result, fits: true };
      if (result.images === 0) break;
    }
    return { ...result, fits: false };
  };
  const result = await attempt([0.85, 0.7, 0.6, LOWEST].map((quality) => ({ quality, scale: 1 })));
  if (result.fits || result.images === 0) return result;
  return { ...result, smaller: () => attempt([0.7, 0.5, 0.35, 0.25].map((scale) => ({ quality: 0.6, scale }))) };
}

/** Memori kanvas besar dilepas langsung, tanpa menunggu browser. HP cepat kehabisan. */
function release(canvas) {
  canvas.width = 0;
}

function draw(bitmap, width, height, background = null) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw tooBig();
  // Kanvas yang melebihi batas perangkat tetap kosong tanpa error. Satu titik uji memastikan ia berfungsi.
  context.fillStyle = '#f00';
  context.fillRect(width - 1, height - 1, 1, 1);
  const [red, green, , alpha] = readPixels(context, width - 1, height - 1, 1, 1);
  if (red < 240 || green > 15 || alpha < 240) throw tooBig();
  context.clearRect(0, 0, width, height);
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

const tooBig = () => new FileError('Browser ini tidak bisa mengolah foto sebesar ini. Coba dengan Chrome di laptop.');

function readPixels(context, ...area) {
  try {
    return context.getImageData(...area).data;
  } catch {
    throw tooBig();
  }
}

function hasTransparency(canvas) {
  const context = canvas.getContext('2d');
  // Dibaca per potongan supaya foto besar tidak menghabiskan memori.
  for (let y = 0; y < canvas.height; y += 256) {
    const pixels = readPixels(context, 0, y, canvas.width, Math.min(256, canvas.height - y));
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 250) return true;
  }
  return false;
}

function save(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(tooBig())), type, quality);
  });
}
