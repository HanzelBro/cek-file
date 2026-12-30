import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { FileError } from '../common.js';
import { fitDocument } from '../foto.js';
import { readJpeg, withOrientation, withoutSegments, EXIF } from '../jpeg.js';
import { planVideo } from '../kompres-media.js';
import { isOffice, openOffice } from '../kompres-office.js';
import { openPdf, undoPredictor } from '../kompres-pdf.js';
import { PDFDocument, PDFName, PDFRawStream } from '../pustaka/pdf-lib.min.js';
import { listZip, openEntry } from '../zip.js';
import { zip } from './buat-apk.js';

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
/** JPEG tiruan: kepala yang benar, isi gambarnya hanya pengisi. */
const jpeg = (components = 3, filler = 5000) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 10, 0, 10, components, ...Array(9).fill(0), 0xff, 0xda]), Buffer.alloc(filler, 7)]);
const small = { bytes: new Uint8Array(100), width: 5, height: 4 };

test('arah foto terbaca, dan data lain di EXIF dibuang', async () => {
  const plain = jpeg();
  assert.deepEqual(readJpeg(plain), { components: 3, orientation: 1 });
  const turned = await bytesOf(withOrientation(plain, 6));
  assert.deepEqual(readJpeg(turned), { components: 3, orientation: 6 });
  assert.deepEqual(Buffer.from(await bytesOf(withoutSegments(turned, [EXIF]))), plain);
  assert.equal(readJpeg(Buffer.from('bukan jpeg')), null);
});

test('penyandian baris PNG dibuka dengan benar', () => {
  const rows = [[0, 10, 20, 30, 40], [1, 5, 5, 5, 5], [2, 1, 1, 1, 1], [3, 2, 2, 2, 2], [4, 1, 1, 1, 1]];
  assert.deepEqual([...undoPredictor(Uint8Array.from(rows.flat()), 4, 2)],
    [10, 20, 30, 40, 5, 5, 10, 10, 6, 6, 11, 11, 5, 5, 10, 10, 6, 6, 11, 11]);
});

/** PDF berisi satu gambar per isi `images`: `[atribut, isi]`. */
async function pdfWith(images) {
  const document = await PDFDocument.create();
  const page = document.addPage();
  page.drawText('Teks');
  for (const [i, [attributes, content]] of images.entries()) {
    const stream = document.context.stream(content, { Subtype: 'Image', Width: 10, Height: 10, BitsPerComponent: 8, ...attributes });
    page.node.setXObject(PDFName.of(`G${i}`), document.context.register(stream));
  }
  return document.save();
}
const imagesIn = async (blob) => (await PDFDocument.load(await bytesOf(blob))).context.enumerateIndirectObjects()
  .map(([, object]) => object).filter((object) => object instanceof PDFRawStream && object.dict.has(PDFName.of('Width')));

test('gambar di PDF diganti, dan yang tidak aman dibiarkan', async () => {
  const rgb = { Filter: 'DCTDecode', ColorSpace: 'DeviceRGB' };
  const raw = deflateSync(Buffer.from(Array.from({ length: 300 }, (_, i) => i * 89)));
  const cases = [
    [rgb, jpeg(), true],
    [{ ...rgb, ColorSpace: 'DeviceGray' }, jpeg(1), true],
    [{ Filter: 'FlateDecode', ColorSpace: 'DeviceRGB' }, raw, true],
    [{ ...rgb, ColorSpace: 'DeviceCMYK' }, jpeg(4), false],
    [{ ...rgb, Decode: [1, 0, 1, 0, 1, 0] }, jpeg(), false],
    [{ ...rgb, Mask: [0, 0, 0, 0, 0, 0] }, jpeg(), false],
    [{ Filter: 'FlateDecode', ColorSpace: 'DeviceRGB', BitsPerComponent: 4 }, raw, false],
    [{ Filter: 'FlateDecode', ColorSpace: 'DeviceRGB', Height: 11 }, raw, false],
  ];
  for (const [attributes, content, changed] of cases) {
    const build = await openPdf(await pdfWith([[attributes, content]]), async () => small);
    const [image] = await imagesIn((await build({})).blob);
    assert.equal(image.contents.length === 100, changed, JSON.stringify(attributes));
    if (changed) {
      assert.equal(String(image.dict.get(PDFName.of('Width'))), '5');
      assert.equal(String(image.dict.get(PDFName.of('ColorSpace'))), '/DeviceRGB');
    }
  }
});

test('gambar di PDF kembali ke aslinya kalau percobaan berikutnya tidak membantu', async () => {
  const build = await openPdf(await pdfWith([[{ Filter: 'DCTDecode', ColorSpace: 'DeviceRGB' }, jpeg()]]), async (_, { help }) => (help ? small : null));
  assert.equal((await imagesIn((await build({ help: true })).blob))[0].contents.length, 100);
  assert.equal((await imagesIn((await build({ help: false })).blob))[0].contents.length, jpeg().length);
});

test('PDF bertanda tangan, terkunci, atau rusak tidak disentuh', async () => {
  const plain = Buffer.from(await (await PDFDocument.create()).save({ useObjectStreams: false }));
  const text = plain.toString('latin1');
  for (const [content, message] of [
    [Buffer.concat([plain, Buffer.from('<</Type/Sig/ByteRange[0 1 2 3]>>')]), /e-meterai/],
    [Buffer.from(text.replace(/trailer\s*<</, 'trailer\n<< /Encrypt << /Filter /Standard >>'), 'latin1'), /dikunci/],
    [Buffer.from('%PDF-1.7 rusak'), /rusak/],
  ]) await assert.rejects(openPdf(content), (error) => error instanceof FileError && message.test(error.message), String(message));
});

test('gambar di dokumen Office diganti beserta rujukannya', async () => {
  const relation = '<Relationship Id="a" Target="../media/image1.png"/><Relationship Id="b" Target="../media/image11.png"/>';
  const file = zip({
    '[Content_Types].xml': Buffer.from('<Types xmlns="x"><Default Extension="png" ContentType="image/png"/></Types>'),
    'ppt/slides/slide1.xml': Buffer.from('<p>Isi asli</p>'), 'ppt/slides/_rels/slide1.xml.rels': Buffer.from(relation),
    'ppt/media/image1.png': Buffer.from(Array.from({ length: 3000 }, (_, i) => i * i)), 'ppt/media/image11.png': Buffer.from('kecil'), 'ppt/media/foto.jpg': jpeg(),
  }, { method: 0 });
  const listing = await listZip(new Blob([file]));
  assert.ok(isOffice(listing));
  const build = await openOffice(new Blob([file]), listing, async ({ bytes }) => (bytes.length > 100 ? new Blob([new Uint8Array(50)]) : null));
  const { blob, images } = await build({});
  assert.equal(images, 3);

  const { entries } = await listZip(blob);
  const read = async (name) => Buffer.from(await bytesOf(await openEntry(blob, entries.find((entry) => entry.name === name), { max: 1e6 }))).toString();
  assert.deepEqual(entries.map((entry) => entry.name), ['[Content_Types].xml', 'ppt/slides/slide1.xml', 'ppt/slides/_rels/slide1.xml.rels', 'ppt/media/image1-png.jpeg', 'ppt/media/image11.png', 'ppt/media/foto.jpg']);
  assert.equal(await read('ppt/slides/_rels/slide1.xml.rels'), relation.replace('image1.png', 'image1-png.jpeg'));
  assert.match(await read('[Content_Types].xml'), /<Types xmlns="x"><Default Extension="jpeg" ContentType="image\/jpeg"\/>/);
  assert.equal(await read('ppt/slides/slide1.xml'), '<p>Isi asli</p>');
});

test('dokumen Office bertanda tangan atau terkunci tidak disentuh', async () => {
  const types = { '[Content_Types].xml': Buffer.from('<Types/>') };
  for (const [file, message] of [
    [zip({ ...types, '_xmlsignatures/sig1.xml': Buffer.from('x') }), /tanda tangan/],
    [zip(types, { flags: 1 }), /dikunci/],
  ]) {
    const blob = new Blob([file]);
    await assert.rejects(openOffice(blob, await listZip(blob)), (error) => error instanceof FileError && message.test(error.message));
  }
});

test('resolusi gambar baru turun setelah disetujui', async () => {
  const steps = [];
  const build = async ({ quality, scale }) => { steps.push(scale); return { blob: { size: 1000 * quality * scale }, images: 1 }; };
  const first = await fitDocument(build, { limit: 300 });
  assert.ok(!first.fits && steps.every((scale) => scale === 1));
  assert.deepEqual((({ fits, blob }) => [fits, blob.size])(await first.smaller()), [true, 300]);
  assert.equal((await fitDocument(async () => ({ blob: { size: 900 }, images: 0 }), { limit: 300 })).smaller, undefined);
});

test('rencana video', () => {
  const video = { width: 1920, height: 1080, fps: 30, duration: 60, videoRate: 10e6, audioRate: 96_000 };
  const plan = (limit, extra) => planVideo({ ...video, ...extra }, { limit });
  assert.deepEqual([plan(25e6).needsScale, plan(25e6).possible], [false, true]);
  assert.ok((plan(25e6).bitrate + 96_000) * 60 / 8 <= 25e6);
  assert.deepEqual([plan(5e6).needsScale, plan(5e6).possible], [true, true]);
  assert.equal(plan(1e5).possible, false);
  assert.equal(plan(plan(1e5).smallest + 1000).possible, true);
  assert.ok(plan(900e6).bitrate <= video.videoRate); // tidak pernah melebihi aslinya
  assert.ok(planVideo(video, { quality: 0.5 }).bitrate < planVideo(video, { quality: 0.85 }).bitrate);
});
