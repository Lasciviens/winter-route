// Things worth looking up for along a route, and how much of a journey is in
// daylight. A landmark is matched to whichever saved route line passes close
// to it; the time comes from the timetable and the side (left or right) from
// the direction of travel, so it is right in either direction.
// Public geography only. Positions are approximate.
import { haversine, bearing } from './geo.js'
import { journeyAt } from './engine.js'
import { sunAlt, lightOf } from './sun.js'

// m: modes it can be seen from · r: how close the line must pass (km)
export const SIGHTS = [
  // Oslo – Bergen railway
  { n: 'Tyrifjorden', lat: 60.03, lon: 10.12, m: 'train', r: 6, t: 'Wide lake between Vikersund and Hønefoss.' },
  { n: 'Krøderen', lat: 60.33, lon: 9.63, m: 'train', r: 5, t: 'Long lake at the foot of Hallingdal.' },
  { n: 'Geilo', lat: 60.5345, lon: 8.2067, m: 'train', r: 1.5, t: 'Ski town, 794 m. The climb to the plateau starts here.', on: true },
  { n: 'Ustevatn', lat: 60.495, lon: 8.02, m: 'train', r: 4, t: 'Lake by Ustaoset, usually frozen and white in winter.' },
  { n: 'Hallingskarvet', lat: 60.61, lon: 7.75, m: 'train', r: 14, t: 'Long flat-topped mountain wall, about 1,900 m, between Ustaoset and Finse.' },
  { n: 'Haugastøl', lat: 60.5115, lon: 7.8678, m: 'train', r: 1.5, t: 'About 990 m. From here the line is above the tree line.', on: true },
  { n: 'Finse', lat: 60.6018, lon: 7.5038, m: 'train', r: 1.5, t: 'Highest station on the line, 1,222 m. No road leads here.', on: true },
  { n: 'Hardangerjøkulen', lat: 60.555, lon: 7.43, m: 'train', r: 9, t: 'Glacier above Finse. The blue tongue Blåisen faces the station.' },
  { n: 'Finse tunnel', lat: 60.615, lon: 7.38, m: 'train', r: 2.5, t: 'About 10 km long; the highest point of the line (1,237 m) is inside.', on: true },
  { n: 'Hallingskeid', lat: 60.6679, lon: 7.2522, m: 'train', r: 1.5, t: 'Station inside a snow shed, 1,110 m.', on: true },
  { n: 'Myrdal', lat: 60.7351, lon: 7.1228, m: 'train', r: 1, t: 'Mountain junction at 867 m where the Flåm railway drops to the fjord.', on: true },
  { n: 'Vangsvatnet', lat: 60.617, lon: 6.40, m: 'train', r: 3, t: 'The lake at Voss.' },
  { n: 'Bolstadfjorden', lat: 60.645, lon: 5.98, m: 'train', r: 3, t: 'First salt water: a narrow fjord arm west of Evanger.' },
  { n: 'Veafjorden', lat: 60.50, lon: 5.72, m: 'train', r: 3, t: 'The line hugs the fjord opposite the island of Osterøy.' },
  // Flåm railway
  { n: 'Kjosfossen', short: true, lat: 60.7470, lon: 7.1356, m: 'train', r: 0.8, t: 'Waterfall right by the platform. The train usually stops for photos; partly frozen in winter.', on: true },
  { n: 'Myrdalsberget', short: true, lat: 60.741, lon: 7.128, m: 'train', r: 1.2, t: 'The old navvy road climbs the wall in 21 hairpin bends.' },
  { n: 'Rjoandefossen', short: true, lat: 60.803, lon: 7.125, m: 'train', r: 2, t: 'Waterfall with a free fall of about 140 m.' },
  { n: 'Flåm church', short: true, lat: 60.8371, lon: 7.1218, m: 'train', r: 1.2, t: 'Dark wooden church from the 1660s in the old village.' },
  // Voss – Gudvangen road
  { n: 'Tvindefossen', lat: 60.727, lon: 6.486, m: 'bus', r: 1.2, t: 'Stepped waterfall right beside the road.' },
  { n: 'Oppheimsvatnet', lat: 60.775, lon: 6.59, m: 'bus', r: 2.5, t: 'Mountain lake along the road.' },
  { n: 'Stalheim', lat: 60.835, lon: 6.681, m: 'bus', r: 2.5, t: 'The valley drops away into Nærøydalen here. The road goes through tunnels; the old hotel sits on the edge above.' },
  { n: 'Jordalsnuten', lat: 60.853, lon: 6.745, m: 'bus', r: 3, t: 'Rounded dome of rock standing over Nærøydalen.' },
  // Nærøyfjord and Aurlandsfjord
  { n: 'Bakka', lat: 60.9173, lon: 6.8703, m: 'boat', r: 2, t: 'Small white church. The fjord is at its narrowest here, about 250 m.' },
  { n: 'Styvi', lat: 60.9427, lon: 6.9349, m: 'boat', r: 2, t: 'Old farm on the shore, on the former postal road along the fjord.' },
  { n: 'Beitelen', lat: 61.03, lon: 7.0, m: 'boat', r: 3, t: 'The headland where the Nærøyfjord meets the Aurlandsfjord.' },
  { n: 'Undredal', lat: 60.9516, lon: 7.1046, m: 'boat', r: 2.5, t: 'Goat-cheese village with a tiny stave church.' },
  { n: 'Aurlandsvangen', lat: 60.905, lon: 7.19, m: 'boat', r: 3, t: 'The main village on the Aurlandsfjord.' },
  // Coastal ship
  { n: 'Hornelen', lat: 61.855, lon: 5.25, m: 'ship', r: 9, t: 'Sea cliff of about 860 m, said to be the highest in Europe.' },
  { n: 'Stad', lat: 62.1867, lon: 5.126, m: 'ship', r: 14, t: 'Open sea around the Stad peninsula: the most exposed stretch of this coast. Expect movement.', sea: true },
  { n: 'Hustadvika', lat: 62.98, lon: 7.0, m: 'ship', r: 14, t: 'Open stretch between Molde and Kristiansund with no islands for shelter. Expect movement.', sea: true },
  { n: 'Agdenes lighthouse', lat: 63.6457, lon: 9.749, m: 'ship', r: 6, t: 'Marks the mouth of the Trondheimsfjord.' },
  { n: 'Munkholmen', lat: 63.4513, lon: 10.383, m: 'ship', r: 3, t: 'Small island off Trondheim: monastery, then fortress and prison.' },
]

/** The moment a journey is at fraction f of its line, from its timetable. */
export function timeAtF(j, f) {
  const s = j.stops
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i], b = s[i + 1]
    if (f <= b.f || i === s.length - 2) {
      const span = b.f - a.f
      const k = span > 0 ? Math.max(0, Math.min(1, (f - a.f) / span)) : 0
      return a.depMs + k * (b.arrMs - a.depMs) + (j.delayMs || 0)
    }
  }
  return j.s
}

const short = n => String(n || '').replace(/\s+(stasjon|S)$/i, '')
/** Which two timetable stops a point of the line lies between: 'A – B', or 'at A' at a stop. */
export function betweenStops(j, f) {
  const s = j.stops
  for (let i = 0; i < s.length; i++) if (Math.abs(s[i].f - f) < 0.0015) return `at ${short(s[i].name)}`
  for (let i = 0; i < s.length - 1; i++) if (f >= s[i].f && f <= s[i + 1].f) return `${short(s[i].name)} – ${short(s[i + 1].name)}`
  return ''
}

const hlCache = new WeakMap()
/** Landmarks along one journey, in the order they are passed. */
export function highlights(model, j) {
  if (!j || j.type !== 'transport' || j.s === null || !j.stops) return []
  const hit = hlCache.get(j)
  if (hit) return hit
  const route = model.routes.get(j.route)
  const out = []
  if (route && route.line.len) {
    const [[w, s], [e, n]] = route.line.bounds()
    for (const p of SIGHTS) {
      if (p.m !== j.mode && !(p.m === 'boat' && j.mode === 'ship') && !(p.m === 'ship' && j.mode === 'boat')) continue
      if (p.short && route.line.len > 40000) continue
      if (p.lon < w - 0.4 || p.lon > e + 0.4 || p.lat < s - 0.2 || p.lat > n + 0.2) continue
      const f = route.line.project(p.lon, p.lat)
      const at = route.line.pointAt(f)
      const km = haversine([at.lon, at.lat], [p.lon, p.lat]) / 1000
      if (km > p.r) continue
      let side = null
      if (!p.on && !p.sea && km > 0.25) {
        const ahead = route.line.pointAt(Math.min(1, f + 400 / route.line.len)), behind = route.line.pointAt(Math.max(0, f - 400 / route.line.len))
        const diff = ((bearing([at.lon, at.lat], [p.lon, p.lat]) - bearing([behind.lon, behind.lat], [ahead.lon, ahead.lat]) + 540) % 360) - 180
        side = Math.abs(diff) < 25 ? 'ahead' : Math.abs(diff) > 155 ? 'behind' : diff > 0 ? 'right' : 'left'
      }
      const ms = timeAtF(j, f)
      out.push({ name: p.n, text: p.t, note: p.w || '', side, on: !!p.on, sea: !!p.sea, f, ms, km, lat: p.lat, lon: p.lon, between: betweenStops(j, f), light: lightOf(sunAlt(ms, at.lat, at.lon)) })
    }
    out.sort((a, b) => a.ms - b.ms)
  }
  hlCache.set(j, out)
  return out
}

/** The next landmark ahead of T on a journey (within `aheadMin`), or the one being passed now. */
export function nextHighlight(model, j, T, aheadMin = 45) {
  const list = highlights(model, j)
  return list.find(h => h.ms >= T - 3 * 60000 && h.ms <= T + aheadMin * 60000) || null
}

const jlCache = new WeakMap()
/** How a journey sits against daylight: segments of 'day' | 'twilight' | 'dark' and a short sentence. */
export function journeyLight(model, j) {
  if (!j || j.s === null || !j.stops) return null
  const hit = jlCache.get(j)
  if (hit) return hit
  const step = Math.max(2, Math.round((j.e - j.s) / 60000 / 240)) * 60000
  const segs = []
  let dayMs = 0, twiMs = 0
  for (let t = j.s; t < j.e; t += step) {
    const p = journeyAt(model, j, t).pos
    if (!p) return null
    const l = lightOf(sunAlt(t, p.lat, p.lon))
    const end = Math.min(j.e, t + step)
    if (l === 'day') dayMs += end - t; else if (l === 'twilight') twiMs += end - t
    const last = segs[segs.length - 1]
    if (last && last.light === l) last.e = end
    else segs.push({ light: l, s: t, e: end })
  }
  const total = j.e - j.s
  const out = { segs, total, dayMs, twiMs, dayPct: dayMs / total, kind: dayMs === 0 && twiMs === 0 ? 'dark' : dayMs >= total * 0.98 ? 'day' : 'mixed' }
  jlCache.set(j, out)
  return out
}

/** The name of the timetable stop nearest in time to a moment of the journey. */
export function nearStop(j, ms) {
  let best = null
  for (const s of j.stops) { const t = Math.abs((s.arrMs || s.depMs) - ms); if (!best || t < best.t) best = { t, s } }
  return best ? best.s.name : ''
}
