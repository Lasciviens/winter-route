// The walking path from where the plan puts us to a place we picked. It is
// looked up from OpenStreetMap's public foot router when there is signal and
// kept on the phone afterwards. Until an answer is in, and without signal, a
// straight line shows the direction and the distance as the crow flies.
// The start is always the SCHEDULED position: no device location is read.
import { haversine } from './geo.js'

const HOST = 'https://routing.openstreetmap.de/routed-foot/route/v1/driving/'
const KEY = 'wr.paths1', LIMIT = 40
/** Straight-line distances we draw a walk for, in metres. */
export const WALK_MIN = 40, WALK_MAX = 9000
const PACE = 75 // metres a minute, as elsewhere in the app: unhurried, winter footing

let mem = null
const listeners = new Set(), tried = new Map()
function load() {
  if (mem) return mem
  try { mem = JSON.parse(localStorage.getItem(KEY) || '{}') || {} } catch { mem = {} }
  return mem
}
function save() {
  try {
    const keys = Object.keys(mem)
    for (const k of keys.slice(0, Math.max(0, keys.length - LIMIT))) delete mem[k]
    localStorage.setItem(KEY, JSON.stringify(mem))
  } catch {}
}
export const pathKey = (a, b) => [a, b].map(p => `${(+p[0]).toFixed(4)},${(+p[1]).toFixed(4)}`).join(';')
/** Be told when a looked-up path has arrived. Returns the way to stop listening. */
export const onPaths = fn => { listeners.add(fn); return () => listeners.delete(fn) }
export const walkMin = m => Math.max(1, Math.ceil(m / PACE))
export const fmtMetres = m => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`)

function thin(c, max = 320) {
  if (c.length <= max) return c
  const step = Math.ceil(c.length / max), out = c.filter((_, i) => i % step === 0)
  if (out[out.length - 1] !== c[c.length - 1]) out.push(c[c.length - 1])
  return out
}
/** Read a router's answer for a to b ([lon, lat]). Returns { c, m } or null when it cannot be trusted. */
export function readRoute(json, a, b, far = 350) {
  const r = json && json.code === 'Ok' && Array.isArray(json.routes) ? json.routes[0] : null
  const c = r && r.geometry && r.geometry.coordinates
  if (!Array.isArray(c) || c.length < 2 || !isFinite(r.distance) || r.distance <= 0) return null
  if (!c.every(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]))) return null
  // The router starts from the nearest path it knows. An answer that begins or ends far
  // from what was asked (a quay, an island) would draw a walk to somewhere else.
  if (haversine(c[0], a) > far || haversine(c[c.length - 1], b) > far) return null
  return { c: thin(c).map(p => [+(+p[0]).toFixed(5), +(+p[1]).toFixed(5)]), m: Math.round(r.distance) }
}
export const straight = (a, b) => ({ c: [a, b], m: Math.round(haversine(a, b)), straight: true })

/**
 * The path from a to b ([lon, lat]). Answers at once: the walking route when it
 * is known, otherwise a straight line while the route is looked up in the
 * background (listeners are told when it arrives). Null when it is no walk.
 */
export function pathBetween(a, b, fetcher = globalThis.fetch) {
  if (!a || !b) return null
  const d = haversine(a, b)
  if (!(d >= WALK_MIN && d <= WALK_MAX)) return null
  const k = pathKey(a, b), hit = load()[k]
  if (hit && Array.isArray(hit.c) && hit.c.length > 1) return hit
  lookUp(a, b, k, fetcher)
  return straight(a, b)
}
async function lookUp(a, b, k, fetcher, host = HOST, far = 350) {
  const now = Date.now()
  if (typeof fetcher !== 'function' || (tried.get(k) || 0) > now - 30000) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  tried.set(k, now)
  let timer = null
  try {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null
    if (ctrl) timer = setTimeout(() => ctrl.abort(), 9000)
    const at = p => `${(+p[0]).toFixed(5)},${(+p[1]).toFixed(5)}`
    const res = await fetcher(`${host}${at(a)};${at(b)}?overview=full&geometries=geojson`, ctrl ? { signal: ctrl.signal } : undefined)
    if (!res || !res.ok) return
    const p = readRoute(await res.json(), a, b, far)
    if (!p) return
    load()[k] = p
    save()
    for (const fn of listeners) { try { fn() } catch {} }
  } catch {} finally { clearTimeout(timer) }
}
// ── the road between two places, for a bus or a car we took ──
const ROAD_HOST = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'
export const ROAD_MIN = 200, ROAD_MAX = 90000
/**
 * The way by road from a to b ([lon, lat]), or null while it is not known. It is
 * looked up once and kept on the phone. There is no straight-line stand-in: a ride
 * we cannot trace is simply not drawn, since a straight line would look like a flight.
 */
export function roadBetween(a, b, fetcher = globalThis.fetch) {
  if (!a || !b) return null
  const d = haversine(a, b)
  if (!(d >= ROAD_MIN && d <= ROAD_MAX)) return null
  const k = `road:${pathKey(a, b)}`, back = `road:${pathKey(b, a)}`, hit = load()[k] || load()[back]
  if (hit && Array.isArray(hit.c) && hit.c.length > 1) return hit === load()[k] ? hit : { ...hit, c: [...hit.c].reverse() }
  lookUp(a, b, k, fetcher, ROAD_HOST, 900)
  return null
}
/** For tests: forget what has been looked up. */
export function forgetPaths() { mem = {}; tried.clear() }
