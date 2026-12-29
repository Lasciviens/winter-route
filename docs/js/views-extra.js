// Extras around the plan: daylight, the outlook for a day (weather along the
// planned positions, warnings, sea state, northern lights), what to look for
// from the window, live running information, a bookings wallet with search,
// shared costs, a calendar export and a "where we are" message.
// Everything here is optional: if any of it fails, the plan is still there.
import { html, Component, useEffect, useMemo, useReducer, useState } from '../vendor/preact-htm.js'
import { Icon, Field, Chips, ConfirmButton, entryIcon, modeWord, safeUrl, catLabel } from './ui.js'
import { toMs, dateOf, timeOf, addDays, fmtDate, fmtDur, fmtCountdown, weekday } from './time.js'
import { stateAt, journeyAt, hasCoords } from './engine.js'
import { haversine } from './geo.js'
import { sunTimes, sunAlt, lightOf } from './sun.js'
import { highlights, nextHighlight, journeyLight, nearStop } from './scenic.js'
import * as WX from './wx.js'
import { lookup } from './live.js'
import * as S from './store.js'
import { matchExpense, expensePlaces, spentByEntry } from './logic.js'

/** Anything in here that throws is left out instead of taking the page down. */
export class Safe extends Component {
  constructor() { super(); this.state = { bad: false } }
  componentDidCatch(e) { console.warn('extra left out', e); this.setState({ bad: true }) }
  render(props, state) { return state.bad ? null : props.children }
}
function useWx() { const [, f] = useReducer(n => n + 1, 0); useEffect(() => WX.subscribe(f), []) }
const deg = v => `${Math.round(v) === 0 ? 0 : Math.round(v)}°`
const noonOf = date => toMs(`${date}T12:00`)

/** A short place name for a planned position: the nearest stop of any journey. */
function placeName(model, pos) {
  if (!pos) return ''
  let best = null
  for (const j of model.journeys) for (const s of j.stops) {
    if (!hasCoords(s)) continue
    const d = haversine([s.lon, s.lat], [pos.lon, pos.lat])
    if (!best || d < best.d) best = { d, name: s.name }
  }
  return best && best.d < 30000 ? String(best.name).replace(/\s+(S|stasjon|ferjekai|kai)$/i, '') : ''
}
const posAt = (model, ms) => stateAt(model, ms).position || null

// ── notes for particular dates (a general pattern; each place decides for itself) ──
const DATE_NOTES = {
  '12-23': ['Little Christmas Eve', 'Normal opening hours, and the last full shopping day. Buy food, drinks and anything from Vinmonopolet for the next days today.'],
  '12-24': ['Christmas Eve', 'Shops usually close around 15:00–16:00 and Vinmonopolet earlier. Most restaurants are closed in the evening unless booked, and public transport thins out from the afternoon.'],
  '12-25': ['Christmas Day', 'Public holiday. Shops and Vinmonopolet are closed and many museums and restaurants too. Transport runs a holiday timetable. Kiosks and petrol stations are the fallback.'],
  '12-26': ['Second day of Christmas', 'Public holiday. Shops and Vinmonopolet are closed; more cafés and restaurants reopen than on the 25th. Transport runs a holiday timetable.'],
  '12-31': ['New Year’s Eve', 'Shops and Vinmonopolet close early, around 15:00–18:00. Fireworks at midnight.'],
  '01-01': ['New Year’s Day', 'Public holiday. Nearly everything is closed.'],
}
function dateNote(date) {
  const n = DATE_NOTES[date.slice(5)]
  if (n) return n
  if (weekday(date) === 'Sunday') return ['Sunday', 'Ordinary shops and Vinmonopolet are closed on Sundays. Small groceries, kiosks and most cafés are open.']
  return null
}

// ── daylight ────────────────────────────────────────────────────────────────
function lightGradient(t) {
  const pct = ms => `${Math.max(0, Math.min(100, ((ms - t.d0) / (t.d1 - t.d0)) * 100)).toFixed(1)}%`
  if (t.rise === null || t.set === null) {
    if (t.dawn !== null && t.dusk !== null) return `linear-gradient(to right, var(--night) ${pct(t.dawn)}, var(--dusk) ${pct(t.dawn)}, var(--dusk) ${pct(t.dusk)}, var(--night) ${pct(t.dusk)})`
    return 'var(--night)'
  }
  const a = pct(t.dawn ?? t.rise), b = pct(t.rise), c = pct(t.set), d = pct(t.dusk ?? t.set)
  return `linear-gradient(to right, var(--night) ${a}, var(--dusk) ${a}, var(--dusk) ${b}, var(--sun) ${b}, var(--sun) ${c}, var(--dusk) ${c}, var(--dusk) ${d}, var(--night) ${d})`
}
/**
 * The sun's real path for this day and place, drawn from its computed altitude:
 * it climbs out of the horizon at sunrise, sinks at sunset, and the sky takes
 * the colour of the hour. It moves with the clock, the time slider and Play.
 */
const SKY = { w: 320, h: 132, hz: 92, top: 16, floor: 124 }
const STARS = [[22, 18, 1.1], [58, 40, 0.8], [91, 14, 1], [128, 52, 0.7], [149, 24, 1.2], [187, 44, 0.8], [214, 16, 1], [246, 58, 0.7], [272, 28, 1.1], [301, 46, 0.9], [40, 66, 0.7], [170, 70, 0.8], [232, 34, 0.6], [110, 34, 0.6], [290, 12, 0.7]]
export function Sky({ t, pos, T }) {
  const [live, setLive] = useState(false)
  useEffect(() => { const id = setTimeout(() => setLive(true), 80); return () => clearTimeout(id) }, [])
  const span = t.d1 - t.d0
  const scale = Math.max(5, t.noonAlt)
  const xy = ms => {
    const alt = sunAlt(ms, pos.lat, pos.lon)
    const y = alt >= 0 ? SKY.hz - (alt / scale) * (SKY.hz - SKY.top) : SKY.hz + Math.min(SKY.floor - SKY.hz, (-alt / 50) * (SKY.floor - SKY.hz))
    return { x: ((ms - t.d0) / span) * SKY.w, y, alt }
  }
  const path = useMemo(() => { let up = '', down = ''; for (let i = 0; i <= 96; i++) { const p = xy(t.d0 + (span * i) / 96); const seg = `${p.x.toFixed(1)},${p.y.toFixed(1)} `; if (p.alt >= -0.9) up += seg; down += seg } return { up, down } }, [t.d0, pos.lat.toFixed(2), pos.lon.toFixed(2)])
  const has = T !== null && T !== undefined
  // First show: the sun starts on the horizon where it rises and travels to where it is now.
  const at = has ? xy(live ? T : (t.rise ?? t.dawn ?? T)) : null
  const now = has ? xy(T) : null
  const light = has ? lightOf(now.alt) : 'day'
  const glow = has ? Math.max(0, Math.min(1, (now.alt + 6) / 8)) : 1
  const tick = ms => (ms === null ? null : ((ms - t.d0) / span) * SKY.w)
  const rx = tick(t.rise), sx = tick(t.set)
  const label = has ? `The sun is ${now.alt >= 0 ? `${Math.round(now.alt)}° above` : `${Math.round(-now.alt)}° below`} the horizon at ${timeOf(T)}` : 'The path of the sun today'
  return html`<svg class=${`sky ${light} ${live ? 'live' : ''}`} viewBox=${`0 0 ${SKY.w} ${SKY.h}`} role="img" aria-label=${label} preserveAspectRatio="none">
    <rect class="sky-night" width=${SKY.w} height=${SKY.hz} />
    <rect class="sky-dusk" width=${SKY.w} height=${SKY.hz} style=${`opacity:${light === 'dark' ? 0 : light === 'twilight' ? 0.9 : Math.max(0, 1 - glow)}`} />
    <rect class="sky-day" width=${SKY.w} height=${SKY.hz} style=${`opacity:${light === 'day' ? Math.min(1, 0.35 + glow) : 0}`} />
    <g class="sky-stars" style=${`opacity:${light === 'dark' ? 1 : light === 'twilight' ? 0.35 : 0}`}>${STARS.map(([x, y, r], i) => html`<circle key=${i} cx=${x} cy=${y} r=${r} />`)}</g>
    <polyline class="sky-path-down" points=${path.down} />
    <polyline class="sky-path" points=${path.up} />
    ${has && html`<g class="sky-sun" style=${`transform:translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px)`}>
      <circle class="halo" r="15" style=${`opacity:${0.15 + glow * 0.4}`} /><circle class="disc" r="7.5" />
    </g>`}
    <rect class="sky-ground" y=${SKY.hz} width=${SKY.w} height=${SKY.h - SKY.hz} />
    <line class="sky-hz" x1="0" x2=${SKY.w} y1=${SKY.hz} y2=${SKY.hz} />
    ${rx !== null && html`<g><line class="sky-tick" x1=${rx} x2=${rx} y1=${SKY.hz - 5} y2=${SKY.hz + 5} /><text class="sky-lab" x=${Math.max(18, rx)} y=${SKY.hz + 18} text-anchor="middle">${timeOf(t.rise)}</text></g>`}
    ${sx !== null && html`<g><line class="sky-tick" x1=${sx} x2=${sx} y1=${SKY.hz - 5} y2=${SKY.hz + 5} /><text class="sky-lab" x=${Math.min(SKY.w - 18, sx)} y=${SKY.hz + 18} text-anchor="middle">${timeOf(t.set)}</text></g>`}
    ${has && html`<text class="sky-alt" x=${SKY.w - 6} y="14" text-anchor="end">${now.alt >= 0 ? `${Math.round(now.alt)}° up` : `${Math.round(-now.alt)}° below`}</text>`}
  </svg>`
}

export function DayLight({ app }) {
  const { model, date, T } = app
  const pos = posAt(model, noonOf(date))
  if (!pos) return null
  const t = sunTimes(date, pos.lat, pos.lon)
  const name = placeName(model, pos)
  const isNow = dateOf(T) === date
  const nowPct = ((T - t.d0) / (t.d1 - t.d0)) * 100
  let line
  if (t.rise === null) line = html`<b>No sunrise</b> today${t.dawn !== null ? ` · twilight ${timeOf(t.dawn)}–${timeOf(t.dusk)}` : ''}`
  else line = html`<b>${timeOf(t.rise)}–${timeOf(t.set)}</b> sun up · ${fmtDur(t.dayMin)}${t.dawn !== null && t.dusk !== null ? html` <span class="mute">· light enough ${timeOf(t.dawn)}–${timeOf(t.dusk)}</span>` : ''}`
  let nowLine = null
  if (isNow && t.rise !== null) {
    if (T < t.dawn) nowLine = `First light in ${fmtCountdown(t.dawn - T)}`
    else if (T < t.rise) nowLine = `Sunrise in ${fmtCountdown(t.rise - T)}`
    else if (T < t.set) nowLine = `Sunset in ${fmtCountdown(t.set - T)}`
    else if (T < t.dusk) nowLine = `Dark in ${fmtCountdown(t.dusk - T)}`
  }
  return html`<div class="daylight" title="Astronomical times. Mountains and fjord walls hide the sun earlier.">
    <p class="dl-line"><${Icon} name="sun" size=${16} /><span>${line}${name ? html` <span class="mute">· around ${name}</span>` : ''}</span></p>
    <${Safe}><${Sky} t=${t} pos=${pos} T=${isNow ? T : null} /><//>
    <div class="dl-bar" style=${`background:${lightGradient(t)}`} role="img" aria-label="Daylight across the day">${isNow && html`<i style=${`left:${nowPct.toFixed(1)}%`}></i>`}</div>
    <div class="dl-scale"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    ${nowLine && html`<p class="dl-now">${nowLine}${t.noonAlt < 8 ? html` <span class="mute">· the sun only reaches ${Math.max(0, Math.round(t.noonAlt))}° above the horizon</span>` : ''}</p>`}
  </div>`
}

// ── the outlook for the selected day ────────────────────────────────────────
function planPoints(model, date, T) {
  const out = []
  const start = dateOf(T) === date ? Math.max(6, Math.floor((T - toMs(date)) / 3600000)) : 8
  for (let h = start + (start % 2); h <= 22 && out.length < 8; h += 2) {
    const ms = toMs(date) + h * 3600000
    const pos = posAt(model, ms)
    if (pos) out.push({ ms, pos })
  }
  if (dateOf(T) === date && out.length < 3) { const pos = posAt(model, T); if (pos && !out.length) out.push({ ms: T, pos }) }
  return out
}
function Forecast({ app }) {
  const { model, date, T } = app
  const pts = planPoints(model, date, T)
  let lastName = null, any = false, coldest = null, slippery = false
  const cells = pts.map(p => {
    const hit = WX.forecast(p.pos.lat, p.pos.lon)
    const w = hit ? WX.at(hit.data, p.ms) : null
    const name = placeName(model, p.pos)
    const show = name && name !== lastName ? name : ''
    if (name) lastName = name
    if (!w) return { ...p, w: null, name: show }
    any = true
    const f = WX.feels(w.temp, w.wind)
    if (!coldest || f < coldest.f) coldest = { f, ms: p.ms, name }
    if (w.temp > -2.5 && w.temp < 2.5 && (w.mm || 0) >= 0.2) slippery = true
    return { ...p, w, f, name: show, st: stateAt(model, p.ms).now?.kind }
  })
  if (!any) return null
  const fetched = Math.max(...pts.map(p => WX.forecast(p.pos.lat, p.pos.lon)?.fetched || 0))
  return html`<div class="fc">
    <h3 class="sec">Weather where the plan puts us</h3>
    <ol class="fc-row">${cells.map(c => html`<li key=${c.ms} class=${`fc-cell k-${c.w ? WX.skyKind(c.w.sym) : 'none'} ${lightOf(sunAlt(c.ms, c.pos.lat, c.pos.lon))}`}>
      <span class="fc-t">${timeOf(c.ms)}</span>
      ${c.w ? html`<b class="fc-temp">${deg(c.w.temp)}</b>
        <span class="fc-sky">${WX.skyWord(c.w.sym) || '–'}</span>
        <span class="fc-x">${[c.w.temp - c.f >= 2.5 ? `feels ${deg(c.f)}` : '', (c.w.mm || 0) >= 0.2 ? `${(c.w.mm / c.w.h).toFixed(1)} mm/h` : '', c.w.wind >= 8 ? `wind ${Math.round(c.w.wind)}` : ''].filter(Boolean).join(' · ')}</span>`
        : html`<span class="fc-sky mute">no forecast</span>`}
      <span class="fc-p">${c.name || (c.st === 'journey' ? 'on the way' : '')}</span>
    </li>`)}</ol>
    ${coldest && coldest.f <= -8 && html`<p class="fc-note"><${Icon} name="info" size=${15} />Coldest: feels like <b>${deg(coldest.f)}</b> around ${timeOf(coldest.ms)}${coldest.name ? ` near ${coldest.name}` : ''}. Wool layers, hat and gloves.</p>`}
    ${slippery && html`<p class="fc-note"><${Icon} name="info" size=${15} />Around freezing with rain or snow: pavements can be icy.</p>`}
    <p class="mute fc-src">Forecast by MET Norway${fetched ? `, fetched ${timeOf(fetched)}` : ''}. Follows the planned positions, not a live location.</p>
  </div>`
}

function Alerts({ app }) {
  const { model, date, T } = app
  const d0 = toMs(date), d1 = toMs(addDays(date, 1))
  const seen = new Map()
  for (const ms of [dateOf(T) === date ? T : noonOf(date), d0 + 8 * 3600000, d0 + 20 * 3600000]) {
    const pos = posAt(model, ms)
    const hit = pos && WX.alerts(pos.lat, pos.lon)
    for (const a of hit?.data || []) if ((!a.to || a.to > Math.max(d0, Date.now() - 3600000)) && (!a.from || a.from < d1)) seen.set(a.id || a.title + a.area, a)
  }
  if (!seen.size) return null
  return html`<div class="alerts">${[...seen.values()].slice(0, 4).map(a => html`<div key=${a.id} class=${`note warn lvl-${a.color}`}><${Icon} name="alert" size=${17} />
    <span><b>${a.color ? `${a.color[0].toUpperCase()}${a.color.slice(1)} warning: ` : ''}${a.title}</b>${a.area ? ` · ${a.area}` : ''}${a.from && a.to ? ` · ${fmtDate(dateOf(a.from)).slice(0, 5)} ${timeOf(a.from)} – ${dateOf(a.to) !== dateOf(a.from) ? fmtDate(dateOf(a.to)).slice(0, 5) + ' ' : ''}${timeOf(a.to)}` : ''}<br />${a.text} ${a.advice}<br /><span class="mute">MET Norway</span></span></div>`)}</div>`
}

const seaWord = m => (m < 1 ? 'calm' : m < 2 ? 'a gentle swell' : m < 3 ? 'noticeable movement' : m < 4.5 ? 'rough' : 'very rough')
/** Wave heights for the open stretches of a sailing, and the highest on the selected day. */
export function SeaState({ app, j, date }) {
  useWx()
  const { model } = app
  if (!j || j.s === null || (j.mode !== 'ship' && j.mode !== 'boat')) return null
  const waveAt = (pos, ms) => {
    const hit = pos && WX.waves(pos.lat, pos.lon)
    if (!hit) return null
    let best = null
    for (const x of hit.data) if (!best || Math.abs(x.t - ms) < Math.abs(best.t - ms)) best = x
    return best && Math.abs(best.t - ms) < 2 * 3600000 ? best.m : null
  }
  const open = highlights(model, j).filter(h => h.sea).map(h => ({ ...h, m: waveAt({ lat: h.lat, lon: h.lon }, h.ms) }))
  let peak = null
  if (date) {
    const a = Math.max(j.s, toMs(date)), b = Math.min(j.e, toMs(addDays(date, 1)))
    for (let t = a, n = 0; t < b && n < 14; t += 2 * 3600000, n++) {
      const ja = journeyAt(model, j, t)
      if (ja.at || !ja.pos) continue
      const m = waveAt(ja.pos, t)
      if (m !== null && (!peak || m > peak.m)) peak = { m, ms: t }
    }
  }
  const rows = open.filter(h => !date || (h.ms >= toMs(addDays(date, -1)) + 12 * 3600000 && h.ms < toMs(addDays(date, 1)) + 12 * 3600000))
  if (!rows.length && !peak) return null
  const worst = Math.max(peak?.m || 0, ...rows.map(r => r.m || 0))
  return html`<div class=${`sea ${worst >= 3 ? 'rough' : ''}`}>
    <p class="sea-head"><${Icon} name="wave" size=${17} /><b>Sea on the way</b>${j.vehicle ? html` <span class="mute">· ${j.vehicle}</span>` : ''}</p>
    <ul>
      ${rows.map(h => html`<li key=${h.name}><b>${h.name}</b> about ${timeOf(h.ms)}${dateOf(h.ms) !== (date || dateOf(j.s)) ? html` <small>${fmtDate(dateOf(h.ms)).slice(0, 5)}</small>` : ''} · ${h.m !== null ? html`waves <b>${h.m.toFixed(1)} m</b>, ${seaWord(h.m)}` : html`<span class="mute">open sea, no wave forecast yet</span>`}</li>`)}
      ${peak && html`<li>Highest while sailing ${date ? 'this day' : ''}: <b>${peak.m.toFixed(1)} m</b> around ${timeOf(peak.ms)}, ${seaWord(peak.m)}</li>`}
    </ul>
    ${worst >= 2.5 && html`<p class="fc-note"><${Icon} name="info" size=${15} />If either of us gets seasick, take a tablet about an hour before, stay midships and low, and look at the horizon.</p>`}
    <p class="mute fc-src">Wave forecast by MET Norway. Times follow the timetable.</p>
  </div>`
}

function Aurora({ app }) {
  const { model, date } = app
  const from = toMs(date) + 17 * 3600000, to = toMs(addDays(date, 1)) + 7 * 3600000
  if (to < Date.now()) return null
  const pos = posAt(model, toMs(date) + 22 * 3600000)
  if (!pos || pos.lat < 58) return null
  const k = WX.kp()
  const a = k && WX.auroraFor(k.data, pos.lat, from, to)
  if (!a) return null
  const fc = WX.forecast(pos.lat, pos.lon)
  const w = fc ? WX.at(fc.data, Math.max(from + 3600000, Math.min(to, a.at + 5400000))) : null
  const cloud = w && typeof w.cloud === 'number' ? Math.round(w.cloud) : null
  const blocked = cloud !== null && cloud >= 80
  const words = { good: 'a real chance', possible: 'possible', slim: 'a slim chance, low in the north', unlikely: 'unlikely this far south' }
  const peakAt = Math.max(from, Math.min(to - 3600000, a.at))
  if (a.level === 'unlikely') return html`<p class="aurora-no mute"><${Icon} name="moon" size=${15} />Northern lights tonight: unlikely here (Kp up to ${a.kp.toFixed(1)}, about ${a.need} needed).</p>`
  return html`<div class=${`aurora ${a.level} ${blocked ? 'blocked' : ''}`}>
    <p><${Icon} name="moon" size=${16} /><span><b>Northern lights tonight: ${blocked && a.level !== 'unlikely' ? 'activity, but cloudy' : words[a.level]}</b>
      <br /><span class="mute">Kp up to ${a.kp.toFixed(1)} around ${timeOf(peakAt)}–${timeOf(peakAt + 3 * 3600000)}; about ${a.need} is needed at this latitude${cloud !== null ? ` · cloud cover ${cloud}%` : ''}${placeName(model, pos) ? ` · ${placeName(model, pos)}` : ''}.${a.level !== 'unlikely' && !blocked ? ' Look north, away from lights; on a ship, from the dark side of the deck.' : ''} NOAA forecast, a rough guide.</span></span></p>
  </div>`
}

/** Shown under the day header on Today. */
/** One line of weather for the scheduled position at T: what the chip on the map shows. */
export function weatherNow(model, st, T) {
  const pos = st.position || posAt(model, T)
  if (!pos || !isFinite(pos.lat)) return null
  const hit = WX.forecast(pos.lat, pos.lon)
  const w = hit ? WX.at(hit.data, T) : null
  return { pos, w, fetched: hit?.fetched || 0, light: lightOf(sunAlt(T, pos.lat, pos.lon)), name: placeName(model, pos) }
}
const skyIcon = (w, light) => { const k = w ? WX.skyKind(w.sym) : ''; return k === 'clear' ? (light === 'dark' ? 'moon' : 'sun') : k === 'snow' || k === 'sleet' ? 'snow' : k === 'rain' ? 'rain' : 'weather' }
export function WeatherChip({ app }) {
  useWx()
  const n = weatherNow(app.model, app.st, app.T)
  if (!n) return null
  return html`<button class=${`wxchip ${n.light}`} onClick=${() => app.open({ type: 'weather' })} aria-label=${n.w ? `Weather: ${deg(n.w.temp)}, ${WX.skyWord(n.w.sym)}. Open the forecast.` : 'Open the weather forecast'}>
    <${Icon} name=${skyIcon(n.w, n.light)} size=${18} />${n.w ? html`<b>${deg(n.w.temp)}</b><span>${WX.skyWord(n.w.sym)}</span>` : html`<span>Weather</span>`}</button>`
}
/** The weather page: now at the scheduled position, the sun, the hours of this day and the days ahead. */
export function WeatherBody({ app }) {
  useWx()
  const { model, st, T, date } = app
  const n = weatherNow(model, st, T)
  const days = app.tripDates.filter(d => d >= app.today).slice(0, 9).map(d => {
    const pos = posAt(model, noonOf(d))
    const hit = pos && WX.forecast(pos.lat, pos.lon)
    const d0 = toMs(d)
    const hours = (hit?.data || []).filter(x => x.t >= d0 + 7 * 3600000 && x.t <= d0 + 21 * 3600000 && typeof x.temp === 'number')
    const mid = hit ? WX.at(hit.data, noonOf(d)) : null
    const sun = pos ? sunTimes(d, pos.lat, pos.lon) : null
    return { d, pos, name: placeName(model, pos), mid, lo: hours.length ? Math.min(...hours.map(x => x.temp)) : null, hi: hours.length ? Math.max(...hours.map(x => x.temp)) : null, wind: hours.length ? Math.max(...hours.map(x => x.wind || 0)) : null, mm: hours.reduce((a, x) => a + (x.mm || 0) * (x.h === 1 ? 1 : 0), 0), sun }
  })
  const f = n?.w ? WX.feels(n.w.temp, n.w.wind) : null
  const stale = n?.fetched && Date.now() - n.fetched > 6 * 3600000
  return html`<div class="stack wxpage">
    ${n?.w ? html`<div class="wx-now">
      <span class=${`wx-ic ${n.light}`}><${Icon} name=${skyIcon(n.w, n.light)} size=${34} /></span>
      <div><b class="wx-temp">${deg(n.w.temp)}</b><span class="wx-sky">${WX.skyWord(n.w.sym) || '–'}</span></div>
      <dl class="wx-facts">
        ${f !== null && n.w.temp - f >= 1.5 && html`<div><dt>Feels like</dt><dd>${deg(f)}</dd></div>`}
        ${typeof n.w.wind === 'number' && html`<div><dt>Wind</dt><dd>${Math.round(n.w.wind)} m/s</dd></div>`}
        ${n.w.mm !== null && html`<div><dt>${/snow|sleet/.test(WX.skyKind(n.w.sym)) ? 'Snow or sleet' : 'Rain'}</dt><dd>${(n.w.mm / n.w.h).toFixed(1)} mm/h</dd></div>`}
        ${typeof n.w.cloud === 'number' && html`<div><dt>Cloud</dt><dd>${Math.round(n.w.cloud)}%</dd></div>`}
      </dl></div>
      <p class="mute small">${timeOf(T)} ${fmtDate(dateOf(T)).slice(0, 5)}${n.name ? ` · around ${n.name}` : ''} · where the plan puts us, not a live location.${stale ? ` Fetched ${fmtDate(dateOf(n.fetched)).slice(0, 5)} ${timeOf(n.fetched)}; it refreshes when there is a signal.` : ''}</p>`
      : html`<p class="note"><${Icon} name="offline" size=${17} /><span>No forecast for this moment yet. It needs a connection once, and reaches about nine days ahead.</span></p>`}
    <${Safe}><${Alerts} app=${app} /><//>
    <${Safe}><${DayLight} app=${app} /><//>
    <${Safe}><${Forecast} app=${app} /><//>
    <section class="detail-sec">
      <h3>The days ahead</h3>
      <ul class="wx-days">${days.map(x => html`<li key=${x.d} class=${x.d === date ? 'on' : ''}><button onClick=${() => { app.goDate(x.d); }}>
        <span class="wx-d"><b>${weekday(x.d, true)}</b> ${fmtDate(x.d).slice(0, 5)}<small>${x.name || ''}</small></span>
        <span class="wx-di"><${Icon} name=${skyIcon(x.mid, 'day')} size=${20} /></span>
        ${x.lo !== null ? html`<span class="wx-r"><span class="wx-hl"><b>${deg(x.hi)}</b> / ${deg(x.lo)}</span><small>${[x.mid ? WX.skyWord(x.mid.sym) : '', x.wind >= 8 ? `wind ${Math.round(x.wind)} m/s` : '', x.mm >= 1 ? `${x.mm.toFixed(0)} mm` : ''].filter(Boolean).join(' · ')}</small></span>` : html`<span class="wx-r mute"><small>no forecast yet</small></span>`}
        <span class="wx-s">${x.sun && x.sun.rise ? html`<${Icon} name="sun" size=${13} />${timeOf(x.sun.rise)}–${timeOf(x.sun.set)}` : ''}</span>
      </button></li>`)}</ul>
      <p class="field-hint">Each day is forecast for where the plan puts us at midday, 07:00–21:00. Tap a day to look at it. Forecast by MET Norway.</p>
    </section>
  </div>`
}

export function Outlook({ app }) {
  useWx()
  const { model, date } = app
  const note = dateNote(date)
  const d0 = toMs(date), d1 = toMs(addDays(date, 1))
  const sailings = model.journeys.filter(j => j.mode === 'ship' && j.s < d1 && j.e > d0)
  // Folded to one line until asked for, and it stays the way it was left. Warnings are never folded away.
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('wr.fold.outlook') === '1' } catch { return false } })
  const toggle = () => { const v = !open; setOpen(v); try { localStorage.setItem('wr.fold.outlook', v ? '1' : '0') } catch {} }
  const pos = posAt(model, noonOf(date))
  const sun = pos ? sunTimes(date, pos.lat, pos.lon) : null
  const brief = [sun ? (sun.rise !== null ? `Daylight ${timeOf(sun.rise)}–${timeOf(sun.set)}` : 'No sunrise') : '', note ? note[0] : '', sailings.length ? 'sea' : '', 'weather'].filter(Boolean).join(' · ')
  return html`<section class="outlook">
    <${Safe}><${Alerts} app=${app} /><//>
    <button class="foldhead" aria-expanded=${open} onClick=${toggle}><${Icon} name="sun" size=${16} /><span>${open ? 'Daylight, weather and notes' : brief}</span><${Icon} name=${open ? 'up' : 'down'} size=${16} /></button>
    ${open && html`
      <${Safe}><${DayLight} app=${app} /><//>
      ${note && html`<p class="note datenote"><${Icon} name="info" size=${16} /><span><b>${note[0]}.</b> ${note[1]} <span class="mute">General pattern; check the places we count on.</span></span></p>`}
      <${Safe}><${Forecast} app=${app} /><//>
      ${sailings.map(j => html`<${Safe} key=${j.id}><${SeaState} app=${app} j=${j} date=${date} /><//>`)}
      <${Safe}><${Aurora} app=${app} /><//>`}
  </section>`
}

// ── from the window ─────────────────────────────────────────────────────────
const sideWord = (h, ship) => (h.side === 'left' ? (ship ? 'port side (left)' : 'on the left') : h.side === 'right' ? (ship ? 'starboard side (right)' : 'on the right') : h.side === 'ahead' ? 'ahead' : h.side === 'behind' ? 'behind us' : '')
const lightTag = h => (h.light === 'dark' ? html` <i class="side dark">in the dark</i>` : h.light === 'twilight' ? html` <i class="side dark">twilight</i>` : '')
function SightItem({ h, T, ship, next }) {
  return html`<li class=${`${h.ms <= T - 180000 ? 'passed' : ''} ${h.light} ${next ? 'next' : ''} ${h.sea ? 'sea' : ''}`}>
    <span class="t">${timeOf(h.ms)}</span>
    <span><b>${h.name}</b>${sideWord(h, ship) ? html` <i class=${`side ${h.side}`}>${sideWord(h, ship)}</i>` : ''}${h.sea ? html` <i class="side sea">open sea</i>` : ''}${lightTag(h)}
      ${h.between && html`<br /><small class="where">${h.between}</small>`}<br /><small>${h.text}${h.note ? html` <em>${h.note}</em>` : ''}</small></span></li>`
}
/** In the timeline, under a journey: what passes the window, at the time it passes. */
export function WindowList({ app, e, from, to }) {
  const { model, T } = app
  const list = highlights(model, e).filter(h => h.ms >= from && h.ms < to)
  const cur = e.active && e.s <= T && T < e.eEst
  const [open, setOpen] = useState(null)
  if (!list.length) return null
  const ship = e.mode === 'ship' || e.mode === 'boat'
  const next = cur ? list.find(h => h.ms >= T - 180000) : null
  const isOpen = open === null ? false : open
  // While we are on it and the list is closed: what is passing now and the next two.
  const shown = isOpen ? list : cur ? list.filter(h => h.ms >= T - 180000).slice(0, 3) : []
  const lit = list.filter(h => h.light !== 'dark').length
  return html`<div class="window">
    <button class="row-more" aria-expanded=${isOpen} onClick=${() => setOpen(!isOpen)}><${Icon} name=${isOpen ? 'up' : 'eye'} size=${15} />${isOpen ? 'Fewer' : `${list.length} thing${list.length === 1 ? '' : 's'} to look for`}${!isOpen && lit < list.length ? html` <span class="mute">· ${lit} in daylight</span>` : ''}</button>
    ${shown.length > 0 && html`<ol class="sights tl">${shown.map(h => html`<${SightItem} key=${h.name} h=${h} T=${T} ship=${ship} next=${next === h} />`)}</ol>`}
  </div>`
}
function LightBar({ light }) {
  return html`<div class="lightbar" role="img" aria-label="Daylight during the journey">${light.segs.map((s, i) => html`<i key=${i} class=${s.light} style=${`flex:${Math.max(1, s.e - s.s)}`}></i>`)}</div>`
}
function lightSentence(j, l) {
  if (l.kind === 'dark') return 'This whole journey is in the dark.'
  if (l.kind === 'day') return 'Daylight all the way.'
  const days = l.segs.filter(s => s.light === 'day')
  if (!days.length) return 'Twilight only: shapes and snow, not much colour.'
  return days.map(s => `Daylight ${timeOf(s.s)}–${timeOf(s.e)}${s.s > j.s + 300000 ? ` (from around ${nearStop(j, s.s)})` : ''}${s.e < j.e - 300000 ? ` (until around ${nearStop(j, s.e)})` : ''}`).join('; ') + `. ${Math.round(l.dayPct * 100)}% of the journey.`
}
/** In a journey's details: how much of it is in daylight and what passes the window. */
export function Scenery({ app, e }) {
  const { model, T } = app
  const [all, setAll] = useState(false)
  const l = journeyLight(model, e)
  const list = highlights(model, e)
  if (!l && !list.length) return null
  const seen = list.filter(h => h.light !== 'dark' && (h.side === 'left' || h.side === 'right'))
  const left = seen.filter(h => h.side === 'left').length, right = seen.length - left
  const shown = all ? list : list.filter(h => h.light !== 'dark' || h.sea)
  return html`<section class="detail-sec scenery">
    <h3>From the window</h3>
    ${l && html`<${LightBar} light=${l} /><p>${lightSentence(e, l)}</p>`}
    ${Math.abs(left - right) >= 2 && html`<p class="mute">More of the views in daylight are on the <b>${left > right ? 'left' : 'right'}</b> side in the direction of travel (${Math.max(left, right)} of ${seen.length}).</p>`}
    ${shown.length > 0 && html`<ol class="sights">${shown.map(h => html`<${SightItem} key=${h.name} h=${h} T=${T} ship=${e.mode === 'ship' || e.mode === 'boat'} />`)}</ol>`}
    ${list.length > shown.length && html`<button class="disclose" onClick=${() => setAll(true)}><${Icon} name="down" size=${16} />${list.length - shown.length} more that we pass in the dark</button>`}
    ${list.length > 0 && html`<p class="field-hint">Times come from the timetable and the traced line, so they move with a delay. Positions are approximate.</p>`}
  </section>`
}
/** On the Today card while travelling: the next thing to look for. */
export function ComingUp({ app, e }) {
  const { model, T } = app
  const h = nextHighlight(model, e, T, 50)
  const l = journeyLight(model, e)
  const p = journeyAt(model, e, T).pos
  const nowLight = p ? lightOf(sunAlt(T, p.lat, p.lon)) : null
  const nextDay = l && nowLight === 'dark' ? l.segs.find(s => s.light !== 'dark' && s.s > T) : null
  if (!h && !nextDay) return null
  return html`<div class="comingup">
    ${h && html`<p class="now-line"><${Icon} name="eye" size=${16} /> ${h.ms <= T ? 'Passing now' : html`In <b>${fmtCountdown(h.ms - T)}</b>`}: <b>${h.name}</b>${sideWord(h, e.mode === 'ship' || e.mode === 'boat') ? ` ${sideWord(h, e.mode === 'ship' || e.mode === 'boat')}` : ''}${h.light === 'dark' ? html` <span class="mute">(in the dark)</span>` : ''} <span class="mute">· ${h.between ? `${h.between} · ` : ''}${h.text}</span></p>`}
    ${nextDay && html`<p class="now-line mute"><${Icon} name="sun" size=${15} /> First light outside in ${fmtCountdown(nextDay.s - T)}, around ${nearStop(e, nextDay.s)}.</p>`}
  </div>`
}

// ── live running information ────────────────────────────────────────────────
const signed = n => (n > 0 ? `+${n}` : String(n))
export function Live({ app, e }) {
  const [res, setRes] = useState({ state: 'idle' })
  const realNow = Date.now()
  const inWindow = e.s !== null && realNow > e.s - 4 * 3600000 && realNow < e.e + 90 * 60000
  const can = inWindow && (e.mode === 'train' || e.mode === 'bus' || e.mode === 'boat' || e.mode === 'ship')
  const run = () => {
    setRes(r => ({ ...r, state: 'busy' }))
    lookup(e).then(v => setRes({ state: v ? 'ok' : 'none', v }), () => setRes(r => ({ state: 'fail', v: r.v })))
  }
  useEffect(() => {
    if (!can || navigator.onLine === false) return
    run()
    const t = setInterval(() => { if (!document.hidden) run() }, 75000)
    return () => clearInterval(t)
  }, [e.id, can])
  if (!can) return null
  const v = res.v
  const delay = v ? Math.max(0, v.arrDelay) : 0
  const departed = v && realNow >= v.depExpected
  return html`<section class="detail-sec liveinfo">
    <h3><${Icon} name="live" size=${14} /> Live from Entur</h3>
    ${res.state === 'busy' && !v && html`<p class="mute">Checking…</p>`}
    ${res.state === 'none' && html`<p class="mute">Entur has no live information for this departure right now.</p>`}
    ${res.state === 'fail' && !v && html`<p class="mute">Could not reach Entur. <button class="textbtn" onClick=${run}>Try again</button></p>`}
    ${v && html`
      ${v.cancelled && html`<p class="note warn"><${Icon} name="alert" size=${16} /><b>Entur reports this departure as cancelled.</b> Check with the operator.</p>`}
      <dl class="facts">
        ${!departed && html`<div><dt>Departure</dt><dd><b>${timeOf(v.depExpected)}</b>${v.depDelay ? html` <span class="late">${signed(v.depDelay)} min</span>` : ' on time'}${v.platform ? ` · ${e.mode === 'train' ? 'track' : 'platform'} ${v.platform}` : ''}</dd></div>`}
        ${departed && v.next && html`<div><dt>Next stop</dt><dd>${v.next.name} <b>${timeOf(v.next.expected)}</b>${v.next.delay ? html` <span class="late">${signed(v.next.delay)} min</span>` : ''}</dd></div>`}
        <div><dt>Arrival</dt><dd><b>${timeOf(v.arrExpected)}</b>${v.arrDelay ? html` <span class="late">${signed(v.arrDelay)} min</span>` : ' on time'}</dd></div>
      </dl>
      ${v.notes.map((n, i) => html`<p key=${i} class="note"><${Icon} name="info" size=${16} />${n}</p>`)}
      ${!v.realtime && html`<p class="mute">No live signal from the vehicle yet: these are timetable times.</p>`}
      ${v.realtime && delay !== (e.delay || 0) && html`<button class="btn small" onClick=${() => S.change(delay ? `Delay set to ${delay} min: “${e.title}”` : `Back on time: “${e.title}”`, () => S.patch(e.id, { delay: delay || undefined }))}>${delay ? `Use ${signed(delay)} min in our plan` : 'Clear our delay: it is on time'}</button>`}
      <p class="field-hint">Checked ${timeOf(v.checked)}. Using the delay moves the marker and warns about a tight connection, on both phones.</p>`}
  </section>`
}

// ── bookings wallet and search ──────────────────────────────────────────────
const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); S.showToast(`${what} copied`) } catch { S.showToast(text) } }
const entryWhen = e => (e.type === 'stay' ? e.from : e.date) || ''
const entryFacts = e => {
  const D = e.details || {}
  return [D.booking && ['Booking', D.booking], D.seat && ['Seats', D.seat], D.cabin && [e.mode === 'ship' ? 'Cabin' : 'Seating', D.cabin], D.platform && ['Platform', D.platform], D.checkin && ['Check-in', D.checkin], D.checkout && ['Check-out', D.checkout], D.boarding && ['Latest boarding', D.boarding], e.resTime && ['Reservation', e.resTime]].filter(Boolean)
}
const haystack = e => [e.title, e.line, e.code, e.operator, e.vehicle, e.notes, e.hours, e.area, e.from?.name, e.to?.name, e.place?.name, e.place?.address, e.arrive, e.board?.text, ...Object.values(e.details || {}), ...(e.stops || []).map(s => s.name)].filter(v => typeof v === 'string').join(' \n ').toLowerCase()
export function WalletBody({ app }) {
  const { model } = app
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const booked = e => e.active !== false && (entryFacts(e).length > 0 || safeUrl(e.ticket) || e.type === 'stay' || (e.plan === 'booked' && e.type !== 'task'))
  const list = model.entries.filter(e => (needle ? needle.split(/\s+/).every(w => haystack(e).includes(w)) : booked(e)))
    .sort((a, b) => (entryWhen(a) || '9999').localeCompare(entryWhen(b) || '9999') || (a.s || 0) - (b.s || 0))
  let last = null
  return html`<div class="stack wallet">
    <div class="searchbox"><${Icon} name="search" size=${18} /><input value=${q} onInput=${e => setQ(e.target.value)} placeholder="Search the whole plan: a name, a seat, a reference" aria-label="Search the plan" enterkeyhint="search" autocomplete="off" /></div>
    ${!needle && html`<p class="mute">Everything booked, in order. Tap a reference to copy it.</p>`}
    ${list.length === 0 && html`<p class="empty">${needle ? `Nothing in the plan matches “${q.trim()}”.` : 'No bookings are saved yet.'}</p>`}
    <ul class="wlist">${list.slice(0, 120).map(e => {
      const d = entryWhen(e), head = d !== last; last = d
      const facts = entryFacts(e), ticket = safeUrl(e.ticket)
      return html`<li key=${e.id}>
        ${head && html`<h3 class="sec">${d ? `${weekday(d, true)} ${fmtDate(d)}` : 'No date'}</h3>`}
        <div class="wcard">
          <button class="wmain" onClick=${() => app.openEntry(e.id)}>
            <span class=${`w-ic ${e.type === 'transport' ? `mode-${e.mode}` : ''}`}><${Icon} name=${entryIcon(e)} size=${18} /></span>
            <span class="w-text"><b>${e.title}</b><small>${e.type === 'transport' && e.s !== null ? `${timeOf(e.s)}–${timeOf(e.e)} · ${modeWord(e.mode)}` : e.type === 'stay' ? `${fmtDate(e.from).slice(0, 5)} → ${fmtDate(e.to).slice(0, 5)}` : e.s !== null ? `${timeOf(e.s)}–${timeOf(e.e)} · ${catLabel(e)}` : catLabel(e)}${typeof e.price === 'number' ? ` · ${e.price.toLocaleString('en-GB')} NOK` : ''}</small></span>
            <${Icon} name="right" size=${16} /></button>
          ${facts.length > 0 && html`<dl class="wfacts">${facts.map(([k, v]) => html`<div key=${k}><dt>${k}</dt><dd><button class="copyval" onClick=${() => copy(String(v), k)} aria-label=${`Copy ${k}: ${v}`}>${v}<${Icon} name="copy" size=${14} /></button></dd></div>`)}</dl>`}
          ${ticket && html`<a class="btn small" href=${ticket} target="_blank" rel="noopener"><${Icon} name="ticket" size=${16} />Open ticket</a>`}
        </div></li>`
    })}</ul>
  </div>`
}

// ── shared costs ────────────────────────────────────────────────────────────
const nok = v => { const r = Math.round(v * 100) / 100; return `${r.toLocaleString('en-GB', Number.isInteger(r) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })} NOK` }
export function costSummary(expenses) {
  const paid = { a: 0, b: 0 }
  let aOwesB = 0
  for (const x of expenses) {
    const amt = +x.amount || 0, by = x.by === 'b' ? 'b' : 'a', other = by === 'a' ? 'b' : 'a'
    paid[by] += amt
    const share = x.split === 'both' || !x.split ? amt / 2 : x.split === other ? amt : 0
    aOwesB += by === 'b' ? share : -share
  }
  return { paid, total: paid.a + paid.b, aOwesB }
}
export function CostsBody({ app, preset }) {
  const me = S.store.slot || 'a', other = S.partnerSlot()
  const names = { [me]: 'Me', [other]: S.memberName(other, 'Partner') }
  const { model } = app
  const days = app.tripDates || []
  const list = S.all('expense').sort((x, y) => String(x.data.date || '').localeCompare(String(y.data.date || '')) || (x.data.at || 0) - (y.data.at || 0))
  const sum = costSummary(list.map(d => d.data))
  const [title, setTitle] = useState(''); const [amount, setAmount] = useState(''); const [by, setBy] = useState(me); const [split, setSplit] = useState('both')
  const [date, setDate] = useState(() => preset?.date || (days.includes(app.date) ? app.date : days[days.length - 1] || app.date))
  const [ref, setRef] = useState(preset?.ref || '')
  const [picked, setPicked] = useState(!!preset?.ref) // the place was chosen by hand, so it is not guessed again
  const [view, setView] = useState('day')
  const amt = parseFloat(String(amount).replace(',', '.'))
  const dm = d => fmtDate(d || '').slice(0, 5)
  const label = e => `${e.s !== null && e.s !== undefined ? `${timeOf(e.s)} ` : ''}${e.title}${e.type === 'stay' ? ' (stay)' : ''}`
  const dated = model.entries.filter(e => e.status !== 'cancelled' && e.type !== 'task' && (e.date || e.from)).sort((x, y) => String(x.date || x.from).localeCompare(String(y.date || y.from)) || (x.s ?? 0) - (y.s ?? 0))
  const guess = !picked && title.trim().length >= 3 ? matchExpense({ title, date, at: date === dateOf(app.now) ? app.now : 0 }, model.entries) : null
  const where = picked ? ref : guess ? guess.id : ''
  const add = ev => {
    ev.preventDefault()
    if (!title.trim() || !(amt > 0)) return
    S.change(`Added expense “${title.trim()}”`, () => S.put(S.newId('x'), 'expense', { title: title.trim().slice(0, 80), amount: Math.round(amt * 100) / 100, by, split, date, at: Date.now(), ...(where ? { ref: where } : {}) }), { quiet: true })
    setTitle(''); setAmount(''); if (!preset?.ref) { setRef(''); setPicked(false) }
  }
  const placeOf = x => (x.ref ? model.byId.get(x.ref) || null : null)
  const loose = list.filter(d => !placeOf(d.data))
  const hints = new Map(loose.map(d => [d.id, matchExpense(d.data, model.entries)]).filter(x => x[1]))
  const matchAll = () => S.change(`Matched ${hints.size} expense${hints.size === 1 ? '' : 's'} with places`, () => { for (const [id, e] of hints) S.patch(id, { ref: e.id }) })
  const setPlace = (d, v) => S.change(v ? `Matched “${d.data.title}” with a place` : `Took “${d.data.title}” off its place`, () => S.patch(d.id, { ref: v || undefined }), { quiet: true })
  // one <select> does for every list: the day's own places first, then the rest of the trip
  const options = (day, value) => html`<option value="">No place</option>
    <optgroup label=${`On ${dm(day)}`}>${expensePlaces(model.entries, day).map(e => html`<option key=${e.id} value=${e.id} selected=${e.id === value}>${label(e)}</option>`)}</optgroup>
    <optgroup label="Another day">${dated.filter(e => !(e.type === 'stay' ? e.from <= day && day <= e.to : e.date === day)).map(e => html`<option key=${e.id} value=${e.id} selected=${e.id === value}>${dm(e.date || e.from)} · ${e.title}</option>`)}</optgroup>`
  const owes = Math.abs(sum.aOwesB) < 0.5 ? null : sum.aOwesB > 0 ? ['a', 'b'] : ['b', 'a']
  const who = s => (s === me ? 'I' : names[s]), whom = s => (s === me ? 'me' : names[s])
  const priced = model.entries.filter(e => e.status !== 'cancelled' && typeof e.price === 'number')
  const booked = priced.reduce((n, e) => n + e.price, 0)
  const byPlace = spentByEntry(list.map(d => d.data), model.byId)
  const placeRows = dated.filter(e => byPlace[e.id] || typeof e.price === 'number')
  const looseSum = loose.reduce((n, d) => n + (+d.data.amount || 0), 0)
  const row = d => { const x = d.data, e = placeOf(x), hint = hints.get(d.id); return html`<li key=${d.id}>
      <span class="c-main"><b>${x.title}</b><small>${x.by === me ? 'I' : names[other]} paid · ${x.split === 'both' || !x.split ? 'shared' : x.split === me ? 'for me' : `for ${names[other]}`}${S.isPending(d.id) ? ' · not sent yet' : ''}</small>
        <span class="c-where">
          <label class=${`c-sel ${e ? 'set' : ''}`}><${Icon} name="pin" size=${13} /><select aria-label=${`Place for ${x.title}`} value=${e ? e.id : ''} onChange=${ev => setPlace(d, ev.target.value)}>${options(x.date || date, e ? e.id : '')}</select></label>
          ${!e && hint && html`<button class="c-hint" onClick=${() => setPlace(d, hint.id)}>${hint.title}?</button>`}
        </span></span>
      <span class="c-amt">${nok(+x.amount || 0)}</span>
      <${ConfirmButton} label="" confirm="Delete?" icon="trash" cls="iconbtn quiet delbtn" onConfirm=${() => S.change(`Removed expense “${x.title}”`, () => S.remove(d.id))} /></li>` }
  const dayList = [...new Set(list.map(d => d.data.date || ''))]
  return html`<div class="stack costs">
    <div class="balance">
      <p class="balance-big">${list.length ? html`<b>${nok(sum.total)}</b> spent on the way` : html`<b>Nothing written down yet</b>`}</p>
      ${list.length > 0 && html`<p class="mute">${owes ? html`${who(owes[0])} ${owes[0] === me ? 'owe' : 'owes'} ${whom(owes[1])} <b>${nok(Math.abs(sum.aOwesB))}</b>. ` : 'All square between us. '}I paid ${nok(sum.paid[me])}, ${names[other]} paid ${nok(sum.paid[other])}.</p>`}
      ${booked > 0 && html`<p class="mute">Booked in advance: ${nok(booked)} on ${priced.length} items${list.length ? html` · together <b>${nok(booked + sum.total)}</b>` : ''}.</p>`}
    </div>
    <form class="costform" onSubmit=${add}>
      <div class="grid2"><${Field} label="What"><input value=${title} onInput=${e => setTitle(e.target.value)} placeholder="Lunch, taxi, tickets…" maxlength="80" enterkeyhint="next" /><//>
        <${Field} label="Amount (NOK)"><input value=${amount} onInput=${e => setAmount(e.target.value)} inputmode="decimal" placeholder="0" /><//></div>
      <div class="grid2">
        <${Field} label="Day"><select value=${date} onChange=${e => { setDate(e.target.value); if (!preset?.ref) { setRef(''); setPicked(false) } }}>${[...new Set([...days, date])].sort().map(d => html`<option key=${d} value=${d} selected=${d === date}>${weekday(d, true)} ${dm(d)}</option>`)}</select><//>
        <${Field} label="Where" hint=${guess ? 'Guessed from the name. Change it if it is wrong.' : ''}><select value=${where} onChange=${e => { setRef(e.target.value); setPicked(true) }}>${options(date, where)}</select><//>
      </div>
      <${Field} label="Paid by"><${Chips} options=${[{ id: me, label: 'Me' }, { id: other, label: names[other] }]} value=${by} onChange=${setBy} /><//>
      <${Field} label="For"><${Chips} options=${[{ id: 'both', label: 'Both of us' }, { id: me, label: 'Only me' }, { id: other, label: `Only ${names[other]}` }]} value=${split} onChange=${setSplit} /><//>
      <button class="btn primary wide" disabled=${!title.trim() || !(amt > 0)}><${Icon} name="plus" size=${17} />Add expense</button>
    </form>
    ${list.length > 0 && html`
      ${loose.length > 0 && html`<p class="note"><${Icon} name="pin" size=${16} /><span><b>${loose.length} without a place.</b> ${hints.size ? `${hints.size} of them look${hints.size === 1 ? 's' : ''} like a place in the plan.` : 'Choose the place on each line.'}
        ${hints.size > 0 && html` <button class="linkbtn" onClick=${matchAll}>Match ${hints.size === 1 ? 'it' : `these ${hints.size}`}</button>`}</span></p>`}
      <${Chips} options=${[{ id: 'day', label: 'By day' }, { id: 'place', label: 'By place' }]} value=${view} onChange=${setView} />
      ${view === 'day' && dayList.map(d => { const rows = list.filter(x => (x.data.date || '') === d); return html`<section key=${d} class="cday">
        <h3 class="sec">${d ? `${weekday(d, true)} ${fmtDate(d)}` : 'No day'} <span class="count">${nok(rows.reduce((n, x) => n + (+x.data.amount || 0), 0))}</span></h3>
        <ul class="costlist">${rows.map(row)}</ul></section>` })}
      ${view === 'place' && html`<ul class="costlist byplace">
        ${placeRows.map(e => { const o = byPlace[e.id]; return html`<li key=${e.id}>
          <button class="c-main c-open" onClick=${() => app.openEntry(e.id)}><b>${e.title}</b><small>${dm(e.date || e.from)}${o ? ` · ${o.n} expense${o.n === 1 ? '' : 's'}` : ''}${typeof e.price === 'number' ? ` · booked ${nok(e.price)}` : ''}</small></button>
          <span class="c-amt">${nok((o ? o.sum : 0) + (typeof e.price === 'number' ? e.price : 0))}</span></li>` })}
        ${loose.length > 0 && html`<li><span class="c-main"><b>No place</b><small>${loose.length} expense${loose.length === 1 ? '' : 's'}</small></span><span class="c-amt">${nok(looseSum)}</span></li>`}
      </ul>`}`}
    <p class="field-hint">Both phones see the same list. Shared expenses are split in half. Whether expenses show at all is a choice on each phone, under More.</p>
  </div>`
}

// ── calendar export and a message for people at home ────────────────────────
const icsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1')
const icsT = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const fold = line => { const out = []; let s = line; while (s.length > 70) { out.push(s.slice(0, 70)); s = ' ' + s.slice(70) } out.push(s); return out.join('\r\n') }
export function buildIcs(model) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Winter Route//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsEsc(model.trip.name || 'Trip')}`]
  const ev = (id, s, e, title, where, notes, alarmMin) => {
    L.push('BEGIN:VEVENT', `UID:${id}@winter-route`, `DTSTAMP:${icsT(Date.now())}`, `DTSTART:${icsT(s)}`, `DTEND:${icsT(e)}`, `SUMMARY:${icsEsc(title)}`)
    if (where) L.push(`LOCATION:${icsEsc(where)}`)
    if (notes) L.push(`DESCRIPTION:${icsEsc(notes)}`)
    if (alarmMin) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(title)}`, `TRIGGER:-PT${alarmMin}M`, 'END:VALARM')
    L.push('END:VEVENT')
  }
  for (const j of model.journeys) {
    const D = j.details || {}
    ev(j.id, j.s, j.e, `${j.line || modeWord(j.mode)} ${j.from?.name || ''} → ${j.to?.name || ''}`, j.board?.place?.name || j.from?.name, [D.platform, D.seat && `Seats: ${D.seat}`, D.cabin && `Cabin: ${D.cabin}`, D.booking && `Booking: ${D.booking}`, j.board?.text].filter(Boolean).join('\n'), 30 + (j.board?.walkMin || 0))
  }
  for (const v of model.timed) if (!v.onboardOf || v.plan === 'booked') ev(v.id, v.s, v.e, v.title, [v.place?.name, v.place?.address].filter(Boolean).join(', '), [v.resTime && `Reservation: ${v.resTime}`, v.details?.booking && `Booking: ${v.details.booking}`].filter(Boolean).join('\n'), v.plan === 'booked' ? 30 : 0)
  L.push('END:VCALENDAR')
  return L.map(fold).join('\r\n')
}
async function exportCalendar(model) {
  const text = buildIcs(model)
  const file = new File([text], 'winter-route.ics', { type: 'text/calendar' })
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Winter Route' }); return }
  } catch (e) { if (e && e.name === 'AbortError') return }
  const url = URL.createObjectURL(file)
  const a = Object.assign(document.createElement('a'), { href: url, download: 'winter-route.ics' })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  S.showToast('Calendar file saved. Open it to add the events.')
}
export function statusText(app) {
  const { st, T } = app
  const n = st.now || {}, e = n.entry
  const at = timeOf(T)
  if (n.kind === 'journey') return `${at}: on the ${modeWord(e.mode).toLowerCase()} from ${e.from?.name} to ${e.to?.name}, ${Math.floor(n.pct * 100)}% of the way.${n.nextStop ? ` Next stop ${n.nextStop.name} at ${timeOf(n.nextStop.arrMs)}.` : ''} Due in ${e.to?.name} at ${timeOf(n.estArrMs)}.`
  if (n.kind === 'transfer' || n.kind === 'departure') return `${at}: at ${n.board.place.name}, waiting for the ${timeOf(e.s)} ${modeWord(e.mode).toLowerCase()} to ${e.to?.name}.`
  if (n.kind === 'port') return `${at}: ashore in ${n.stop.name}. The ship sails at ${timeOf(n.depMs)}.`
  if (n.kind === 'visit') return `${at}: ${e.title}${e.place?.name && e.place.name !== e.title ? ` (${e.place.name})` : ''} until ${timeOf(e.e)}.`
  if (n.kind === 'arrived') return `${at}: arrived in ${n.place?.name}.`
  if (n.kind === 'pretrip') return `We leave in ${fmtCountdown(n.inMs)}: ${e.from?.name} ${fmtDate(e.date)} at ${timeOf(e.s)}.`
  if (n.kind === 'posttrip') return 'We are back home.'
  if (n.kind === 'free') return `${at}: free time${n.last?.place?.name ? ` in ${n.last.place.name}` : ''}.${n.nextItem ? ` Next: ${n.nextItem.title}, ${timeOf(n.nextItem.s)}.` : ''}`
  return ''
}
async function shareStatus(app) {
  const text = statusText(app)
  if (!text) return S.showToast('Nothing planned to share yet.')
  try { if (navigator.share) { await navigator.share({ text }); return } } catch (e) { if (e && e.name === 'AbortError') return }
  copy(text, 'Message')
}

/** The row of extras on the More page. */
export function ExtrasBlock({ app }) {
  const n = S.all('expense').length
  return html`<section class="block">
    <h3 class="sec">Handy</h3>
    <div class="tiles">
      <button class="tile" onClick=${() => app.open({ type: 'wallet' })}><${Icon} name="wallet" size=${22} /><b>${app.over ? 'Bookings' : 'Bookings and search'}</b><small>References, seats, cabins, tickets</small></button>
      ${app.money && html`<button class="tile" onClick=${() => app.open({ type: 'costs' })}><${Icon} name="coins" size=${22} /><b>Expenses</b><small>${(app.expenses || []).length ? `${app.expenses.length} · by day, kind, town and place` : 'What the trip cost, and where'}</small></button>`}
      ${!app.over && html`<button class="tile" onClick=${() => shareStatus(app)}><${Icon} name="share" size=${22} /><b>Send where we are</b><small>A short message from the timetable</small></button>
      <button class="tile" onClick=${() => exportCalendar(app.model)}><${Icon} name="calendar" size=${22} /><b>Add to calendar</b><small>Departures with a reminder</small></button>`}
    </div>
  </section>`
}
