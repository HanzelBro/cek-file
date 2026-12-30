import { FileError, formatSize, make } from './common.js';
import { compressPhoto } from './foto.js';
import { signature } from './inspect.js';
import { compressOffice, isOffice } from './kompres-office.js';
import { plainName } from './rules.js';
import { createZip, listZip } from './zip.js';

const $ = (id) => document.getElementById(id);
const form = $('pengaturan');
const input = $('file');
const custom = $('ukuran-lain');

const QUALITY = { tinggi: 0.85, sedang: 0.7, rendah: 0.5 };
const MIN_SAVING = 0.99; // hemat di bawah 1% tidak ada gunanya

let files = [];
let busy = false;
let links = [];

/** Pilihan pengguna, atau null kalau ukuran yang diketik belum benar. */
function readChoice() {
  const value = new FormData(form).get('target');
  if (QUALITY[value]) return { quality: QUALITY[value] };
  if (value === 'lain' && !custom.reportValidity()) return null;
  const kb = value === 'lain' ? custom.valueAsNumber * Number($('satuan').value) : Number(value);
  // 1 KB dihitung 1.000 byte, supaya lolos di situs yang memakai hitungan mana pun.
  return { limit: kb * 1000, label: kb >= 1000 ? `${(kb / 1000).toLocaleString('id')} MB` : `${kb} KB` };
}

async function run(selected) {
  const choice = readChoice();
  if (busy || !choice || selected.length === 0) return;
  files = selected;
  links.forEach((url) => URL.revokeObjectURL(url));
  links = [];
  $('hasil').hidden = false;

  const items = files.map((file) => {
    const item = make('li', '');
    item.append(make('strong', plainName(file.name)), make('p', 'Menunggu giliran.'));
    return item;
  });
  $('daftar').replaceChildren(...items);
  $('hasil').scrollIntoView({ block: 'start' });

  // Satu per satu, supaya memori HP tidak penuh.
  await work(async () => {
    for (const [i, file] of files.entries()) {
      $('status').textContent = files.length > 1 ? `Mengecilkan file ${i + 1} dari ${files.length}.` : 'Mengecilkan file.';
      await attempt(items[i], file, () => compress(items[i], file, choice));
    }
    $('status').textContent = files.length > 1 ? `Selesai. ${files.length} file sudah diproses.` : 'Selesai.';
  });
}

/** Mengunci tombol selama `job` berjalan, supaya dua pekerjaan berat tidak berebut memori. */
async function work(job) {
  busy = true;
  document.body.classList.add('sibuk');
  input.disabled = $('ulangi').disabled = true;
  $('label-pilih').textContent = 'Sedang mengecilkan';
  await job();
  $('label-pilih').textContent = 'Pilih file lain';
  $('ulangi').hidden = false;
  input.disabled = $('ulangi').disabled = false;
  document.body.classList.remove('sibuk');
  busy = false;
  // Tombol yang dinonaktifkan kehilangan fokus. Pengguna keyboard dilanjutkan ke hasil.
  if (document.activeElement === document.body) $('judul-hasil').focus({ preventScroll: true });
}

async function attempt(item, file, job) {
  fill(item, file, 'Sedang dikecilkan', '');
  try {
    await job();
  } catch (error) {
    if (!(error instanceof FileError)) console.error(error);
    fill(item, file, 'Tidak dikecilkan', error instanceof FileError ? error.message
      : error.name === 'NotReadableError' ? 'Filenya tidak bisa dibuka. Pilih ulang, lalu coba lagi.'
      : 'Terjadi kesalahan. File aslimu tidak berubah.');
  }
}

async function compress(item, file, choice) {
  if (file.size === 0) throw new FileError('File ini kosong.');
  const kind = signature(new Uint8Array(await file.slice(0, 2048).arrayBuffer()));
  const zip = kind === 'zip' ? await listZip(file) : null;
  const office = zip && isOffice(zip);
  if (!office && !['gambar', 'pdf', 'media'].includes(kind)) return compressOther(item, file);

  if (choice.limit && file.size <= choice.limit) {
    const location = office || kind === 'pdf' ? '' : ' Data lokasi di dalamnya, kalau ada, juga masih utuh.';
    fill(item, file, `Sudah di bawah ${choice.label}`, `Tidak perlu dikecilkan, jadi filenya tidak diubah.${location}`);
    return;
  }
  if (kind === 'gambar') return compressImage(item, file, choice);
  if (kind === 'media') return compressMovie(item, file, choice);

  const progress = (done, total) => { item.lastChild.textContent = `Gambar ${done} dari ${total}.`; };
  const result = office ? await compressOffice(file, zip, choice, progress)
    : await (await import('./kompres-pdf.js')).compressPdf(file, choice, progress);
  showDocument(item, file, choice, result);
}

async function compressOther(item, file) {
  const blob = await createZip(file);
  if (blob.size > file.size * MIN_SAVING) {
    fill(item, file, 'Tidak bisa dikecilkan lagi', 'Jenis file ini biasanya sudah terkompresi. Pakai file aslinya saja.');
  } else {
    fill(item, file, saving(file, blob), 'Dijadikan ZIP. Isinya sama persis setelah diekstrak.', [download(blob, `${baseName(file)}.zip`)]);
  }
}

async function compressImage(item, file, choice) {
  const photo = await compressPhoto(file, choice);
  const { smaller } = photo;
  const notes = [`Disimpan sebagai ${photo.extension === 'webp' ? 'WebP' : 'JPG'}. Data lokasi dan kamera dihapus.`];
  if (photo.flattened) notes.push('Browser ini tidak bisa menyimpan latar transparan, jadi latarnya menjadi putih.');
  const name = `${baseName(file)}-kecil.${photo.extension}`;

  if (photo.fits) return showResult(item, file, choice, photo.blob, name, notes.join(' '));
  askSmaller(item, file, choice, photo.blob, name, smaller && {
    question: 'Perkecil dimensinya?',
    changes: 'dimensi',
    detail: `Supaya muat, dimensinya perlu turun dari ${photo.width} × ${photo.height} menjadi ${smaller.width} × ${smaller.height}. Hasilnya ${formatSize(smaller.blob.size)}.`,
    run: () => showResult(item, file, choice, smaller.blob, name, `Dimensi menjadi ${smaller.width} × ${smaller.height}. ${notes.join(' ')}`),
  });
}

function showDocument(item, file, choice, result) {
  const { blob, images, fits, smaller } = result;
  const name = `${baseName(file)}-kecil${file.name.match(/\.[^.]*$/)?.[0] ?? '.pdf'}`;
  const note = 'Hanya gambar di dalamnya yang dikecilkan. Teksnya tidak berubah.';
  if (images === 0 && blob.size > file.size * MIN_SAVING) {
    fill(item, file, 'Tidak bisa dikecilkan lagi', 'Tidak ada foto di dalamnya yang bisa dikecilkan. Pakai file aslinya saja.');
  } else if (fits) {
    showResult(item, file, choice, blob, name, note);
  } else {
    askSmaller(item, file, choice, blob, name, smaller && {
      question: 'Perkecil resolusi gambarnya?',
      changes: 'resolusi',
      detail: 'Supaya muat, resolusi gambar di dalamnya perlu diturunkan. Teksnya tetap tajam, tapi gambarnya bisa kurang jelas kalau diperbesar.',
      run: async () => showDocument(item, file, choice, await smaller()),
    });
  }
}

async function compressMovie(item, file, choice) {
  const { compressMedia } = await import('./kompres-media.js');
  const stop = new AbortController();
  const button = make('button', 'Batalkan', 'tombol-kedua');
  button.type = 'button';
  button.addEventListener('click', () => { button.disabled = true; stop.abort(); });
  fill(item, file, 'Sedang dikecilkan', 'Video panjang bisa makan waktu beberapa menit. Biarkan halaman ini terbuka.', [button]);
  const title = item.querySelector('.ringkas');
  const onProgress = (part) => { title.textContent = `Sedang dikecilkan, ${Math.floor(part * 100)}%`; };

  const result = await compressMedia(file, choice, { onProgress, signal: stop.signal });
  if (result.scaled) {
    const { from, to } = result.scaled;
    askSmaller(item, file, choice, null, '', {
      question: 'Perkecil dimensinya?',
      detail: `Supaya muat, dimensi videonya perlu turun dari ${from.width} × ${from.height} menjadi ${to.width} × ${to.height}.`,
      run: () => compressMovie(item, file, { ...choice, scaleAllowed: true }),
    });
    return;
  }
  const name = `${baseName(file)}-kecil.${result.extension}`;
  if (result.fits) showResult(item, file, choice, result.blob, name, result.notes.join(' '));
  else askSmaller(item, file, choice, result.blob, name, null);
}

function showResult(item, file, choice, blob, name, note) {
  if (blob.size <= file.size * MIN_SAVING) {
    fill(item, file, saving(file, blob), note, [download(blob, name)]);
  } else {
    fill(item, file, 'Tidak jadi lebih kecil', `Hasilnya sama atau lebih besar dari aslinya. Pakai file aslinya${choice.quality > QUALITY.rendah ? ', atau pilih mutu yang lebih rendah' : ''}.`);
  }
}

/** Batasnya belum tercapai. `offer` adalah cara yang perlu persetujuan pengguna, atau null kalau sudah tidak ada. */
function askSmaller(item, file, choice, blob, name, offer) {
  const helps = blob && blob.size <= file.size * MIN_SAVING;
  const actions = helps ? [download(blob, name, offer ? `Unduh tanpa ubah ${offer.changes}` : 'Unduh yang terkecil')] : [];
  const now = helps ? `Sejauh ini ukurannya baru turun ke ${formatSize(blob.size)}. ` : '';
  if (!offer) {
    fill(item, file, `Belum bisa di bawah ${choice.label}`, `${now}Batas ini terlalu kecil untuk file ini.`, actions);
    return;
  }
  const button = make('button', offer.question.replace('?', ''), 'tombol-utama');
  button.type = 'button';
  button.addEventListener('click', async () => {
    if (busy) return;
    await work(() => attempt(item, file, offer.run));
    $('status').textContent = 'Selesai.';
    item.querySelector('a, button')?.focus({ preventScroll: true });
  });
  fill(item, file, `Belum di bawah ${choice.label}. ${offer.question}`, now + offer.detail, [button, ...actions]);
}

const baseName = (file) => plainName(file.name).replace(/\.[^.]*$/, '') || 'file';
const saving = (file, blob) => `${formatSize(file.size)} menjadi ${formatSize(blob.size)}, hemat ${Math.floor((1 - blob.size / file.size) * 100)}%`;

function fill(item, file, title, text, actions = []) {
  item.replaceChildren(make('strong', plainName(file.name)), make('p', title, 'ringkas'), make('p', text));
  if (actions.length) {
    const row = make('div', '', 'tombol');
    row.append(...actions);
    item.append(row);
  }
}

function download(blob, name, text = 'Unduh hasil') {
  const link = make('a', text, text === 'Unduh hasil' ? 'tombol-utama' : 'tombol-kedua');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.setAttribute('aria-label', `${text}: ${name}`);
  links.push(link.href);
  return link;
}

// Ukuran yang salah ketik diberi tahu sebelum pengguna memilih file.
input.addEventListener('click', (event) => { if (!readChoice()) event.preventDefault(); });
input.addEventListener('change', () => {
  const selected = [...input.files];
  input.value = ''; // supaya file yang sama bisa dipilih lagi
  run(selected);
});
form.addEventListener('submit', (event) => { event.preventDefault(); run(files); });
for (const field of [custom, $('satuan')]) field.addEventListener('focus', () => { $('target-lain').checked = true; });

let dragDepth = 0;
const setDragging = (on) => $('rambu').classList.toggle('seret', on);
addEventListener('dragenter', () => { dragDepth++; setDragging(true); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; setDragging(false); } });
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  setDragging(false);
  run([...event.dataTransfer.files]);
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((error) => console.warn('Mode offline tidak aktif:', error));
}
