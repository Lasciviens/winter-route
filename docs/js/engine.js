// The schedule engine. Pure functions: given the saved plan and a moment in
// time, work out what the plan says — current activity, next commitment,
// transfer margins, conflicts, free time and the SCHEDULED position along the
// traced route. Nothing here reads a device location; there is none to read.
import { toMs, dateOf, timeOf, addDays, fmtDur, clock } from './time.js'
import { Line, decode, haversine, walkMinutes, lonLat } from './geo.js'

export const DEFAULTS = {
  bufferMin: 5,        // be at a boarding point this long before departure
  shoreBufferMin: 15,  // spare time before an "all aboard" deadline
  allAboardMin: 30,    // default all-aboard lead before a ship leaves a port
  transferMaxMin: 180, // two journeys closer than this form a transfer
  arrivedMin: 15,      // how long the "arrived" card stays after a final arrival
  dayStart: '08:00',
  dayEnd: '22:00',
  visitMin: 60,
}
const MIN = 60000
const ONBOARD_CATS = new Set(['meal', 'cafe', 'break', 'restaurant', 'custom'])
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

// ── model ───────────────────────────────────────────────────────────────────
const lineCache = new Map()
function routeOf(doc) {
  const key = doc.id
  const hit = lineCache.get(key)
  if (hit && hit.enc === doc.data.enc) return hit.route
  const route = { id: doc.id, ...doc.data, line: new Line(decode(doc.data.enc || '', 5)) }
  lineCache.set(key, { enc: doc.data.enc, route })
  return route
}

function normStops(e, route) {
  let stops = Array.isArray(e.stops) && e.stops.length >= 2 ? e.stops.map(s => ({ ...s })) : [
    { name: e.from?.name || 'Start', lat: e.from?.lat, lon: e.from?.lon },
    { name: e.to?.name || 'End', lat: e.to?.lat, lon: e.to?.lon },
  ]
  const last = stops.length - 1
  stops.forEach((s, i) => {
    s.arrMs = i === 0 ? e.s : toMs(s.arr || s.dep)
    s.depMs = i === last ? e.e : toMs(s.dep || s.arr)
    if (i === 0) s.depMs = e.s
    if (i === last) s.arrMs = e.e
    if (!isFinite(s.arrMs)) s.arrMs = NaN
    if (!isFinite(s.depMs)) s.depMs = s.arrMs
  })
  // Stops without a usable time are kept as places but not used for progress.
  stops = stops.filter((s, i) => i === 0 || i === last || isFinite(s.arrMs))
  stops.forEach((s, i) => {
    if (typeof s.f !== 'number') {
      const ll = lonLat(s)
      s.f = i === 0 ? 0 : i === stops.length - 1 ? 1 : (route && ll ? route.line.project(ll[0], ll[1]) : i / (stops.length - 1))
    }
  })
  for (let i = 1; i < stops.length; i++) { // keep everything monotonic
    if (stops[i].f < stops[i - 1].f) stops[i].f = stops[i - 1].f
    if (stops[i].arrMs < stops[i - 1].depMs) stops[i].arrMs = stops[i - 1].depMs
    if (stops[i].depMs < stops[i].arrMs) stops[i].depMs = stops[i].arrMs
  }
  return stops
}

/** What a journey is called on screen: the kind of transport, never a line number. */
export function plainLine(d) {
  const all = `${d.line || ''} ${d.operator || ''} ${d.title || ''}`
  if (d.mode === 'ship') return /hurtigruten/i.test(all) ? 'Hurtigruten' : /havila/i.test(all) ? 'Havila' : 'Ship'
  if (d.mode === 'boat') return /cruise/i.test(all) ? 'Fjord cruise' : /ferry|ferje/i.test(all) ? 'Ferry' : 'Boat'
  return { train: 'Train', bus: 'Bus', walk: 'Walk' }[d.mode] || 'Journey'
}
function plainTitle(d, label) {
  const t = String(d.title || '').trim(), raw = String(d.line || '').trim()
  const rest = raw && t.toLowerCase().startsWith(raw.toLowerCase() + ' ') ? t.slice(raw.length).trim() : (/^[A-Z]{1,4}\s?\d{1,4}\s/.exec(t) ? t.replace(/^[A-Z]{1,4}\s?\d{1,4}\s+/, '') : null)
  if (rest === null) return t || `${label} ${d.from?.name || ''} → ${d.to?.name || ''}`
  return new RegExp('^' + label + '\\b', 'i').test(rest) ? rest : `${label} ${rest}`
}

function normEntry(doc, routes) {
  const d = doc.data || {}
  const e = { ...d, id: doc.id, rev: doc.rev }
  e.status = d.status || 'planned'
  e.active = e.status !== 'cancelled' && e.status !== 'skipped'
  e.s = null; e.e = null
  if (d.type === 'transport') {
    e.code = d.line || ''
    e.line = plainLine(d)
    e.title = plainTitle(d, e.line)
    e.s = toMs(d.dep); e.e = toMs(d.arr)
    if (!isFinite(e.s) || !isFinite(e.e) || e.e <= e.s) { e.s = null; e.e = null; e.broken = true } else {
      e.date = dateOf(e.s)
      e.delayMs = Math.max(0, +d.delay || 0) * MIN
      e.eEst = e.e + e.delayMs
      e.stops = normStops(e, routes.get(d.route))
      e.dur = (e.e - e.s) / MIN
    }
  } else if (d.type === 'visit' || d.type === 'task') {
    if (d.date && d.start) {
      const s = toMs(`${d.date}T${d.start}`)
      if (isFinite(s)) {
        e.s = s
        e.dur = d.type === 'task' ? (+d.dur || 0) : (+d.dur > 0 ? +d.dur : DEFAULTS.visitMin)
        e.e = s + e.dur * MIN
      }
    }
  }
  return e
}

/** Build the working model from saved documents ({id, kind, data, deleted}). */
export function buildModel(docs) {
  const routes = new Map(), entries = [], byId = new Map()
  let trip = {}, settings = {}
  const list = Array.from(docs)
  for (const doc of list) if (!doc.deleted && doc.kind === 'route') routes.set(doc.id, routeOf(doc))
  for (const doc of list) {
    if (doc.deleted) continue
    if (doc.kind === 'entry') { const e = normEntry(doc, routes); entries.push(e); byId.set(e.id, e) }
    else if (doc.kind === 'trip') trip = doc.data || {}
    else if (doc.kind === 'settings') settings = doc.data || {}
  }
  const journeys = entries.filter(e => e.type === 'transport' && e.active && e.s !== null).sort((a, b) => a.s - b.s)
  const timed = entries.filter(e => e.type === 'visit' && e.active && e.s !== null).sort((a, b) => a.s - b.s || a.e - b.e)
  for (const v of timed) v.onboardOf = onboardJourney(v, journeys)
  const tripStart = journeys.length ? journeys[0].s : (trip.start ? toMs(trip.start) : null)
  const tripEnd = journeys.length ? Math.max(...journeys.map(j => j.e)) : (trip.end ? toMs(addDays(trip.end, 1)) : null)
  const cfg = { ...DEFAULTS, ...Object.fromEntries(Object.entries(settings).filter(([k, v]) => k in DEFAULTS && v !== null && v !== '')) }
  return { entries, byId, routes, journeys, timed, trip, settings, cfg, tripStart, tripEnd }
}

const hasCoords = p => !!lonLat(p)
/** A meal or break with no place of its own that sits wholly inside a journey is taken on board. */
function onboardJourney(v, journeys) {
  if (v.onboard === false) return null
  const j = journeys.find(j => v.s >= j.s && v.e <= j.e)
  if (!j) return null
  if (v.onboard === true) return j
  if (hasCoords(v.place) || !ONBOARD_CATS.has(v.cat)) return null
  const port = shoreStopAt(j, v.s)
  return port ? null : j
}

// ── journeys ────────────────────────────────────────────────────────────────
export function shoreInfo(model, j, stop) {
  const cfg = model.cfg
  const sh = stop.shore || {}
  let allAboard = stop.depMs - cfg.allAboardMin * MIN
  if (sh.allAboard) {
    const t = toMs(`${dateOf(stop.depMs)}T${sh.allAboard}`)
    if (isFinite(t)) allAboard = t > stop.depMs ? t - 86400000 : t
  }
  return { stop, arrMs: stop.arrMs, depMs: stop.depMs, allAboardMs: allAboard, confirmed: !!sh.confirmed, bufferMin: sh.bufferMin ?? cfg.shoreBufferMin, quay: lonLat(stop) }
}
function shoreStopAt(j, T) {
  if (!j.stops) return null
  return j.stops.find((s, i) => s.shore && i > 0 && i < j.stops.length - 1 && T >= s.arrMs && T < s.depMs) || null
}
/** Where a journey is at time T according to its timetable. */
export function journeyAt(model, j, T) {
  const stops = j.stops, last = stops.length - 1
  const t = clamp(T - (j.delayMs || 0), j.s, j.e)
  let i = 0
  for (let k = 0; k < last; k++) if (stops[k].depMs <= t) i = k
  let f, at = null, next = stops[Math.min(i + 1, last)], segPct = 0, from = stops[i]
  if (t >= j.e) { at = stops[last]; f = 1; next = null; from = stops[last] }
  else if (t >= next.arrMs) { at = next; f = next.f; from = next; next = stops[Math.min(i + 2, last)] }
  else {
    const span = next.arrMs - from.depMs
    segPct = span > 0 ? (t - from.depMs) / span : 0
    f = from.f + segPct * (next.f - from.f)
    if (segPct === 0) at = from
  }
  const route = model.routes.get(j.route)
  let pos = null
  if (route && route.line.len) { const p = route.line.pointAt(f); pos = { lon: p.lon, lat: p.lat, bearing: p.bearing } }
  else {
    const a = lonLat(at || from), b = lonLat(next || from)
    if (a && b) pos = { lon: a[0] + segPct * (b[0] - a[0]), lat: a[1] + segPct * (b[1] - a[1]), bearing: 0 }
    else if (a) pos = { lon: a[0], lat: a[1], bearing: 0 }
  }
  return { f, at, from, next, segPct, pos, hasRoute: !!(route && route.line.len) }
}

function boardInfo(model, j, fromPlace) {
  const b = j.board || {}
  const place = hasCoords(b.place) ? b.place : (j.stops ? j.stops[0] : j.from)
  const walkMin = b.walkMin ?? (walkMinutes(lonLat(fromPlace), lonLat(place)) || 0)
  const bufferMin = b.bufferMin ?? model.cfg.bufferMin
  return { place: { name: b.place?.name || j.from?.name || place?.name, lat: place?.lat, lon: place?.lon }, walkMin, bufferMin, walk: b.walk || null, text: b.text || '', beThereMs: j.s - bufferMin * MIN, leaveByMs: j.s - (walkMin + bufferMin) * MIN }
}
const endPlace = e => (e.type === 'transport' ? (e.stops ? { name: e.to?.name || e.stops[e.stops.length - 1].name, lat: e.stops[e.stops.length - 1].lat, lon: e.stops[e.stops.length - 1].lon } : e.to) : e.place)

/** The last place the plan put us before T that has coordinates. */
function lastPlanned(model, T) {
  let best = null
  for (const b of [...model.journeys, ...model.timed]) {
    const end = b.type === 'transport' ? b.eEst : b.e
    if (b.s > T || b.onboardOf) continue
    const place = b.type === 'transport' ? (end <= T ? endPlace(b) : null) : b.place
    if (!hasCoords(place)) continue
    const when = Math.min(end, T)
    if (!best || when > best.when || (when === best.when && b.s > best.entry.s)) best = { when, place, entry: b }
  }
  return best
}

/**
 * What is in the plan counts as done once its time has passed: a journey when
 * it has arrived, a timed visit when it ends, anything else on a day when that
 * day is over. Skipped and cancelled stay as they are. Uses the real clock,
 * never a previewed time.
 */
export function didIt(e, now, strict = false) {
  if (!e) return false
  if (e.status === 'done') return true
  if (e.status === 'skipped' || e.status === 'cancelled' || e.type === 'task' || e.type === 'stay') return false
  if (e.type === 'transport') return e.s !== null && now >= e.eEst
  // Once visits have been confirmed one by one, a plan whose time has merely passed is not a visit.
  if (strict) return false
  if (e.s !== null) return now >= e.e
  return !!e.date && now >= toMs(addDays(e.date, 1))
}

export function tripProgress(model, T) {
  const { tripStart: a, tripEnd: b } = model
  if (a === null || b === null) return null
  return { startMs: a, endMs: b, pct: clamp((T - a) / (b - a), 0, 1), elapsedMs: clamp(T - a, 0, b - a), remainingMs: clamp(b - T, 0, b - a), toStartMs: Math.max(0, a - T), phase: T < a ? 'before' : T >= b ? 'after' : 'during' }
}

function nextFixed(model, T, exclude) {
  const j = model.journeys.find(x => x.s > T && x !== exclude)
  const r = model.timed.find(v => v.s > T && v.plan === 'booked' && !v.onboardOf)
  const out = []
  if (j) out.push({ kind: 'departure', entry: j, atMs: j.s })
  if (r) out.push({ kind: 'reservation', entry: r, atMs: r.s })
  out.sort((a, b) => a.atMs - b.atMs)
  return out[0] || null
}

/** Everything the Today card needs for the moment T. */
export function stateAt(model, T) {
  const { journeys, timed, cfg } = model
  const st = { t: T, date: dateOf(T), time: timeOf(T), trip: tripProgress(model, T), now: null, next: null, position: null, ship: null, onboard: [] }
  const curJ = journeys.find(j => j.s <= T && T < j.eEst)
  const prevJ = [...journeys].reverse().find(j => j.eEst <= T) || null
  const nextJ = journeys.find(j => j.s > T) || null
  const curVs = timed.filter(v => v.s <= T && T < v.e)
  const nextV = timed.find(v => v.s > T) || null
  st.next = nextFixed(model, T, null)
  if (st.next) st.next.inMs = st.next.atMs - T

  const leaveFor = (fromPlace) => {
    if (!st.next) return null
    const target = st.next.entry
    if (st.next.kind === 'departure') { const b = boardInfo(model, target, fromPlace); return { ...b, forEntry: target, atMs: target.s } }
    const walkMin = walkMinutes(lonLat(fromPlace), lonLat(target.place)) || 0
    return { place: target.place, walkMin, bufferMin: 0, leaveByMs: target.s - walkMin * MIN, forEntry: target, atMs: target.s }
  }

  if (curJ) {
    const ja = journeyAt(model, curJ, T)
    const port = shoreStopAt(curJ, T - (curJ.delayMs || 0))
    st.onboard = curVs.filter(v => v.onboardOf === curJ)
    if (port) {
      // Docked with shore leave: the ship stays at the quay, we follow the shore plan.
      const sh = shoreInfo(model, curJ, port)
      const shoreNow = curVs.find(v => !v.onboardOf) || null
      const shoreNext = timed.find(v => v.s > T && v.s < port.depMs && !v.onboardOf) || null
      const lp = lastPlanned(model, T)
      const lastShore = lp && lp.entry.type === 'visit' && lp.entry.s >= port.arrMs ? lp : null
      const here = shoreNow && hasCoords(shoreNow.place) ? shoreNow.place : lastShore ? lastShore.place : null
      const returnWalkMin = here && sh.quay ? walkMinutes(lonLat(here), sh.quay) : 0
      st.now = { kind: 'port', entry: curJ, stop: port, ...sh, shoreNow, shoreNext, returnWalkMin, leaveByMs: sh.allAboardMs - (returnWalkMin + sh.bufferMin) * MIN, leftMs: sh.allAboardMs - T, windowMin: (port.depMs - port.arrMs) / MIN, here: here || null }
      st.ship = { lat: port.lat, lon: port.lon, name: curJ.vehicle || curJ.title, entry: curJ }
      st.position = here
        ? { lat: here.lat, lon: here.lon, mode: 'walk', certain: !!shoreNow, label: shoreNow ? shoreNow.title : `Last planned stop: ${here.name || lastShore.entry.title}`, entryId: (shoreNow || lastShore.entry).id }
        : { lat: port.lat, lon: port.lon, mode: 'ship', certain: true, label: `${port.name} quay`, entryId: curJ.id }
      const ab = { kind: 'allaboard', entry: curJ, atMs: sh.allAboardMs, inMs: sh.allAboardMs - T }
      if (!st.next || ab.atMs <= st.next.atMs) st.next = ab
    } else {
      const total = curJ.eEst - curJ.s
      st.now = {
        kind: 'journey', entry: curJ, pct: clamp((T - curJ.s) / total, 0, 1), elapsedMs: T - curJ.s, remainingMs: curJ.eEst - T, totalMs: total,
        atStop: ja.at && ja.segPct === 0 && T >= ja.at.arrMs + (curJ.delayMs || 0) && ja.at !== curJ.stops[0] ? ja.at : null,
        fromStop: ja.from, nextStop: ja.next, nextStopInMs: ja.next ? ja.next.arrMs + (curJ.delayMs || 0) - T : null, segPct: ja.segPct, f: ja.f,
        delayMin: (curJ.delayMs || 0) / MIN, estArrMs: curJ.eEst,
      }
      if (ja.pos) st.position = { ...ja.pos, mode: curJ.mode || 'train', certain: true, traced: ja.hasRoute, label: curJ.title, entryId: curJ.id, routeId: curJ.route, f: ja.f }
      const after = journeys.find(j => j.s >= curJ.e && j !== curJ)
      if (after && (after.s - curJ.e) / MIN <= cfg.transferMaxMin) {
        const b = boardInfo(model, after, endPlace(curJ))
        st.now.connection = { entry: after, totalMin: (after.s - curJ.e) / MIN, afterDelayMin: (after.s - curJ.eEst) / MIN, needMin: b.walkMin + b.bufferMin, atRisk: (after.s - curJ.eEst) / MIN < b.walkMin + b.bufferMin, board: b }
      }
    }
    return st
  }

  const curV = curVs.find(v => !v.onboardOf) || null
  if (curV) {
    const lf = leaveFor(curV.place)
    st.now = { kind: 'visit', entry: curV, leftMs: curV.e - T, plannedMin: curV.dur, leave: lf, overruns: !!(lf && curV.e > lf.leaveByMs) }
    const lp = hasCoords(curV.place) ? null : lastPlanned(model, T)
    if (hasCoords(curV.place)) st.position = { lat: curV.place.lat, lon: curV.place.lon, mode: 'walk', certain: true, label: curV.title, entryId: curV.id }
    else if (lp) st.position = { lat: lp.place.lat, lon: lp.place.lon, mode: 'pin', certain: false, label: `Last planned location: ${lp.place.name || lp.entry.title}`, entryId: lp.entry.id }
    return st
  }

  const trip = st.trip
  if (!trip || !journeys.length) { st.now = { kind: 'empty' }; return st }
  if (trip.phase === 'before') {
    const first = journeys[0], b = boardInfo(model, first, null)
    if (first.s - T > 90 * MIN) {
      st.now = { kind: 'pretrip', entry: first, inMs: first.s - T, board: b }
      st.position = hasCoords(b.place) ? { lat: b.place.lat, lon: b.place.lon, mode: 'pin', certain: false, label: `The trip starts at ${b.place.name}`, entryId: first.id } : null
      return st
    }
  }
  const lp = lastPlanned(model, T)
  const prevEnd = lp ? lp.when : null
  const arrivedFresh = prevJ && T - prevJ.eEst < cfg.arrivedMin * MIN && (!nextJ || (nextJ.s - prevJ.e) / MIN > cfg.transferMaxMin)
  if (nextJ && prevJ && (nextJ.s - prevJ.e) / MIN <= cfg.transferMaxMin) {
    // Between two journeys: a transfer.
    const b = boardInfo(model, nextJ, endPlace(prevJ))
    const leftMs = nextJ.s - T
    st.now = { kind: 'transfer', from: prevJ, entry: nextJ, totalMin: (nextJ.s - prevJ.e) / MIN, leftMs, board: b, usableMin: Math.max(0, Math.floor(leftMs / MIN - b.walkMin - b.bufferMin)), nextVisit: nextV && nextV.s < nextJ.s ? nextV : null, lateMin: (prevJ.delayMs || 0) / MIN }
    st.position = transferPosition(model, prevJ, nextJ, b, T)
    return st
  }
  if (arrivedFresh) {
    const todayV = nextV && dateOf(nextV.s) === st.date ? nextV : null
    const flexNext = nextJ ? (todayV || firstUntimed(model, st.date) || nextV) : todayV
    st.now = { kind: 'arrived', entry: prevJ, pct: 1, place: endPlace(prevJ), sinceMs: T - prevJ.eEst, nextItem: flexNext, final: !nextJ }
    const p = endPlace(prevJ)
    if (hasCoords(p)) st.position = { lat: p.lat, lon: p.lon, mode: prevJ.mode || 'train', certain: true, label: `Arrived: ${p.name}`, entryId: prevJ.id }
    return st
  }
  if (trip.phase === 'after') {
    const p = endPlace(prevJ)
    st.now = { kind: 'posttrip', entry: prevJ, place: p }
    if (hasCoords(p)) st.position = { lat: p.lat, lon: p.lon, mode: 'pin', certain: false, label: `Trip ended at ${p.name}`, entryId: prevJ.id }
    return st
  }
  // Unscheduled time. Close to a departure we show its boarding point; otherwise
  // the last place the plan mentions — never a guess at where we really are.
  const nextAny = [nextJ, nextV].filter(Boolean).sort((a, b) => a.s - b.s)[0] || null
  const lf = leaveFor(lp ? lp.place : null)
  const untilMs = nextAny ? nextAny.s : null
  const usableMin = untilMs === null ? null : Math.max(0, Math.floor(((nextAny === nextJ && lf ? lf.leaveByMs : untilMs) - T) / MIN))
  st.now = { kind: nextJ && nextJ === nextAny && nextJ.s - T <= 90 * MIN ? 'departure' : 'free', entry: nextJ && nextJ === nextAny ? nextJ : null, nextItem: nextAny, untilMs, freeMin: untilMs === null ? null : (untilMs - T) / MIN, usableMin, leave: lf, sinceMs: prevEnd, last: lp, board: nextJ ? boardInfo(model, nextJ, lp ? lp.place : null) : null }
  if (st.now.kind === 'departure' && hasCoords(st.now.board.place) && nextJ.s - T <= 45 * MIN) {
    const p = st.now.board.place
    st.position = { lat: p.lat, lon: p.lon, mode: 'pin', certain: false, label: `Boarding point: ${p.name}`, entryId: nextJ.id }
  } else if (lp) {
    st.position = { lat: lp.place.lat, lon: lp.place.lon, mode: 'pin', certain: false, label: `Last planned location: ${lp.place.name || lp.entry.title}`, entryId: lp.entry.id }
  } else if (nextJ) {
    const b = boardInfo(model, nextJ, null)
    if (hasCoords(b.place)) st.position = { lat: b.place.lat, lon: b.place.lon, mode: 'pin', certain: false, label: `Next departure from ${b.place.name}`, entryId: nextJ.id }
  }
  return st
}

function transferPosition(model, prevJ, nextJ, b, T) {
  const walk = b.walk ? model.routes.get(b.walk) : null
  const since = (T - prevJ.eEst) / MIN
  if (walk && walk.line.len && b.walkMin > 0 && since < b.walkMin) {
    const p = walk.line.pointAt(clamp(since / b.walkMin, 0, 1))
    return { lon: p.lon, lat: p.lat, bearing: p.bearing, mode: 'walk', certain: true, traced: true, label: walk.name || 'Walk to the next departure', entryId: nextJ.id, routeId: walk.id, f: since / b.walkMin }
  }
  const p = hasCoords(b.place) ? b.place : endPlace(prevJ)
  if (!hasCoords(p)) return null
  return { lat: p.lat, lon: p.lon, mode: 'walk', certain: true, label: b.place?.name || 'Transfer', entryId: nextJ.id }
}

function firstUntimed(model, date) {
  return model.entries.filter(e => e.type === 'visit' && e.active && e.status !== 'done' && e.date === date && e.s === null)
    .sort((a, b) => (a.sort ?? 1e9) - (b.sort ?? 1e9))[0] || null
}

// ── a day: rows, free time, conflicts ───────────────────────────────────────
/** Intervals of a day during which we are committed to being somewhere specific. */
function busyIntervals(model, d0, d1) {
  const out = []
  for (const j of model.journeys) {
    if (j.eEst <= d0 || j.s >= d1) continue
    let from = j.s
    for (const s of j.stops) {
      if (!s.shore || s === j.stops[0] || s === j.stops[j.stops.length - 1]) continue
      const sh = shoreInfo(model, j, s)
      out.push({ s: from, e: s.arrMs, entry: j, kind: 'journey' })
      from = sh.allAboardMs
      out.push({ s: s.arrMs, e: sh.allAboardMs, entry: j, kind: 'shore', shore: sh })
    }
    out.push({ s: from, e: j.e, entry: j, kind: 'journey' })
  }
  for (const v of model.timed) if (!v.onboardOf && v.e > d0 && v.s < d1) out.push({ s: v.s, e: v.e, entry: v, kind: 'visit' })
  return out.filter(b => b.e > b.s).sort((a, b) => a.s - b.s || a.e - b.e)
}

/** Problems with one timed entry, given everything else in the plan. */
export function issuesFor(model, v, ignoreId = null) {
  const issues = []
  if (v.s === null || v.s === undefined) return issues
  if (v.type === 'transport') {
    const prev = [...model.journeys].reverse().find(j => j.id !== v.id && j.e <= v.s)
    if (prev && (v.s - prev.e) / MIN <= model.cfg.transferMaxMin) {
      const b = boardInfo(model, v, endPlace(prev))
      const have = (v.s - prev.e) / MIN, need = b.walkMin + b.bufferMin
      if (have < need) issues.push({ type: 'tight', level: 'warn', msg: `Only ${fmtDur(have)} after ${prev.title}: ${fmtDur(b.walkMin)} walk + ${fmtDur(b.bufferMin)} boarding needed.` })
      if (prev.delayMs && (v.s - prev.eEst) / MIN < need) issues.push({ type: 'connection', level: 'bad', msg: `${prev.title} is running ${fmtDur(prev.delayMs / MIN)} late: estimated arrival ${timeOf(prev.eEst)} leaves ${fmtDur(Math.max(0, (v.s - prev.eEst) / MIN))} for this connection.` })
    }
    const clash = model.journeys.find(j => j.id !== v.id && j.s < v.e && v.s < j.e)
    if (clash) issues.push({ type: 'overlap', level: 'bad', msg: `Overlaps ${clash.title} (${timeOf(clash.s)}–${timeOf(clash.e)}).` })
    return issues
  }
  if (v.type !== 'visit') return issues
  const onboardOf = 'onboardOf' in v ? v.onboardOf : onboardJourney(v, model.journeys)
  if (v.onboard === true && !onboardOf) issues.push({ type: 'onboard', level: 'warn', msg: 'Marked "on board", but it does not sit inside a journey.' })
  if (onboardOf) return issues
  for (const j of model.journeys) {
    if (j.eEst <= v.s - 4 * 60 * MIN || j.s >= v.e + 4 * 60 * MIN) continue
    // moving parts of the journey
    let from = j.s
    const parts = []
    for (const s of j.stops) {
      if (!s.shore || s === j.stops[0] || s === j.stops[j.stops.length - 1]) continue
      const sh = shoreInfo(model, j, s)
      parts.push([from, s.arrMs]); from = sh.allAboardMs
      if (v.s >= s.arrMs && v.s < s.depMs) {
        const walk = sh.quay && hasCoords(v.place) ? walkMinutes(lonLat(v.place), sh.quay) : 0
        const leaveBy = sh.allAboardMs - (walk + sh.bufferMin) * MIN
        if (v.e > sh.allAboardMs) issues.push({ type: 'aboard', level: 'bad', msg: `Ends after the all-aboard time ${timeOf(sh.allAboardMs)} for ${j.vehicle || j.title}.` })
        else if (v.e > leaveBy) issues.push({ type: 'aboard', level: 'warn', msg: `Leave by ${timeOf(leaveBy)} to be back on board by ${timeOf(sh.allAboardMs)} (${fmtDur(walk)} walk + ${fmtDur(sh.bufferMin)} spare).` })
      }
    }
    parts.push([from, j.e])
    const hit = parts.find(([a, b]) => v.s < b && a < v.e)
    const duringShore = j.stops.some(s => s.shore && v.s >= s.arrMs && v.e <= shoreInfo(model, j, s).allAboardMs)
    if (hit && !duringShore && !issues.some(i => i.type === 'aboard' && i.level === 'bad')) {
      if (v.s < j.s) issues.push({ type: 'journey', level: 'bad', msg: `Runs past the ${timeOf(j.s)} departure of ${j.title}. ${fmtDur(Math.max(0, (j.s - v.s) / MIN))} available.` })
      else if (v.s >= hit[0]) issues.push({ type: 'journey', level: 'bad', msg: `We are on ${j.title} then (${timeOf(j.s)}–${timeOf(j.e)}). Mark it "on board" if it happens on the way.` })
      else issues.push({ type: 'journey', level: 'bad', msg: `Overlaps ${j.title} (${timeOf(j.s)}–${timeOf(j.e)}).` })
    } else if (!hit && v.e <= j.s && j.s - v.e < 3 * 60 * MIN) {
      const next = model.journeys.find(x => x.s >= v.e)
      if (next === j) {
        const b = boardInfo(model, j, hasCoords(v.place) ? v.place : null)
        const need = b.walkMin + b.bufferMin, have = (j.s - v.e) / MIN
        if (have < need) issues.push({ type: 'tight', level: 'warn', msg: `Only ${fmtDur(have)} before ${j.title} at ${timeOf(j.s)}: ${fmtDur(b.walkMin)} walk + ${fmtDur(b.bufferMin)} boarding needed.` })
      }
    }
  }
  for (const o of model.timed) {
    if (o.id === v.id || o.id === ignoreId || o.onboardOf) continue
    if (o.s < v.e && v.s < o.e) issues.push({ type: 'overlap', level: 'bad', msg: `Overlaps ${o.title} (${timeOf(o.s)}–${timeOf(o.e)}).`, with: o.id })
  }
  if (hasCoords(v.place)) {
    const before = [...busyBlocks(model, v)].filter(b => b.e <= v.s).sort((a, b) => b.e - a.e)[0]
    if (before && hasCoords(before.place) && v.s - before.e < 6 * 60 * MIN) {
      const walk = walkMinutes(lonLat(before.place), lonLat(v.place)), have = (v.s - before.e) / MIN
      const km = haversine(lonLat(before.place), lonLat(v.place)) / 1000
      if (walk > have + 2 && km > 0.4) issues.push({ type: 'detour', level: 'warn', msg: `About ${fmtDur(walk)} on foot from ${before.name} (${km.toFixed(1)} km); ${fmtDur(have)} planned in between.` })
      else if (km > 4) issues.push({ type: 'detour', level: 'info', msg: `Long detour: ${km.toFixed(1)} km from ${before.name}.` })
    }
  }
  return issues
}
function* busyBlocks(model, except) {
  for (const j of model.journeys) { const p = endPlace(j); yield { s: j.s, e: j.eEst, place: p, name: p?.name || j.title } }
  for (const o of model.timed) if (o.id !== except.id && !o.onboardOf) yield { s: o.s, e: o.e, place: o.place, name: o.place?.name || o.title }
}

/** The free window around a moment of a day, and whether a visit of `dur` minutes fits there. */
export function freeWindow(model, startMs, ignoreId = null) {
  const d0 = toMs(dateOf(startMs)), d1 = d0 + 86400000 + 6 * 3600000
  const busy = busyIntervals(model, d0 - 86400000, d1).filter(b => b.kind !== 'shore' && b.entry.id !== ignoreId)
  const inside = busy.find(b => b.s <= startMs && startMs < b.e)
  const prev = busy.filter(b => b.e <= startMs).sort((a, b) => b.e - a.e)[0]
  const next = busy.filter(b => b.s > startMs).sort((a, b) => a.s - b.s)[0]
  return { inside: inside || null, fromMs: prev ? prev.e : null, toMs: next ? next.s : null, next: next || null, prev: prev || null }
}

/** Would this draft ({type, date, start, dur, place, cat, onboard}) fit? */
export function checkFit(model, draft, ignoreId = null) {
  const doc = { id: ignoreId || '__draft__', kind: 'entry', data: { type: 'visit', ...draft } }
  const v = normEntry(doc, model.routes)
  if (v.s === null) return { timed: false, ok: true, issues: [] }
  const m2 = ignoreId ? { ...model, timed: model.timed.filter(x => x.id !== ignoreId) } : model
  v.onboardOf = onboardJourney(v, m2.journeys)
  const issues = issuesFor(m2, v, ignoreId)
  const fw = freeWindow(m2, v.s, ignoreId)
  let availMin = fw.toMs === null ? null : (fw.toMs - v.s) / MIN
  if (fw.next && fw.next.kind === 'journey' && availMin !== null) {
    const b = boardInfo(m2, fw.next.entry, hasCoords(v.place) ? v.place : null)
    if (fw.next.s === fw.next.entry.s) availMin -= b.walkMin + b.bufferMin
  }
  return { timed: true, ok: !issues.some(i => i.level === 'bad'), clean: issues.length === 0, issues, startMs: v.s, endMs: v.e, end: timeOf(v.e), onboardOf: v.onboardOf, window: fw, availMin: availMin === null ? null : Math.max(0, Math.floor(availMin)) }
}

/** First start time on a date where `dur` minutes fit, from `fromMs` on. */
export function suggestStart(model, date, dur, fromMs = null) {
  const plan = dayPlan(model, date)
  const need = dur
  for (const g of plan.gaps) {
    const s = Math.max(g.s, fromMs ?? g.s)
    const rounded = Math.ceil(s / (5 * MIN)) * 5 * MIN
    if ((g.usableEndMs - rounded) / MIN >= need) return timeOf(rounded)
  }
  return null
}

/** One day of the plan, ready to draw. */
export function dayPlan(model, date) {
  const d0 = toMs(date), d1 = toMs(addDays(date, 1))
  const cfg = model.cfg
  const rows = [], untimed = [], stays = [], tasks = [], issues = new Map()
  for (const e of model.entries) {
    if (e.type === 'transport') {
      if (e.s === null) { const dm = toMs(e.dep || date); if (e.date === date || (isFinite(dm) && dateOf(dm) === date)) untimed.push(e); continue }
      if (e.s < d1 && e.e > d0) {
        const calls = e.stops.map((s, i) => ({ stop: s, i })).filter(({ stop, i }) => i > 0 && i < e.stops.length - 1 && stop.arrMs < d1 && stop.depMs >= d0)
        rows.push({ kind: 'journey', entry: e, s: Math.max(e.s, d0), e: Math.min(e.e, d1), startsToday: e.s >= d0, endsToday: e.e <= d1, calls })
      }
    } else if (e.type === 'stay') {
      if (e.from && e.to && e.from <= date && date <= e.to) stays.push({ entry: e, checkIn: e.from === date, checkOut: e.to === date, night: date < e.to })
    } else if (e.date === date) {
      if (e.type === 'task') tasks.push(e)
      else if (e.s !== null) rows.push({ kind: 'visit', entry: e, s: e.s, e: e.e, onboardOf: e.onboardOf || null })
      else untimed.push(e)
    }
  }
  rows.sort((a, b) => a.s - b.s || (a.kind === 'journey' ? -1 : 1))
  const bySort = (a, b) => (a.sort ?? 1e9) - (b.sort ?? 1e9) || String(a.title).localeCompare(String(b.title))
  untimed.sort(bySort)
  tasks.sort((a, b) => (a.s ?? Infinity) - (b.s ?? Infinity) || bySort(a, b))
  for (const r of rows) if (r.entry.active) { const list = issuesFor(model, r.entry); if (list.length) issues.set(r.entry.id, list) }

  // free time
  const busy = busyIntervals(model, d0, d1)
  const solid = busy.filter(b => b.kind !== 'shore')
  const hasAny = solid.some(b => b.s < d1 && b.e > d0)
  let w0 = toMs(`${date}T${cfg.dayStart}`), w1 = toMs(`${date}T${cfg.dayEnd}`)
  for (const b of solid) { if (b.s < w0 && b.e > d0) w0 = Math.max(d0, b.s); if (b.e > w1 && b.s < d1) w1 = Math.min(d1, b.e) }
  const gaps = []
  let cursor = w0
  const pushGap = (s, e, next, prev) => {
    if (e - s < 15 * MIN) return
    const shore = busy.find(b => b.kind === 'shore' && b.s <= s && e <= b.e + 1)
    let usableEnd = e, note = ''
    if (next && next.kind === 'journey' && next.s === e) {
      if (next.entry.s === next.s) { const b = boardInfo(model, next.entry, prev ? endOf(prev) : null); usableEnd = e - (b.walkMin + b.bufferMin) * MIN; note = `${fmtDur(b.walkMin)} walk + ${fmtDur(b.bufferMin)} boarding` }
      else if (shore) { usableEnd = e - shore.shore.bufferMin * MIN; note = `${fmtDur(shore.shore.bufferMin)} spare before all aboard` }
    }
    const transfer = !!(prev && next && prev.kind === 'journey' && next.kind === 'journey' && prev.entry !== next.entry && (e - s) / MIN <= cfg.transferMaxMin)
    gaps.push({ kind: 'gap', s, e, min: (e - s) / MIN, usableEndMs: Math.max(s, usableEnd), usableMin: Math.max(0, Math.floor((usableEnd - s) / MIN)), note, context: shore ? 'shore' : transfer ? 'transfer' : 'free', shore: shore ? shore.shore : null, next: next ? next.entry : null, prev: prev ? prev.entry : null })
  }
  const endOf = b => (b.kind === 'journey' ? endPlace(b.entry) : b.entry.place)
  let prev = solid.filter(b => b.e <= w0).sort((a, b) => b.e - a.e)[0] || null
  for (const b of solid) {
    if (b.e <= w0 || b.s >= w1) continue
    if (b.s > cursor) pushGap(cursor, b.s, b, prev)
    if (b.e > cursor) { cursor = b.e; prev = b }
  }
  if (cursor < w1) pushGap(cursor, w1, null, prev)
  const firstJ = rows.find(r => r.kind === 'journey' && r.startsToday), lastJ = [...rows].reverse().find(r => r.kind === 'journey' && r.endsToday)
  const span = firstJ && lastJ && lastJ.e > firstJ.s ? { s: firstJ.s, e: lastJ.e, min: (lastJ.e - firstJ.s) / MIN, legs: rows.filter(r => r.kind === 'journey').length } : null
  return { date, rows, untimed, stays, tasks, gaps, issues, span, hasAny, d0, d1 }
}

/** Merge rows and gaps into one list in clock order for the timeline. */
export function timelineItems(plan) {
  const items = [...plan.rows.map(r => ({ ...r, at: r.s })), ...plan.gaps.map(g => ({ ...g, at: g.s }))]
  return items.sort((a, b) => a.at - b.at || (a.kind === 'gap' ? 1 : -1))
}

// ── map data ────────────────────────────────────────────────────────────────
const fAt = (model, j, T) => journeyAt(model, j, T + (j.delayMs || 0)).f

/** Line sections and points for the map: the whole loop, and the selected day split by the clock. */
export function mapData(model, date, T, now = T) {
  const d0 = toMs(date), d1 = toMs(addDays(date, 1))
  const all = [], day = [], stops = [], gapsOut = []
  for (const j of model.journeys) {
    const route = model.routes.get(j.route)
    const today = j.s < d1 && j.e > d0
    if (!route || !route.line.len) {
      const a = lonLat(j.stops[0]), b = lonLat(j.stops[j.stops.length - 1])
      if (a && b) gapsOut.push({ entryId: j.id, a, b, today, title: j.title })
    } else {
      all.push({ entryId: j.id, mode: j.mode, coords: route.line.c, today })
      if (today) {
        const f0 = j.s >= d0 ? 0 : fAt(model, j, d0), f1 = j.e <= d1 ? 1 : fAt(model, j, d1)
        // A journey over several days: only this day's stretch is drawn bold, so the
        // stretches before and after it are kept as calmer lines of their own.
        if (f0 > 0.0005) { const c = route.line.slice(0, f0); if (c.length > 1) all.push({ entryId: j.id, mode: j.mode, coords: c, today: false, part: 'before' }) }
        if (f1 < 0.9995) { const c = route.line.slice(f1, 1); if (c.length > 1) all.push({ entryId: j.id, mode: j.mode, coords: c, today: false, part: 'after' }) }
        const fNow = clamp(T <= j.s ? 0 : T >= j.eEst ? 1 : journeyAt(model, j, T).f, f0, f1)
        const cur = j.s <= T && T < j.eEst
        if (fNow > f0) day.push({ entryId: j.id, mode: j.mode, state: 'covered', coords: route.line.slice(f0, fNow), quality: route.quality })
        if (f1 > fNow) day.push({ entryId: j.id, mode: j.mode, state: cur ? 'current' : 'upcoming', coords: route.line.slice(fNow, f1), quality: route.quality })
      }
    }
    if (today) {
      j.stops.forEach((s, i) => {
        const ll = lonLat(s)
        if (!ll) return
        const end = i === 0 || i === j.stops.length - 1
        const inDay = (end ? (i === 0 ? j.s : j.e) : s.arrMs)
        if (inDay < d0 - 1 || inDay > d1) return
        let p = ll
        if (route && route.line.len && s.timing) { const q = route.line.pointAt(s.f); p = [q.lon, q.lat] }
        stops.push({ entryId: j.id, name: s.name, lon: p[0], lat: p[1], role: end ? 'end' : s.shore ? 'port' : s.timing ? 'timing' : 'stop', time: i === 0 ? timeOf(j.s) : timeOf(s.arrMs), passed: (i === 0 ? j.s : s.arrMs) <= T, plat: s.plat || null, first: i === 0 })
      })
      const w = j.board?.walk ? model.routes.get(j.board.walk) : null
      if (w && w.line.len) {
        const prev = [...model.journeys].reverse().find(x => x.e <= j.s)
        const state = T >= j.s ? 'covered' : (prev && T >= prev.eEst ? 'current' : 'upcoming')
        day.push({ entryId: j.id, mode: 'walk', state, coords: w.line.c, quality: w.quality })
      }
    }
  }
  const places = []
  for (const e of model.entries) {
    if (e.type === 'transport') continue
    const ll = lonLat(e.place)
    if (!ll || e.status === 'skipped' || e.status === 'cancelled') continue
    const onDay = e.type === 'stay' ? (e.from <= date && date <= e.to) : e.date === date
    const other = !onDay && e.type !== 'stay' && !!e.date
    if (!onDay && !other && (e.type === 'stay' || (e.forDate && e.forDate !== date))) continue
    places.push({ other, date: e.date || null, entryId: e.id, name: e.place.name || e.title, title: e.title, lon: ll[0], lat: ll[1], cat: e.type === 'stay' ? 'stay' : e.cat || 'custom', idea: !e.date && e.type !== 'stay', status: e.status, did: e.did === true, icon: e.icon || e.pic || null, rank: e.rank || (e.priority ? 1 : null), timed: e.s !== null, time: e.s !== null ? timeOf(e.s) : null })
  }
  // The places we travel between (for named city markers) and one badge per journey.
  const hubs = []
  const touch = (name, p, ms, kind) => {
    const ll = lonLat(p)
    if (!ll || !name) return
    const clean = String(name).replace(/\s+(S|stasjon)$/i, '')
    let h = hubs.find(x => haversine([x.lon, x.lat], ll) < 3000)
    if (!h) { h = { name: clean, lon: ll[0], lat: ll[1], times: [], minor: true, firstKind: kind }; hubs.push(h) }
    else if (clean.length < h.name.length) h.name = clean
    if (kind !== 'port') h.minor = false
    h.times.push(ms); h.lastKind = kind
  }
  const legs = []
  for (const j of model.journeys) {
    const first = j.stops[0], last = j.stops[j.stops.length - 1]
    touch(j.from?.name || first.name, first, j.s, 'dep')
    touch(j.to?.name || last.name, last, j.e, 'arr')
    for (const st of j.stops.slice(1, -1)) { if (st.shore) { touch(st.name, st, st.arrMs, 'shore'); touch(st.name, st, st.depMs, 'shore') } else if (st.port) touch(st.name, st, st.arrMs, 'port') }
    const route = model.routes.get(j.route)
    if (route && route.line.len) {
      const today = j.s < d1 && j.e > d0
      const f0 = today && j.s < d0 ? fAt(model, j, d0) : 0, f1 = today && j.e > d1 ? fAt(model, j, d1) : 1
      const m = route.line.pointAt((f0 + f1) / 2), a = route.line.pointAt(f0), b = route.line.pointAt(f1)
      const alts = [0.5, 0.34, 0.66, 0.22, 0.78].map(k => { const q = route.line.pointAt(f0 + (f1 - f0) * k); return [q.lon, q.lat] })
      const nights = Math.max(0, Math.round((toMs(dateOf(j.e)) - toMs(dateOf(j.s))) / 86400000)) // midnights on board
      legs.push({ entryId: j.id, mode: j.mode, label: j.nick || j.line || j.vehicle || '', lon: m.lon, lat: m.lat, alts, a: [a.lon, a.lat], b: [b.lon, b.lat], today, nights })
      // ...and a badge of its own for the longer stretch that belongs to another day
      const [g0, g1] = f0 > 1 - f1 ? [0, f0] : [f1, 1]
      if (today && g1 - g0 > 0.08) {
        const gm = route.line.pointAt((g0 + g1) / 2), ga = route.line.pointAt(g0), gb = route.line.pointAt(g1)
        legs.push({ entryId: j.id, mode: j.mode, label: j.nick || j.line || j.vehicle || '', lon: gm.lon, lat: gm.lat, alts: [0.5, 0.34, 0.66, 0.22, 0.78].map(k => { const q = route.line.pointAt(g0 + (g1 - g0) * k); return [q.lon, q.lat] }), a: [ga.lon, ga.lat], b: [gb.lon, gb.lat], today: false, nights })
      }
    }
  }
  const dm = ms => { const d = dateOf(ms); return `${d.slice(8, 10)}.${d.slice(5, 7)}` }
  for (const h of hubs) {
    h.times.sort((x, y) => x - y)
    const todays = [...new Set(h.times.filter(t => t >= d0 && t < d1).map(t => timeOf(t)))]
    h.today = todays.length > 0
    const first = dm(h.times[0]), lastD = dm(h.times[h.times.length - 1])
    h.sub = h.today ? todays.slice(0, 3).join(' · ') : (first === lastD ? first : h.firstKind === 'dep' && h.lastKind === 'arr' ? `${first} · ${lastD}` : `${first}–${lastD}`)
    h.here = !!(positionHint(model, T) && haversine([h.lon, h.lat], positionHint(model, T)) < 3000)
  }
  // What each town was to us: nights, hours, places. A town we only reached by our own plan
  // (no station or quay of a journey) gets a marker of its own.
  const hint = positionHint(model, T)
  for (const a of areasOf(model, now)) {
    let h = hubs.filter(x => haversine([x.lon, x.lat], [a.lon, a.lat]) < 6000 || a.bounds && x.lon >= a.bounds[0][0] - 0.02 && x.lon <= a.bounds[1][0] + 0.02 && x.lat >= a.bounds[0][1] - 0.01 && x.lat <= a.bounds[1][1] + 0.01).sort((x, y) => (x.minor - y.minor) || haversine([x.lon, x.lat], [a.lon, a.lat]) - haversine([y.lon, y.lat], [a.lon, a.lat]))[0]
    if (!h) {
      if (!a.been && !a.nights && !a.mins) continue
      const f = a.first ? `${a.first.slice(8, 10)}.${a.first.slice(5, 7)}` : '', l = a.last ? `${a.last.slice(8, 10)}.${a.last.slice(5, 7)}` : ''
      h = { name: a.name, lon: a.lon, lat: a.lat, times: [], minor: false, today: a.first <= date && date <= a.last, sub: f === l ? f : `${f}–${l}`, here: !!(hint && haversine([a.lon, a.lat], hint) < 3000), own: true }
      hubs.push(h)
    }
    if (h.area) continue
    h.area = a; h.bounds = a.bounds; h.minor = false
    h.kind = a.nights ? 'bed' : a.been && !a.home && (a.mins >= 45 || a.count > 0) ? 'been' : ''
    h.ahead = !a.been // a bed we have not slept in yet is drawn hollow
    if (a.spent && !h.today) h.sub = `${a.spent} · ${h.sub}`
  }
  return { all, day, stops, places, gaps: gapsOut, hubs, legs }
}
/**
 * Where we spent time, town by town: nights slept, hours between arriving and
 * leaving, hours ashore from a ship, and what we saw there. `been` turns true
 * once the real clock has passed the first of it. Used for the markers on the
 * map when it is zoomed out, and for the review.
 */
export function areasOf(model, now = Infinity) {
  const R = 6000, out = []
  const clean = n => String(n || '').replace(/\s+(S|stasjon|kai|quay)$/i, '')
  const at = (ll, name, rank) => {
    let a = out.find(x => x.pts.some(p => haversine(p, ll) < R))
    if (!a) { a = { name: '', rank: 0, pts: [], nights: 0, mins: 0, count: 0, first: null, last: null, been: false, home: false, base: null }; out.push(a) }
    a.pts.push(ll)
    if (name && (rank > a.rank || (rank === a.rank && rank > 1 && clean(name).length < a.name.length))) { a.name = clean(name); a.rank = rank }
    return a
  }
  const span = (a, d0, d1) => { if (!d0) return; if (!a.first || d0 < a.first) a.first = d0; const e = d1 || d0; if (!a.last || e > a.last) a.last = e }
  const js = [...model.journeys].sort((x, y) => x.s - y.s)
  const calls = [], trips = new Map() // port calls, and excursions by the id of their plan item
  js.forEach((j, i) => {
    const a0 = lonLat(j.stops[0]), a1 = lonLat(j.stops[j.stops.length - 1])
    if (a0) { const a = at(a0, j.from?.name || j.stops[0].name, 3); if (i === 0) { a.home = true; a.base = a.base || a0 } span(a, dateOf(j.s)); if (j.s <= now) a.been = true }
    if (a1) {
      const a = at(a1, j.to?.name || j.stops[j.stops.length - 1].name, 3)
      a.base = a.base || a1
      span(a, dateOf(j.e))
      if (j.e <= now) a.been = true
      const next = js[i + 1], n0 = next ? lonLat(next.stops[0]) : null
      // the time between getting off here and leaving again from here
      if (next && n0 && haversine(n0, a1) < R && next.s > j.e) a.mins += Math.round((next.s - j.e) / 60000)
      if (i === js.length - 1) a.home = a.home || false
    }
    for (const st of j.stops.slice(1, -1)) {
      const ll = lonLat(st)
      if (!st.shore || !ll) continue
      const a = at(ll, st.name, 3)
      a.base = a.base || ll
      a.mins += Math.max(0, Math.round((st.depMs - st.arrMs) / 60000)); span(a, dateOf(st.arrMs), dateOf(st.depMs))
      calls.push({ area: a, from: st.arrMs, to: st.depMs })
      if (st.arrMs <= now) a.been = true
    }
  })
  for (const e of [...model.entries].sort((x, y) => (y.away ? 1 : 0) - (x.away ? 1 : 0))) {
    const ll = lonLat(e.place)
    if (!ll || e.status === 'cancelled' || e.status === 'skipped' || e.hidden) continue
    if (e.type === 'stay' && e.from && e.to) {
      const a = at(ll, e.place.name || e.title, 1)
      a.nights += Math.max(0, Math.round((toMs(e.to) - toMs(e.from)) / 86400000)); a.base = ll; a.stay = e.id
      span(a, e.from, e.to)
      if (toMs(e.from) <= now) a.been = true
    } else if (e.type === 'visit' && e.date && !e.onboard && !e.onboardOf) {
      const host = e.partOf ? trips.get(e.partOf) : null
      const lone = !host && (e.away || !out.some(x => x.pts.some(p => haversine(p, ll) < R)))
      // An excursion is a place of its own, named by what it was; what was part of it joins it.
      const a = host || (e.away ? (() => { const n = { name: e.areaName || e.place.name || e.title, rank: 9, pts: [ll], nights: 0, mins: 0, count: 0, first: null, last: null, been: false, home: false, base: ll }; out.push(n); return n })() : at(ll, e.place.name || e.title, 1))
      if (host) host.pts.push(ll)
      if (e.away) {
        trips.set(e.id, a)
        // its hours are not counted a second time in the port it left from
        if (e.s !== null && e.s !== undefined) for (const c of calls) if (e.s >= c.from && e.e <= c.to) c.area.mins = Math.max(0, c.area.mins - Math.round((e.e - e.s) / 60000))
      }
      if (lone && e.s !== null && e.s !== undefined) a.mins += e.dur || Math.round((e.e - e.s) / 60000) || 0
      a.base = a.base || ll
      span(a, e.date)
      const did = e.did !== undefined ? e.did === true : e.status === 'done' || (e.e ?? toMs(addDays(e.date, 1))) <= now
      if (did) { a.count++; a.been = true }
    }
  }
  return out.filter(a => a.name).sort((x, y) => String(x.first || '').localeCompare(String(y.first || ''))).map(a => {
    const b = boundsOf(a.pts)
    return { name: a.name, lon: a.base[0], lat: a.base[1], bounds: b, nights: a.nights, mins: a.mins, count: a.count, first: a.first, last: a.last, been: a.been, home: a.home && !a.nights && a.mins < 30, stay: a.stay || null,
      // "3 nights", "10 h", or nothing for a short change of transport
      spent: a.nights ? `${a.nights} night${a.nights === 1 ? '' : 's'}` : a.mins >= 45 ? (a.mins >= 120 ? `${Math.round(a.mins / 60)} h` : `${a.mins} min`) : '' }
  })
}
/** A cheap "which city are we in" for highlighting a hub: the last planned place with coordinates. */
function positionHint(model, T) {
  const cur = model.journeys.find(j => j.s <= T && T < j.eEst)
  if (cur) { const port = shoreStopAt(cur, T); return port ? lonLat(port) : null }
  const lp = lastPlanned(model, T)
  if (lp) return lonLat(lp.place)
  const next = model.journeys.find(j => j.s > T)
  return next ? lonLat(next.stops[0]) : null
}

/** The moments worth stepping to: departures, arrivals, port calls with shore time, and timed plans. */
export function planSteps(model) {
  const out = new Set()
  for (const j of model.journeys) {
    out.add(j.s); out.add(j.e)
    for (const st of j.stops.slice(1, -1)) if (st.shore) { out.add(st.arrMs); out.add(shoreInfo(model, j, st).allAboardMs); out.add(st.depMs) }
  }
  for (const v of model.timed) out.add(v.s)
  return [...out].sort((a, b) => a - b)
}
/** The next (dir = 1) or previous (dir = -1) step from T, or null at either end of the plan. */
export function stepFrom(model, T, dir = 1) {
  const steps = planSteps(model)
  if (dir > 0) return steps.find(t => t > T + 30000) ?? null
  return [...steps].reverse().find(t => t < T - 30000) ?? null
}
/** Timed entries in the order they happen, for Previous / Next in the details. */
export function sequence(model) {
  return [...model.journeys, ...model.timed].sort((a, b) => a.s - b.s || a.e - b.e)
}

/** Bounding box [[w,s],[e,n]] of a list of [lon,lat] points. */
export function boundsOf(points) {
  let w = 180, s = 90, e = -180, n = -90, any = false
  for (const p of points) { if (!p) continue; any = true; if (p[0] < w) w = p[0]; if (p[0] > e) e = p[0]; if (p[1] < s) s = p[1]; if (p[1] > n) n = p[1] }
  return any ? [[w, s], [e, n]] : null
}

/** What the camera should frame for a moment: the current leg or stop. */
export function focusFor(model, st, date) {
  const n = st.now
  if (!n) return null
  const pts = []
  const pos = st.position ? [st.position.lon, st.position.lat] : null
  if (n.kind === 'journey') {
    const route = model.routes.get(n.entry.route)
    const a = n.fromStop, b = n.nextStop || n.fromStop
    if (route && route.line.len) for (const c of route.line.slice(Math.max(0, a.f - 0.002), Math.min(1, b.f + 0.002))) pts.push(c)
    else { pts.push(lonLat(a), lonLat(b)) }
    if (pos) pts.push(pos)
    return { bounds: boundsOf(pts), maxZoom: 13.5 }
  }
  if (n.kind === 'transfer' || n.kind === 'departure') {
    const b = n.board
    if (b?.walk && model.routes.get(b.walk)) for (const c of model.routes.get(b.walk).line.c) pts.push(c)
    pts.push(lonLat(b?.place), pos)
    if (n.from) pts.push(lonLat(endPlace(n.from)))
    return { bounds: boundsOf(pts), maxZoom: 16.5 }
  }
  if (n.kind === 'port') {
    pts.push(n.quay, pos)
    if (n.shoreNext && lonLat(n.shoreNext.place)) pts.push(lonLat(n.shoreNext.place))
    return { bounds: boundsOf(pts), maxZoom: 14.5 }
  }
  if (n.kind === 'visit') {
    pts.push(pos, lonLat(n.entry.place))
    if (n.leave && lonLat(n.leave.place)) pts.push(lonLat(n.leave.place))
    return { bounds: boundsOf(pts), maxZoom: 15 }
  }
  if (pos) pts.push(pos)
  if (n.nextItem && lonLat(n.nextItem.place)) pts.push(lonLat(n.nextItem.place))
  if (n.board && lonLat(n.board.place) && (n.kind === 'free') && n.entry) pts.push(lonLat(n.board.place))
  return pts.length ? { bounds: boundsOf(pts), maxZoom: 13 } : null
}

export { endPlace, boardInfo, hasCoords }

/**
 * The trip as it was, day by day, for looking back. Each day holds:
 *   rides   the journeys under way that day (a voyage of several days is there on each of
 *           them), with what part of it the day saw and the hours ashore
 *   visits  what we did: timed ones by the clock, then the rest in their saved order.
 *           Something that was part of another (a lunch on an excursion) sits inside it.
 *   nights  where we slept that night: a stay, or a journey that ran past midnight
 * Only what is confirmed (`e.did`) and not hidden is told.
 */
export function storyDays(model, days) {
  const told = e => !e.hidden && e.status !== 'cancelled' && e.status !== 'skipped'
  return days.map(d => {
    const d0 = toMs(d), d1 = toMs(addDays(d, 1))
    const rides = model.journeys.filter(j => told(j) && j.s < d1 && j.e > d0).map(j => {
      const starts = j.s >= d0, ends = j.e <= d1
      const ashore = j.stops.slice(1, -1).filter(s => s.shore && s.arrMs >= d0 && s.arrMs < d1).map(s => ({ name: s.name, from: timeOf(s.arrMs), to: timeOf(s.depMs) }))
      return { e: j, at: starts ? j.s : d0, starts, ends, ashore, when: starts && ends ? `${timeOf(j.s)}–${timeOf(j.e)}` : starts ? `leaves ${timeOf(j.s)}` : ends ? `arrives ${timeOf(j.e)}` : 'on board all day' }
    }).sort((a, b) => a.at - b.at)
    const all = model.entries.filter(e => e.type === 'visit' && e.date === d && told(e) && e.did)
    const ids = new Set(all.map(e => e.id)), inside = new Map()
    for (const e of all) if (e.partOf && ids.has(e.partOf)) inside.set(e.partOf, [...(inside.get(e.partOf) || []), e])
    const visits = all.filter(e => !(e.partOf && ids.has(e.partOf))).sort((a, b) => (a.s === null) - (b.s === null) || (a.s ?? 0) - (b.s ?? 0) || (a.sort ?? 0) - (b.sort ?? 0))
    const nights = [
      ...model.entries.filter(e => e.type === 'stay' && told(e) && e.from <= d && d < e.to).map(e => ({ e, aboard: false })),
      ...model.journeys.filter(j => told(j) && j.s < d1 && j.e > d1).map(j => ({ e: j, aboard: true })),
    ]
    return { d, rides, visits, inside, nights }
  })
}
