// Membuat halaman bisa dibuka offline, dan menerima file dari menu Bagikan di Android.
const SHELL = 'halaman-v5';
const FILES = ['./', 'kompres.html', 'style.css', 'app.js', 'apk.js', 'cfb.js', 'common.js', 'exe.js', 'foto.js',
  'inspect.js', 'jpeg.js', 'kompres.js', 'kompres-media.js', 'kompres-office.js', 'kompres-pdf.js', 'office.js', 'pdf.js', 'rules.js', 'zip.js', 'manifest.webmanifest',
  'pustaka/pdf-lib.min.js', 'pustaka/mediabunny.min.js', 'pustaka/mediabunny.worker.js', 'icons/192.png', 'icons/512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((name) => name.startsWith('halaman-') && name !== SHELL).map((name) => caches.delete(name))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (request.method === 'POST' && url.pathname.endsWith('/bagikan')) event.respondWith(receive(request));
  else if (request.method === 'GET') event.respondWith(networkFirst(request));
});

async function receive(request) {
  const file = (await request.formData()).get('berkas');
  const cache = await caches.open('dibagikan');
  await cache.delete('file');
  if (file instanceof File) {
    await cache.put('file', new Response(file, { headers: { 'x-nama': encodeURIComponent(file.name) } }));
  }
  return Response.redirect('./?dibagikan', 303);
}

// Jaringan lebih dulu supaya aturan bahaya selalu yang terbaru. Cache dipakai saat offline.
async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  // Satu simpanan per halaman, tanpa "?dibagikan", supaya versi lama tidak tertinggal.
  const key = request.url.split(/[?#]/)[0];
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match(key, { ignoreVary: true });
    if (saved) return saved;
    throw error;
  }
}
