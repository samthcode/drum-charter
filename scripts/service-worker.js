/* global build, chunks, fonts */
const prefix = 'drumcharter-shell-';
const cacheName = prefix + build;
const assets = new Set([
  ...chunks,
  ...fonts,
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-icon.png',
  '/icon-192.png',
  '/icon-512.png',
]);

// A host's fallback page can return 200 for a missing chunk.
const types = {
  js: ['application/javascript', 'text/javascript'],
  css: ['text/css'],
  png: ['image/png'],
  svg: ['image/svg+xml'],
  webmanifest: ['application/manifest+json', 'application/json'],
  otf: ['font/otf', 'application/vnd.ms-opentype', 'application/font-sfnt'],
  ttf: ['font/ttf', 'application/x-font-ttf', 'application/font-sfnt'],
};

function valid(path, response) {
  const expected = path === '/' ? ['text/html'] : types[path.split('.').pop()];
  const type = response?.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  return response?.status === 200 && expected.includes(type);
}

async function load(path) {
  const response = await fetch(path, { cache: 'reload', redirect: 'error' });
  if (!valid(path, response)) throw new Error('Unexpected offline response for ' + path);
  return response;
}

// A restored navigation and Settings can request the same repair concurrently.
let pending;
function prepareCache() {
  pending ??= repairCache().finally(() => {
    pending = undefined;
  });
  return pending;
}

async function repairCache() {
  const cache = await caches.open(cacheName);
  const missing = [];
  await Promise.all(
    [...assets].map(async (path) => {
      if (!valid(path, await cache.match(path))) missing.push(path);
    }),
  );
  await ensureShell(cache);
  // Let every write settle before a failed installation removes its cache.
  const writes = await Promise.allSettled(
    missing.map(async (path) => cache.put(path, await load(path))),
  );
  const failure = writes.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

async function matchesBuild(response) {
  if (!valid('/', response)) return false;
  const html = await response.clone().text();
  const references = [
    ...html.matchAll(/(?:src|href)="(\/_next\/static\/(?:immutable\/)?chunks\/[^"?]+)["?]/g),
  ];
  return (
    html.includes('__next_f') &&
    references.length > 0 &&
    references.every(([, path]) => assets.has(path))
  );
}

async function ensureShell(cache) {
  const cached = await cache.match('/');
  if (await matchesBuild(cached)) return cached;
  if (cached) await cache.delete('/');
  const shell = await load('/');
  if (!(await matchesBuild(shell))) throw new Error('App shell does not match this build');
  await cache.put('/', shell.clone());
  return shell;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    prepareCache().catch(async (error) => {
      await caches.delete(cacheName);
      throw error;
    }),
  );
});

self.addEventListener('message', (event) => {
  const [port] = event.ports;
  if (event.data !== 'check-offline' || !port) return;
  event.waitUntil(
    prepareCache().then(
      () => port.postMessage(true),
      () => port.postMessage(false),
    ),
  );
});

// Let open tabs finish with their own build before removing its chunks.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(prefix) && key !== cacheName)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function asset(event, path) {
  const { request } = event;
  const hit = await caches.match(path, { cacheName }).catch(() => undefined);
  if (!valid(path, hit)) {
    const response = await fetch(request);
    if (!response.redirected && valid(path, response)) {
      const copy = response.clone();
      event.waitUntil(
        caches
          .open(cacheName)
          .then((cache) => cache.put(path, copy))
          .catch(() => {}),
      );
    }
    return response;
  }
  // Turbopack passes bootstrap data in the worker URL fragment. A cached
  // Response carries its own URL, which would discard that fragment.
  return request.destination === 'worker' ? new Response(hit.body, hit) : hit;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (assets.has(url.pathname)) {
    event.respondWith(asset(event, url.pathname));
  } else if (
    request.mode === 'navigate' &&
    /^\/(?:$|(?:search|songs|library|new|charts|setlists|sheet-music|recently-deleted|settings|s)(?:\/|$))/.test(
      url.pathname,
    )
  ) {
    if (url.pathname !== '/' && url.pathname.endsWith('/')) {
      url.pathname = url.pathname.replace(/\/+$/, '');
      event.respondWith(Response.redirect(url.href, 308));
    } else {
      const shell = caches.open(cacheName).then(ensureShell);
      event.respondWith(shell.catch(() => fetch(request)));
      // A complete list of keys can still include HTML in place of a lazy
      // chunk. Verify the responses too, without delaying navigation.
      event.waitUntil(shell.then(() => prepareCache()).catch(() => {}));
    }
  }
});
