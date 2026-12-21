// Offline support. The app shell is fetched fresh when there is a connection
// and served from the cache when there is not. Map tiles that were looked at
// stay available. Trip data is never cached here: it lives in IndexedDB.
const SHELL = 'wr-shell-v2'
const TILES = 'wr-tiles-v1'
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'vendor/maplibre-gl.css', 'vendor/maplibre-gl.js', 'vendor/preact-htm.js',
  'vendor/fonts/schibsted-grotesk-latin-wght-normal.woff2', 'vendor/fonts/schibsted-grotesk-latin-ext-wght-normal.woff2',
  'js/main.js', 'js/config.js', 'js/store.js', 'js/engine.js', 'js/geo.js', 'js/time.js', 'js/logic.js', 'js/map.js', 'js/ui.js',
  'js/views-today.js', 'js/views-edit.js', 'js/views-bag.js', 'js/views-plan.js', 'js/views-extra.js', 'js/sun.js', 'js/scenic.js', 'js/wx.js', 'js/live.js', 'icons/icon-180.png', 'icons/icon-192.png']
const TILE_HOSTS = ['cache.kartverket.no', 'tiles.openfreemap.org']
const TILE_LIMIT = 4000

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.allSettled(FILES.map(f => c.add(new Request(f, { cache: 'reload' }))))).then(() => self.skipWaiting()))
})
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})

async function shell(req) {
  const cache = await caches.open(SHELL)
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 5000))])
    if (res && res.ok) cache.put(req, res.clone())
    return res
  } catch {
    const hit = (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await cache.match('index.html') || await cache.match('./') : null)
    if (hit) return hit
    return fetch(req)
  }
}
let puts = 0
async function tile(req) {
  const cache = await caches.open(TILES)
  const hit = await cache.match(req)
  if (hit) return hit
  const res = await fetch(req)
  if (res && (res.ok || res.type === 'opaque')) {
    cache.put(req, res.clone())
    if (++puts % 150 === 0) cache.keys().then(keys => { if (keys.length > TILE_LIMIT) return Promise.all(keys.slice(0, keys.length - TILE_LIMIT).map(k => cache.delete(k))) })
  }
  return res
}
self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (TILE_HOSTS.includes(url.hostname)) return e.respondWith(tile(req))
  if (url.origin === self.location.origin && !url.pathname.includes('/rest/')) return e.respondWith(shell(req))
})
