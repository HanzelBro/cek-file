// Membuat EXE tiruan untuk tes: hanya header PE dan manifest. Tidak berisi program dan tidak bisa dijalankan.

const ADDRESS = 0x1000; // alamat memori bagian .rsrc
const OFFSET = 0x400; // posisi .rsrc di file

export function exe({ level = null, signed = false, bits = 64, utf16 = false } = {}) {
  const manifest = level === null ? Buffer.alloc(0)
    : Buffer.from(`${utf16 ? '\ufeff' : ''}<assembly><requestedExecutionLevel level="${level}" uiAccess="false"/></assembly>`, utf16 ? 'utf16le' : 'utf8');
  const optionalSize = (bits === 64 ? 112 : 96) + 16 * 8;
  const file = Buffer.alloc(OFFSET + 0x400 + (signed ? 64 : 0));
  const u16 = (p, v) => file.writeUInt16LE(v, p);
  const u32 = (p, v) => file.writeUInt32LE(v >>> 0, p);

  file.write('MZ', 0);
  u32(60, 0x80);
  file.write('PE\0\0', 0x80);
  u16(0x86, 1); // jumlah bagian
  u16(0x94, optionalSize);
  const optional = 0x98;
  u16(optional, bits === 64 ? 0x20b : 0x10b);
  const directories = optional + optionalSize - 16 * 8;
  u32(directories - 4, 16);
  if (level !== null) { u32(directories + 2 * 8, ADDRESS); u32(directories + 2 * 8 + 4, 0x400); }
  if (signed) { u32(directories + 4 * 8, OFFSET + 0x400); u32(directories + 4 * 8 + 4, 64); }

  const section = optional + optionalSize;
  file.write('.rsrc', section);
  u32(section + 8, 0x400); u32(section + 12, ADDRESS); u32(section + 16, 0x400); u32(section + 20, OFFSET);

  if (level !== null) {
    // Folder jenis berisi ikon (3) dan manifest (24), lalu folder nama, lalu folder bahasa.
    u16(OFFSET + 14, 2);
    u32(OFFSET + 16, 3); u32(OFFSET + 20, 0x80000300);
    u32(OFFSET + 24, 24); u32(OFFSET + 28, 0x80000040);
    u16(OFFSET + 0x40 + 14, 1); u32(OFFSET + 0x50, 1); u32(OFFSET + 0x54, 0x80000060);
    u16(OFFSET + 0x60 + 14, 1); u32(OFFSET + 0x70, 1033); u32(OFFSET + 0x74, 0x80);
    u32(OFFSET + 0x80, ADDRESS + 0x100); u32(OFFSET + 0x84, manifest.length);
    manifest.copy(file, OFFSET + 0x100);
  }
  return file;
}
