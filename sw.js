// WS 山札計算機: オンライン時は最新版、オフライン時は最後に保存した画面。
const CACHE_PREFIX = 'ws-calc-';
const CACHE = CACHE_PREFIX + 'v3-options1';
const SCOPE = new URL(self.registration.scope);
const INDEX = new URL('index.html', SCOPE).href;
const ASSETS = ['index.html', 'ws-engine.js?v=3.1.0', 'ws-request.js?v=3.1.0', 'ws-options.js?v=3.1.0', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']
  .map(path => new URL(path, SCOPE).href);
const STATIC = new Set(ASSETS.filter(url => url !== INDEX));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // インストール時にも、HTTP キャッシュに残った旧版を使わない。
    await cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function loadPage(request) {
  try {
    // オンラインなら、ブラウザーの HTTP キャッシュもサーバーに再確認する。
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.status < 500) {
      if (response.ok && !response.redirected &&
          /^text\/html\b/i.test(response.headers.get('content-type') || '')) {
        try {
          const cache = await caches.open(CACHE);
          await cache.put(INDEX, response.clone());
        } catch {
          // 保存できなかった場合でも、取得済みの画面は表示する。
        }
      }
      return response;
    }
    const cache = await caches.open(CACHE);
    return (await cache.match(INDEX)) || response;
  } catch {
    const cache = await caches.open(CACHE);
    return (await cache.match(INDEX)) || new Response('オフラインで開けません。通信できる場所で一度開いてください。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== SCOPE.origin) return;

  // 共有URLのクエリに関係なく、計算画面は一つのキーに保存する。
  if (request.mode === 'navigate' &&
      (url.pathname === SCOPE.pathname || url.pathname === new URL(INDEX).pathname)) {
    event.respondWith(loadPage(request));
  } else if (STATIC.has(url.href)) {
    event.respondWith(caches.open(CACHE).then(async cache =>
      (await cache.match(request)) || fetch(request)));
  }
});
