// Membaca bagian kepala JPEG tanpa membuka gambarnya.

export const EXIF = 0xe1;
export const PROFILE = 0xe2;

/** `{ components, orientation }`, atau null kalau bukan JPEG yang utuh. */
export function readJpeg(bytes) {
  let components = 0;
  let orientation = 1;
  for (const { marker, start, end } of segments(bytes)) {
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) components = bytes[start + 9];
    if (marker === EXIF) orientation = readOrientation(bytes.subarray(start + 4, end)) ?? orientation;
  }
  return components ? { components, orientation } : null;
}

export function withoutSegments(bytes, markers) {
  const parts = [];
  let from = 0;
  for (const { marker, start, end } of segments(bytes)) {
    if (!markers.includes(marker)) continue;
    parts.push(bytes.subarray(from, start));
    from = end;
  }
  return new Blob([...parts, bytes.subarray(from)], { type: 'image/jpeg' });
}

/** Menambahkan EXIF yang isinya hanya arah foto. */
export function withOrientation(bytes, orientation) {
  if (orientation === 1) return new Blob([bytes], { type: 'image/jpeg' });
  const exif = Uint8Array.of(0xff, EXIF, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8,
    0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0);
  return new Blob([bytes.subarray(0, 2), exif, bytes.subarray(2)], { type: 'image/jpeg' });
}

function* segments(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  for (let p = 2; p + 4 <= bytes.length && bytes[p] === 0xff;) {
    const marker = bytes[p + 1];
    if (marker === 0xff) { p++; continue; }
    if (marker === 0xda || marker === 0xd9) return;
    const end = p + 2 + (bytes[p + 2] << 8 | bytes[p + 3]);
    if (end > bytes.length) return;
    yield { marker, start: p, end };
    p = end;
  }
}

function readOrientation(bytes) {
  if (bytes.length < 14 || bytes[0] !== 0x45 || bytes[1] !== 0x78) return null; // "Exif"
  const data = new DataView(bytes.buffer, bytes.byteOffset + 6, bytes.length - 6);
  const little = data.getUint16(0) === 0x4949;
  const directory = data.getUint32(4, little);
  if (directory + 2 > data.byteLength) return null;
  for (let i = 0, p = directory + 2; i < data.getUint16(directory, little) && p + 12 <= data.byteLength; i++, p += 12) {
    const value = data.getUint16(p + 8, little);
    if (data.getUint16(p, little) === 0x112) return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}
