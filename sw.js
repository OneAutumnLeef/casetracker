/* CaseTracker service worker — makes the app installable & offline-friendly.
   App shell is cached; Supabase and Google APIs always hit the network so
   live data is never stale. Bump CACHE to invalidate old caches. */
const CACHE = 'casetracker-v5';
const SCOPE = new URL(self.registration.scope).pathname; // /casetracker/
const SHELL = [self.registration.scope, self.registration.scope + 'index.html'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {})));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Only this app's own files. Live data, fonts, competition logos and the
  // launch film (it lives beside the app, at /films/) go straight to the network.
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;
  // Parts of a file (video seeking) can't be cached.
  if (req.headers.has('range')) return;

  // Navigations: network-first, fall back to cached app shell (offline = app still opens).
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match(self.registration.scope + 'index.html')));
    return;
  }

  const save = async (res) => {
    if (res.ok) { const copy = res.clone(); (await caches.open(CACHE)).put(req, copy).catch(() => {}); }
    return res;
  };

  // Built files carry a hash in their name, so a saved copy is never out of date.
  if (url.pathname.startsWith(SCOPE + 'assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(save)));
    return;
  }

  // Icons, the manifest and the like keep their names when they change:
  // newest first, the saved copy only when offline.
  e.respondWith(fetch(req).then(save).catch(async () => (await caches.match(req)) || Response.error()));
});
