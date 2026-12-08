const scope = self.registration.scope;
const prefix = 'still-music-shell:' + scope;
const cacheName = prefix + ':2026-12-08.5';
const root = new URL(scope).pathname;
const assets = [
  './','./index.html','./style.css','./app.js','./data.js','./media.js','./player.js','./manifest.webmanifest',
  './privacy.html','./assets/icon-192.png','./assets/icon-512.png','./assets/icon-maskable-512.png','./assets/apple-touch-icon.png',
  './assets/quiet-hero.webp',
  ...['quiet','blue','pines','drift','light'].flatMap(name => ['./assets/' + name + '.webp','./assets/' + name + '.mp3'])
];
const paths = new Set(assets.map(path => new URL(path,scope).pathname));

self.addEventListener('install',event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets.map(url => new Request(new URL(url,scope),{cache:'reload'})))));
});
self.addEventListener('activate',event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix+':') && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('message',event => {
  if (event.data === 'activate-update') event.waitUntil(self.skipWaiting());
});
self.addEventListener('fetch',event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || !paths.has(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const assetURL = new URL(url.pathname,scope);
    const cached = await cache.match(assetURL);
    const range = event.request.headers.get('range');
    if (cached && range && url.pathname.endsWith('.mp3')) return byteRange(cached,range);
    if (cached) return cached;
    try { return await fetch(event.request); }
    catch {
      if (event.request.mode === 'navigate' && [root,root+'index.html'].includes(url.pathname)) {
        const entry = await cache.match(new URL('./index.html',scope));
        if (entry) return entry;
      }
      return new Response('Offline',{status:503});
    }
  })());
});
async function byteRange(cached,range) {
  const blob = await cached.blob();
  const size = blob.size;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  let first, last;
  if (match && (match[1] || match[2])) {
    first = match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
    last = match[1] && match[2] ? Math.min(size-1,Number(match[2])) : size-1;
  }
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first > last || first >= size) {
    return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
  }
  return new Response(blob.slice(first,last+1),{status:206,headers:{
    'Content-Type':'audio/mpeg','Accept-Ranges':'bytes','Content-Range':'bytes '+first+'-'+last+'/'+size,'Content-Length':String(last-first+1)
  }});
}
