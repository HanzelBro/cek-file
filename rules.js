// Aturan tanda bahaya. Tiap tanda punya tingkat:
//   'bahaya'  satu saja cukup untuk menyarankan jangan pasang
//   'waspada' pada APK, dua atau lebih menjadi bahaya
//   'info'    ditampilkan, tetapi tidak mengubah hasil

const A = 'android.permission.';

const PERMISSION_RULES = [
  { any: ['RECEIVE_SMS', 'READ_SMS'], level: 'bahaya', title: 'Bisa membaca SMS',
    detail: 'Termasuk kode OTP dari bank dan dompet digital.' },
  { any: ['SEND_SMS'], level: 'waspada', title: 'Bisa mengirim SMS',
    detail: 'Bisa dipakai meneruskan kode OTP atau menyebar ke kontakmu, dan memakan pulsa.' },
  { any: ['SYSTEM_ALERT_WINDOW'], level: 'waspada', title: 'Bisa menutupi aplikasi lain',
    detail: 'Bisa menampilkan halaman login palsu di atas aplikasi bank.' },
  { any: ['REQUEST_INSTALL_PACKAGES'], level: 'waspada', title: 'Bisa meminta memasang aplikasi lain',
    detail: 'Sering dipakai untuk memasukkan aplikasi jahat kedua.' },
  { any: ['MANAGE_EXTERNAL_STORAGE'], level: 'waspada', title: 'Bisa membuka semua file di HP',
    detail: 'Termasuk foto, dokumen, dan foto KTP yang tersimpan.' },
  { any: ['READ_CALL_LOG', 'PROCESS_OUTGOING_CALLS'], level: 'waspada', title: 'Bisa melihat riwayat telepon',
    detail: 'Penipu bisa tahu siapa saja yang sering kamu hubungi.' },
  { any: ['CALL_PHONE', 'ANSWER_PHONE_CALLS'], level: 'waspada', title: 'Bisa mengendalikan telepon',
    detail: 'Bisa menelepon atau mengangkat panggilan tanpa kamu tekan.' },
  { any: ['FOREGROUND_SERVICE_MEDIA_PROJECTION'], level: 'waspada', title: 'Bisa meminta merekam layar',
    detail: 'PIN dan isi chat yang tampil di layar bisa ikut terekam.' },
  { any: ['READ_CONTACTS'], level: 'info', title: 'Bisa membaca kontak',
    detail: 'Nomor keluarga dan temanmu bisa disalin.' },
  { any: ['QUERY_ALL_PACKAGES'], level: 'info', title: 'Bisa melihat daftar aplikasi',
    detail: 'Termasuk aplikasi bank apa saja yang kamu pakai.' },
  { any: ['RECORD_AUDIO'], level: 'info', title: 'Bisa memakai mikrofon', detail: 'Wajar untuk aplikasi telepon atau perekam.' },
  { any: ['CAMERA'], level: 'info', title: 'Bisa memakai kamera', detail: 'Wajar untuk aplikasi foto atau pemindai.' },
  { any: ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION'], level: 'info', title: 'Bisa mengetahui lokasimu',
    detail: 'Wajar untuk peta atau ojek online.' },
  { any: ['RECEIVE_BOOT_COMPLETED'], level: 'info', title: 'Jalan sendiri saat HP dinyalakan',
    detail: 'Wajar untuk alarm atau chat, tidak untuk undangan.' },
];

const COMPONENT_RULES = [
  { any: ['BIND_ACCESSIBILITY_SERVICE'], level: 'bahaya', title: 'Bisa membaca layar dan menekan tombol sendiri',
    detail: 'Lewat layanan aksesibilitas, aplikasi bisa mengendalikan HP, termasuk aplikasi bank.' },
  { any: ['BIND_NOTIFICATION_LISTENER_SERVICE'], level: 'bahaya', title: 'Bisa membaca semua notifikasi',
    detail: 'Termasuk isi chat dan kode OTP yang muncul di notifikasi.' },
  { any: ['BIND_DEVICE_ADMIN'], level: 'bahaya', title: 'Bisa menjadi admin perangkat',
    detail: 'Bisa mengunci HP dan membuat aplikasinya sulit dihapus.' },
  { any: ['BIND_INPUT_METHOD'], level: 'waspada', title: 'Bisa menjadi papan ketik',
    detail: 'Semua yang kamu ketik bisa terbaca, termasuk kata sandi.' },
  { any: ['BIND_VPN_SERVICE'], level: 'waspada', title: 'Bisa mengalihkan koneksi internet',
    detail: 'Wajar hanya untuk aplikasi VPN atau pemblokir iklan.' },
];

// Kata yang dipakai penipu untuk menyamarkan aplikasi sebagai dokumen.
// Kata pendek harus berdiri sendiri, supaya "resi" tidak cocok dengan "President".
const LURE = /undangan|pernikahan|tilang|tagihan|pemilu|bansos|(?<![a-z])(?:resi|paket|kurir|etle|surat|foto|kpu|pajak)(?![a-z])/i;
const DOCUMENT = 'pdf|jpe?g|png|docx?|xlsx?|pptx?|txt|mp4';
const PROGRAM = 'apk|exe|scr|com|pif|bat|cmd|vbs|vbe|js|jse|wsf|wsh|hta|ps1|lnk|url|msi|msix|appx|jar|reg|cpl|chm';
const FAKE_EXTENSION = new RegExp(`\\.(?:${DOCUMENT})[\\W\\d_]*\\.(?:${PROGRAM})(?![a-z])`, 'i');
const DOCUMENT_EXTENSION = new RegExp(`\\.(?:${DOCUMENT})$`, 'i');
const PROGRAM_EXTENSION = new RegExp(`\\.(?:${PROGRAM})$`, 'i');

// Karakter pembalik arah tulisan bisa membuat "fdp.exe" tampil sebagai "exe.pdf".
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const REVERSED = /[\u202d\u202e]/;

export const plainName = (fileName) => fileName.replace(DIRECTION_MARKS, '');
export const isProgramName = (fileName) => PROGRAM_EXTENSION.test(plainName(fileName));

const finding = (level, title, detail) => ({ level, title, detail });

/** Tanda dari nama file yang isinya sudah pasti program. `type` contohnya "program Windows". */
export function nameFindings(fileName, type, lureLevel = 'bahaya') {
  const name = plainName(fileName);
  if (REVERSED.test(fileName) || FAKE_EXTENSION.test(name) || DOCUMENT_EXTENSION.test(name)) {
    return [finding('bahaya', 'Menyamar sebagai dokumen', `Nama filenya dibuat mirip PDF atau foto, padahal isinya ${type}.`)];
  }
  if (LURE.test(name)) {
    return [finding(lureLevel, 'Mengaku sebagai dokumen', `Undangan, foto, resi, dan surat tilang asli tidak dikirim sebagai ${type}.`)];
  }
  return [];
}

const ORDER = { bahaya: 0, waspada: 1, info: 2 };
const sorted = (findings) => findings.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
const worst = (findings, calm) => ['bahaya', 'waspada'].find((level) => findings.some((f) => f.level === level)) ?? calm;

/**
 * EXE hanya punya dua hasil: 'bahaya' atau 'waspada'. Tidak ada hasil netral,
 * karena tanpa daftar izin tidak ada dasar untuk bilang bahayanya tidak terlihat.
 */
export function assessExe(exe, fileName) {
  const findings = nameFindings(fileName, 'program Windows');
  if (exe.wantsAdmin) {
    findings.push(finding('info', 'Bisa meminta hak administrator', 'Kalau diizinkan, program ini bisa mengubah seluruh laptop. Installer asli juga sering memintanya.'));
  }
  findings.push(exe.signed
    ? finding('info', 'Ada tanda tangan digital', 'Keasliannya tidak diperiksa di sini. Nama pembuatnya bisa dilihat di Properties, tab Digital Signatures.')
    : finding('info', 'Tidak ada tanda tangan digital', 'Pembuatnya tidak bisa dipastikan. Banyak program gratis yang asli juga begitu.'));
  return { verdict: worst(findings, 'waspada'), findings };
}

/** Installer Windows (MSI, MSIX): sama seperti EXE, tetapi tanda tangannya tidak dibaca. */
export function assessInstaller(fileName) {
  const findings = [...nameFindings(fileName, 'installer Windows'),
    finding('info', 'File ini memasang program', 'Isi programnya tidak dinilai di sini.')];
  return { verdict: worst(findings, 'waspada'), findings };
}

const COMMANDS = {
  skrip: ['skrip', 'Bisa menjalankan perintah', 'Begitu dibuka, file ini bisa mengubah atau mengunduh sesuatu di laptop. Orang biasa hampir tidak pernah perlu menerimanya.'],
  pintasan: ['pintasan', 'Pintasan kiriman', 'Pintasan hanya berguna di laptop pembuatnya. Penipu memakainya untuk menjalankan perintah tersembunyi.'],
  jar: ['program Java', 'Program Java', 'Isinya bisa dijalankan seperti aplikasi, dan tidak dinilai di sini.'],
  disk: ['file disk', 'File disk tiruan', 'Kalau dibuka, muncul seperti flashdisk baru. Cara ini dipakai untuk menyelundupkan program.'],
  html: ['halaman web', 'Halaman web kiriman', 'Bisa menampilkan halaman login palsu. Jangan isi kata sandi, PIN, atau OTP di dalamnya.'],
};

export function assessCommand(kind, fileName, { runsShell = false } = {}) {
  const [type, title, detail] = COMMANDS[kind];
  const findings = nameFindings(fileName, type);
  if (runsShell) findings.push(finding('bahaya', 'Menjalankan perintah tersembunyi', 'Pintasan ini membuka alat perintah Windows, bukan dokumen.'));
  findings.push(finding('waspada', title, detail));
  return { verdict: worst(findings), findings };
}

export function assessOffice(found) {
  const findings = [];
  const add = (...args) => findings.push(finding(...args));
  if (found.macro && found.autoRun) {
    add('bahaya', 'Makro berjalan otomatis', 'Dokumen ini berisi program kecil yang jalan sendiri saat dibuka. Jangan tekan Enable Content.');
  } else if (found.macro) {
    add('waspada', 'Berisi makro', 'Ada program kecil di dalam dokumen. Wajar untuk sebagian file kantor, tapi jangan tekan Enable Content sebelum yakin.');
  }
  if (found.program) add('bahaya', 'Ada program di dalam dokumen', 'File program ditempelkan di dalam dokumen ini. Jangan klik ikon di dalamnya.');
  else if (found.attachment) add('waspada', 'Ada file lain di dalam dokumen', 'Jangan klik ikon file di dalamnya sebelum memastikan ke pengirimnya.');
  if (found.remoteTemplate) add('waspada', 'Mengambil isi dari internet', 'Dokumen ini memuat templat dari alamat lain saat dibuka. Cara ini bisa dipakai menyusupkan makro.');
  if (found.locked) add('waspada', 'Dikunci kata sandi', 'Isinya tidak bisa diperiksa. Pastikan kata sandinya memang dari pengirim yang kamu kenal.');
  if (found.unreadable) add('waspada', 'Sebagian isi tidak terbaca', 'Susunannya rusak atau sengaja disembunyikan, jadi pemeriksaannya tidak lengkap.');
  return { verdict: worst(findings, 'netral'), findings: sorted(findings) };
}

export function assessPdf(found) {
  const findings = [];
  const add = (...args) => findings.push(finding(...args));
  if (found.launch) add('bahaya', 'Mencoba membuka program', 'PDF biasa tidak perlu menjalankan program lain.');
  if (found.program) add('bahaya', 'Ada program di dalam PDF', 'File program ditempelkan di dalam PDF ini. Jangan buka lampirannya.');
  else if (found.attachment) add('waspada', 'Ada file lain di dalam PDF', 'Faktur elektronik kadang begitu. Jangan buka lampirannya sebelum yakin.');
  if (found.script) add('waspada', 'Berisi skrip', 'Wajar untuk formulir isian, tidak untuk undangan atau resi.');
  if (found.locked) add('waspada', 'Dikunci kata sandi', 'Sebagian isinya tidak bisa diperiksa. Tagihan bank asli sering begini, jadi pastikan pengirimnya.');
  if (found.unreadable) add('waspada', 'Sebagian isi tidak terbaca', 'File ini terlalu besar atau susunannya tidak biasa, jadi pemeriksaannya tidak lengkap.');
  return { verdict: worst(findings, 'netral'), findings: sorted(findings) };
}

/** `items`: hasil pemeriksaan tiap isi ZIP, `{ name, verdict, findings }`. */
export function assessZip({ items, locked, lockedPrograms, skipped }) {
  const findings = [];
  const groups = new Map();
  for (const { name, verdict, findings: inner } of items) {
    if (verdict !== 'bahaya' && verdict !== 'waspada') continue;
    const main = inner.find((f) => f.level === 'bahaya') ?? inner.find((f) => f.level === 'waspada')
      ?? { title: 'Berisi program', detail: 'Isi programnya tidak dinilai di sini. Jangan jalankan sebelum yakin.' };
    const key = verdict + main.title;
    if (!groups.has(key)) groups.set(key, { level: verdict, title: main.title, detail: main.detail, names: [] });
    groups.get(key).names.push(plainName(name));
  }
  for (const { level, title, detail, names } of groups.values()) {
    findings.push(finding(level, title, `${detail} Ditemukan di: ${listNames(names)}.`));
  }
  if (lockedPrograms.length) {
    findings.push(finding('bahaya', 'Program di dalam ZIP terkunci', `Kata sandi dipakai supaya isinya tidak bisa diperiksa. Ditemukan: ${listNames(lockedPrograms.map(plainName))}.`));
  } else if (locked) {
    findings.push(finding('waspada', 'Dikunci kata sandi', 'Isinya tidak bisa diperiksa. Pastikan kata sandinya memang dari pengirim yang kamu kenal.'));
  }
  if (skipped) findings.push(finding('waspada', 'Sebagian isi belum diperiksa', 'Isinya rusak, terlalu banyak, atau terlalu besar. Ekstrak lalu periksa filenya satu per satu.'));
  return { verdict: worst(findings, 'netral'), findings: sorted(findings) };
}

const listNames = (names) => names.slice(0, 3).map((name) => `"${name}"`).join(', ')
  + (names.length > 3 ? `, dan ${names.length - 3} lainnya` : '');

export const nestedArchive = () => ({
  verdict: 'waspada',
  findings: [finding('waspada', 'Arsip di dalam ZIP', 'Isi arsip yang di dalam tidak diperiksa. Ekstrak, lalu periksa arsip itu secara terpisah.')],
});

/** Jenis yang isinya tidak diperiksa mendalam. */
export function assessOther(kind) {
  const detail = kind === 'arsip' ? 'Cek File belum bisa membuka arsip ini. Ekstrak tanpa membuka isinya, lalu periksa filenya satu per satu.'
    : kind ? 'Isinya sesuai dengan namanya, tapi tidak diperiksa lebih dalam.'
    : 'Cek File tidak mengenali isi file ini.';
  return { verdict: 'belum', findings: [finding('info', kind ? 'Hanya jenisnya yang diperiksa' : 'Jenisnya tidak dikenali', detail)] };
}

export function withMismatch(result, label) {
  const mismatch = finding('waspada', 'Isi dan nama tidak cocok', label
    ? `Isi sebenarnya: ${label}. Bisa karena salah simpan, bisa juga sengaja disamarkan.`
    : 'Isinya tidak sesuai dengan akhiran namanya. Bisa karena rusak, bisa juga sengaja disamarkan.');
  const findings = sorted([mismatch, ...result.findings.filter((f) => f.title !== 'Hanya jenisnya yang diperiksa')]);
  return { ...result, verdict: worst(findings), findings };
}

export function assess(apk, fileName) {
  const findings = nameFindings(fileName, 'aplikasi Android', 'waspada');
  const add = (...args) => findings.push(finding(...args));

  if (apk.tampered) {
    add('waspada', 'Isi file tidak wajar', 'Susunannya menyimpang dari APK biasa. Cara ini sering dipakai untuk menghindari pemeriksaan.');
  }

  const has = (list, rule) => rule.any.some((name) => list.includes(A + name));
  for (const rule of COMPONENT_RULES) if (has(apk.componentPermissions, rule)) add(rule.level, rule.title, rule.detail);
  for (const rule of PERMISSION_RULES) if (has(apk.permissions, rule)) add(rule.level, rule.title, rule.detail);

  // Di bawah target 23 (Android 6), semua izin diminta sekaligus saat pemasangan.
  if (apk.targetSdk < 23 && findings.some((f) => PERMISSION_RULES.some((r) => r.title === f.title))) {
    add('waspada', 'Dibuat untuk Android lama', 'Semua izinnya diminta sekaligus saat dipasang, bukan satu per satu.');
  }
  if (!apk.hasLauncher && !apk.isSplit) {
    add('waspada', 'Tidak punya ikon', 'Setelah dipasang, aplikasi ini tidak muncul di daftar aplikasi sehingga sulit ditemukan.');
  }

  const count = (level) => findings.filter((f) => f.level === level).length;
  const verdict = count('bahaya') > 0 || count('waspada') >= 2 ? 'bahaya' : count('waspada') === 1 ? 'waspada' : 'netral';
  return { verdict, findings: sorted(findings) };
}
