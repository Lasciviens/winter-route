// Turns an address into a pin. A place saved with only a name or an address
// (typed in the app without a search hit, or added straight into the database)
// is looked up once, in the background, and the pin is saved for both phones.
// Only the text of the place is sent; no device location exists to send.
const NORWAY = { w: 3.5, s: 57.5, e: 32, n: 71.5 }
const inNorway = (lat, lon) => lat > NORWAY.s && lat < NORWAY.n && lon > NORWAY.w && lon < NORWAY.e
const km = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * 6371 }
const isAddress = text => /\d/.test(text) || text.includes(',')
const hasPin = p => !!p && typeof p.lat === 'number' && typeof p.lon === 'number' && isFinite(p.lat) && isFinite(p.lon)

/** The text to look up for a saved place, or '' when there is nothing to go on. */
export function queryFor(data) {
  const p = data.place || {}
  const address = String(p.address || '').trim(), name = String(p.name || data.title || '').trim()
  if (address) return /\d/.test(address) || address.includes(',') ? address : [name && name !== address ? name : '', address].filter(Boolean).join(', ')
  return name
}
/** Does this saved item still need a pin? Not when it has one, and not when this exact text was already tried. */
export function needsPin(data) {
  if (!data || (data.type !== 'visit' && data.type !== 'stay') || data.onboard === true) return false
  if (hasPin(data.place)) return false
  const q = queryFor(data)
  // a bare name can only be placed once it has a day, because the day says which town to look in
  if (!isAddress(q) && !(data.date || data.from)) return false
  return q.length >= 3 && (data.place || {}).geoq !== q
}

async function get(url, headers) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000)
  try { const r = await fetch(url, { signal: ctl.signal, headers }); if (!r.ok) throw new Error(String(r.status)); return await r.json() } finally { clearTimeout(t) }
}
const pick = (list, near, strict) => {
  const ok = list.filter(x => inNorway(x.lat, x.lon))
  // a bare name ("the bakery") only counts near where the plan is that day; a full address counts anywhere
  if (strict) return near ? ok.find(x => km(near, x) < 60) || null : null
  return (near && ok.find(x => km(near, x) < 60)) || ok[0] || null
}
/**
 * Look a text up. `near` ({lat, lon}) is where the plan is on that day.
 * Resolves to { lat, lon, label } or null; throws when no service could be reached.
 */
export async function geocode(text, near) {
  const strict = !isAddress(text)
  let reached = false
  try {
    const j = await get(`https://api.entur.io/geocoder/v1/autocomplete?text=${encodeURIComponent(text)}&size=6&lang=en${near ? `&focus.point.lat=${near.lat.toFixed(3)}&focus.point.lon=${near.lon.toFixed(3)}` : ''}`, { 'ET-Client-Name': 'private-winterroute' })
    reached = true
    const hit = pick((j.features || []).map(f => ({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label: f.properties?.label || '' })), near, strict)
    if (hit) return hit
  } catch {}
  try {
    const j = await get(`https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=6&lang=en&bbox=${NORWAY.w},${NORWAY.s},${NORWAY.e},${NORWAY.n}${near ? `&lat=${near.lat.toFixed(3)}&lon=${near.lon.toFixed(3)}` : ''}`)
    reached = true
    const hit = pick((j.features || []).map(f => { const p = f.properties || {}; return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label: [p.name, [p.street, p.housenumber].filter(Boolean).join(' '), p.postcode, p.city || p.county].filter(Boolean).join(', ') } }), near, strict)
    if (hit) return hit
  } catch {}
  if (!reached) throw new Error('offline')
  return null
}

let busy = false, lastRun = 0
/**
 * Give one unpinned place its pin. Called whenever the plan changes; does one
 * lookup at a time and remembers the text it tried, so nothing is asked twice.
 * `S` is the store, `nearOf(data)` says where the plan is on that item's day.
 */
export async function pinNext(S, nearOf) {
  if (busy || navigator.onLine === false || Date.now() - lastRun < 1500) return false
  const doc = S.all('entry').find(d => needsPin(d.data))
  if (!doc) return false
  busy = true; lastRun = Date.now()
  try {
    const q = queryFor(doc.data)
    const hit = await geocode(q, nearOf(doc.data))
    const cur = S.get(doc.id)
    if (!cur || !needsPin(cur.data) || queryFor(cur.data) !== q) return true
    const place = { ...(cur.data.place || {}), geoq: q }
    if (!place.name) place.name = cur.data.title || ''
    if (hit) { place.lat = +hit.lat.toFixed(5); place.lon = +hit.lon.toFixed(5); place.found = hit.label || '' }
    S.patch(doc.id, { place })
    return true
  } catch { lastRun = Date.now() + 60000; return false } finally { busy = false }
}
