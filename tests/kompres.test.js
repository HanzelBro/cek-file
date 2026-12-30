import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { FileError } from '../common.js';
import { fitQuality, fitScale } from '../foto.js';
import { createZip, listZip, openEntry } from '../zip.js';

const blob = (size) => ({ size: Math.round(size) });

test('mutu dipilih setinggi mungkin tanpa melewati batas', async () => {
  const encode = async (quality) => blob(quality * 1000);
  const found = await fitQuality(encode, 700);
  assert.ok(found.fits && found.blob.size <= 700 && found.blob.size > 680, `${found.blob.size}`);
  assert.deepEqual(await fitQuality(encode, 5000), { blob: blob(920), fits: true });
  assert.deepEqual(await fitQuality(encode, 499), { blob: blob(500), fits: false });
});

test('dimensi diperkecil secukupnya', async () => {
  const encode = async (scale) => blob(1_000_000 * scale ** 1.6 + 500);
  for (const limit of [10_000, 200_000, 990_000]) {
    const { blob: result } = await fitScale(encode, limit);
    assert.ok(result.size <= limit && result.size > limit * 0.6, `${limit}: ${result.size}`);
  }
  assert.equal(await fitScale(async () => blob(1000), 500), null);
});

test('ZIP yang dibuat berisi file yang sama persis', async () => {
  const content = Buffer.from('Cek File '.repeat(20_000));
  const file = new File([content], 'Laporan ü 2026.txt', { lastModified: new Date(2026, 11, 30, 13, 45, 20).getTime() });
  const zip = await createZip(file);
  assert.ok(zip.size < content.length / 50);

  const { entries, complete } = await listZip(zip);
  assert.ok(complete);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, file.name);
  const opened = await openEntry(zip, entries[0], { max: 1e6 });
  assert.deepEqual(Buffer.from(await opened.arrayBuffer()), content);
  const head = new DataView(await zip.slice(0, 30).arrayBuffer());
  assert.equal(head.getUint32(14, true), crc32(content));
});

test('file di atas 4 GB ditolak dengan pesan jelas', () => (
  assert.rejects(createZip({ size: 5e9, name: 'a' }), (error) => error instanceof FileError && /4 GB/.test(error.message))));
