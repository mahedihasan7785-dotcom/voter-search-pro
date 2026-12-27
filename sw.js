const CACHE_NAME = 'voter-search-pro-v17';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './Nikosh.ttf',
  './app.js',
  './cloud-auth.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (
          res &&
          res.status === 200 &&
          event.request.method === 'GET' &&
          (event.request.url.startsWith(self.location.origin) ||
           event.request.url.includes('tesseract') ||
           event.request.url.includes('traineddata') ||
           event.request.url.includes('pdf.js') ||
           event.request.url.includes('jszip') ||
           event.request.url.includes('xlsx.full.min.js'))
        ) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
        }
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
