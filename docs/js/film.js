// The trip played back as a short film on the map. Nothing is recorded: the
// film is a list of scenes worked out from the plan (rides along the traced
// routes, stays in the towns, the legs of an excursion), and each frame is
// drawn live. It needs no video file and no pictures.
import { Line, haversine, lonLat } from './geo.js'
import { dateOf } from './time.js'

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const NEAR = 6000
/** Closer in for a short hop, further out for a long line. */
export const zoomFor = km => clamp(10.2 - Math.log2(Math.max(8, km) / 14), 5.2, 10.5)
const ease = k => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2)

/**
 * The scenes of the film, in order. Each has { kind, at, dur } in seconds and:
 *   title  the whole route in view                        { title, sub, T }
 *   ride   a journey, or one stretch of a voyage           { entryId, title, sub, T0, T1, zoom }
 *   stay   a town: its name, nights and what we did there  { title, sub, places, ll, bounds, T }
 *   leg    a stretch of an excursion along its own line    { entryId, title, sub, mode, line, zoom, approx }
 *   pause  a stop on an excursion                          { entryId, title, sub, ll }
 */
export function buildFilm(model, { name = 'The trip', dates = '', totals = '', road = null } = {}) {
  const segs = []
  const push = s => { const p = segs[segs.length - 1]; s.at = p ? p.at + p.dur : 0; segs.push(s); return s }
  const js = model.journeys.filter(j => j.status !== 'cancelled' && !j.hidden).sort((a, b) => a.s - b.s)
  if (!js.length) return { segs, dur: 0 }
  const did = e => e.type === 'visit' && e.did && !e.hidden && e.status !== 'skipped' && e.status !== 'cancelled'
  const home = lonLat(js[0].stops[0])
  const seen = []
  const stays = model.entries.filter(e => e.type === 'stay' && e.status !== 'cancelled' && !e.hidden && lonLat(e.place))
  // A town after we arrive: what it was to us. Shown in full the first time, briefly when we come back.
  const stay = (ll, title, from, to) => {
    if (!ll) return
    const again = seen.some(p => haversine(p, ll) < NEAR)
    seen.push(ll)
    const here = model.entries.filter(e => did(e) && !e.partOf && !e.legs && !e.travel && !e.onboard && !e.onboardOf && e.cat !== 'custom' && e.cat !== 'break' && lonLat(e.place) && haversine(lonLat(e.place), ll) < NEAR)
    const names = [...new Set(here.map(e => e.title))]
    const nights = stays.filter(e => haversine(lonLat(e.place), ll) < NEAR).reduce((n, e) => n + Math.max(0, Math.round((Date.parse(e.to) - Date.parse(e.from)) / 86400000)), 0)
    const pts = [ll, ...here.map(e => lonLat(e.place)), ...stays.filter(e => haversine(lonLat(e.place), ll) < NEAR).map(e => lonLat(e.place))]
    const b = [[Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1]))], [Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))]]
    if (again) push({ kind: 'stay', dur: 1.1, title, sub: 'Back again', places: [], ll, bounds: b, T: from })
    else push({ kind: 'stay', dur: 2.2 + 0.36 * Math.min(names.length, 7), title, sub: nights ? `${nights} night${nights === 1 ? '' : 's'}` : '', places: names.slice(0, 7), more: Math.max(0, names.length - 7), ll, bounds: b, T: from })
    // an excursion that set out from here while we were in this town
    for (const e of model.entries) {
      if (!e.legs || !did(e) || e.s === null || e.s === undefined || e.s < from - 3600000 || e.s > to) continue
      for (const l of e.legs) {
        if (Array.isArray(l.line) && l.line.length > 1) {
          // a leg known only by its ends follows the road when the road is known; otherwise it is left out, never flown
          const coords = l.straight ? (road ? road(l.line[0], l.line[l.line.length - 1]) : null) : l.line
          if (!coords) continue
          const line = new Line(coords), km = line.len / 1000
          push({ kind: 'leg', dur: clamp(1 + km / 26, 1.2, 3.2), entryId: e.id, title: e.nick || e.title, sub: `${l.name ? `${l.name} · ` : ''}${l.from} → ${l.to}`, mode: l.mode, line, zoom: zoomFor(km * 1.6), approx: !!l.approx, T: e.s })
        } else if (l.stop) {
          const k = model.byId.get(l.stop), at = k && lonLat(k.place)
          const prev = segs[segs.length - 1]
          const end = prev && prev.line ? prev.line.c[prev.line.c.length - 1] : null
          push({ kind: 'pause', dur: 1.9, entryId: l.stop, title: l.name || (k && k.title) || '', sub: e.nick || e.title, ll: at || end, T: e.s })
        }
      }
    }
  }
  push({ kind: 'title', dur: 2.4, title: name, sub: dates, T: js[0].s })
  js.forEach((j, i) => {
    const route = model.routes.get(j.route)
    const first = j.stops[0], last = j.stops[j.stops.length - 1]
    const km = route && route.km ? +route.km : haversine(lonLat(first) || [0, 0], lonLat(last) || [0, 0]) / 1000
    const calls = j.stops.slice(1, -1).filter(s => s.shore && lonLat(s))
    const cuts = [{ T: j.s, name: j.from?.name || first.name }, ...calls.flatMap(s => [{ T: s.arrMs, name: s.name, stop: s }, { T: s.depMs, name: s.name, skip: true }]), { T: j.e, name: j.to?.name || last.name, end: true }]
    for (let k = 0; k + 1 < cuts.length; k++) {
      const a = cuts[k], b = cuts[k + 1]
      if (b.skip) { stay(lonLat(a.stop), a.name, a.T, b.T); continue } // in port: the town, then on
      const part = km * (b.T - a.T) / Math.max(1, j.e - j.s)
      push({ kind: 'ride', dur: clamp(2.4 + part / 90, 2.6, 9), entryId: j.id, title: j.nick || j.title, sub: `${a.name} → ${b.name}`, mode: j.mode, T0: a.T, T1: b.T, zoom: zoomFor(part) })
      if (b.end) {
        const ll = lonLat(last), next = js[i + 1]
        if (ll && !(i === js.length - 1 && home && haversine(home, ll) < NEAR)) stay(ll, String(b.name).replace(/\s+(S|stasjon)$/i, ''), j.e, next ? next.s : j.e + 86400000)
      }
    }
  })
  push({ kind: 'title', dur: 3.4, title: name, sub: totals || 'Home again', T: js[js.length - 1].e, end: true })
  const lastSeg = segs[segs.length - 1]
  return { segs, dur: lastSeg.at + lastSeg.dur }
}

/** What to draw at a moment of the film: the scene, how far into it, the plan's clock, and a position on an excursion's own line. */
export function frameAt(film, sec) {
  if (!film || !film.segs.length) return null
  const t = clamp(sec, 0, film.dur - 1e-6)
  let i = film.segs.findIndex(s => t < s.at + s.dur)
  if (i < 0) i = film.segs.length - 1
  const seg = film.segs[i], k = clamp((t - seg.at) / seg.dur, 0, 1)
  const out = { i, seg, k, T: seg.T, pos: null }
  if (seg.kind === 'ride') out.T = seg.T0 + (seg.T1 - seg.T0) * ease(k)
  else if (seg.kind === 'leg') { const p = seg.line.pointAt(ease(k)); out.pos = { lon: p.lon, lat: p.lat, mode: seg.mode } }
  else if (seg.kind === 'pause' && seg.ll) out.pos = { lon: seg.ll[0], lat: seg.ll[1], mode: 'pin' }
  out.date = dateOf(out.T)
  return out
}
