import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readApk } from '../apk.js';
import { FileError } from '../common.js';
import { assess } from '../rules.js';
import { apk, axml, manifest, zip } from './buat-apk.js';

const check = async (blob, name = 'app.apk') => assess(await readApk(blob), name);
const titles = (result) => result.findings.map((f) => f.title);

for (const utf8 of [false, true]) {
  test(`membaca manifest ${utf8 ? 'UTF-8' : 'UTF-16'}`, async () => {
    const info = await readApk(apk({ permissions: ['INTERNET', 'READ_SMS'], services: ['BIND_ACCESSIBILITY_SERVICE'] }, { utf8 }));
    assert.deepEqual(info, {
      packageName: 'com.contoh.app', versionName: '1.0', targetSdk: 34, hasLauncher: true, isSplit: false, tampered: false,
      permissions: ['android.permission.INTERNET', 'android.permission.READ_SMS'],
      componentPermissions: ['android.permission.BIND_ACCESSIBILITY_SERVICE'],
    });
  });
}

test('string panjang terbaca', async () => {
  for (const utf8 of [false, true]) {
    const pkg = 'com.' + 'a'.repeat(300);
    assert.equal((await readApk(apk({ pkg }, { utf8 }))).packageName, pkg);
  }
});

test('trik malware tetap terbaca dan ditandai', async () => {
  const cases = {
    'metode kompresi palsu, isi deflate': [{}, { method: 1234, realMethod: 8 }],
    'metode kompresi palsu, isi mentah': [{}, { method: 1234, realMethod: 0 }],
    'tanda terenkripsi palsu': [{}, { flags: 1 }],
    'chunk sampah': [{ junk: true }, {}],
    'header XML palsu': [{ badHeader: true }, {}],
  };
  for (const [name, [xmlOptions, zipOptions]] of Object.entries(cases)) {
    const info = await readApk(apk({ permissions: ['READ_SMS'] }, xmlOptions, zipOptions));
    assert.deepEqual(info.permissions, ['android.permission.READ_SMS'], name);
    assert.equal(info.tampered, true, name);
  }
  const hidden = await readApk(apk({ permissions: ['READ_SMS'] }, { hideNames: true }));
  assert.deepEqual(hidden.permissions, ['android.permission.READ_SMS'], 'nama atribut dikosongkan');
});

test('manifest tanpa kompresi bukan kejanggalan', async () => {
  assert.equal((await readApk(apk({}, {}, { method: 0 }))).tampered, false);
});

test('file salah atau rusak ditolak dengan pesan jelas', async () => {
  const good = Buffer.from(await apk().arrayBuffer());
  const cases = [
    [new Blob([]), /bukan APK/],
    [new Blob(['bukan zip']), /bukan APK/],
    [new Blob([good.subarray(0, good.length - 40)]), /bukan APK/],
    [new Blob([zip({ 'word/document.xml': Buffer.from('x') })]), /bukan aplikasi Android/],
    [new Blob([zip({ 'AndroidManifest.xml': Buffer.alloc(0) })]), /kosong atau rusak/],
    [new Blob([zip({ 'AndroidManifest.xml': Buffer.from('<manifest/>') })]), /tidak bisa dibaca/],
    [new Blob([zip({ 'AndroidManifest.xml': Buffer.alloc(21 * 1024 * 1024) })]), /terlalu besar/],
  ];
  for (const [blob, message] of cases) {
    await assert.rejects(readApk(blob), (e) => e instanceof FileError && message.test(e.message), String(message));
  }
});

test('manifest acak tidak membuat macet atau error tak terduga', async () => {
  const base = axml(manifest({ permissions: ['READ_SMS'], services: ['BIND_VPN_SERVICE'] }));
  let seed = 7;
  const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let i = 0; i < 3000; i++) {
    const bytes = Buffer.from(base);
    for (let j = 0; j < 4; j++) bytes[random(bytes.length)] = random(256);
    try { await readApk(new Blob([zip({ 'AndroidManifest.xml': bytes }, { method: 0 })])); }
    catch (e) { assert.ok(e instanceof FileError, `${i}: ${e.stack}`); }
  }
});

test('penilaian', async () => {
  const cases = [
    ['netral', {}, 'app.apk'],
    ['netral', { permissions: ['INTERNET', 'CAMERA', 'READ_CONTACTS', 'ACCESS_FINE_LOCATION'] }, 'app.apk'],
    ['waspada', { permissions: ['SYSTEM_ALERT_WINDOW'] }, 'app.apk'],
    ['waspada', {}, 'Undangan Pernikahan.apk'],
    ['waspada', { launcher: false }, 'app.apk'],
    ['bahaya', { permissions: ['SEND_SMS'] }, 'Undangan Pernikahan.apk'],
    ['bahaya', { permissions: ['RECEIVE_SMS'] }, 'app.apk'],
    ['bahaya', { services: ['BIND_ACCESSIBILITY_SERVICE'] }, 'app.apk'],
    ['bahaya', { services: ['BIND_NOTIFICATION_LISTENER_SERVICE'] }, 'app.apk'],
    ['bahaya', { receivers: ['BIND_DEVICE_ADMIN'] }, 'app.apk'],
    ['bahaya', { permissions: ['CALL_PHONE'], targetSdk: 22 }, 'app.apk'],
    ['bahaya', {}, 'surat.pdf.apk'],
  ];
  for (const [verdict, options, name] of cases) {
    const result = await check(apk(options), name);
    assert.equal(result.verdict, verdict, `${name} ${JSON.stringify(options)} -> ${titles(result)}`);
  }
});

test('temuan paling berbahaya tampil lebih dulu', async () => {
  const { findings } = await check(apk({ permissions: ['CAMERA', 'SEND_SMS', 'READ_SMS'] }));
  assert.deepEqual(findings.map((f) => f.level), ['bahaya', 'waspada', 'info']);
});
