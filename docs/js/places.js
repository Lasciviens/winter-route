// Places worth a visit where the plan takes us: what visitors say about them,
// how long they take and whether they are open on the day. Opening hours were
// looked up for particular dates and can change, so every place carries its
// source and how sure it is. The catalogue itself is kept sealed (see below).
import { SEALED } from './places-data.js'
import { stateAt } from './engine.js'
import { haversine } from './geo.js'
import { toMs, timeOf, fmtDate, minOfDay } from './time.js'

const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const pinned = p => !!p && typeof p.lat === 'number' && typeof p.lon === 'number' && isFinite(p.lat) && isFinite(p.lon)

/** The catalogue in use: empty until it has been unlocked (or loaded by a test). */
export let PLACES = []
let byId = new Map(), CITY = new Map(), matchCache = new WeakMap(), cityCache = new WeakMap()
const listeners = new Set()
/** Be told when the catalogue becomes available. */
export const onPlaces = fn => { listeners.add(fn); return () => listeners.delete(fn) }
export const placeById = id => byId.get(id) || null

/**
 * What we know about the trip beyond the plan, sealed with the catalogue: better names for
 * journeys, the legs of an excursion, expenses, and notes on what is uncertain. Keyed by the
 * ids of plan items; nothing here is written to the saved plan.
 */
export let EXTRAS = { entries: {}, days: {}, expenses: [] }
export const extraFor = id => (id && EXTRAS.entries[id]) || null

/** Put a catalogue in use. */
export function loadPlaces(list, extras = null) {
  PLACES = Array.isArray(list) ? list : []
  const x = extras && typeof extras === 'object' ? extras : {}
  EXTRAS = { entries: x.entries && typeof x.entries === 'object' ? x.entries : {}, days: x.days && typeof x.days === 'object' ? x.days : {}, expenses: Array.isArray(x.expenses) ? x.expenses : [], total: +x.total || 0, questions: Array.isArray(x.questions) ? x.questions : [] }
  byId = new Map(PLACES.map(p => [p.id, p]))
  // Where each town is: the middle of its places.
  CITY = new Map()
  for (const p of PLACES) { const c = CITY.get(p.city) || { n: 0, lat: 0, lon: 0 }; c.n++; c.lat += p.lat; c.lon += p.lon; CITY.set(p.city, c) }
  for (const c of CITY.values()) { c.lat /= c.n; c.lon /= c.n }
  matchCache = new WeakMap(); cityCache = new WeakMap()
  for (const fn of listeners) fn()
}

const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
const sha = text => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
/**
 * Open the catalogue with a traveller's access code. It is stored sealed
 * because it names the towns and days of one trip and this site is public: the
 * key is derived from the code, which never leaves the phone. A wrong code, or
 * a browser without the means, simply leaves the catalogue empty.
 */
export async function unlockPlaces(code, sealed = SEALED) {
  try {
    if (!code || !sealed || !sealed.data || !globalThis.crypto || !crypto.subtle) return false
    const h = hex(await sha(String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')))
    const kek = await crypto.subtle.importKey('raw', await sha(`${sealed.salt}|${h}`), 'AES-GCM', false, ['decrypt'])
    for (const k of sealed.keys || []) {
      let raw
      try { raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(k.iv) }, kek, bytes(k.wrap)) } catch { continue }
      const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(sealed.iv) }, key, bytes(sealed.data))
      const data = JSON.parse(new TextDecoder().decode(plain))
      if (Array.isArray(data)) loadPlaces(data); else loadPlaces(data.places, data.extras)
      return true
    }
  } catch (e) { console.warn('the places catalogue stays closed', e) }
  return false
}

/** The words used for a priority. */
export const RANKS = { 1: 'Top pick', 2: 'Worth it', 3: 'If there is time' }

/** The catalogue place a plan item is about, if any: by reference, by its title, or by standing on the same spot. */
export function placeFor(e) {
  if (!e || e.type !== 'visit') return null
  if (matchCache.has(e)) return matchCache.get(e)
  let best = null, score = 0
  if (e.ref && byId.has(e.ref)) { best = byId.get(e.ref); score = 9 }
  else {
    const t = norm(e.title), pn = norm(e.place?.name), has = pinned(e.place)
    const sight = e.cat === 'attraction' || e.cat === 'shopping' // a walk that passes a place is not a visit to it
    for (const p of PLACES) {
      const d = has ? haversine([p.lon, p.lat], [e.place.lon, e.place.lat]) : null
      const near = d === null || d < 3000
      let s = 0
      if (p.aka && norm(p.aka) === t && near) s = 4
      else if ((norm(p.n) === t || (pn && norm(p.n) === pn)) && near) s = 3
      else if (d !== null && d < 40 && sight && p.cat !== 'restaurant' && p.cat !== 'cafe' && p.cat !== 'walk') s = 2 - d / 1000
      if (s > score) { score = s; best = p }
    }
  }
  matchCache.set(e, best)
  return best
}

const ranges = h => [...String(h || '').matchAll(/(\d{1,2})[:.](\d{2})\s*[–-]\s*(\d{1,2})[:.](\d{2})/g)].map(m => [+m[1] * 60 + +m[2], (+m[3] * 60 + +m[4]) || 1440]).map(([a, b]) => [a, b <= a ? b + 1440 : b])
const dm = date => fmtDate(date).slice(0, 5)

/** How a place stands on one date: { s, h, text, tone, hedge } or null when we have no word on that date. */
export function openOn(p, date) {
  const v = p && p.open ? p.open[String(date).slice(5)] : null
  if (!v) return null
  const [s, h] = v
  const text = s === 'open' ? (h ? `Open ${h}` : 'Open') : s === 'limited' ? (h ? `Limited: ${h}` : 'Partly open') : s === 'closed' ? 'Closed' : s === 'always' ? 'Always accessible' : 'Opening not confirmed'
  const hedge = s === 'always' || s === 'unknown' ? '' : p.year && p.year < +String(date).slice(0, 4) ? `last year's hours` : p.conf === 'low' ? 'not confirmed' : ''
  return { s, h: h || '', text, hedge, tone: s === 'closed' ? 'bad' : s === 'unknown' || s === 'limited' ? 'warn' : 'ok', ranges: ranges(h) }
}

/** What a plan item should know about its place on its day: closed, or planned outside the opening hours. */
export function openIssue(e) {
  const p = placeFor(e)
  if (!p || !e.date) return null
  const o = openOn(p, e.date)
  if (!o) return null
  if (o.s === 'closed') return { level: 'bad', msg: `Closed on ${dm(e.date)} (${p.src || 'our check'}).` }
  if (o.s === 'unknown') return { level: 'info', msg: `Opening on ${dm(e.date)} is not confirmed.` }
  if (e.s !== null && e.s !== undefined && o.ranges.length) {
    const a = minOfDay(timeOf(e.s)), b = a + (e.dur || 60)
    if (!o.ranges.some(([x, y]) => a >= x && b <= y)) return { level: 'warn', msg: `Open ${o.h} on ${dm(e.date)}; this is planned ${timeOf(e.s)}–${timeOf(e.e)}.` }
  }
  return null
}

const STEP = 5
/** The towns the plan puts us in on a date while we are not travelling: [{ city, min, spans: [[fromMs, toMs]…] }]. */
export function citiesOn(model, date) {
  let per = cityCache.get(model)
  if (!per) { per = new Map(); cityCache.set(model, per) }
  if (per.has(date)) return per.get(date)
  const d0 = toMs(date), out = new Map()
  if (isFinite(d0) && CITY.size) for (let m = 6 * 60; m < 23 * 60; m += STEP) {
    const ms = d0 + m * 60000
    const st = stateAt(model, ms), k = st.now ? st.now.kind : 'empty'
    if (k === 'journey' || k === 'pretrip' || k === 'posttrip' || k === 'empty') continue
    const p = st.position
    if (!pinned(p)) continue
    let best = null
    for (const [name, c] of CITY) { const d = haversine([c.lon, c.lat], [p.lon, p.lat]); if (d < 7000 && (!best || d < best.d)) best = { name, d } }
    if (!best) continue
    const c = out.get(best.name) || { city: best.name, min: 0, spans: [] }
    const last = c.spans[c.spans.length - 1]
    if (last && ms - last[1] <= STEP * 60000) last[1] = ms + STEP * 60000; else c.spans.push([ms, ms + STEP * 60000])
    c.min += STEP
    out.set(best.name, c)
  }
  const list = [...out.values()]
  per.set(date, list)
  return list
}

const ORDER = { open: 0, always: 0, limited: 0, unknown: 1, closed: 2 }
/**
 * What to offer on a date: places in the towns we are in that day that are not
 * in that day's plan yet. What is possible comes first, by priority; then what
 * could not be confirmed; then what is closed. A place whose
 * hours fall only while we are away from that town is marked `missed`.
 */
export function suggestionsFor(model, date) {
  const cities = citiesOn(model, date)
  if (!cities.length) return []
  const key = String(date).slice(5)
  const planned = new Map()
  for (const e of model.entries) {
    if (e.type !== 'visit' || e.status === 'cancelled') continue
    const p = placeFor(e)
    if (p) { const a = planned.get(p.id) || []; a.push(e.date || ''); planned.set(p.id, a) }
  }
  const out = []
  for (const c of cities) for (const p of PLACES) {
    if (p.city !== c.city || !p.open || !p.open[key]) continue
    const dates = planned.get(p.id) || []
    if (dates.includes(date)) continue
    if (c.min < 180 && p.dur > Math.max(10, c.min - 10) && !p.mine) continue // a short change of transport: only what fits inside it (what we picked ourselves stays)
    const open = openOn(p, date)
    let missed = false
    if (open.ranges.length && (open.s === 'open' || open.s === 'limited')) {
      // open, but only while we are somewhere else (out on a day trip, not yet arrived, already sailed)
      missed = !c.spans.some(([f, t]) => { const a = minOfDay(timeOf(f)), b = minOfDay(timeOf(t - 60000)) + 1; return open.ranges.some(([x, y]) => Math.min(b, y) - Math.max(a, x) >= 30) })
    }
    out.push({ place: p, open, missed, otherDays: dates.filter(Boolean), window: c })
  }
  const rank = s => (s.missed ? 3 : ORDER[s.open.s] ?? 2)
  // what we asked for ourselves comes first, unless it is closed or cannot be reached
  const own = s => (s.place.mine && rank(s) < 2 ? 0 : 1)
  return out.sort((a, b) => own(a) - own(b) || rank(a) - rank(b) || a.place.pr - b.place.pr || a.place.n.localeCompare(b.place.n))
}

/**
 * Routes that belong to places (a boat tour's way through a fjord) on one day:
 * `planned` once the place is in that day's plan, otherwise only on offer.
 */
export function tracksFor(model, date) {
  const out = [], seen = new Set()
  for (const e of model.entries) {
    if (e.type !== 'visit' || e.date !== date || e.status === 'skipped' || e.status === 'cancelled') continue
    const p = placeFor(e)
    if (p && p.track && !seen.has(p.id)) { seen.add(p.id); out.push({ ...p.track, id: p.id, name: p.n, entryId: e.id, planned: true }) }
  }
  // On offer: every route whose place has a word for this date and is not closed then. This does
  // not wait for the place to fit what the plan says about the day: the line is how we see what
  // the tour is, also once the plan has taken us somewhere else.
  for (const p of PLACES) {
    if (!p.track || seen.has(p.id)) continue
    const o = openOn(p, date)
    if (o && o.s !== 'closed') { seen.add(p.id); out.push({ ...p.track, id: p.id, name: p.n, planned: false }) }
  }
  return out
}

/** The dates we have an opening note for, in order: for the table in a place's details. */
export const openDates = (p, year) => Object.keys(p.open || {}).sort().map(k => `${year}-${k}`)
