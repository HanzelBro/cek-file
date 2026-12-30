import { FileError, formatSize, make } from './common.js';
import { inspect } from './inspect.js';
import { plainName } from './rules.js';

const $ = (id) => document.getElementById(id);
const rambu = $('rambu');
const input = $('file');

const PROGRAM = {
  bahaya: {
    symbol: 'STOP', title: 'Jangan jalankan file ini',
    text: 'File ini punya tanda penipuan. Hapus filenya, dan jangan teruskan ke orang lain.',
  },
  waspada: {
    symbol: '!', title: 'Belum bisa dipastikan',
    text: 'Isi program tidak bisa dinilai di sini. Jangan jalankan sebelum mengikuti langkah di bawah.',
    // Penerima pesan tidak melihat halaman ini, jadi "langkah di bawah" diganti dengan langkahnya.
    share: 'Isi program tidak bisa dinilai Cek File. Jangan jalankan dulu. Pindai dengan Microsoft Defender, dan lebih baik unduh ulang dari situs resminya.',
  },
};
const MESSAGES = {
  apk: {
    bahaya: {
      symbol: 'STOP', title: 'Jangan pasang aplikasi ini',
      text: 'File ini punya tanda bahaya. Hapus filenya, dan jangan teruskan ke orang lain.',
    },
    waspada: {
      symbol: '!', title: 'Hati-hati, jangan pasang dulu',
      text: 'Ada hal yang mencurigakan. Tanyakan ke pengirimnya lewat telepon, bukan lewat chat.',
    },
    netral: {
      title: 'Tidak ada tanda bahaya yang dikenali',
      text: 'Ini bukan jaminan aman. Pasang hanya kalau kamu memang mencari aplikasi ini dan kenal sumbernya.',
    },
  },
  exe: PROGRAM,
  installer: PROGRAM,
};
const FILE_MESSAGES = {
  bahaya: {
    symbol: 'STOP', title: 'Jangan buka file ini',
    text: 'File ini punya tanda bahaya. Hapus filenya, dan jangan teruskan ke orang lain.',
  },
  waspada: {
    symbol: '!', title: 'Hati-hati, jangan buka dulu',
    text: 'Ada hal yang perlu dipastikan. Tanyakan ke pengirimnya lewat telepon, bukan lewat chat.',
  },
  netral: {
    title: 'Tidak ada tanda bahaya yang dikenali',
    text: 'Ini bukan jaminan aman. Buka hanya kalau kamu kenal pengirimnya dan memang menunggu file ini.',
  },
  belum: {
    title: 'Belum bisa dipastikan',
    text: 'Isi jenis file ini tidak diperiksa mendalam. Buka hanya kalau kamu kenal pengirimnya dan memang menunggu file ini.',
  },
};

const PROGRAM_NOTE = 'EXE dan installer tidak punya daftar izin. Cek File hanya melihat nama file dan sedikit tanda di luarnya. Isi programnya tidak dinilai.';
const NOTES = {
  apk: 'Cek File membaca daftar izin, bukan isi programnya. Malware baru bisa saja lolos, dan aplikasi asli juga bisa meminta izin besar. Untuk aplikasi asli, pasang dari Play Store, bukan dari file kiriman.',
  exe: PROGRAM_NOTE,
  installer: PROGRAM_NOTE,
  pdf: 'Yang dicari: skrip, perintah membuka program, dan file yang ditempelkan. Tautan di dalam PDF tidak diperiksa, jadi jangan isi kata sandi di situs yang dibukanya.',
  office: 'Yang dicari: makro, file yang ditempelkan, dan templat dari internet. Tautan dan isi tulisannya tidak diperiksa.',
  zip: 'Isi ZIP diperiksa satu tingkat. Setelah diekstrak, file yang kamu ragukan bisa diperiksa lagi satu per satu.',
};
const OTHER_NOTE = 'Untuk jenis ini, Cek File hanya mencocokkan isi dengan namanya. Celah keamanan di dalam file tidak dicari.';

const LEVELS = { bahaya: 'Bahaya', waspada: 'Waspada', info: 'Info' };

let latest = 0;
let shareText = '';

async function check(file) {
  const run = ++latest;
  const fileName = plainName(file.name);
  show({ state: 'memeriksa', title: 'Memeriksa file', text: 'Tunggu sebentar.', fileName });
  input.disabled = true;
  try {
    const result = await inspect(file, file.name);
    if (run === latest) showResult(file, result);
  } catch (error) {
    if (run !== latest) return;
    if (!(error instanceof FileError)) console.error(error);
    show({
      state: 'galat', title: 'File ini tidak bisa diperiksa', fileName,
      text: error instanceof FileError ? error.message
        : error.name === 'NotReadableError' ? 'Filenya tidak bisa dibuka. Unduh ulang, lalu coba lagi.'
        : 'Terjadi kesalahan saat membaca file. Anggap belum aman dan jangan dibuka.',
    });
  } finally {
    if (run === latest) input.disabled = false;
  }
}

function show({ state, symbol = '', title, text, fileName }) {
  rambu.dataset.keadaan = state;
  $('simbol').textContent = symbol;
  $('judul').textContent = title;
  $('keterangan').textContent = text;
  $('nama-file').textContent = fileName;
  $('nama-file').hidden = false;
  $('label-pilih').textContent = state === 'memeriksa' ? 'Memeriksa' : 'Periksa file lain';
  $('status').textContent = '';
  $('bagikan').hidden = true;
  $('hasil').hidden = true;
  document.title = `${title} | Cek File`;
  if (state !== 'memeriksa') {
    $('judul').focus();
    rambu.scrollIntoView({ block: 'nearest' }); // rambu tetap utuh walau halaman sedang tergulir
  }
}

function showResult(file, { kind, label, verdict, findings, facts }) {
  const { symbol, title, text, share = text } = (MESSAGES[kind] ?? FILE_MESSAGES)[verdict];
  const program = kind === 'exe' || kind === 'installer';
  const fileName = plainName(file.name);

  $('temuan').replaceChildren(...findings.map((finding) => {
    const item = document.createElement('li');
    item.dataset.tingkat = finding.level;
    item.append(make('span', LEVELS[finding.level], 'tingkat'), make('strong', finding.title), make('p', finding.detail));
    return item;
  }));
  $('temuan').hidden = findings.length === 0;
  $('tanpa-temuan').hidden = findings.length > 0;

  $('lanjutan').hidden = kind === 'apk' || verdict !== 'waspada';
  $('langkah-program').hidden = !program;
  $('langkah-dokumen').hidden = program;
  $('catatan').textContent = NOTES[kind] ?? OTHER_NOTE;
  $('data-file').replaceChildren(...[['Jenis', label], ...facts, ['Ukuran', formatSize(file.size)]]
    .flatMap(([term, value]) => [make('dt', term), make('dd', value)]));

  const reasons = findings.filter((f) => f.level !== 'info').map((f) => `- ${f.title}. ${f.detail}`);
  shareText = [`Hasil Cek File untuk "${fileName}": ${title}.`, ...reasons, share].join('\n');

  show({ state: verdict, symbol, title, text, fileName });
  $('bagikan').hidden = false;
  $('hasil').hidden = false;
}

input.addEventListener('change', () => {
  const file = input.files[0];
  if (file) check(file);
  input.value = ''; // supaya file yang sama bisa dipilih lagi
});

$('bagikan').addEventListener('click', async () => {
  try {
    if (navigator.share) {
      await navigator.share({ text: shareText });
    } else {
      await navigator.clipboard.writeText(shareText);
      $('status').textContent = 'Hasil tersalin. Tempel di chat.';
    }
  } catch (error) {
    if (error.name !== 'AbortError') $('status').textContent = 'Hasil gagal dibagikan. Coba lagi.';
  }
});

// Seret file ke mana saja di halaman.
let dragDepth = 0;
const setDragging = (on) => rambu.classList.toggle('seret', on);
addEventListener('dragenter', () => { dragDepth++; setDragging(true); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; setDragging(false); } });
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  setDragging(false);
  const file = event.dataTransfer.files[0];
  if (file && !input.disabled) check(file);
});

// File yang dibagikan dari aplikasi lain dititipkan service worker di cache (lihat sw.js).
async function takeSharedFile() {
  if (!new URLSearchParams(location.search).has('dibagikan')) return;
  history.replaceState(null, '', location.pathname);
  const cache = await caches.open('dibagikan');
  const response = await cache.match('file');
  if (!response) return;
  const name = decodeURIComponent(response.headers.get('x-nama') ?? '') || 'file';
  const file = new File([await response.blob()], name);
  await cache.delete('file');
  check(file);
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((error) => console.warn('Mode offline tidak aktif:', error));
  takeSharedFile();
}
