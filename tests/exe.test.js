import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FileError } from '../common.js';
import { readExe } from '../exe.js';
import { assessExe, plainName } from '../rules.js';
import { exe } from './buat-exe.js';

const blob = (options) => new Blob([exe(options)]);

test('membaca tanda tangan dan permintaan hak administrator', async () => {
  for (const bits of [32, 64]) {
    for (const signed of [false, true]) {
      for (const [level, wantsAdmin] of [[null, false], ['asInvoker', false], ['requireAdministrator', true], ['highestAvailable', true]]) {
        assert.deepEqual(await readExe(blob({ bits, signed, level })), { signed, wantsAdmin }, `${bits} ${signed} ${level}`);
      }
    }
  }
  assert.equal((await readExe(blob({ level: 'requireAdministrator', utf16: true }))).wantsAdmin, true);
});

test('tanda tangan di luar file tidak dihitung', async () => {
  const cut = exe({ signed: true });
  assert.equal((await readExe(new Blob([cut.subarray(0, cut.length - 32)]))).signed, false);
});

test('EXE rusak ditolak dengan pesan jelas', async () => {
  for (const bytes of [Buffer.from('MZ'), Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]), exe().subarray(0, 0x90), exe().subarray(0, 0x120)]) {
    await assert.rejects(readExe(new Blob([bytes])), (e) => e instanceof FileError && /rusak atau terpotong/.test(e.message));
  }
});

test('EXE acak tidak membuat macet atau error tak terduga', async () => {
  const base = exe({ level: 'requireAdministrator', signed: true });
  let seed = 11;
  const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let i = 0; i < 3000; i++) {
    const bytes = Buffer.from(base);
    for (let j = 0; j < 4; j++) bytes[random(0x500)] = random(256);
    try { await readExe(new Blob([bytes])); }
    catch (e) { assert.ok(e instanceof FileError, `${i}: ${e.stack}`); }
  }
});

test('penilaian EXE: tidak pernah netral', () => {
  const cases = {
    bahaya: ['invoice.pdf.exe', 'foto.jpg      .exe', 'surat.pdf(1).exe', 'laporan.docx.scr', 'invoice.pdf',
      'Undangan Pernikahan.exe', 'RESI_JNE.exe', 'surat-tilang.exe', 'tagihan\u202efdp.exe', 'data\u202efdp.exe'],
    waspada: ['setup.exe', 'PresidentGame.exe', 'ResizeImage.exe', 'Beetle.exe', 'pdf-reader.exe', 'app.pdf.example.exe'],
  };
  for (const [verdict, names] of Object.entries(cases)) {
    for (const name of names) {
      for (const signed of [false, true]) {
        for (const wantsAdmin of [false, true]) assert.equal(assessExe({ signed, wantsAdmin }, name).verdict, verdict, name);
      }
    }
  }
});

test('nama yang ditampilkan tidak bisa dibalik arahnya', () => {
  assert.equal(plainName('data\u202efdp.exe'), 'datafdp.exe');
});
