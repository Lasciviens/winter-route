// Saving the map for the route ahead of time, so the background map is there
// in tunnels and at sea. Tiles are fetched once, on purpose, and kept in their
// own cache that is never pruned. Nothing about the trip is sent anywhere:
// only ordinary map-tile addresses are requested.
const KEEP = 'wr-tiles-keep'
const STYLE = 'https://tiles.openfreemap.org/styles/liberty'

const tileX = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z)
const tileY = (lat, z) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z) }

/**
 * Which tiles cover the trip. Lines get a corridor (wider when zoomed out),
 * places and stops get the street-level zooms around them.
 * lines: [{ coords: [[lon, lat]…], detail: maxZoom }]   points: [[lon, lat]…]
 */
export function tilesFor(lines, points, { minZoom = 4, maxZoom = 14 } = {}) {
  const set = new Set()
  const add = (z, x, y, r) => { const n = 2 ** z; for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < n && Y < n) set.add(`${z}/${X}/${Y}`) } }
  for (const l of lines) {
    const top = Math.min(maxZoom, l.detail ?? 12)
    for (let z = minZoom; z <= top; z++) {
      let px = null, py = null
      for (const [lon, lat] of l.coords) {
        const x = tileX(lon, z), y = tileY(lat, z)
        if (x === px && y === py) continue
        // fill the tiles between two samples so a sparse line leaves no holes
        if (px !== null) { const steps = Math.max(Math.abs(x - px), Math.abs(y - py)); for (let i = 1; i < steps; i++) add(z, Math.round(px + ((x - px) * i) / steps), Math.round(py + ((y - py) * i) / steps), z <= 10 ? 1 : 0) }
        add(z, x, y, z <= 11 ? 1 : 0)
        if (z === top && z >= 12) { add(z, x + 1, y, 0); add(z, x - 1, y, 0); add(z, x, y + 1, 0); add(z, x, y - 1, 0) }
        px = x; py = y
      }
    }
  }
  for (const [lon, lat] of points) for (let z = 12; z <= maxZoom; z++) add(z, tileX(lon, z), tileY(lat, z), 1)
  return [...set].map(k => { const [z, x, y] = k.split('/').map(Number); return { z, x, y } }).sort((a, b) => a.z - b.z)
}

/** The addresses the colour map needs: its style, tile sets, label fonts and icons. */
async function plan(tiles) {
  const style = await (await fetch(STYLE)).json()
  const urls = [STYLE]
  for (const src of Object.values(style.sources || {})) {
    let meta = src
    if (src.url) { urls.push(src.url); try { meta = { ...src, ...(await (await fetch(src.url)).json()) } } catch { continue } }
    const tpl = meta.tiles && meta.tiles[0]
    if (!tpl) continue
    const lo = meta.minzoom ?? 0, hi = meta.maxzoom ?? 14
    for (const t of tiles) if (t.z >= lo && t.z <= hi) urls.push(tpl.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y))
  }
  if (style.glyphs) {
    const stacks = new Set()
    for (const l of style.layers || []) { const f = l.layout && l.layout['text-font']; if (Array.isArray(f) && f.every(x => typeof x === 'string')) stacks.add(f.join(',')) }
    for (const s of stacks) for (const range of ['0-255', '256-511', '8192-8447']) urls.push(style.glyphs.replace('{fontstack}', encodeURIComponent(s)).replace('{range}', range))
  }
  if (typeof style.sprite === 'string') for (const ext of ['.json', '.png', '@2x.json', '@2x.png']) urls.push(style.sprite + ext)
  return [...new Set(urls)]
}

/**
 * Fetch and keep everything in `tiles`. onProgress({ done, total, failed, bytes }).
 * Returns the same counts; `signal` cancels.
 */
export async function saveMaps(tiles, onProgress = () => {}, signal) {
  if (!('caches' in window)) throw new Error('This browser cannot store maps.')
  const urls = await plan(tiles)
  const keep = await caches.open(KEEP)
  const seen = await caches.open('wr-tiles-v1') // the pruned cache of tiles that were merely looked at
  const state = { done: 0, total: urls.length, failed: 0, bytes: 0, fresh: 0 }
  let i = 0
  const worker = async () => {
    while (i < urls.length) {
      if (signal && signal.aborted) return
      const url = urls[i++]
      try {
        if (!(await keep.match(url))) {
          const res = (await caches.match(url)) || (await fetch(url, { signal }))
          if (!res.ok) throw new Error(String(res.status))
          const body = await res.clone().arrayBuffer()
          state.bytes += body.byteLength; state.fresh++
          await keep.put(url, res)
          seen.delete(url) // one copy is enough
        }
      } catch (e) { if (!(signal && signal.aborted)) state.failed++ }
      state.done++
      if (state.done % 5 === 0 || state.done === state.total) onProgress({ ...state })
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  // The offline worker may have filed its own copy a moment after ours: one copy is enough.
  if (!(signal && signal.aborted)) { await new Promise(r => setTimeout(r, 600)); await Promise.all(urls.map(u => seen.delete(u))) }
  onProgress({ ...state })
  return state
}

export async function savedCount() {
  try { return (await (await caches.open(KEEP)).keys()).length } catch { return 0 }
}
export async function clearSaved() { try { await caches.delete(KEEP) } catch {} }

/** Hand a file to the phone: the share sheet where it exists, a download otherwise. */
export async function giveFile(name, type, text) {
  const file = new File([text], name, { type })
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return 'shared' }
  } catch (e) { if (e && e.name === 'AbortError') return 'cancelled' }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.rel = 'noopener'
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  return 'downloaded'
}
