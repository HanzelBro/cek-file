import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FileError } from '../common.js';
import { inspect } from '../inspect.js';
import { decompressVba } from '../office.js';
import { apk, zip } from './buat-apk.js';
import { exe } from './buat-exe.js';
import { cfb, macroModule, office, pdf, vba } from './buat-dokumen.js';

const check = async (content, name) => inspect(content instanceof Blob ? content : new Blob([content]), name);

/** Tiap kasus: [nama file, isi, hasil, judul tanda pertama atau null]. */
async function verify(cases) {
  for (const [name, content, verdict, title] of cases) {
    const result = await check(content, name);
    assert.deepEqual([result.verdict, result.findings[0]?.title ?? null], [verdict, title], `${name} -> ${JSON.stringify(result)}`);
  }
}
const NONE = 'Hanya jenisnya yang diperiksa';
const png = Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1');
const jpg = Buffer.from('ffd8ffe000104a464946', 'hex');
const text = Buffer.from('halo');

test('PDF', () => verify([
  ['a.pdf', pdf(), 'netral', null],
  ['a.pdf', Buffer.concat([Buffer.from('sampah\n'), pdf()]), 'netral', null],
  ['a.pdf', pdf({ objects: '<</S/JavaScript/JS(app.alert)>>' }), 'waspada', 'Berisi skrip'],
  ['a.pdf', pdf({ objects: '<</S/J#61vaScript/J#53(x)>>' }), 'waspada', 'Berisi skrip'],
  ['a.pdf', pdf({ packed: '3 0 <</S/JavaScript/JS(x)>>' }), 'waspada', 'Berisi skrip'],
  ['a.pdf', pdf({ objects: '<</S/Launch/F(cmd.exe)>>' }), 'bahaya', 'Mencoba membuka program'],
  ['a.pdf', pdf({ packed: '3 0 <</S /Launch/Win<<>>>>' }), 'bahaya', 'Mencoba membuka program'],
  ['a.pdf', pdf({ objects: '<</EmbeddedFiles 3 0 R/UF(faktur.xml)>>' }), 'waspada', 'Ada file lain di dalam PDF'],
  ['a.pdf', pdf({ objects: '<</EmbeddedFiles 3 0 R/UF(faktur.exe)>>' }), 'bahaya', 'Ada program di dalam PDF'],
  ['a.pdf', pdf({ trailer: '/Encrypt 5 0 R' }), 'waspada', 'Dikunci kata sandi'],
]));

test('kata berbahaya di dalam tulisan PDF tidak dihitung', async () => {
  const content = Buffer.from('%PDF-1.4\n1 0 obj <</Length 30>>\nstream\n/S/Launch /JavaScript /JS(x)\nendstream endobj');
  assert.equal((await check(content, 'a.pdf')).verdict, 'netral');
});

test('dokumen Office baru', () => verify([
  ['a.docx', office(), 'netral', null],
  ['a.docm', office({ 'word/vbaProject.bin': vba('Sub Hitung()\r\nEnd Sub') }), 'waspada', 'Berisi makro'],
  ['a.docm', office({ 'word/vbaProject.bin': vba('Sub AutoOpen()\r\nEnd Sub') }), 'bahaya', 'Makro berjalan otomatis'],
  ['a.xlsm', office({ 'xl/vbaProject.bin': vba('Private Sub Workbook_Open()\r\nEnd Sub') }), 'bahaya', 'Makro berjalan otomatis'],
  ['a.xlsm', office({ 'xl/vbaProject.bin': vba('Option Explicit\r\n') }), 'netral', null],
  ['a.xlsm', office({ 'xl/vbaProject.bin': vba('', 5000) }), 'waspada', 'Berisi makro'],
  ['a.xlsm', office({ 'xl/vbaProject.bin': Buffer.from('rusak') }), 'waspada', 'Berisi makro'],
  ['a.xlsm', office({ 'xl/macrosheets/sheet1.xml': text }), 'waspada', 'Berisi makro'],
  ['a.xlsm', office({ 'xl/macrosheets/sheet1.xml': text, 'xl/workbook.xml': Buffer.from('<definedName name="_xlnm.Auto_Open">') }), 'bahaya', 'Makro berjalan otomatis'],
  ['a.docx', office({ 'word/_rels/settings.xml.rels': Buffer.from('<Relationship Type="x/attachedTemplate" Target="https://contoh.test/a.dotm" TargetMode="External"/>') }), 'waspada', 'Mengambil isi dari internet'],
  ['a.docx', office({ 'word/_rels/settings.xml.rels': Buffer.from('<Relationship Type="x/attachedTemplate" Target="file:///C:/a.dotx"/>') }), 'netral', null],
  ['a.docx', office({ 'word/embeddings/oleObject1.bin': cfb({ '\x01Ole10Native': Buffer.from('....foto.exe\0C:\\foto.exe\0') }) }), 'bahaya', 'Ada program di dalam dokumen'],
  ['a.docx', office({ 'word/embeddings/oleObject1.bin': cfb({ 'Equation Native': text }) }), 'netral', null],
  ['a.odt', zip({ mimetype: text, 'content.xml': text, 'Basic/Standard/Modul.xml': text }), 'waspada', 'Berisi makro'],
]));

test('dokumen Office lama dan installer', () => {
  const sheet = (type) => Buffer.concat([Buffer.from([0x85, 0, 8, 0, 0, 0, 0, 0, 0, type, 1, 0])]);
  const autoOpen = Buffer.from([0x18, 0, 16, 0, 0x20, ...Array(14).fill(0), 1]);
  return verify([
    ['a.doc', cfb({ WordDocument: Buffer.alloc(5000) }), 'netral', null],
    ['a.doc', cfb({ WordDocument: text, Modul: macroModule('Sub Document_Open()\r\nEnd Sub') }), 'bahaya', 'Makro berjalan otomatis'],
    ['a.xls', cfb({ Workbook: sheet(0) }), 'netral', null],
    ['a.xls', cfb({ Workbook: sheet(1) }), 'waspada', 'Berisi makro'],
    ['a.xls', cfb({ Workbook: Buffer.concat([sheet(1), autoOpen]) }), 'bahaya', 'Makro berjalan otomatis'],
    ['a.docx', cfb({ EncryptedPackage: Buffer.alloc(5000), EncryptionInfo: text }), 'waspada', 'Dikunci kata sandi'],
    ['a.doc', cfb({ WordDocument: text }).subarray(0, 600), 'waspada', 'Sebagian isi tidak terbaca'],
    ['setup.msi', cfb({ a: text }, { clsid: 0x000c1084 }), 'waspada', 'File ini memasang program'],
    ['Undangan.msi', cfb({ a: text }, { clsid: 0x000c1084 }), 'bahaya', 'Mengaku sebagai dokumen'],
  ]);
});

test('kompresi VBA dengan pengulangan', () => {
  // Contoh "maximum compression" di spesifikasi MS-OVBA: 73 huruf "a".
  const packed = Buffer.from('0103b002614500', 'hex');
  assert.equal(Buffer.from(decompressVba(packed)).toString(), 'a'.repeat(73));
});

test('ZIP diperiksa satu tingkat', () => {
  const bytes = async (blob) => Buffer.from(await blob.arrayBuffer());
  return Promise.all([bytes(apk({ permissions: ['READ_SMS'] })), bytes(apk())]).then(([bad, good]) => verify([
    ['a.zip', zip({ 'foto/a.jpg': jpg, 'b.txt': text }), 'netral', null],
    ['a.zip', zip({ 'x/a.apk': bad }), 'bahaya', 'Bisa membaca SMS'],
    ['a.xapk', zip({ 'base.apk': good }), 'netral', null],
    ['a.zip', zip({ 'setup.exe': exe() }), 'waspada', 'Berisi program'],
    ['a.zip', zip({ 'invoice.pdf.exe': exe() }), 'bahaya', 'Menyamar sebagai dokumen'],
    ['a.zip', zip({ 'foto.jpg': exe() }), 'bahaya', 'Menyamar sebagai dokumen'],
    ['a.zip', zip({ 'a.docm': office({ 'word/vbaProject.bin': vba('Sub AutoOpen()\r\nEnd Sub') }) }), 'bahaya', 'Makro berjalan otomatis'],
    ['a.zip', zip({ 'resi.js': text }), 'bahaya', 'Mengaku sebagai dokumen'],
    ['a.zip', zip({ 'b.zip': zip({ 'a.txt': text }) }), 'waspada', 'Arsip di dalam ZIP'],
    ['a.zip', zip({ 'b.rar': Buffer.from('Rar!\x1a\x07\0') }), 'waspada', 'Arsip di dalam ZIP'],
    ['a.zip', zip({ 'b.pdf': pdf() }, { flags: 1 }), 'waspada', 'Dikunci kata sandi'],
    ['a.zip', zip({ 'b.exe': exe() }, { flags: 1 }), 'bahaya', 'Program di dalam ZIP terkunci'],
    ['a.zip', zip({ 'b.txt': text }, { method: 99 }), 'waspada', 'Sebagian isi belum diperiksa'],
    ['a.zip', zip({}), 'waspada', 'Sebagian isi belum diperiksa'],
    ['a.jar', zip({ 'META-INF/MANIFEST.MF': text, 'A.class': text }), 'waspada', 'Program Java'],
  ]));
});

test('tanda yang sama di banyak file diringkas', async () => {
  const files = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`s${i}.bat`, text]));
  const { findings } = await check(zip(files), 'a.zip');
  assert.equal(findings.length, 1);
  assert.match(findings[0].detail, /"s0\.bat", "s1\.bat", "s2\.bat", dan 2 lainnya\.$/);
});

test('bagian tambahan APK tidak dianggap menyembunyikan ikon', async () => {
  const { axml } = await import('./buat-apk.js');
  const split = zip({ 'AndroidManifest.xml': axml(['manifest', { package: 'a.b', split: 'config.id' }, [['application']]]) });
  assert.equal((await check(split, 'config.id.apk')).verdict, 'netral');
});

test('skrip, pintasan, disk, dan halaman web', () => {
  const lnk = (target) => Buffer.concat([Buffer.from('4c0000000114020000000000c000000000000046', 'hex'), Buffer.from(target, 'utf16le')]);
  const iso = Buffer.alloc(33000);
  iso.write('CD001', 32769);
  return verify([
    ['a.bat', text, 'waspada', 'Bisa menjalankan perintah'],
    ['Surat Tilang.vbs', text, 'bahaya', 'Mengaku sebagai dokumen'],
    ['invoice.pdf.js', text, 'bahaya', 'Menyamar sebagai dokumen'],
    ['a.lnk', lnk('C:\\Program Files\\app.exe'), 'waspada', 'Pintasan kiriman'],
    ['a.lnk', lnk('C:\\Windows\\System32\\cmd.exe'), 'bahaya', 'Menjalankan perintah tersembunyi'],
    ['a.iso', text, 'waspada', 'File disk tiruan'],
    ['a.bin', iso, 'waspada', 'File disk tiruan'],
    ['a.html', Buffer.from('<!DOCTYPE html><p>'), 'waspada', 'Halaman web kiriman'],
  ]);
});

test('jenis lain hanya dicocokkan dengan namanya', () => verify([
  ['a.png', png, 'belum', NONE],
  ['a.jpg', png, 'belum', NONE],
  ['a.mp4', Buffer.from('\0\0\0\x18ftypisom'), 'belum', NONE],
  ['a.rar', Buffer.from('Rar!\x1a\x07\0'), 'belum', NONE],
  ['a.txt', text, 'belum', 'Jenisnya tidak dikenali'],
  ['a.jpg', pdf(), 'waspada', 'Isi dan nama tidak cocok'],
  ['a.pdf', png, 'waspada', 'Isi dan nama tidak cocok'],
  ['a.pdf', text, 'waspada', 'Isi dan nama tidak cocok'],
  ['a.apk', png, 'waspada', 'Isi dan nama tidak cocok'],
]));

test('file kosong, rusak, atau salah nama ditolak dengan pesan jelas', async () => {
  for (const [name, content, message] of [
    ['a.pdf', Buffer.alloc(0), /kosong/],
    ['a.zip', zip({ 'a.txt': text }).subarray(0, 30), /rusak atau terpotong/],
    ['a.apk', text, /bukan aplikasi/],
    ['a.exe', text, /bukan aplikasi/],
  ]) await assert.rejects(check(content, name), (e) => e instanceof FileError && message.test(e.message), name);
});

test('file acak tidak membuat macet atau error tak terduga', async () => {
  const bases = {
    'a.pdf': pdf({ packed: '3 0 <</S/JavaScript/JS(x)>>' }),
    'a.doc': cfb({ Workbook: Buffer.alloc(5000, 1), Modul: macroModule('Sub AutoOpen()\r\nEnd Sub') }),
    'a.docm': office({ 'word/vbaProject.bin': vba('Sub AutoOpen()\r\nEnd Sub') }, { method: 0 }),
    'a.zip': zip({ 'a.docm': office({ 'word/vbaProject.bin': vba('Sub A()\r\nEnd Sub') }, { method: 0 }) }, { method: 0 }),
  };
  let seed = 5;
  const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (const [name, base] of Object.entries(bases)) {
    for (let i = 0; i < 1000; i++) {
      const bytes = Buffer.from(base);
      for (let j = 0; j < 4; j++) bytes[random(bytes.length)] = random(256);
      try { await check(bytes, name); }
      catch (e) { assert.ok(e instanceof FileError, `${name} ${i}: ${e.stack}`); }
    }
  }
});
