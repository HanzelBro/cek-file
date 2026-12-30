// Membuat APK tiruan untuk tes: ZIP berisi AndroidManifest.xml dalam format biner. Tidak berisi program.
import { deflateRawSync } from 'node:zlib';

const IDS = { name: 0x01010003, permission: 0x01010006, minSdkVersion: 0x0101020c, versionName: 0x0101021c, targetSdkVersion: 0x01010270 };
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };

function chunk(type, header, body) {
  return Buffer.concat([u16(type), u16(8 + header.length), u32(8 + header.length + body.length), header, body]);
}

/** tree: [nama, { atribut }, [anak...]] */
export function axml(tree, { utf8 = false, hideNames = false, junk = false, badHeader = false } = {}) {
  const strings = Object.keys(IDS); // indeks sejajar dengan peta resource
  const index = (s) => { let i = strings.indexOf(s); if (i < 0) i = strings.push(s) - 1; return i; };
  const NONE = 0xffffffff;
  const nodes = [];
  (function walk([name, attributes = {}, children = []]) {
    const list = Object.entries(attributes).map(([key, value]) => Buffer.concat([
      u32(NONE), u32(index(key)), u32(NONE), u16(8), Buffer.from([0, typeof value === 'number' ? 0x10 : 0x03]),
      u32(typeof value === 'number' ? value : index(value)),
    ]));
    const extra = Buffer.concat([u32(NONE), u32(index(name)), u16(20), u16(20), u16(list.length), u16(0), u16(0), u16(0)]);
    nodes.push(chunk(0x0102, Buffer.concat([u32(1), u32(NONE)]), Buffer.concat([extra, ...list])));
    children.forEach(walk);
    nodes.push(chunk(0x0103, Buffer.concat([u32(1), u32(NONE)]), Buffer.concat([u32(NONE), u32(index(name))])));
  })(tree);

  const encoded = strings.map((s, i) => {
    const text = hideNames && i < Object.keys(IDS).length ? '' : s;
    if (!utf8) return Buffer.concat([u16(text.length), Buffer.from(text, 'utf16le'), u16(0)]);
    const raw = Buffer.from(text, 'utf8');
    const len = (n) => (n > 127 ? Buffer.from([0x80 | (n >> 8), n & 0xff]) : Buffer.from([n]));
    return Buffer.concat([len(text.length), len(raw.length), raw, Buffer.from([0])]);
  });
  let offset = 0;
  const offsets = encoded.map((b) => { const o = u32(offset); offset += b.length; return o; });
  const data = Buffer.concat(encoded);
  const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  const pool = chunk(0x0001, Buffer.concat([u32(strings.length), u32(0), u32(utf8 ? 0x100 : 0), u32(28 + 4 * strings.length), u32(0)]),
    Buffer.concat([...offsets, padded]));
  const map = chunk(0x0180, Buffer.alloc(0), Buffer.concat(Object.values(IDS).map(u32)));
  const body = Buffer.concat([pool, map, ...(junk ? [chunk(0x7777, Buffer.alloc(0), Buffer.alloc(12))] : []), ...nodes]);
  return Buffer.concat([u16(badHeader ? 0 : 3), u16(8), u32(8 + body.length), body]);
}

/** files: { nama: Buffer } */
export function zip(files, { method = 8, realMethod = method, flags = 0 } = {}) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const packed = realMethod === 0 ? content : deflateRawSync(content);
    const n = Buffer.from(name);
    const common = Buffer.concat([u16(20), u16(flags), u16(method), u32(0), u32(0), u32(packed.length), u32(content.length), u16(n.length), u16(0)]);
    const local = Buffer.concat([u32(0x04034b50), common, n, packed]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), common, u16(0), u16(0), u16(0), u32(0), u32(offset), n]));
    locals.push(local);
    offset += local.length;
  }
  const dir = Buffer.concat(central);
  return Buffer.concat([...locals, dir, u32(0x06054b50), u32(0), u16(central.length), u16(central.length), u32(dir.length), u32(offset), u16(0)]);
}

const P = 'android.permission.';
export function manifest({ permissions = [], services = [], receivers = [], launcher = true, targetSdk = 34, pkg = 'com.contoh.app' } = {}) {
  const component = (tag) => (permission, i) => [tag, { name: `.K${i}`, permission: P + permission }];
  return ['manifest', { package: pkg, versionName: '1.0' }, [
    ['uses-sdk', { minSdkVersion: 21, targetSdkVersion: targetSdk }],
    ...permissions.map((p) => ['uses-permission', { name: P + p }]),
    ['application', {}, [
      ['activity', { name: '.Utama' }, launcher ? [['intent-filter', {}, [['category', { name: 'android.intent.category.LAUNCHER' }]]]] : []],
      ...services.map(component('service')), ...receivers.map(component('receiver')),
    ]],
  ]];
}

export function apk(options = {}, xmlOptions = {}, zipOptions = {}) {
  return new Blob([zip({ 'classes.dex': Buffer.from('tiruan'), 'AndroidManifest.xml': axml(manifest(options), xmlOptions) }, zipOptions)]);
}
