// Today: the card that answers "where does the plan put us, what is next and
// how much time do we have", and the day's timeline below it.
import { html, useEffect, useState } from '../vendor/preact-htm.js'
import { Icon, Progress, entryIcon, modeWord, planLabel, safeUrl, appleMaps, googleMaps } from './ui.js'
import { timeOf, fmtDur, fmtCountdown, fmtDate, weekday, dateOf, toMs, addDays } from './time.js'
import { timelineItems, shoreInfo, hasCoords, stateAt, dayPlan, boardInfo } from './engine.js'
import { sunTimes, lightAt } from './sun.js'
import { bagCount } from './logic.js'
import { bagItems } from './views-bag.js'
import { Journal } from './views-extra.js'
import * as S from './store.js'

const mins = ms => Math.max(0, Math.round(ms / 60000))
const lineName = e => [modeWord(e.mode), e.line && e.line !== modeWord(e.mode) ? e.line : ''].filter(Boolean).join(' ')

// ── weather (optional; never blocks the plan) ───────────────────────────────
const WX = { clearsky: 'Clear', fair: 'Fair', partlycloudy: 'Partly cloudy', cloudy: 'Cloudy', fog: 'Fog', lightrain: 'Light rain', rain: 'Rain', heavyrain: 'Heavy rain', lightsnow: 'Light snow', snow: 'Snow', heavysnow: 'Heavy snow', sleet: 'Sleet', lightsleet: 'Light sleet', heavysleet: 'Heavy sleet', rainshowers: 'Rain showers', lightrainshowers: 'Light rain showers', heavyrainshowers: 'Heavy rain showers', snowshowers: 'Snow showers', lightsnowshowers: 'Light snow showers', heavysnowshowers: 'Heavy snow showers', sleetshowers: 'Sleet showers', lightsleetshowers: 'Light sleet showers' }
const wxCache = new Map()
function Weather({ lat, lon, at, name }) {
  // One forecast per ~10 km square: a moving train must not ask for a new one every kilometre.
  const key = lat === null || lat === undefined ? '' : `${lat.toFixed(1)},${lon.toFixed(1)}`
  const [data, setData] = useState(() => wxCache.get(key) || null)
  useEffect(() => {
    if (!key) return
    const hit = wxCache.get(key)
    if (hit && Date.now() - hit.fetched < 45 * 60000) { setData(hit); return }
    let live = true
    try {
      const saved = JSON.parse(localStorage.getItem('wr.wx.' + key) || 'null')
      if (saved) { wxCache.set(key, saved); setData(saved) } else setData(null)
    } catch { setData(null) }
    fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${key.split(',')[0]}&lon=${key.split(',')[1]}`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('weather'))))
      .then(j => {
        const out = { fetched: Date.now(), series: (j.properties?.timeseries || []).slice(0, 220).map(t => ({ t: Date.parse(t.time), temp: t.data?.instant?.details?.air_temperature, wind: t.data?.instant?.details?.wind_speed, sym: (t.data?.next_1_hours || t.data?.next_6_hours)?.summary?.symbol_code || '' })) }
        wxCache.set(key, out)
        try {
          const mine = Object.keys(localStorage).filter(k => k.startsWith('wr.wx.')).map(k => { try { return [k, JSON.parse(localStorage.getItem(k)).fetched || 0] } catch { return [k, 0] } }).sort((a, b) => b[1] - a[1])
          for (const [k] of mine.slice(11)) localStorage.removeItem(k)
          localStorage.setItem('wr.wx.' + key, JSON.stringify(out))
        } catch {}
        if (live) setData(out)
      }).catch(() => {})
    return () => { live = false }
  }, [key])
  if (!key || !data || !data.series.length) return null
  let best = null
  for (const s of data.series) if (!best || Math.abs(s.t - at) < Math.abs(best.t - at)) best = s
  if (!best || Math.abs(best.t - at) > 4 * 3600000 || typeof best.temp !== 'number') return null
  const label = WX[(best.sym || '').split('_')[0]] || ''
  // Wind chill (the standard formula, valid in the cold with some wind): what it feels like on a quay or a deck.
  const kmh = typeof best.wind === 'number' ? best.wind * 3.6 : 0
  const feels = best.temp <= 10 && kmh > 4.8 ? Math.round(13.12 + 0.6215 * best.temp - 11.37 * kmh ** 0.16 + 0.3965 * best.temp * kmh ** 0.16) : null
  const old = Date.now() - data.fetched > 6 * 3600000
  return html`<p class="weather"><${Icon} name="weather" size=${16} /><span><b>${Math.round(best.temp)}°</b>${feels !== null && feels < Math.round(best.temp) - 1 ? ` (feels ${feels}°)` : ''}${label ? ` ${label.toLowerCase()}` : ''}${typeof best.wind === 'number' ? `, wind ${Math.round(best.wind)} m/s` : ''}${best.wind >= 14 ? html` <b class="windy">strong wind</b>` : ''}${name ? ` · ${name}` : ''}</span><span class="mute">forecast for ${timeOf(best.t)}, ${old ? `fetched ${fmtDate(dateOf(data.fetched)).slice(0, 5)} ${timeOf(data.fetched)}` : `updated ${timeOf(data.fetched)}`}</span></p>`
}

// ── daylight (worked out on the phone; matters in a northern winter) ────────
const lightCache = new WeakMap()
/** Sun times for a day at the places the plan puts us: { rise, set, dawn, dusk, dayMin, polarNight }. */
export function dayLight(model, date) {
  let per = lightCache.get(model)
  if (!per) { per = new Map(); lightCache.set(model, per) }
  if (per.has(date)) return per.get(date)
  const posAt = ms => { const p = stateAt(model, ms).position; return p && isFinite(p.lat) ? p : null }
  const base = posAt(toMs(`${date}T12:00`)) || posAt(toMs(`${date}T09:00`)) || posAt(toMs(`${date}T15:00`))
  let out = null
  if (base) {
    const rough = sunTimes(date, base.lat, base.lon)
    // The sun rises where we are at sunrise, which on a travel day is not where we are at noon.
    const at = (k) => { if (rough[k] === null) return null; const p = posAt(rough[k]) || base; return sunTimes(date, p.lat, p.lon)[k] ?? rough[k] }
    const rise = at('rise'), set = at('set')
    out = { rise, set, dawn: at('dawn'), dusk: at('dusk'), polarNight: rise === null || set === null, dayMin: rise !== null && set !== null ? Math.max(0, Math.round((set - rise) / 60000)) : 0 }
  }
  per.set(date, out)
  return out
}
function LightLine({ pos, T }) {
  if (!pos || !isFinite(pos.lat)) return null
  const l = lightAt(T, pos.lat, pos.lon)
  if (!l) return null
  let text
  if (l.phase === 'day') text = html`<b>Daylight until ${timeOf(l.set)}</b> · ${fmtDur(Math.floor((l.set - T) / 60000))} left${l.dusk ? ` · dark by ${timeOf(l.dusk)}` : ''}`
  else if (l.phase === 'twilight') text = html`<b>Twilight</b> until ${timeOf(l.dusk)} · no sunrise here today`
  else if (l.phase === 'dawn') text = html`<b>Getting light</b> · sunrise ${timeOf(l.rise)}`
  else if (l.phase === 'dusk') text = html`<b>Dusk</b> · some light until ${timeOf(l.dusk)}`
  else if (l.dawn !== null && T < l.dawn) text = html`<b>Dark</b> · first light ${timeOf(l.dawn)}${l.rise ? ` · sunrise ${timeOf(l.rise)}` : ''}`
  else { const tm = sunTimes(addDays(dateOf(T), 1), pos.lat, pos.lon); text = html`<b>Dark</b>${tm && tm.dawn ? ` · first light tomorrow ${timeOf(tm.dawn)}` : ''}${tm && tm.rise ? ` · sunrise ${timeOf(tm.rise)}` : ''}` }
  return html`<p class="weather light"><${Icon} name=${l.phase === 'day' || l.phase === 'dawn' || l.phase === 'twilight' ? 'sun' : 'moon'} size=${16} /><span>${text}</span></p>`
}

/** In the evening, or when today is done: what tomorrow starts with. */
function TomorrowCard({ app }) {
  const { model, T, st } = app
  if (!app.follow || !st.trip || st.trip.phase === 'after') return null
  const tomorrow = addDays(app.today, 1)
  if (!app.tripDates.includes(tomorrow)) return null
  const hour = +timeOf(T).slice(0, 2)
  const today = dayPlan(model, app.today)
  const left = today.rows.some(r => r.entry.active && (r.kind === 'journey' ? r.entry.eEst : r.e) > T && !(r.kind === 'journey' && !r.endsToday && !r.startsToday))
  if (hour < 17 && left) return null
  if (hour < 12 && !left && today.rows.length === 0 && st.trip.phase !== 'before') return null
  const plan = dayPlan(model, tomorrow)
  const first = plan.rows.find(r => r.entry.active && (r.kind !== 'journey' || r.startsToday))
  const stay = today.stays.find(s => s.night || s.checkIn)
  const bag = bagCount(bagItems(tomorrow))
  const day = S.get(`day:${tomorrow}`)?.data
  const light = dayLight(model, tomorrow)
  let lead = null
  if (first && first.kind === 'journey') {
    const b = boardInfo(model, first.entry, stay && hasCoords(stay.entry.place) ? stay.entry.place : null)
    lead = html`<p class="now-line">${b.walkMin > 1 ? html`Leave by <b>${timeOf(b.leaveByMs)}</b> · ${fmtDur(b.walkMin)} walk to ${b.place.name}` : html`Be at <b>${b.place.name}</b> by <b>${timeOf(b.beThereMs)}</b>`}</p>`
  }
  const todo = plan.tasks.filter(t => t.status !== 'done').length
  return html`<section class="tomorrow">
    <p class="kicker"><${Icon} name="plan" size=${15} />Tomorrow · ${weekday(tomorrow, true)} ${fmtDate(tomorrow).slice(0, 5)}</p>
    <button class="tm-main" onClick=${() => app.goDate(tomorrow)}>
      ${first ? html`<span class="tm-time">${timeOf(first.entry.s)}</span><span class="tm-text"><b>${first.entry.title}</b><small>${day?.title || 'first on the clock'}</small></span>` : html`<span class="tm-text"><b>${day?.title || 'Nothing on the clock yet'}</b><small>${plan.untimed.length ? `${plan.untimed.length} ideas without a time` : 'an open day'}</small></span>`}
      <${Icon} name="right" size=${16} /></button>
    ${lead}
    <div class="tm-facts">
      ${bag.total > 0 && html`<button class=${`fact ${bag.packed === bag.total ? 'ok' : ''}`} onClick=${() => { app.goDate(tomorrow); app.setTab('bag') }}><${Icon} name="bag" size=${15} />Bag ${bag.packed}/${bag.total}</button>`}
      ${todo > 0 && html`<span class="fact"><${Icon} name="task" size=${15} />${todo} to do</span>`}
      ${light && light.rise && html`<span class="fact"><${Icon} name="sun" size=${15} />${timeOf(light.rise)}–${timeOf(light.set)}</span>`}
      ${plan.issues.size > 0 && html`<span class="fact warn"><${Icon} name="alert" size=${15} />${plan.issues.size} tight</span>`}
    </div>
  </section>`
}

// ── the "now" card ──────────────────────────────────────────────────────────
function Big({ time, sub, tone = '' }) {
  return html`<div class=${`big ${tone}`}><span class="big-time">${time}</span>${sub && html`<span class="big-sub">${sub}</span>`}</div>`
}
function NextRow({ app, next, T }) {
  if (!next) return null
  const e = next.entry
  const label = next.kind === 'allaboard' ? `All aboard ${e.vehicle || ''}` : next.kind === 'reservation' ? e.title : `${lineName(e)} to ${e.to?.name || ''}`
  const sameDay = dateOf(next.atMs) === dateOf(T)
  return html`<button class="nextrow" onClick=${() => app.openEntry(e.id)}>
    <span class="nextrow-k">Next</span>
    <span class="nextrow-t">${timeOf(next.atMs)}${sameDay ? '' : html` <small>${fmtDate(dateOf(next.atMs)).slice(0, 5)}</small>`}</span>
    <span class="nextrow-l"><${Icon} name=${next.kind === 'allaboard' ? 'anchor' : entryIcon(e)} size=${16} />${label}</span>
    <span class="nextrow-c">in ${fmtCountdown(next.atMs - T)}</span>
    <${Icon} name="right" size=${16} />
  </button>`
}

export function NowCard({ app }) {
  const { st, model, T } = app
  const n = st.now || { kind: 'empty' }
  let body = null, subject = null, dirPlace = null, showNext = true
  const platform = e => e?.details?.platform || (e?.stops?.[0]?.plat ? `Track ${e.stops[0].plat}` : '')

  if (n.kind === 'journey') {
    const e = n.entry; subject = e
    const ns = n.nextStop
    const stopNote = s => (s.timing ? 'timing point, we stay on board' : s.shore ? 'port call with time ashore' : s.port ? 'port call' : '')
    body = html`
      <p class="kicker"><${Icon} name=${entryIcon(e)} size=${15} />On the way · ${lineName(e)}</p>
      <h2 class="now-title">${e.from?.name} → ${e.to?.name}</h2>
      <div class="now-meter">
        <span class="pct">${Math.floor(n.pct * 100 + 1e-6)}%</span>
        <div class="now-meter-main">
          <${Progress} pct=${n.pct} label="Journey time elapsed" />
          <p><b>${fmtDur(mins(n.remainingMs))} left</b> · ${fmtDur(mins(n.elapsedMs))} of ${fmtDur(mins(n.totalMs))} · arrives ${timeOf(n.estArrMs)}</p>
        </div>
      </div>
      ${n.delayMin > 0 && html`<p class="note warn"><${Icon} name="alert" size=${16} />Running ${fmtDur(n.delayMin)} late (entered by us). Booked arrival was ${timeOf(e.e)}.</p>`}
      ${app.follow && html`<div class="delayrow" role="group" aria-label="Running late?"><span>Late?</span>
        ${[5, 10, 15].map(m => html`<button key=${m} class="chip small" onClick=${() => S.change(`+${m} min on ${e.title}`, () => S.patch(e.id, { delay: (e.delay || 0) + m }))}>+${m}</button>`)}
        ${n.delayMin > 0 && html`<button class="chip small" onClick=${() => S.change(`On time: ${e.title}`, () => S.patch(e.id, { delay: undefined }))}>On time</button>`}</div>`}
      ${n.atStop
        ? html`<p class="now-line">At <b>${n.atStop.name}</b>${n.atStop.depMs ? ` · leaves ${timeOf(n.atStop.depMs)}` : ''}${ns ? ` · next ${ns.name} ${timeOf(ns.arrMs)}` : ''}</p>`
        : ns && html`<p class="now-line">Next stop <b>${ns.name}</b> ${timeOf(ns.arrMs)} · in ${fmtCountdown(n.nextStopInMs)}${stopNote(ns) ? html` <span class="mute">(${stopNote(ns)})</span>` : ''}</p>`}
      ${st.onboard.length > 0 && html`<p class="now-line">On board now: ${st.onboard.map(v => `${v.title} (${timeOf(v.s)}–${timeOf(v.e)})`).join(', ')}</p>`}
      ${n.connection && html`<p class=${`now-line ${n.connection.atRisk ? 'bad' : ''}`}>${n.connection.atRisk ? html`<${Icon} name="alert" size=${16} /> Connection at risk: ` : 'Then '}
        <b>${lineName(n.connection.entry)} ${timeOf(n.connection.entry.s)}</b> from ${n.connection.board.place.name} · ${fmtDur(Math.max(0, n.connection.afterDelayMin))} to change${n.connection.afterDelayMin !== n.connection.totalMin ? ` (booked ${fmtDur(n.connection.totalMin)})` : ''}</p>`}`
    showNext = !n.connection
  } else if (n.kind === 'transfer' || n.kind === 'departure') {
    const e = n.entry; subject = e
    const b = n.board; dirPlace = hasCoords(b.place) ? b.place : null
    const leftMs = e.s - T
    body = html`
      <p class="kicker"><${Icon} name=${entryIcon(e)} size=${15} />${n.kind === 'transfer' ? `Transfer · ${n.from.to?.name || ''}` : 'Next departure'}</p>
      <div class="now-split">
        <${Big} time=${timeOf(e.s)} sub=${`in ${fmtCountdown(leftMs)}`} tone=${leftMs < (b.walkMin + b.bufferMin) * 60000 ? 'hot' : ''} />
        <div>
          <h2 class="now-title">${lineName(e)} to ${e.to?.name}</h2>
          <p class="now-line">From <b>${b.place.name}</b>${platform(e) && !/stop/i.test(b.place.name) ? html` · <span class="mute">${platform(e)}</span>` : ''}</p>
        </div>
      </div>
      ${n.kind === 'transfer' && html`
        <${Progress} pct=${1 - leftMs / (n.totalMin * 60000)} tone="ink" label="Transfer time used" />
        <p class="now-line"><b>${fmtDur(mins(leftMs))} left</b> of the ${fmtDur(n.totalMin)} transfer · about <b>${fmtDur(n.usableMin)}</b> free after ${fmtDur(b.walkMin)} walk and ${fmtDur(b.bufferMin)} boarding</p>
        ${n.lateMin > 0 && html`<p class="note warn"><${Icon} name="alert" size=${16} />The arriving service was ${fmtDur(n.lateMin)} late. This departure stays fixed.</p>`}
        ${n.nextVisit && html`<p class="now-line">Planned before it: ${n.nextVisit.title} ${timeOf(n.nextVisit.s)}–${timeOf(n.nextVisit.e)}</p>`}`}
      ${n.kind === 'departure' && html`<p class="now-line">Be there by <b>${timeOf(b.beThereMs)}</b>${b.walkMin > 1 ? ` · leave by ${timeOf(b.leaveByMs)} (${fmtDur(b.walkMin)} walk)` : ''}${e.board?.target ? ` · safer target ${e.board.target}` : ''}</p>`}
      ${b.text && html`<p class="now-text">${b.text}</p>`}`
    showNext = false
  } else if (n.kind === 'port') {
    const e = n.entry; subject = e
    dirPlace = n.here && n.quay ? { lat: n.quay[1], lon: n.quay[0], name: `${n.stop.name} quay` } : (n.shoreNext && hasCoords(n.shoreNext.place) ? n.shoreNext.place : null)
    body = html`
      <p class="kicker"><${Icon} name="anchor" size=${15} />In port · ${n.stop.name} · ${e.vehicle || e.title}</p>
      <div class="now-split">
        <${Big} time=${timeOf(n.allAboardMs)} sub=${`all aboard · in ${fmtCountdown(n.allAboardMs - T)}`} tone=${n.leaveByMs < T ? 'hot' : ''} />
        <div>
          <h2 class="now-title">${n.shoreNow ? n.shoreNow.title : 'Time ashore'}</h2>
          <p class="now-line">${n.shoreNow ? `${fmtDur(mins(n.shoreNow.e - T))} left · until ${timeOf(n.shoreNow.e)}` : `${fmtDur(n.windowMin)} port window, ${timeOf(n.arrMs)}–${timeOf(n.depMs)}`}</p>
        </div>
      </div>
      <p class="now-line">Head back by <b>${timeOf(n.leaveByMs)}</b>${n.returnWalkMin ? ` · ${fmtDur(n.returnWalkMin)} walk to the quay` : ''} + ${fmtDur(n.bufferMin)} spare</p>
      <p class="now-text">The ship sails at ${timeOf(n.depMs)}. That is not the boarding deadline. ${n.confirmed ? 'All-aboard time confirmed by us.' : 'The all-aboard time is our own estimate until the crew announces it.'} Crew instructions take priority.</p>
      ${n.stop.shore?.note && html`<p class="now-line">${n.stop.shore.note}</p>`}
      ${n.shoreNext && html`<p class="now-line">Next ashore: <b>${n.shoreNext.title}</b> ${timeOf(n.shoreNext.s)}–${timeOf(n.shoreNext.e)}</p>`}
      ${!n.shoreNow && !n.shoreNext && html`<p class="now-line mute">Nothing scheduled ashore right now. Ideas for today are in the list below.</p>`}`
  } else if (n.kind === 'visit') {
    const e = n.entry; subject = e
    dirPlace = n.leave && hasCoords(n.leave.place) ? n.leave.place : null
    body = html`
      <p class="kicker"><${Icon} name=${entryIcon(e)} size=${15} />Now · planned ${fmtDur(n.plannedMin)}</p>
      <div class="now-split">
        <${Big} time=${timeOf(e.e)} sub=${`ends · ${fmtDur(mins(n.leftMs))} left`} />
        <div><h2 class="now-title">${e.title}</h2>${e.place?.name && e.place.name !== e.title && html`<p class="now-line">${e.place.name}</p>`}</div>
      </div>
      ${n.leave && html`<p class=${`now-line ${n.overruns ? 'bad' : ''}`}>${n.overruns ? html`<${Icon} name="alert" size=${16} /> ` : ''}Leave by <b>${timeOf(n.leave.leaveByMs)}</b> for ${n.leave.forEntry.title} at ${timeOf(n.leave.atMs)}${n.leave.walkMin ? ` · ${fmtDur(n.leave.walkMin)} walk` : ''}${n.leave.bufferMin ? ` + ${fmtDur(n.leave.bufferMin)} boarding` : ''}</p>`}`
  } else if (n.kind === 'free') {
    const nx = n.nextItem
    const today = nx && dateOf(nx.s) === st.date
    body = html`
      <p class="kicker"><${Icon} name="today" size=${15} />Unplanned time</p>
      <div class="now-split">
        ${today ? html`<${Big} time=${fmtDur(Math.floor(n.usableMin ?? n.freeMin))} sub="free" />` : html`<${Big} time="Free" sub="nothing timed left today" />`}
        <div>
          <h2 class="now-title">${today ? `Until ${nx.title}` : 'Open'}</h2>
          <p class="now-line">${today ? `${timeOf(nx.s)}${n.leave && nx.type === 'transport' && n.leave.walkMin ? ` · leave by ${timeOf(n.leave.leaveByMs)}` : ''}` : (nx ? `Next timed plan: ${nx.title}, ${fmtDate(dateOf(nx.s))} ${timeOf(nx.s)}` : '')}</p>
        </div>
      </div>
      ${n.last && html`<p class="now-line mute">Last planned location: ${n.last.place.name || n.last.entry.title}. This is the schedule, not a live position.</p>`}`
  } else if (n.kind === 'arrived') {
    const e = n.entry; subject = e
    body = html`
      <p class="kicker"><${Icon} name=${entryIcon(e)} size=${15} />Arrived · ${lineName(e)}</p>
      <div class="now-meter">
        <span class="pct">100%</span>
        <div class="now-meter-main"><${Progress} pct=${1} label="Journey time elapsed" />
          <p><b>${n.place?.name}</b> at ${timeOf(e.e)} · ${fmtDur(e.dur)} of scheduled travel complete</p></div>
      </div>
      ${e.arrive && html`<p class="now-text">${e.arrive}</p>`}
      ${n.nextItem && html`<button class="linkrow" onClick=${() => app.openEntry(n.nextItem.id)}><span>Next: <b>${n.nextItem.title}</b>${n.nextItem.s ? ` ${timeOf(n.nextItem.s)}` : ' · no time set'}</span><${Icon} name="right" size=${16} /></button>`}
      ${n.final && html`<p class="now-line mute">This was the last journey of the trip.</p>`}`
  } else if (n.kind === 'pretrip') {
    const e = n.entry; subject = e
    const prep = S.all('prep'); const done = prep.filter(p => p.data.done).length
    body = html`
      <p class="kicker"><${Icon} name="today" size=${15} />Before the trip</p>
      <div class="now-split">
        <${Big} time=${fmtCountdown(n.inMs)} sub="until departure" />
        <div><h2 class="now-title">${lineName(e)} ${e.from?.name} → ${e.to?.name}</h2>
          <p class="now-line">${weekday(e.date)} ${fmtDate(e.date)} at <b>${timeOf(e.s)}</b></p></div>
      </div>
      ${model.trip.summary && html`<p class="now-text">${model.trip.summary}</p>`}
      <button class="linkrow" onClick=${() => app.open({ type: 'prep' })}><span>Preparation checklist · <b>${done} of ${prep.length}</b> done</span><${Icon} name="right" size=${16} /></button>`
  } else if (n.kind === 'posttrip') {
    body = html`
      <p class="kicker"><${Icon} name="check" size=${15} />Trip complete</p>
      <h2 class="now-title">Back at ${n.place?.name}</h2>
      <p class="now-line">The last journey ended ${fmtDate(dateOf(n.entry.e))} at ${timeOf(n.entry.e)}. The whole plan stays here: pick any date above.</p>`
    showNext = false
  } else {
    body = html`<p class="kicker">No plan yet</p><h2 class="now-title">Nothing is scheduled</h2><p class="now-line">Add the first item with the + button.</p>`
  }

  const ticket = subject && safeUrl(subject.ticket)
  const bag = app.bagCount
  const trip = st.trip
  const pos = st.position
  return html`<section class="now" aria-live="polite">
    ${body}
    ${showNext && html`<${NextRow} app=${app} next=${st.next} T=${T} />`}
    <div class="now-actions">
      ${dirPlace && html`<button class="btn" onClick=${() => app.open({ type: 'directions', place: dirPlace })}><${Icon} name="directions" size=${18} />Directions</button>`}
      ${ticket && html`<a class="btn" href=${ticket} target="_blank" rel="noopener"><${Icon} name="ticket" size=${18} />Ticket</a>`}
      ${subject && html`<button class="btn ghost" onClick=${() => app.openEntry(subject.id)}><${Icon} name="info" size=${18} />Details</button>`}
      <button class="btn ghost bagbtn" onClick=${() => app.setTab('bag')}><${Icon} name="bag" size=${18} />${bag.total ? `${bag.packed} of ${bag.total} packed` : 'Day bag'}</button>
    </div>
    ${trip && trip.phase === 'during' && html`<div class="tripline" title="From the first departure to the final arrival">
      <span>Whole trip <b>${Math.round(trip.pct * 100)}%</b></span><${Progress} pct=${trip.pct} tone="thin" label="Whole trip elapsed" /><span>${fmtCountdown(trip.remainingMs)} until we are back</span></div>`}
    ${pos && html`<${Weather} lat=${pos.lat} lon=${pos.lon} at=${T} name=${''} />`}
    ${pos && html`<${LightLine} pos=${pos} T=${T} />`}
  </section>
  <${TomorrowCard} app=${app} />`
}

// ── timeline ────────────────────────────────────────────────────────────────
function Badge({ e }) {
  const b = planLabel(e)
  return b ? html`<span class=${`badge ${b.cls}`}>${b.text}</span>` : null
}
function Issues({ list }) {
  if (!list || !list.length) return null
  return html`<ul class="issues">${list.map((i, k) => html`<li key=${k} class=${i.level}><${Icon} name="alert" size=${15} />${i.msg}</li>`)}</ul>`
}

function JourneyRow({ app, row, issues }) {
  const e = row.entry, { T, model } = app
  const [open, setOpen] = useState(false)
  const cur = e.active && e.s <= T && T < e.eEst
  const past = e.eEst <= T
  const mid = e.stops.slice(1, -1)
  const calls = row.startsToday && row.endsToday ? mid : row.calls.map(c => c.stop)
  const multi = !(row.startsToday && row.endsToday)
  const shoreStops = calls.filter(s => s.shore)
  return html`<li class=${`row journey mode-${e.mode} ${cur ? 'cur' : ''} ${past ? 'past' : ''} ${e.active ? '' : 'off'}`} data-entry=${e.id}>
    <div class="row-time"><b>${row.startsToday ? timeOf(e.s) : '···'}</b><span>${row.endsToday ? timeOf(e.e) : '···'}</span></div>
    <div class="row-node"><${Icon} name=${entryIcon(e)} size=${17} /></div>
    <div class="row-main">
      <button class="row-hit" onClick=${() => app.openEntry(e.id)}>
        <span class="row-title">${e.title}</span>
        <span class="row-sub">${[lineName(e), multi ? `${fmtDate(dateOf(e.s)).slice(0, 5)} ${timeOf(e.s)} → ${fmtDate(dateOf(e.e)).slice(0, 5)} ${timeOf(e.e)}` : fmtDur(e.dur), e.group ? `${e.group}, leg ${e.leg}` : '', e.headsign && e.headsign !== e.to?.name ? `shows “${e.headsign}”` : ''].filter(Boolean).join(' · ')}</span>
      </button>
      <div class="row-tags"><${Badge} e=${e} />${e.delay > 0 && html`<span class="badge bad">+${e.delay} min</span>`}${S.isPending(e.id) && html`<span class="badge wait">not sent yet</span>`}</div>
      <${Issues} list=${issues} />
      ${shoreStops.map(s => { const sh = shoreInfo(model, e, s); return html`<button key=${s.name} class="shore" onClick=${() => app.open({ type: 'shore', id: e.id, stop: s.name })}>
        <${Icon} name="anchor" size=${16} /><span><b>${s.name}</b> ${timeOf(s.arrMs)}–${timeOf(s.depMs)} · ${fmtDur((s.depMs - s.arrMs) / 60000)} in port</span>
        <span class="shore-ab">All aboard <b>${timeOf(sh.allAboardMs)}</b>${sh.confirmed ? '' : ' (our estimate)'} · spare ${fmtDur(sh.bufferMin)}</span></button>` })}
      ${calls.length > 0 && html`<button class="row-more" aria-expanded=${open} onClick=${() => setOpen(!open)}><${Icon} name=${open ? 'up' : 'down'} size=${15} />${calls.length} ${calls.some(s => s.timing) ? 'timing point' : calls.some(s => s.port) ? 'port call' : 'stop'}${calls.length === 1 ? '' : 's'}</button>`}
      ${open && html`<ol class="stops">${calls.map(s => html`<li key=${s.name + s.arrMs} class=${s.arrMs <= T ? 'passed' : ''}>
        <span class="t">${timeOf(s.arrMs)}${s.depMs > s.arrMs ? `–${timeOf(s.depMs)}` : ''}</span><span>${s.name}${s.quay ? html` <i>${s.quay}</i>` : ''}${s.timing ? html` <i>passing</i>` : ''}${s.shore ? html` <i>shore time</i>` : ''}</span></li>`)}</ol>`}
    </div>
  </li>`
}

function VisitRow({ app, row, issues }) {
  const e = row.entry, { T } = app
  const cur = e.active && e.s <= T && T < e.e
  return html`<li class=${`row visit cat-${e.cat} ${cur ? 'cur' : ''} ${e.e <= T ? 'past' : ''} ${e.active ? '' : 'off'} ${e.status === 'done' ? 'done' : ''}`} data-entry=${e.id}>
    <div class="row-time"><b>${timeOf(e.s)}</b><span>${timeOf(e.e)}</span></div>
    <div class="row-node"><${Icon} name=${entryIcon(e)} size=${17} /></div>
    <div class="row-main">
      <button class="row-hit" onClick=${() => app.openEntry(e.id)}>
        <span class="row-title">${e.title}</span>
        <span class="row-sub">${[fmtDur(e.dur), row.onboardOf ? `on board ${row.onboardOf.line || row.onboardOf.title}` : (e.place?.name && e.place.name !== e.title ? e.place.name : ''), e.resTime ? `reservation ${e.resTime}` : ''].filter(Boolean).join(' · ')}</span>
      </button>
      <div class="row-tags"><${Badge} e=${e} />${S.isPending(e.id) && html`<span class="badge wait">not sent yet</span>`}</div>
      <${Issues} list=${issues} />
    </div>
    <button class="iconbtn quiet" aria-label=${`Move ${e.title}`} onClick=${() => app.open({ type: 'move', id: e.id })}><${Icon} name="move" size=${18} /></button>
  </li>`
}

function GapRow({ app, g }) {
  const { T } = app
  if (g.e <= T && dateOf(T) === app.date && app.follow) return null
  const label = g.context === 'transfer' ? 'Transfer' : g.context === 'shore' ? 'Ashore' : 'Free'
  const fits = g.usableMin >= 60
  return html`<li class=${`row gap ${g.context}`}>
    <div class="row-time"><span>${timeOf(g.s)}</span></div>
    <div class="row-node gapnode"></div>
    <div class="row-main gapmain">
      <span class="gap-text"><b>${label} ${fmtDur(g.min)}</b>${g.note ? html` · ${fmtDur(g.usableMin)} usable <span class="mute">(${g.note})</span>` : ''}
        <span class=${`fitchip ${fits ? 'yes' : 'no'}`}>${fits ? '1 h fits' : g.usableMin >= 15 ? `fits ${fmtDur(Math.floor(g.usableMin / 5) * 5)}` : 'too short to add'}</span></span>
      <button class="addhere" onClick=${() => app.open({ type: 'edit', draft: { date: app.date, start: timeOf(Math.ceil(Math.max(g.s, dateOf(T) === app.date ? Math.min(T, g.usableEndMs) : g.s) / 300000) * 300000), dur: Math.max(15, Math.min(60, Math.floor(g.usableMin / 5) * 5)) } })} aria-label=${`Add something at ${timeOf(g.s)}`}><${Icon} name="plus" size=${16} />Add</button>
    </div>
  </li>`
}

export function DayHeader({ app, plan }) {
  const day = S.get(`day:${app.date}`)?.data
  const tripDay = app.tripDates.indexOf(app.date)
  const isPrep = app.model.trip.prep === app.date
  return html`<header class="dayhead">
    <p class="kicker">${isPrep ? 'Preparation day' : tripDay > 0 ? `Day ${tripDay} of ${app.tripDates.length - 1}` : 'Outside the trip'}</p>
    <h2>${day?.title || weekday(app.date)}</h2>
    ${plan.span && html`<p class="dayspan">${timeOf(plan.span.s)}–${timeOf(plan.span.e)} · ${fmtDur(plan.span.min)} door to door${plan.span.legs > 1 ? ` · ${plan.span.legs} journeys` : ''}</p>`}
    ${(() => { const l = dayLight(app.model, app.date); return l && l.rise && l.set ? html`<p class="daylight"><${Icon} name="sun" size=${15} />Sun ${timeOf(l.rise)}–${timeOf(l.set)} · ${fmtDur(l.dayMin)} of daylight${l.dawn && l.dusk ? html` <span class="mute">· light ${timeOf(l.dawn)}–${timeOf(l.dusk)}</span>` : ''}</p>` : l && l.dawn && l.dusk ? html`<p class="daylight"><${Icon} name="moon" size=${15} />No sunrise here · twilight ${timeOf(l.dawn)}–${timeOf(l.dusk)}</p>` : null })()}
    ${day?.note && html`<p class="daynote">${day.note}</p>`}
    ${plan.stays.map(s => html`<button key=${s.entry.id} class="stayrow" onClick=${() => app.openEntry(s.entry.id)}>
      <${Icon} name="stay" size=${17} /><span><b>${s.entry.title}</b> · ${s.checkIn ? 'check in today' : s.checkOut ? 'check out today' : 'staying tonight'}${s.entry.place?.address ? ` · ${s.entry.place.address}` : !hasCoords(s.entry.place) ? ' · address not added yet' : ''}</span><${Icon} name="right" size=${15} /></button>`)}
  </header>`
}

export function Tasks({ app, plan }) {
  const [text, setText] = useState('')
  const add = () => { const t = text.trim(); if (!t) return; S.put(S.newId('e'), 'entry', { type: 'task', date: app.date, title: t, status: 'planned', sort: Date.now() / 1000 }); setText('') }
  return html`<section class="tasks">
    <h3 class="sec">To do today${plan.tasks.length ? html` <span class="count">${plan.tasks.filter(t => t.status === 'done').length} of ${plan.tasks.length}</span>` : ''}</h3>
    <ul>${plan.tasks.map(t => html`<li key=${t.id} class=${t.status === 'done' ? 'done' : ''}>
      <button class=${`tick ${t.status === 'done' ? 'on' : ''}`} role="checkbox" aria-checked=${t.status === 'done'} aria-label=${t.title} onClick=${() => S.patch(t.id, { status: t.status === 'done' ? 'planned' : 'done' })}><${Icon} name="check" size=${15} /></button>
      <button class="task-text" onClick=${() => app.openEntry(t.id)}>${t.start ? html`<b>${t.start}</b> ` : ''}${t.title}${t.notes ? html`<small>${t.notes}</small>` : ''}</button></li>`)}</ul>
    <form class="inline-add" onSubmit=${e => { e.preventDefault(); add() }}>
      <input value=${text} onInput=${e => setText(e.target.value)} placeholder="Add a reminder for this day" aria-label="Add a reminder for this day" enterkeyhint="done" />
      <button class="iconbtn" aria-label="Add reminder" disabled=${!text.trim()}><${Icon} name="plus" /></button></form>
  </section>`
}

function SunRow({ it }) {
  return html`<li class=${`row sunrow ${it.sun}`}><div class="row-time"><span>${timeOf(it.at)}</span></div><div class="row-node gapnode sunnode"><${Icon} name=${it.sun === 'rise' ? 'sun' : 'moon'} size=${13} /></div>
    <div class="row-main gapmain"><span class="gap-text">${it.sun === 'rise' ? 'Sunrise' : 'Sunset'}${it.note ? html` <span class="mute">· ${it.note}</span>` : ''}</span></div></li>`
}
export function Timeline({ app, plan }) {
  const items = timelineItems(plan)
  const light = items.length ? dayLight(app.model, app.date) : null
  if (light && light.rise && light.set) {
    const first = items[0].at, last = Math.max(...items.map(i => i.e ?? i.at))
    for (const [k, note] of [['rise', light.dawn ? `light from ${timeOf(light.dawn)}` : ''], ['set', light.dusk ? `dark by ${timeOf(light.dusk)}` : '']]) {
      const at = light[k]
      if (at > first && at < last) items.push({ kind: 'sun', sun: k, at, note })
    }
    items.sort((a, b) => a.at - b.at)
  }
  return html`<div class="timeline-wrap">
    <${DayHeader} app=${app} plan=${plan} />
    ${items.length > 0 && html`<ol class="timeline">
      ${items.map(it => it.kind === 'sun' ? html`<${SunRow} key=${'sun' + it.sun} it=${it} />` : it.kind === 'gap' ? html`<${GapRow} key=${'g' + it.s} app=${app} g=${it} />`
        : it.kind === 'journey' ? html`<${JourneyRow} key=${it.entry.id} app=${app} row=${it} issues=${plan.issues.get(it.entry.id)} />`
        : html`<${VisitRow} key=${it.entry.id} app=${app} row=${it} issues=${plan.issues.get(it.entry.id)} />`)}
    </ol>`}
    ${plan.untimed.length > 0 && html`<section class="untimed">
      <h3 class="sec">Any time today <span class="count">${plan.untimed.length}</span></h3>
      <p class="sec-hint">Not on the clock yet. Tap the clock to place one in a free slot.</p>
      <ul>${plan.untimed.map(e => html`<li key=${e.id} class=${`urow cat-${e.cat} ${e.status === 'done' ? 'done' : ''} ${e.active ? '' : 'off'}`} data-entry=${e.id}>
        <span class="unode"><${Icon} name=${entryIcon(e)} size=${17} /></span>
        <button class="row-hit" onClick=${() => app.openEntry(e.id)}>
          <span class="row-title">${e.title}${e.priority ? html` <span class="prio">priority</span>` : ''}</span>
          <span class="row-sub">${[e.place?.name && e.place.name !== e.title ? e.place.name : '', e.hours ? e.hours.split('. ')[0] : ''].filter(Boolean).join(' · ') || (e.notes || '').split('. ')[0]}</span>
        </button>
        <${Badge} e=${e} />
        <button class="iconbtn quiet" aria-label=${`Set a time for ${e.title}`} onClick=${() => app.open({ type: 'move', id: e.id, schedule: true })}><${Icon} name="clock" size=${18} /></button>
      </li>`)}</ul>
    </section>`}
    ${items.length === 0 && plan.untimed.length === 0 && plan.tasks.length === 0 && html`<p class="empty">Nothing is planned for ${fmtDate(app.date)}. Use + to add a visit, a meal or a journey, or pick an idea from the shortlist.</p>`}
    <${Tasks} app=${app} plan=${plan} />
    <${Journal} app=${app} />
  </div>`
}

export function DirectionsBody({ place }) {
  return html`<div class="stack">
    <p>Directions open in a maps app, which uses its own location. This planner never asks for yours.</p>
    <p class="place-line"><${Icon} name="pin" size=${18} /><b>${place.name || 'Selected place'}</b></p>
    <a class="btn wide" href=${appleMaps(place)} target="_blank" rel="noopener">Open in Apple Maps</a>
    <a class="btn wide ghost" href=${googleMaps(place)} target="_blank" rel="noopener">Open in Google Maps</a>
  </div>`
}
