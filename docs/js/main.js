// App shell: clock, selected day, map stage, bottom panel and dialogs.
// What is being looked at (date, preview time, map camera) is local to this
// device and is never saved or sent to the other phone.
import { html, render, useEffect, useMemo, useReducer, useRef, useState } from '../vendor/preact-htm.js'
import * as S from './store.js'
import { buildModel, stateAt, dayPlan, mapData, focusFor, boundsOf, stepFrom, didIt, areasOf } from './engine.js'
import { toMs, dateOf, timeOf, hm, minOfDay, addDays, fmtDate, fmtDur, fmtCountdown, weekday, isTime } from './time.js'
import { MapController } from './map.js'
import { highlights } from './scenic.js'
import { suggestionsFor, placeById, placeFor, unlockPlaces, onPlaces, tracksFor, extraFor, EXTRAS } from './places.js'
import { mergeExpenses, spentOn, isChore } from './logic.js'
import { ExpensesBody } from './views-money.js'
import { buildFilm, frameAt } from './film.js'
import { MemoBody } from './views-memo.js'
import { pathBetween, roadBetween, onPaths, walkMin, fmtMetres, WALK_MIN, WALK_MAX } from './paths.js'
import { haversine } from './geo.js'

/** The release this code belongs to; the same name as in sw.js (a test keeps them together). */
export const RELEASE = 'r22'
import { PlaceBody, ReviewBody, placeIcon } from './views-places.js'
import { Icon, Sheet, TimeInput, entryIcon, modeWord } from './ui.js'
import { NowCard, Timeline, DirectionsBody } from './views-today.js'
import { Editor, EntryDetail, MoveBody, ShoreBody } from './views-edit.js'
import { PrepBody } from './views-bag.js'
import { PlanView, MoreView, ShortlistBody, ConflictsBody, SignIn } from './views-plan.js'
import { WalletBody, CostsBody, WeatherBody, WeatherChip, Safe } from './views-extra.js'
import { ActivityBody, SafetyBody, OfflineBody } from './views-road.js'
import { pinNext } from './geocode.js'

const WIDE = '(min-width: 960px)'
const ceil5 = ms => Math.ceil(ms / 300000) * 300000
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const lsSet = (k, v) => { try { localStorage.setItem(k, v) } catch {} }

// Light or dark. 'auto' follows the phone; the choice is kept on this device only.
const darkQuery = matchMedia('(prefers-color-scheme: dark)')
function applyTheme(choice = lsGet('wr.theme', 'auto')) {
  const dark = choice === 'dark' || (choice === 'auto' && darkQuery.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#131c26' : '#f8fafc')
}
applyTheme()
try { darkQuery.addEventListener('change', () => applyTheme()) } catch {}

function summarize(st, T) {
  const n = st.now || {}
  const e = n.entry
  if (n.kind === 'journey') return { tone: `mode-${e.mode}`, icon: entryIcon(e), text: `${e.line || modeWord(e.mode)} ${e.from?.name} → ${e.to?.name}`, sub: n.nextStop ? `next ${n.nextStop.name} ${timeOf(n.nextStop.arrMs)}` : '', right: `${Math.floor(n.pct * 100 + 1e-6)}%`, small: `${fmtDur(Math.round(n.remainingMs / 60000))} left` }
  if (n.kind === 'transfer' || n.kind === 'departure') return { tone: `mode-${e.mode}`, icon: entryIcon(e), text: `${timeOf(e.s)} ${e.line || modeWord(e.mode)} to ${e.to?.name}`, sub: n.board.place.name, right: fmtCountdown(e.s - T), small: n.kind === 'transfer' ? `of ${fmtDur(n.totalMin)} transfer` : 'to departure' }
  if (n.kind === 'port') return { tone: 'mode-ship', icon: 'anchor', text: `${n.stop.name} · ${n.shoreNow ? n.shoreNow.title : 'time ashore'}`, sub: `all aboard ${timeOf(n.allAboardMs)}`, right: fmtCountdown(n.allAboardMs - T), small: 'to all aboard' }
  if (n.kind === 'visit') return { icon: entryIcon(e), text: e.title, sub: n.leave ? `leave by ${timeOf(n.leave.leaveByMs)}` : `until ${timeOf(e.e)}`, right: fmtDur(Math.round(n.leftMs / 60000)), small: 'left' }
  if (n.kind === 'arrived') return { icon: entryIcon(e), text: `Arrived · ${n.place?.name}`, sub: n.nextItem ? `next ${n.nextItem.title}` : '', right: '100%', small: timeOf(e.e) }
  if (n.kind === 'pretrip') return { icon: 'today', text: 'Before the trip', sub: `${e.line} ${fmtDate(e.date)} ${timeOf(e.s)}`, right: fmtCountdown(n.inMs), small: 'to departure' }
  if (n.kind === 'posttrip') return { icon: 'map', text: S.store.tripName || 'The whole trip', sub: n.place?.name || '', right: '', small: '' }
  if (n.kind === 'free') return { icon: 'today', text: 'Unplanned time', sub: n.nextItem ? `then ${n.nextItem.title} ${timeOf(n.nextItem.s)}` : '', right: n.nextItem && dateOf(n.nextItem.s) === st.date ? fmtDur(Math.floor(n.usableMin ?? n.freeMin)) : '', small: 'free' }
  return { icon: 'today', text: 'No plan yet', sub: '', right: '', small: '' }
}

function useMedia(q) {
  const [m, set] = useState(() => matchMedia(q).matches)
  useEffect(() => { const mq = matchMedia(q); const f = () => set(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f) }, [q])
  return m
}

function App() {
  const [, force] = useReducer(n => n + 1, 0)
  useEffect(() => S.subscribe(force), [])
  const wide = useMedia(WIDE)

  // ── the clock ──
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const t = setInterval(tick, 10000)
    let hiddenAt = 0
    const vis = () => {
      if (document.hidden) { hiddenAt = Date.now(); return }
      tick()
      // A phone taken out of a pocket must show now, not a preview left open earlier.
      if (hiddenAt && Date.now() - hiddenAt > 90000) setView(v => (v.follow ? v : { follow: true, date: null, min: 0, playing: false }))
    }
    document.addEventListener('visibilitychange', vis); window.addEventListener('pageshow', tick); window.addEventListener('focus', tick)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); window.removeEventListener('pageshow', tick); window.removeEventListener('focus', tick) }
  }, [])
  const today = dateOf(now)

  // ── what this device is looking at (never saved) ──
  const [view, setView] = useState({ follow: true, date: null, min: 0, playing: false })
  const [tab, setTabRaw] = useState('map')
  const [sheet, setSheet] = useState('peek')
  const [slide, setSlide] = useState(false)   // the time slider on the map page: folded away until asked for
  const [modes, setModes] = useState(false)   // the Day / Now / Trip choice: one button until tapped
  const peekH = slide ? 118 : 70
  const [modal, setModal] = useState(null)
  const [cam, setCam] = useState({ follow: true, mode: 'day', nonce: 0 })
  const [mapState, setMapState] = useState({ ok: true, tiles: true })
  const [bearing, setBearing] = useState(0)
  const [base, setBaseRaw] = useState(() => lsGet('wr.base2', 'map'))
  const [pick, setPick] = useState(null)
  const [dates, setDates] = useState(false)
  const [selected, setSelected] = useState(null)
  const [goal, setGoal] = useState(null) // the place whose way is shown on the map: { name, lon, lat }
  const [pathV, bumpPaths] = useReducer(n => n + 1, 0)
  useEffect(() => onPaths(bumpPaths), [])
  const [fullRaw, setFull] = useState(false) // the map alone on the screen, on a phone
  const [theme, setThemeRaw] = useState(() => lsGet('wr.theme', 'auto'))
  const setTheme = t => { setThemeRaw(t); lsSet('wr.theme', t); applyTheme(t) }
  const [awake, setAwakeRaw] = useState(() => lsGet('wr.awake', '1') === '1')
  const setAwake = on => { setAwakeRaw(on); lsSet('wr.awake', on ? '1' : '0') }
  // Expenses and prices are hidden on a phone until it is asked to show them.
  const [money, setMoneyRaw] = useState(() => lsGet('wr.money', '0') === '1')
  const setMoney = on => { setMoneyRaw(!!on); lsSet('wr.money', on ? '1' : '0') }

  const model = useMemo(() => buildModel(S.store.docs.values()), [S.store.version])
  // The catalogue of places opens with the access code once we are signed in.
  const [pv, bumpPlaces] = useReducer(n => n + 1, 0)
  useEffect(() => onPlaces(bumpPlaces), [])
  useEffect(() => { if (S.store.signedIn) unlockPlaces(S.code()) }, [S.store.signedIn])
  // A place saved with only a name or an address gets its pin looked up, one at a time.
  const modelRef = useRef(model); modelRef.current = model
  useEffect(() => {
    if (!S.store.signedIn) return
    let live = true, t = null
    const nearOf = d => { const day = d.date || d.from; const p = day ? stateAt(modelRef.current, toMs(`${day}T12:00`)).position : null; return p && isFinite(p.lat) && isFinite(p.lon) ? { lat: p.lat, lon: p.lon } : null }
    const run = async () => { if (!live) return; const more = await pinNext(S, nearOf).catch(() => false); if (live && more) t = setTimeout(run, 1700) }
    t = setTimeout(run, 1200)
    return () => { live = false; clearTimeout(t) }
  }, [S.store.version, S.store.signedIn, Math.floor(now / 60000)])
  // What is in the plan counts as done once its time has passed (by the real clock, not a preview).
  // Once the trip is over and visits have been confirmed one by one, only those count as visits.
  const tripOver = !!model.tripEnd && now >= model.tripEnd
  const strict = tripOver && model.entries.some(e => e.type === 'visit' && e.status === 'done')
  for (const e of model.entries) {
    e.chore = isChore(e)
    e.did = didIt(e, now, strict) && !(tripOver && e.chore) // a practical step is not told as a visit when looking back
    if (e.type === 'visit') { const p = placeFor(e); e.pic = p ? placeIcon(p) : null }
    // What the sealed extras know about this item: a better name, the legs of an excursion, a doubt.
    const x = extraFor(e.id)
    if (!x) continue
    e.nick = x.nick || null; e.legs = x.legs || null; e.travel = x.travel || null; e.partOf = x.partOf || null
    e.about = x.about || null
    if (x.chore) { e.chore = true; if (tripOver) e.did = false }
    e.away = !!x.away; e.areaName = x.area || null; e.flag = x.flag || null; e.xnote = x.note || null; e.xsrc = x.src || null; e.scene = x.scene || null
    if (x.icon && !e.icon) e.icon = x.icon
    if (x.nopin) e.place = null // a pin we do not trust is no pin: the saved plan itself is left as it is
  }
  // Once the last journey has arrived the app is a keepsake: no clock to follow and nothing to
  // plan. It shows the whole trip, or one of its days as it was.
  const over = !!model.tripEnd && now >= model.tripEnd
  const firstDay = model.tripStart ? dateOf(model.tripStart) : today, lastDay = model.tripEnd ? dateOf(model.tripEnd) : today
  // The trip as a short film: scenes worked out from the plan and drawn live on the map (see film.js).
  const film = useMemo(() => { try { return over ? buildFilm(model, { name: S.store.tripName || 'The trip', dates: `${fmtDate(firstDay).slice(0, 5)}–${fmtDate(lastDay)}`, totals: `${Math.round((toMs(lastDay) - toMs(firstDay)) / 86400000) + 1} days · ${Math.round(model.journeys.reduce((n, j) => n + (+model.routes.get(j.route)?.km || 0), 0)).toLocaleString('en-GB')} km`, road: (a, b) => roadBetween(a, b)?.c || null }) : null } catch { return null } }, [model, pv, strict, over, pathV])
  const [play, setPlay] = useState(null) // { sec, on } while the film is on screen
  useEffect(() => {
    if (!play || !play.on || !film) return
    let last = performance.now()
    const t = setInterval(() => { const n = performance.now(), dt = Math.min(0.3, (n - last) / 1000); last = n; setPlay(p => (!p || !p.on ? p : p.sec + dt >= film.dur ? { sec: film.dur, on: false } : { ...p, sec: p.sec + dt })) }, 66)
    return () => clearInterval(t)
  }, [play && play.on, film])
  const fr = play && film && film.segs.length ? frameAt(film, play.sec) : null
  const whole = over && !fr && (view.follow || !view.date)
  const date = fr ? fr.date : whole ? addDays(lastDay, 1) : view.follow ? today : view.date
  const T = fr ? fr.T : over ? toMs(date) : view.follow ? now : toMs(`${date}T${hm(view.min)}`)
  const st = useMemo(() => stateAt(model, T), [model, T])
  const plan = useMemo(() => dayPlan(model, date), [model, date])
  // Every expense we know of, matched with what it was for (see mergeExpenses).
  const expenses = useMemo(() => { try { return mergeExpenses(S.all('expense').map(d => ({ id: d.id, ...d.data })), EXTRAS.expenses, model.entries, model.byId) } catch { return [] } }, [model, pv, S.store.version])
  const spent = useMemo(() => spentOn(expenses), [expenses])
  const md = useMemo(() => mapData(model, date, T, now), [model, date, T, pv, strict, Math.floor(now / 300000)])
  const tripDates = useMemo(() => {
    const a = model.trip.prep || model.trip.start || (model.tripStart ? dateOf(model.tripStart) : today)
    const b = model.trip.end || (model.tripEnd ? dateOf(model.tripEnd) : a)
    const out = []
    for (let d = a; d <= b && out.length < 60; d = addDays(d, 1)) out.push(d)
    return out
  }, [model, today])

  const memDays = tripDates.filter(d => d >= firstDay && d <= lastDay)
  const areas = useMemo(() => { try { return areasOf(model, now) } catch { return [] } }, [model, pv, strict, Math.floor(now / 300000)])
  const camMode = over ? (whole ? 'trip' : 'day') : cam.mode
  const startFilm = () => { setModal(null); setDates(false); setGoal(null); setTabRaw('map'); setFull(true); setPlay({ sec: 0, on: true }) }
  const stopFilm = () => { setPlay(null); setFull(false); setView({ follow: true, date: null, min: 0, playing: false }); setCam(c => ({ follow: true, mode: 'trip', nonce: c.nonce + 1 })) }
  useEffect(() => { ctl.current?.setReview(over) }, [over, mapState.ready])

  const defaultMin = d => {
    const d0 = toMs(d), d1 = toMs(addDays(d, 1))
    const starts = [...model.journeys, ...model.timed].filter(b => b.s >= d0 && b.s < d1 && !b.onboardOf).map(b => b.s)
    if (!starts.length) return 9 * 60
    return Math.max(0, Math.round((Math.min(...starts) - d0) / 60000) - 10)
  }
  const goDate = d => {
    setDates(false)
    if (over) { // a day of the trip as it was, or (no day) the whole trip
      setView(d ? { follow: false, date: d, min: 0, playing: false } : { follow: true, date: null, min: 0, playing: false })
      return setCam(c => ({ follow: true, mode: d ? 'day' : 'trip', nonce: c.nonce + 1 }))
    }
    if (d === today) return setView({ follow: true, date: null, min: 0, playing: false }); setView({ follow: false, date: d, min: defaultMin(d), playing: false }); setCam(c => ({ follow: true, mode: 'day', nonce: c.nonce + 1 }))
  }
  const stepDate = n => {
    if (!over) return goDate(addDays(date, n))
    const seq = [null, ...memDays], at = whole ? 0 : Math.max(0, seq.indexOf(date))
    goDate(seq[(at + n + seq.length) % seq.length])
  }
  const backToNow = () => {
    if (over) return goDate(null)
    setView({ follow: true, date: null, min: 0, playing: false }); setCam(c => ({ follow: true, mode: 'day', nonce: c.nonce + 1 }))
  }
  const setMin = (min, keepPlaying = false) => setView(v => ({ follow: false, date: v.follow ? today : v.date, min: Math.max(0, Math.min(1439, Math.round(min))), playing: keepPlaying && v.playing }))
  const curMin = view.follow ? minOfDay(timeOf(now)) : view.min
  useEffect(() => {
    if (!view.playing) return
    const t = setInterval(() => setView(v => (v.min >= 1439 ? { ...v, playing: false } : { ...v, min: v.min + 1 })), 100)
    return () => clearInterval(t)
  }, [view.playing])
  const stepNext = () => {
    const t = stepFrom(model, T, 1)
    if (t === null) return S.showToast('That was the last step of the plan.')
    const d = dateOf(t)
    setView({ follow: false, date: d, min: minOfDay(timeOf(t)), playing: false })
    // The map goes with the step: follow the plan again and bring the new position to the middle.
    setCam(c => ({ ...c, follow: true, mode: d !== date ? 'day' : c.mode, nonce: c.nonce + 1, step: (c.step || 0) + 1 }))
  }
  const togglePlay = () => setView(v => (v.playing ? { ...v, playing: false } : { follow: false, date: v.follow ? today : v.date, min: v.follow ? curMin : (v.min >= 1439 ? 0 : v.min), playing: true }))

  // one-off deep link for demonstrations: #t=YYYY-MM-DDTHH:MM (local view only)
  useEffect(() => {
    const m = /[#&]t=(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(location.hash)
    if (m && isTime(m[2])) setView({ follow: false, date: m[1], min: minOfDay(m[2]), playing: false })
  }, [])

  // Keep the screen on while a departure or a transfer is counting down (where the phone allows it).
  const urgent = !over && awake && view.follow && !!st.now && (st.now.kind === 'transfer' || st.now.kind === 'departure' || (st.now.kind === 'port' && st.now.allAboardMs - T < 45 * 60000))
  useEffect(() => {
    if (!urgent || !navigator.wakeLock) return
    let lock = null, off = false
    const get = () => { if (!document.hidden) navigator.wakeLock.request('screen').then(l => { if (off) l.release().catch(() => {}); else lock = l }).catch(() => {}) }
    get(); document.addEventListener('visibilitychange', get)
    return () => { off = true; document.removeEventListener('visibilitychange', get); lock?.release().catch(() => {}) }
  }, [urgent])

  // ── map ──
  const mapEl = useRef(null), ctl = useRef(null), sheetEl = useRef(null)
  const openRef = useRef(null), dateRef = useRef(null)
  const openEntryRef = useRef(null)
  useEffect(() => {
    if (!S.store.signedIn || ctl.current || !mapEl.current) return
    const c = new MapController(mapEl.current, {
      onStatus: s => { setMapState(m => ({ ...m, ...s, ready: (m.ready || 0) + 1 })); if (s.fallback && s.base) setBaseRaw(s.base) },
      // a tap on a town only brings it closer: its places can be opened once they are in view
      onHub: h => { setCam(x => ({ ...x, follow: false })); if (h.bounds) ctl.current?.frame(h.bounds, 13.2, `area:${h.name}`, true); else ctl.current?.flyTo(h.lon, h.lat, h.minor ? 11.5 : 12.4) },
      onUserMove: () => setCam(x => (x.follow ? { ...x, follow: false } : x)),
      onBearing: b => setBearing(Math.round(b)),
      onEntry: id => openEntryRef.current?.(id),
      onSpot: ids => openRef.current?.({ type: 'spot', ids }),
      onSuggest: pid => openRef.current?.({ type: 'place', pid, date: dateRef.current }),
      onSight: p => S.showToast(`${p.when} · ${p.name}. ${p.text}`, { long: true }),
      onTrackStop: p => S.showToast(`${p.name}${p.note ? ` · ${p.note}` : ''}. On the way of “${p.tour}”.`, { long: true }),
      onTrack: t => (t.entryId ? openEntryRef.current?.(t.entryId) : openRef.current?.({ type: 'place', pid: t.id, date: dateRef.current })),
      onMe: () => S.showToast('Scheduled position from the timetable. Not a live location.'),
      onPick: p => pickRef.current?.(p),
    })
    c.init(base)
    ctl.current = c
    return () => { c.destroy(); ctl.current = null }
  }, [S.store.signedIn])
  const full = fullRaw && !wide && tab === 'map'
  const sheetH = wide || full ? 0 : tab === 'map' || sheet === 'peek' ? peekH : Math.round(innerHeight * 0.4)
  // The part of the map that the bars and the panel leave clear.
  const padFor = (h, isFull) => (wide ? { top: 96, bottom: 56, left: 60, right: 96 } : { top: 104, bottom: isFull ? 124 : h + 66, left: 46, right: 74 })
  useEffect(() => { ctl.current?.setPadding(play ? { top: 60, bottom: 230, left: 40, right: 40 } : padFor(sheetH, full)) }, [wide, sheetH, full, !!play])
  // What can be seen from the window on the selected day's journeys, as dots beside the line.
  const sights = useMemo(() => {
    const d0 = toMs(date), d1 = toMs(addDays(date, 1))
    const out = []
    try {
      for (const j of model.journeys) {
        if (j.s >= d1 || j.e <= d0) continue
        for (const h of highlights(model, j)) if (h.ms >= d0 && h.ms < d1) out.push({ name: h.name, text: h.text, lon: h.lon, lat: h.lat, ms: h.ms, when: timeOf(h.ms), sea: h.sea })
      }
    } catch {}
    return out
  }, [model, date])
  const sightsNow = useMemo(() => { const nx = sights.find(x => x.ms >= T - 180000 && x.ms <= T + 45 * 60000); return sights.map(x => ({ ...x, passed: x.ms < T - 180000, next: x === nx })) }, [sights, Math.floor(T / 60000)])
  // Places worth offering on the selected day, as small pins beside the ones in the plan.
  const suggest = useMemo(() => { if (over) return []; try { return suggestionsFor(model, date).filter(x => !x.missed && x.open.s !== 'closed').map(x => ({ id: x.place.id, name: x.place.n, lon: x.place.lon, lat: x.place.lat, icon: placeIcon(x.place), rank: x.place.pr, tone: x.open.tone })) } catch { return [] } }, [model, date, pv, over])
  // Routes that belong to places on this day (a boat tour's way through a fjord).
  const tracks = useMemo(() => {
    const out = []
    try { out.push(...tracksFor(model, date).filter(t => !over || t.planned)) } catch {}
    // The legs of an excursion and local rides we know of: once each way is enough on the map.
    // A line that was not recorded is dashed (planned: false) and says so in the details.
    const pin = id => { const p = model.byId.get(id)?.place; return p && p.lat !== null && p.lat !== undefined && isFinite(p.lat) && isFinite(p.lon) ? [p.lon, p.lat] : null }
    const seen = new Set()
    for (const e of model.entries) {
      if (e.status === 'cancelled' || e.status === 'skipped' || e.hidden || !(whole || e.date === date)) continue
      const add = (mode, line, name, approx) => { const k = [mode, ...[line[0], line[line.length - 1]].map(String).sort()].join('|'); if (seen.has(k)) return; seen.add(k); out.push({ id: `${e.id}:${seen.size}`, entryId: e.id, name, mode, line, stops: [], planned: !approx, mine: true }) }
      for (const l of e.legs || []) {
        if (!Array.isArray(l.line) || l.line.length < 2) continue
        // a leg we only know the ends of goes along the road, once the road has been looked up
        const line = l.straight ? roadBetween(l.line[0], l.line[l.line.length - 1])?.c : l.line
        if (line) add(l.mode, line, l.mode === 'boat' ? e.nick || e.title : l.name || 'Bus', l.approx)
      }
      if (e.travel) {
        const t = e.travel
        let a = pin(t.fromRef), b = pin(t.toRef)
        if ((!a || !b || haversine(a, b) < 300) && Array.isArray(t.alt)) { a = pin(t.alt[0]); b = pin(t.alt[1]) }
        const line = a && b ? roadBetween(a, b)?.c : null
        if (line) add(t.mode || 'bus', line, `${t.mode === 'bus' ? 'Bus' : 'Ride'}${t.line ? ` ${t.line}` : ''}`, true)
      }
    }
    return out
  }, [model, date, pv, over, whole, pathV])
  // The walk to the place we picked, from where the plan puts us (never from a device location).
  const nowK = st.now || {}
  const pos = st.position
  const here = !over && pos && pos.lat !== null && pos.lat !== undefined && isFinite(pos.lat) && isFinite(pos.lon) && !(nowK.kind === 'journey' && !nowK.atStop) ? [+(+pos.lon).toFixed(5), +(+pos.lat).toFixed(5)] : null
  const hereKey = here ? here.join() : ''
  const path = useMemo(() => {
    if (!goal || !here) return null
    try { const p = pathBetween(here, [goal.lon, goal.lat]); return p ? { ...p, to: [goal.lon, goal.lat] } : null } catch { return null }
  }, [goal, hereKey, pathV])
  useEffect(() => { setGoal(null) }, [date])
  const doneSig = model.entries.reduce((n, e) => n + (e.did ? 1 : 0), 0)
  // Looking back there is no "where we are now": no marker, no town lit up as here, no next sight.
  const shown = useMemo(() => (over ? { md: { ...md, hubs: md.hubs.map(h => ({ ...h, here: false, today: fr ? false : h.today })), places: md.places.filter(p => { const e = model.byId.get(p.entryId); return e && !e.hidden && (e.type === 'stay' || !strict || e.did) }) }, st: { ...st, position: fr && fr.pos ? { lon: fr.pos.lon, lat: fr.pos.lat, mode: fr.pos.mode, certain: true, label: '' } : fr && fr.seg.kind === 'ride' ? st.position : null, ship: null, now: fr && fr.seg.kind === 'ride' ? st.now : null }, sights: fr ? [] : sightsNow.map(x => ({ ...x, passed: false, next: false })) } : { md, st, sights: sightsNow }), [over, md, st, sightsNow, fr && fr.i, fr && fr.pos && fr.pos.lon])
  useEffect(() => { ctl.current?.update({ md: shown.md, st: shown.st, selectedId: selected, sights: shown.sights, suggest, tracks, path }) }, [shown, selected, suggest, tracks, path, doneSig, S.store.signedIn, mapState.ready])
  useEffect(() => { const t = setTimeout(() => ctl.current?.resize(), 60); return () => clearTimeout(t) }, [wide, tab, full])
  useEffect(() => {
    const c = ctl.current
    if (!c || !fr) return
    const seg = fr.seg
    if (seg.kind === 'title') { const b = boundsOf(md.all.flatMap(a => [a.coords[0], a.coords[Math.floor(a.coords.length / 2)], a.coords[a.coords.length - 1]])); if (b) c.frame(b, 9, `film:${fr.i}`, false) }
    else if (seg.kind === 'stay') c.frame(seg.bounds, 13, `film:${fr.i}`, false)
    else { const p = fr.pos || shown.st.position; if (p && isFinite(p.lat)) c.follow(p.lon, p.lat, seg.zoom || 12.5) }
  }, [fr && fr.i, fr && fr.k, mapState.ready])
  useEffect(() => {
    const c = ctl.current
    if (!c || !cam.follow || fr) return
    let f = null, key = ''
    const mine = tracks.filter(t => t.planned || t.mine)
    const dayPts = () => [...md.day.flatMap(s => s.coords), ...md.places.filter(p => !p.other).map(p => [p.lon, p.lat]), ...md.stops.map(s => [s.lon, s.lat]), ...mine.flatMap(t => [...t.line, ...(t.spurs || []).flat()]), !over && st.position ? [st.position.lon, st.position.lat] : null]
    const travelToday = md.all.filter(a => a.today).map(a => a.entryId).join(',')
    if (camMode === 'trip') { f = { bounds: boundsOf(md.all.flatMap(a => [a.coords[0], a.coords[Math.floor(a.coords.length / 3)], a.coords[Math.floor(a.coords.length * 2 / 3)], a.coords[a.coords.length - 1]])), maxZoom: 9 }; key = 'trip' }
    else if (camMode === 'day') { f = { bounds: boundsOf(dayPts()), maxZoom: travelToday ? 12 : 12.6 }; key = `day|${date}|${travelToday}|${md.places.filter(p => !p.other).length}|${mine.length}` }
    else if (!over) {
      f = focusFor(model, st, date)
      const n = st.now || {}
      key = `leg|${date}|${n.kind}|${n.entry?.id || ''}|${n.fromStop?.name || ''}|${n.nextStop?.name || ''}|${n.shoreNow?.id || ''}`
    }
    if (!f || !f.bounds) { f = { bounds: boundsOf(dayPts()) || boundsOf(md.all.flatMap(a => [a.coords[0], a.coords[a.coords.length - 1]])), maxZoom: 12 }; key += '|fallback' }
    if (f.bounds) c.frame(f.bounds, f.maxZoom, key + '|' + sheetH + (wide ? 'w' : 'n'), false, camMode !== 'trip')
  }, [cam.follow, camMode, cam.nonce, md, st, tracks, sheetH, wide, mapState.ready, !!fr])
  // After "Next" (and a typed time): glide to where the plan puts us at that moment.
  // Close in for a stop or a place, wider while a journey is under way.
  useEffect(() => {
    const p = st.position
    if (over || !cam.step || !ctl.current || !p || !isFinite(p.lat)) return
    const n = st.now || {}
    const still = n.kind !== 'journey' || !!n.atStop
    ctl.current.centerOn(p.lon, p.lat, still ? 12.5 : 9.5)
  }, [cam.step, mapState.ready])
  useEffect(() => { ctl.current?.setPickMode(!!pick) }, [pick])
  const setBase = b => { setBaseRaw(b); lsSet('wr.base2', b); ctl.current?.setBase(b) }

  // ── actions shared with the views ──
  const setTab = t => { setTabRaw(t); if (t !== 'map') setFull(false); if (t === 'map') setSheet('peek'); else if (t === 'today' && sheet === 'peek') setSheet('half') }
  const open = m => setModal(m)
  openRef.current = open; dateRef.current = date
  const close = () => setModal(null)
  // Put a place in view together with the way there: its own route when it has one (a boat
  // tour), otherwise the walk from where the plan puts us.
  const aim = (place, track) => {
    const c = ctl.current
    if (!c) return
    if (track && Array.isArray(track.line) && track.line.length > 1) { setGoal(null); c.frame(boundsOf([...track.line, ...(track.spur || []), ...(track.spurs || []).flat()]), 12.5, `track:${place.lon},${place.lat}`, true); return }
    const to = [+place.lon, +place.lat], d = here ? haversine(here, to) : -1
    setGoal({ name: place.name || place.n || 'Place', lon: to[0], lat: to[1] })
    if (d >= WALK_MIN && d <= WALK_MAX) c.frame(boundsOf([here, to]), 15.4, `goal:${to}`, true)
    else c.flyTo(to[0], to[1], 14.5)
  }
  // The review scrolls past a day: the map looks at that day (or, back at the top, at the whole trip).
  const peekRef = useRef(null)
  peekRef.current = d => {
    const c = ctl.current
    if (!c || !whole) return
    if (!d) { setCam(x => ({ ...x, follow: true, nonce: x.nonce + 1 })); return }
    try {
      const m = mapData(model, d, toMs(d), now)
      const pts = [...m.day.flatMap(s => s.coords), ...m.places.filter(p => !p.other && model.byId.get(p.entryId)?.did).map(p => [p.lon, p.lat]), ...model.entries.filter(e => e.type === 'stay' && e.from <= d && d < e.to && e.place && e.place.lat !== null && isFinite(e.place.lat)).map(e => [e.place.lon, e.place.lat])]
      const b = boundsOf(pts)
      if (b) { setCam(x => ({ ...x, follow: false })); c.frame(b, 12.5, `peek:${d}`, true) }
    } catch {}
  }
  const peekDay = d => peekRef.current && peekRef.current(d)
  const showArea = a => {
    setModal(null); setCam(c => ({ ...c, follow: false }))
    if (!wide) { setTab('map'); ctl.current?.setPadding(padFor(peekH, full)) }
    if (a.bounds) ctl.current?.frame(a.bounds, 13.2, `area:${a.name}`, true)
  }
  const showOnMap = (place, track = place.track) => {
    setCam(c => ({ ...c, follow: false }))
    if (!wide) { setTab('map'); ctl.current?.setPadding(padFor(peekH, full)) } // frame for the map page we are about to show
    aim(place, track)
  }
  const openEntry = id => {
    const e = model.byId.get(id)
    setSelected(id)
    setModal({ type: 'entry', id })
    if (!e || !ctl.current) return
    const p = e.type === 'transport' ? null : e.place
    if (p && isFinite(p.lat) && p.lat !== null && p.lat !== undefined) { setCam(c => ({ ...c, follow: false })); aim({ ...p, name: e.title || p.name }, e.type === 'visit' ? placeFor(e)?.track : null) }
    else if (e.type === 'transport' && model.routes.get(e.route)?.line.len) { setCam(c => ({ ...c, follow: false })); ctl.current.sig.frame = ''; ctl.current.frame(model.routes.get(e.route).line.bounds(), 13, 'entry:' + id, true) }
  }
  openEntryRef.current = openEntry
  const pickRef = useRef(null)
  pickRef.current = async p => {
    const done = pick?.cb
    let name = ''
    if (navigator.onLine !== false) {
      try {
        const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 1800)
        const r = await fetch(`https://photon.komoot.io/reverse?lat=${p.lat.toFixed(5)}&lon=${p.lon.toFixed(5)}&lang=en`, { signal: ctrl.signal })
        clearTimeout(t)
        const f = (await r.json()).features?.[0]?.properties
        if (f) name = f.name || [f.street, f.housenumber].filter(Boolean).join(' ') || ''
      } catch {}
    }
    const place = { lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), name: name || 'Pinned place' }
    if (done) { setPick(null); done(place) }
    else if (p.longPress && !over) open({ type: 'edit', draft: { date, place, title: name || '', start: date === dateOf(T) ? timeOf(ceil5(T)) : '' } })
  }
  const pickOnMap = cb => { setModal(null); setPick({ cb }); if (!wide) setTab('map') }
  const addNew = () => open({ type: 'edit', draft: { date, start: timeOf(ceil5(T)) } })

  if (!S.store.ready) return html`<div class="boot">Opening…</div>`
  if (!S.store.signedIn) return html`<${SignIn} />`

  const app = { model, st, plan, date, today, T, tab, follow: view.follow, tripDates, base, setBase, open, close, openEntry, showOnMap, pickOnMap, goDate, stepDate, setTab, prevBagDate: addDays(date, -1), now, pv, theme, setTheme, awake, setAwake, wakeLock: !!navigator.wakeLock, release: RELEASE, money, setMoney, over, whole, memDays, areas, showArea, expenses, spent, strict, film, startFilm, peekDay }
  const status = S.saveStatus()
  const sum = summarize(st, T)
  const isToday = date === today
  const panelTab = tab === 'map' || (over && tab === 'plan') ? 'today' : tab // the planning page has no use once the trip is over
  const dayTitle = !whole ? S.get(`day:${date}`)?.data.title || '' : ''
  const peek = !wide && (tab === 'map' || sheet === 'peek')

  // drag the panel between its three heights
  const dragSheet = e => {
    if (wide) return
    const el = sheetEl.current, startY = e.clientY, startH = el.getBoundingClientRect().height
    let moved = false
    const move = ev => { const h = Math.max(120, Math.min(innerHeight - 70, startH + (startY - ev.clientY))); if (Math.abs(ev.clientY - startY) > 6) moved = true; el.style.height = `${h}px`; el.style.transition = 'none' }
    const up = ev => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up)
      const h = el.getBoundingClientRect().height; el.style.height = ''; el.style.transition = ''
      if (!moved) { const next = peek ? 'half' : sheet === 'half' ? 'full' : 'half'; if (tab === 'map') setTabRaw('today'); return setSheet(next) }
      const snaps = [['peek', peekH], ['half', innerHeight * 0.4], ['full', innerHeight - 130]]
      const best = snaps.sort((a, b) => Math.abs(a[1] - h) - Math.abs(b[1] - h))[0][0]
      if (best === 'peek') { if (tab === 'today') setTabRaw('map'); setSheet('peek') } else { if (tab === 'map') setTabRaw('today'); setSheet(best) }
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
  }

  const timeBar = html`<div class=${`timebar ${view.follow ? 'live' : 'preview'}`}>
    <button class="timebar-time" onClick=${() => open({ type: 'time' })} aria-label=${`Selected time ${hm(curMin)}. Tap to type a time.`}><b>${hm(curMin)}</b><span>${view.follow ? 'now' : 'preview'}</span></button>
    <input class="slider" type="range" min="0" max="1439" step="1" value=${curMin} onInput=${e => setMin(+e.target.value)} aria-label="Preview a time of this day" style=${`--p:${(curMin / 1439) * 100}%`} />
    <button class="iconbtn" onClick=${togglePlay} aria-label=${view.playing ? 'Pause the preview' : 'Play this day at speed'}><${Icon} name=${view.playing ? 'pause' : 'play'} fill=${!view.playing} size=${18} /></button>
    ${!peek && html`<button class="btn small nextbtn" onClick=${stepNext} aria-label="Go to the next step of the plan">Next<${Icon} name="right" size=${16} /></button>`}
  </div>`

  const modalView = (() => {
    if (!modal) return null
    const m = modal
    if (m.type === 'entry') { const e = model.byId.get(m.id); return html`<${Sheet} title=${e ? (over && e.nick) || e.title : 'Removed'} onClose=${() => { close(); setSelected(null) }} tall=${true}><${EntryDetail} app=${app} id=${m.id} onClose=${() => { close(); setSelected(null) }} /><//>` }
    if (m.type === 'edit') return html`<${Sheet} key=${'edit' + (m.id || '') + JSON.stringify(m.draft?.place || '')} title=${m.id ? 'Edit' : 'Add to the plan'} onClose=${close} tall=${true}><${Editor} app=${app} id=${m.id} draft=${m.draft} onClose=${close} /><//>`
    if (m.type === 'move') { const e = model.byId.get(m.id); return html`<${Sheet} title=${m.schedule && e?.s === null ? `Set a time` : 'Move to…'} kicker=${e?.title} onClose=${close}><${MoveBody} app=${app} id=${m.id} schedule=${m.schedule} target=${m.target} onClose=${close} /><//>` }
    if (m.type === 'shore') return html`<${Sheet} title="All aboard" kicker=${m.stop} onClose=${close}><${ShoreBody} app=${app} id=${m.id} stopName=${m.stop} onClose=${close} /><//>`
    if (m.type === 'directions') return html`<${Sheet} title="Directions" onClose=${close}><${DirectionsBody} place=${m.place} /><//>`
    if (m.type === 'prep') return html`<${Sheet} title="Preparation" kicker="Before we leave" onClose=${close} tall=${true}><${PrepBody} /><//>`
    if (m.type === 'shortlist') return html`<${Sheet} title="Shortlist" kicker="Ideas without a date" onClose=${close} tall=${true}><${ShortlistBody} app=${app} onClose=${close} /><//>`
    if (m.type === 'conflicts') return html`<${Sheet} title="Edits to settle" onClose=${close}><${ConflictsBody} onClose=${close} /><//>`
    if (m.type === 'wallet') return html`<${Sheet} title="Bookings" kicker="And search" onClose=${close} tall=${true}><${WalletBody} app=${app} /><//>`
    if (m.type === 'costs' && !m.preset) return html`<${Sheet} title="Expenses" kicker="What the trip cost, and where" onClose=${close} tall=${true}><${Safe}><${ExpensesBody} app=${app} /><//><//>`
    if (m.type === 'costs' || m.type === 'costs-own') return html`<${Sheet} title="Our own notes of expenses" kicker="Written down in the app" onClose=${close} tall=${true}><${Safe}><${CostsBody} app=${app} preset=${m.preset} /><//><//>`
    if (m.type === 'activity') return html`<${Sheet} title="From the other phone" kicker="Recent changes" onClose=${close} tall=${true}><${ActivityBody} app=${app} onClose=${close} /><//>`
    if (m.type === 'safety') return html`<${Sheet} title="If something goes wrong" kicker="Emergency and key information" onClose=${close} tall=${true}><${SafetyBody} app=${app} /><//>`
    if (m.type === 'offline') return html`<${Sheet} title="Ready for no signal" kicker="Tunnels and open sea" onClose=${close} tall=${true}><${OfflineBody} app=${app} /><//>`
    if (m.type === 'weather') return html`<${Sheet} title="Weather and daylight" kicker=${`${weekday(date, true)} ${fmtDate(date)}`} onClose=${close} tall=${true}><${Safe}><${WeatherBody} app=${app} /><//><//>`
    if (m.type === 'place') return html`<${Sheet} key=${'place' + m.pid} title=${placeById(m.pid)?.n || 'Place'} kicker="Worth doing" onClose=${close} tall=${true}><${Safe}><${PlaceBody} app=${app} pid=${m.pid} date=${m.date || date} onClose=${close} /><//><//>`
    if (m.type === 'review') return html`<${Sheet} title=${over ? 'Review' : 'The trip so far'} kicker="What we did" onClose=${close} tall=${true}><${Safe}>${over ? html`<${MemoBody} app=${app} />` : html`<${ReviewBody} app=${app} />`}<//><//>`
    if (m.type === 'spot') { const list = m.ids.map(i => model.byId.get(i)).filter(Boolean).sort((a, b) => String(a.date || a.from || '').localeCompare(String(b.date || b.from || '')) || (a.s ?? 0) - (b.s ?? 0)); return html`<${Sheet} title="On this spot" kicker=${`${list.length} in the same place`} onClose=${close}>
      <ul class="spotlist">${list.map(e => html`<li key=${e.id}><button onClick=${() => openEntry(e.id)}><span class=${`row-ic cat-${e.type === 'stay' ? 'stay' : e.cat || 'custom'}`}><${Icon} name=${entryIcon(e)} size=${17} /></span><span><b>${e.title}</b><small>${e.type === 'stay' ? `${fmtDate(e.from)} → ${fmtDate(e.to)}` : `${weekday(e.date, true)} ${fmtDate(e.date)}${e.s !== null ? ` · ${timeOf(e.s)}` : ''}`}</small></span><${Icon} name="right" size=${16} /></button></li>`)}</ul><//>` }
    if (m.type === 'time') return html`<${Sheet} title="Preview a time" kicker=${`${weekday(date, true)} ${fmtDate(date)}`} onClose=${close}><${TimeBody} value=${hm(curMin)} onSet=${v => { setMin(minOfDay(v)); setCam(c => ({ ...c, follow: true, nonce: c.nonce + 1, step: (c.step || 0) + 1 })); close() }} onNow=${() => { backToNow(); close() }} isToday=${isToday} /><//>`
    return null
  })()

  return html`<div class=${`shell ${wide ? 'wide' : 'narrow'} tab-${tab} sheet-${peek ? 'peek' : sheet} ${pick ? 'picking' : ''} ${full || fr ? 'full' : ''} ${fr ? 'filming' : ''}`} style=${`--peek:${peekH}px`}>
    <div class="stage">
      <div class="map" ref=${mapEl} aria-label="Map of the planned route"></div>
      ${!mapState.ok && html`<div class="mapnote solid"><${Icon} name="map" size=${18} />${mapState.reason || 'The map is not available.'}</div>`}
      ${mapState.ok && mapState.fallback && mapState.tiles !== false && html`<div class="mapnote"><${Icon} name="info" size=${16} />The colour map could not be loaded here, so the terrain map is showing.</div>`}
      ${mapState.ok && mapState.tiles === false && html`<div class="mapnote"><${Icon} name="offline" size=${16} />Background map not available right now. Routes, stops and the plan still work.</div>`}

      <div class="topbar">
        <div class="datebar">
          <button class="iconbtn" aria-label="Previous day" onClick=${() => stepDate(-1)}><${Icon} name="left" /></button>
          <button class="datechip" aria-expanded=${dates} onClick=${() => setDates(!dates)}>${whole
            ? html`<span>Whole trip</span><b>${fmtDate(firstDay).slice(0, 5)}–${fmtDate(lastDay)}</b>`
            : html`<span>${weekday(date, true)}</span><b>${fmtDate(date)}</b>${isToday && !over && html`<i>today</i>`}`}<${Icon} name=${dates ? 'up' : 'down'} size=${15} /></button>
          <button class="iconbtn" aria-label="Next day" onClick=${() => stepDate(1)}><${Icon} name="right" /></button>
        </div>
        ${over && !whole && html`<button class="btn small backtoday" onClick=${backToNow} aria-label="Back to the whole trip">Whole trip</button>`}
        ${!over && !view.follow && html`<button class="btn small backtoday" onClick=${backToNow} aria-label=${isToday ? 'Back to now' : 'Back to Today'}>${isToday ? 'Now' : html`<span class="wideonly">Back to${' '}</span>Today`}</button>`}
        <button class=${`savepill ${status.tone}`} onClick=${() => (S.store.conflicts.length ? open({ type: 'conflicts' }) : status.tone === 'bad' || status.tone === 'wait' ? S.syncNow() : setTab('more'))} title=${status.detail || status.label}>
          <span class="dot"></span>${S.store.conflicts.length ? `${S.store.conflicts.length} to settle` : status.label}</button>
      </div>
      ${dates && html`<div class="datestrip" role="listbox" aria-label="Trip dates">
        ${over && html`<button role="option" aria-selected=${whole} class=${`daychip ${whole ? 'on' : ''}`} onClick=${() => goDate(null)}><span>All</span><b>Whole trip</b><small>${memDays.length} days</small></button>`}
        ${(over ? memDays : tripDates).map(d => html`<button key=${d} role="option" aria-selected=${d === date} class=${`daychip ${d === date ? 'on' : ''} ${d === today && !over ? 'today' : ''}`} onClick=${() => goDate(d)}>
          <span>${weekday(d, true)}</span><b>${fmtDate(d).slice(0, 5)}</b><small>${S.get(`day:${d}`)?.data.title || ''}</small></button>`)}
      </div>`}

      <div class="mapctl">
        ${over && html`<button class="mapbtn round" aria-label=${whole ? 'Reset the map to the whole trip' : 'Reset the map to this day'} onClick=${() => { ctl.current?.resetNorth(); setCam(c => ({ ...c, follow: true, nonce: c.nonce + 1 })) }}><${Icon} name="reset" size=${18} /></button>`}
        ${!over && !cam.follow && html`<button class="mapbtn follow" aria-label="Follow the plan" onClick=${() => setCam(c => ({ ...c, follow: true, nonce: c.nonce + 1 }))}><${Icon} name="target" size=${18} /><span class="wideonly">Follow plan</span></button>`}
        ${over ? null : wide || modes ? html`<div class="seg" role="group" aria-label="Map view">
          ${[['day', 'Day'], ['leg', 'Now'], ['trip', 'Trip']].map(([id, label]) => html`<button key=${id} class=${camMode === id && cam.follow ? 'on' : ''} aria-pressed=${camMode === id && cam.follow} onClick=${() => { setModes(false); setCam(c => ({ follow: true, mode: id, nonce: c.nonce + 1 })) }}>${label}</button>`)}
        </div>` : html`<button class="mapbtn round modebtn" aria-label="Choose what the map shows: day, now or trip" aria-expanded="false" onClick=${() => setModes(true)}>${camMode === 'day' ? 'Day' : camMode === 'leg' ? 'Now' : 'Trip'}</button>`}
        ${bearing !== 0 && html`<button class="mapbtn round" aria-label="Rotate the map north up" onClick=${() => ctl.current?.resetNorth()}><span style=${`display:inline-block;transform:rotate(${-bearing}deg)`}><${Icon} name="up" size=${18} /></span></button>`}
        ${!wide && (tab === 'map'
          ? html`<button class="mapbtn round" aria-pressed=${full} aria-label=${full ? 'Leave the full-size map' : 'Full-size map'} onClick=${() => setFull(!full)}><${Icon} name=${full ? 'collapse' : 'expand'} size=${18} /></button>`
          : html`<button class="mapbtn round" aria-label="Bigger map" onClick=${() => setTab('map')}><${Icon} name="expand" size=${18} /></button>`)}
      </div>
      ${!over && html`<${Safe}><${WeatherChip} app=${app} /><//>`}
      ${!over && st.position && html`<p class="poslabel" aria-live="off"><span class=${st.position.certain ? 'dot on' : 'dot'}></span>${st.position.certain ? 'Scheduled position' : 'Schedule only'} · ${st.position.label}</p>`}
      ${goal && path && !pick && html`<p class="goalchip" role="status"><${Icon} name=${path.straight ? 'directions' : 'walk'} size=${18} />
        <span><b>${goal.name}</b><i>${path.straight ? `${fmtMetres(path.m)} in a straight line` : `about ${walkMin(path.m)} min on foot, ${fmtMetres(path.m)}`}${pos && pos.label ? ` from ${pos.label}` : ''}</i></span>
        <button aria-label="Hide the path" onClick=${() => setGoal(null)}><${Icon} name="x" size=${16} /></button></p>`}
      ${pick && html`<div class="pickbar"><span><${Icon} name="pin" size=${18} />Tap the map where the place is</span><button class="btn small" onClick=${() => { const cb = pick.cb; setPick(null); cb(null) }}>Cancel</button></div>`}
    </div>

    ${fr && html`<div class="film" aria-live="off">
      <div class=${`film-cap k-${fr.seg.kind}`} key=${fr.i}>
        ${fr.seg.kind !== 'title' && html`<p class="film-date">${weekday(fr.date, true)} ${fmtDate(fr.date)}${fr.seg.kind === 'ride' ? ` · ${timeOf(fr.T)}` : ''}</p>`}
        <h2>${fr.seg.kind === 'ride' || fr.seg.kind === 'leg' ? html`<${Icon} name=${fr.seg.mode === 'ship' ? 'ship' : fr.seg.mode || 'train'} size=${20} />` : fr.seg.kind === 'stay' && fr.seg.sub && /night/.test(fr.seg.sub) ? html`<${Icon} name="stay" size=${20} />` : ''}${fr.seg.title}</h2>
        ${fr.seg.sub && html`<p class="film-sub">${fr.seg.sub}${fr.seg.approx ? ' · line approximate' : ''}</p>`}
        ${fr.seg.kind === 'stay' && fr.seg.places.length > 0 && html`<ul class="film-places">${fr.seg.places.slice(0, Math.max(1, Math.ceil(fr.k * 1.25 * fr.seg.places.length))).map(n => html`<li key=${n}>${n}</li>`)}${fr.seg.more > 0 && fr.k > 0.8 ? html`<li class="mute">and ${fr.seg.more} more</li>` : ''}</ul>`}
      </div>
      <div class="film-bar">
        <button class="iconbtn" aria-label=${play.on ? 'Pause' : play.sec >= film.dur ? 'Play again' : 'Play'} onClick=${() => setPlay(p => (p.sec >= film.dur ? { sec: 0, on: true } : { ...p, on: !p.on }))}><${Icon} name=${play.on ? 'pause' : 'play'} fill=${!play.on} size=${20} /></button>
        <input class="slider film-seek" type="range" min="0" max=${Math.round(film.dur * 10)} value=${Math.round(play.sec * 10)} onInput=${e => setPlay(p => ({ ...p, sec: +e.target.value / 10 }))} aria-label="Where in the film" style=${`--p:${(play.sec / film.dur) * 100}%`} />
        <button class="iconbtn" aria-label="Close the film" onClick=${stopFilm}><${Icon} name="x" size=${20} /></button>
      </div>
    </div>`}
    ${full && over && !fr && html`<div class="fullbar">
      <span class="fullbar-what">${whole ? S.store.tripName || 'The whole trip' : `${weekday(date, true)} ${fmtDate(date)}${S.get(`day:${date}`)?.data.title ? ` · ${S.get(`day:${date}`).data.title}` : ''}`}</span>
      <button class="btn small ghost" onClick=${() => setFull(false)} aria-label="Leave the full-size map"><${Icon} name="collapse" size=${16} /></button>
    </div>`}
    ${full && !over && html`<div class="fullbar">
      <button class="fullbar-time" onClick=${() => open({ type: 'time' })} aria-label=${`Selected time ${hm(curMin)}. Tap to type a time.`}><b>${hm(curMin)}</b><span>${view.follow ? 'now' : 'preview'}</span></button>
      <span class="fullbar-what">${sum.text}</span>
      <button class="btn small nextbtn" onClick=${stepNext} aria-label="Go to the next step of the plan">Next<${Icon} name="right" size=${16} /></button>
      <button class="btn small ghost" onClick=${() => setFull(false)} aria-label="Leave the full-size map"><${Icon} name="collapse" size=${16} /></button>
    </div>`}

    <section class="panel" ref=${sheetEl} aria-label="Day panel">
      ${!wide && panelTab === 'today' && html`<div class="grab" onPointerDown=${dragSheet} role="button" tabindex="0" aria-label="Resize the panel" onKeyDown=${e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTab(peek ? 'today' : 'map') } }}><i></i></div>`}
      ${panelTab === 'today' && !over && (!peek || slide) && timeBar}
      ${panelTab === 'today' && peek && over && html`<div class="strip">
        <button class="strip-go" onClick=${() => setTab('today')} aria-label=${whole ? 'Open the review of the whole trip' : 'Open this day'}>
          <span class="strip-ic"><${Icon} name=${whole ? 'map' : 'plan'} size=${17} /></span>
          <span class="strip-main">${whole
            ? html`<b>${S.store.tripName || 'The whole trip'}</b><small>${fmtDate(firstDay).slice(0, 5)}–${fmtDate(lastDay)} · tap a town to look closer</small>`
            : html`<b>${dayTitle || weekday(date)}</b><small>${weekday(date, true)} ${fmtDate(date)} · as it was</small>`}</span></button>
        <button class="btn small openbtn" onClick=${() => setTab('today')}>${whole ? 'Review' : 'Open'}</button></div>`}
      ${panelTab === 'today' && peek && !over && html`<div class="strip">
        <button class=${`strip-time ${view.follow ? 'live' : 'preview'} ${slide ? 'on' : ''}`} aria-expanded=${slide} aria-label=${`${hm(curMin)}. ${slide ? 'Hide' : 'Show'} the time slider`} onClick=${() => setSlide(!slide)}><b>${hm(curMin)}</b><span>${view.follow ? 'now' : 'preview'}</span></button>
        <button class="strip-go" onClick=${() => setTab('today')} aria-label=${`${sum.text}. Open the day`}>
          <span class=${`strip-ic ${sum.tone || ''}`}><${Icon} name=${sum.icon} size=${17} /></span>
          <span class="strip-main"><b>${sum.text}</b><small>${[sum.right, sum.small].filter(Boolean).join(' ') || sum.sub}</small></span></button>
        <button class="btn small nextbtn" onClick=${stepNext} aria-label="Go to the next step of the plan">Next<${Icon} name="right" size=${16} /></button></div>`}
      <div class="panel-scroll" key=${panelTab}>
        ${panelTab === 'today' && !peek && over && html`<div class="page reviewpage">
          ${!whole && html`<header class="pagehead"><p class="kicker">${weekday(date)} ${fmtDate(date)}</p><h1>${dayTitle || 'This day'}</h1></header>`}
          <${Safe}><${MemoBody} app=${app} only=${whole ? null : date} /><//></div>`}
        ${panelTab === 'today' && !peek && !over && html`<${NowCard} app=${app} /><${Timeline} app=${app} plan=${plan} />
          <div class="btnrow wrap pad"><button class="btn" onClick=${addNew}><${Icon} name="plus" size=${18} />Add</button>
            <button class="btn ghost" onClick=${() => open({ type: 'shortlist' })}><${Icon} name="attraction" size=${18} />Shortlist and places to eat</button>
            <button class="btn ghost" onClick=${() => open({ type: 'wallet' })}><${Icon} name="wallet" size=${18} />Bookings</button>
            ${money && html`<button class="btn ghost" onClick=${() => open({ type: 'costs' })}><${Icon} name="coins" size=${18} />Expenses</button>`}</div>`}
        ${panelTab === 'plan' && html`<${PlanView} app=${app} />`}
        ${panelTab === 'more' && html`<${MoreView} app=${app} />`}
      </div>
    </section>

    ${(tab === 'today' || tab === 'map') && !pick && !full && !over && (wide || peek || sheet === 'half') && html`<button class="fab" onClick=${addNew} aria-label="Add to the plan"><${Icon} name="plus" size=${26} /></button>`}

    <nav class="tabbar" aria-label="Sections">
      ${[['map', 'Map', 'map'], ['today', over ? 'Review' : 'Today', over ? 'attraction' : 'today'], ['plan', 'Plan', 'plan'], ['more', 'More', 'settings']].filter(t => !(wide && t[0] === 'map') && !(over && t[0] === 'plan')).map(([id, label, icon]) => html`
        <button key=${id} class=${tab === id || (wide && id === 'today' && tab === 'map') ? 'on' : ''} aria-current=${tab === id ? 'page' : undefined} onClick=${() => setTab(id)}>
          <span class="tab-ic"><${Icon} name=${icon} size=${22} />${id === 'more' && S.store.conflicts.length > 0 ? html`<i class="warn">!</i>` : id === 'more' && S.store.unseen > 0 ? html`<i>${S.store.unseen}</i>` : ''}</span>
          <span>${label}</span></button>`)}
    </nav>

    ${modalView}
    ${S.store.toast && html`<div class=${`toast ${S.store.toast.kind}`} role="status" key=${S.store.toast.id}>
      <span onClick=${() => { if (S.store.toast?.kind === 'partner') { S.clearToast(); open({ type: 'activity' }) } }}>${S.store.toast.text}</span>
      ${S.store.toast.undo && html`<button class="btn small" onClick=${() => S.undo()}><${Icon} name="undo" size=${16} />Undo</button>`}
      <button class="iconbtn quiet small" aria-label="Dismiss" onClick=${() => S.clearToast()}><${Icon} name="x" size=${16} /></button></div>`}
  </div>`
}

function TimeBody({ value, onSet, onNow, isToday }) {
  const [v, setV] = useState(value)
  return html`<form class="stack" onSubmit=${e => { e.preventDefault(); if (isTime(v)) onSet(v) }}>
    <p>See where the plan puts us at any time of this day. This is only a preview on this phone: nothing in the plan changes and the other phone is not affected.</p>
    <label class="field"><span class="field-label">Time (24-hour)</span><${TimeInput} value=${v} onChange=${v => setV(v)} autofocus=${true} /></label>
    <div class="formfoot"><button type="button" class="btn ghost" onClick=${onNow}>${isToday ? 'Back to now' : 'Back to Today'}</button><button class="btn primary" disabled=${!isTime(v)}>Preview</button></div>
  </form>`
}

S.init().then(() => render(html`<${App} />`, document.getElementById('app')))
render(html`<div class="boot">Opening…</div>`, document.getElementById('app'))

if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller
  let reg = null, fresh = false
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').then(r => { reg = r }).catch(() => {}))
  // A phone keeps the app alive in the background for days, and an app that is only brought
  // back to the front never looks for a new release. So look whenever we come back, and now and then.
  const look = () => { try { if (reg && navigator.onLine !== false) reg.update().catch(() => {}) } catch {} }
  const idle = () => !document.querySelector('.dialog, .pickbar') // nothing open that a restart would lose
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (fresh && idle()) return location.reload()
    look()
  })
  setInterval(look, 20 * 60000)
  // A new release was fetched in the background and is stored whole: start it at once when
  // nothing is open, otherwise the next time the app comes to the front.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had) return
    fresh = true
    if (idle()) location.reload()
    else S.showToast('A new version is ready. It starts when the app is next opened.', { long: true })
  })
}
