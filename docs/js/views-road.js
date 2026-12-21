// Things for the road beyond the plan itself: what the other phone changed, a
// card for when something goes wrong, getting ready for no signal (saving the
// map along the route, a backup), a card for tomorrow, the trip in numbers and
// day notes.
import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact-htm.js'
import { Icon, Progress, appleMaps } from './ui.js'
import { timeOf, fmtDate, fmtDur, weekday, dateOf, toMs, addDays } from './time.js'
import { dayPlan, hasCoords, boardInfo } from './engine.js'
import { bagCount } from './logic.js'
import { sunTimes } from './sun.js'
import { tilesFor, saveMaps, savedCount, clearSaved, giveFile } from './offline.js'
import * as S from './store.js'

const dm = d => fmtDate(d).slice(0, 5)
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
async function copyText(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); S.showToast(`${what}: ${text}`) } catch { S.showToast(text) }
}

// ── what the other phone changed ────────────────────────────────────────────
export function ActivityBody({ app, onClose }) {
  useEffect(() => { S.seenActivity() }, [])
  const [text, setText] = useState('')
  const partner = S.memberName(S.partnerSlot(), 'the other phone')
  const send = e => {
    e.preventDefault()
    const t = text.trim(); if (!t) return
    S.put(S.newId('ping'), 'ping', { text: t.slice(0, 200), at: new Date().toISOString() })
    setText(''); S.showToast(`Sent to ${partner}. It appears when their app is open.`)
  }
  const list = S.store.activity
  const open = a => { if (a.kind === 'entry' && app.model.byId.get(a.id)) app.openEntry(a.id) }
  return html`<div class="stack">
    <form class="inline-add" onSubmit=${send}>
      <input value=${text} onInput=${e => setText(e.target.value)} placeholder=${`A short note to ${partner}`} aria-label="A short note to the other phone" enterkeyhint="send" maxlength="200" />
      <button class="iconbtn" aria-label="Send" disabled=${!text.trim()}><${Icon} name="right" /></button></form>
    ${list.length === 0 && html`<p class="empty">Nothing yet. When ${partner} packs, moves or adds something, it is listed here.</p>`}
    <ul class="feed">${list.map((a, i) => html`<li key=${a.id + a.at + i}>
      <button onClick=${() => open(a)} disabled=${!(a.kind === 'entry' && app.model.byId.get(a.id))}>
        <span class="feed-t">${dateOf(Date.parse(a.at)) === app.today ? timeOf(Date.parse(a.at)) : `${dm(dateOf(Date.parse(a.at)))} ${timeOf(Date.parse(a.at))}`}</span>
        <span>${S.memberName(a.by, 'Partner')} ${a.verb} <b>${a.kind === 'ping' ? `“${a.title}”` : a.title}</b></span></button></li>`)}</ul>
    <p class="field-hint">Kept on this phone only, newest first. Changes arrive while the app is open and online.</p>
  </div>`
}

// ── when something goes wrong ───────────────────────────────────────────────
const NUMBERS = [['112', 'Police', 'Also the general emergency number'], ['113', 'Ambulance', 'Medical emergency'], ['110', 'Fire', ''], ['120', 'Emergency at sea', 'On board, tell the crew first'], ['116117', 'Out-of-hours doctor', 'Legevakt, not life-threatening']]
export function SafetyBody({ app }) {
  const doc = S.get('info')
  const [text, setText] = useState(doc?.data.text || '')
  const [dirty, setDirty] = useState(false)
  useEffect(() => { if (!dirty) setText(S.get('info')?.data.text || '') }, [S.store.version])
  const save = () => { S.put('info', 'info', { ...(doc?.data || {}), text: text.trim() }); setDirty(false); S.showToast('Saved for both phones') }
  const stays = dayPlan(app.model, app.today).stays.filter(s => s.night || s.checkIn)
  const st = app.st, n = st.now || {}
  const ship = n.kind === 'port' ? n : null
  return html`<div class="stack">
    <ul class="sos">${NUMBERS.map(([num, label, hint]) => html`<li key=${num}><a href=${`tel:${num}`}><b>${num.replace(/^(\d{3})(\d{3})$/, '$1 $2')}</b><span>${label}${hint ? html`<small>${hint}</small>` : ''}</span><${Icon} name="phone" size=${18} /></a></li>`)}</ul>
    <p class="field-hint">Numbers in Norway. Calling opens the phone app; this planner never sees the call.</p>
    ${ship && html`<p class="note warn"><${Icon} name="anchor" size=${17} /><span>All aboard in ${ship.stop.name} is <b>${timeOf(ship.allAboardMs)}</b>. The ship does not wait. If we miss it: call the ship or the operator at once and ask how to reach the next port.</span></p>`}
    ${stays.map(s => html`<section key=${s.entry.id} class="detail-sec">
      <h3>Where we sleep tonight</h3>
      <p><b>${s.entry.title}</b>${s.entry.place?.address ? html`<br />${s.entry.place.address}` : ''}${s.entry.details?.checkin ? html`<br /><span class="mute">Check-in ${s.entry.details.checkin}</span>` : ''}</p>
      <div class="btnrow wrap">
        ${hasCoords(s.entry.place) && html`<a class="btn small" href=${appleMaps(s.entry.place)} target="_blank" rel="noopener"><${Icon} name="directions" size=${16} />Directions</a>`}
        ${s.entry.place?.address && html`<button class="btn small ghost" onClick=${() => copyText(s.entry.place.address, 'Copied')}><${Icon} name="copy" size=${16} />Copy address</button>`}
        <button class="btn small ghost" onClick=${() => app.openEntry(s.entry.id)}>Details</button>
      </div></section>`)}
    <section class="detail-sec">
      <h3>If we get separated · our key information</h3>
      <textarea rows="6" value=${text} onInput=${e => { setText(e.target.value); setDirty(true) }} placeholder=${'Where we meet if we lose each other.\nTravel insurance number and phone.\nHow to block the bank cards.\nAnyone to call at home.'} aria-label="Key information"></textarea>
      <div class="btnrow"><button class="btn primary small" disabled=${!dirty} onClick=${save}>Save for both phones</button></div>
      <p class="field-hint">Shared with the other phone and kept on both for use without a signal. Do not put card numbers or passwords here.</p>
    </section>
  </div>`
}

// ── ready for no signal ─────────────────────────────────────────────────────
function mapJob(model) {
  const used = new Set()
  for (const j of model.journeys) { if (j.route) used.add(j.route); if (j.board?.walk) used.add(j.board.walk) }
  const lines = [...model.routes.values()].filter(r => used.has(r.id) && r.line.len).map(r => ({ coords: r.line.c, detail: r.mode === 'ship' ? 10 : r.mode === 'walk' ? 14 : 12 }))
  const pts = []
  for (const e of model.entries) {
    if (e.status === 'cancelled') continue
    if (e.type !== 'transport' && hasCoords(e.place)) pts.push([e.place.lon, e.place.lat])
    if (e.type === 'transport' && e.stops) e.stops.forEach((s, i) => { if (hasCoords(s) && (i === 0 || i === e.stops.length - 1 || s.shore || s.port)) pts.push([s.lon, s.lat]) })
  }
  return tilesFor(lines, pts)
}
export function OfflineBody({ app }) {
  const { model } = app
  const tiles = useMemo(() => mapJob(model), [model])
  const [run, setRun] = useState(null)       // { done, total, failed, bytes }
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(() => lsGet('wr.maps', null))
  const [kept, setKept] = useState(0)
  const abort = useRef(null)
  useEffect(() => { savedCount().then(setKept); return () => abort.current?.abort() }, [])
  const start = async () => {
    setBusy(true); setRun({ done: 0, total: tiles.length, failed: 0, bytes: 0 })
    abort.current = new AbortController()
    try {
      const r = await saveMaps(tiles, setRun, abort.current.signal)
      if (!abort.current.signal.aborted) {
        const info = { at: Date.now(), n: r.total - r.failed, failed: r.failed }
        lsSet('wr.maps', info); setSaved(info)
        S.showToast(r.failed ? `Maps saved, ${r.failed} pieces missing. Try again on a better connection.` : 'Maps saved on this phone.', { kind: r.failed > r.total / 4 ? 'bad' : 'info' })
      }
    } catch (e) { S.showToast('The maps could not be fetched. This needs a connection.', { kind: 'bad' }) }
    setBusy(false); savedCount().then(setKept)
  }
  const backup = async () => {
    const docs = [...S.store.docs.values()].filter(d => !d.deleted).map(d => ({ id: d.id, kind: d.kind, data: d.data }))
    const r = await giveFile(`winter-route-backup-${app.today}.json`, 'application/json', JSON.stringify({ exported: new Date().toISOString(), trip: S.store.tripName, docs }, null, 1))
    if (r === 'downloaded') S.showToast('Backup file saved.')
  }
  const status = S.saveStatus()
  const mb = n => `${(n / 1048576).toFixed(n > 10485760 ? 0 : 1)} MB`
  return html`<div class="stack">
    <section class="detail-sec">
      <h3>The plan</h3>
      <p class=${`statusline ${status.tone}`}><span class="dot"></span><b>${status.label}</b></p>
      <p class="mute small">${S.store.docs.size} items are stored on this phone and open without a signal. ${S.store.sync.lastOk ? `Last contact with the server ${fmtDate(dateOf(S.store.sync.lastOk))} ${timeOf(S.store.sync.lastOk)}.` : ''} Changes made offline are sent when a connection returns.</p>
    </section>
    <section class="detail-sec">
      <h3>The map along the route</h3>
      <p>Saves the background map for every journey, port and place in the plan: about <b>${tiles.length.toLocaleString('en-GB')}</b> map pieces, roughly ${Math.round(tiles.length * 0.03)}–${Math.round(tiles.length * 0.06)} MB. Best done on Wi-Fi, once per phone.</p>
      ${busy && run && html`<${Progress} pct=${run.total ? run.done / run.total : 0} tone="ink" label="Maps saved" /><p class="mute small">${run.done.toLocaleString('en-GB')} of ${run.total.toLocaleString('en-GB')}${run.bytes ? ` · ${mb(run.bytes)}` : ''}${run.failed ? ` · ${run.failed} not fetched` : ''}</p>`}
      ${!busy && saved && html`<p class="note"><${Icon} name="check" size=${17} /><span>Saved ${fmtDate(dateOf(saved.at))} ${timeOf(saved.at)}${saved.failed ? `, ${saved.failed} pieces missing` : ''}. ${kept.toLocaleString('en-GB')} pieces are kept on this phone.</span></p>`}
      <div class="btnrow wrap">
        ${busy ? html`<button class="btn ghost" onClick=${() => { abort.current?.abort(); setBusy(false) }}>Stop</button>`
          : html`<button class="btn" onClick=${start}><${Icon} name="download" size=${17} />${saved ? 'Save again' : 'Save the maps along the route'}</button>`}
        ${!busy && kept > 0 && html`<button class="btn ghost" onClick=${async () => { await clearSaved(); lsSet('wr.maps', null); setSaved(null); setKept(0); setRun(null) }}>Remove saved maps</button>`}
      </div>
      <p class="field-hint">Only the colour map is saved. Keep this page open until it finishes. Routes, stops and the plan never need this.</p>
    </section>
    <section class="detail-sec">
      <h3>Alarms when the app is closed</h3>
      <p class="mute small">This planner cannot ring when it is closed. The phone's calendar can: use <b>Add to calendar</b> on the More page to put the departures there with reminders.</p>
    </section>
    <section class="detail-sec">
      <h3>A spare copy</h3>
      <p class="mute small">Everything in the plan as one file, to keep in Files or send to yourself.</p>
      <div class="btnrow"><button class="btn ghost" onClick=${backup}><${Icon} name="download" size=${17} />Save a backup file</button></div>
    </section>
  </div>`
}

// ── the trip in numbers ─────────────────────────────────────────────────────
export function TripNumbers({ app }) {
  const { model, T } = app
  const by = {}
  let travelMin = 0, doneKm = 0, allKm = 0
  for (const j of model.journeys) {
    const km = +model.routes.get(j.route)?.km || 0
    by[j.mode] = (by[j.mode] || 0) + km; allKm += km; travelMin += j.dur
    doneKm += km * Math.max(0, Math.min(1, (T - j.s) / (j.eEst - j.s)))
  }
  if (!allKm) return null
  const nights = model.entries.filter(e => e.type === 'stay' && e.from && e.to).reduce((n, e) => n + Math.max(0, Math.round((toMs(e.to) - toMs(e.from)) / 86400000)), 0)
  const ports = model.journeys.reduce((n, j) => n + j.stops.slice(1, -1).filter(s => s.port || s.shore).length, 0)
  const visits = model.entries.filter(e => e.type === 'visit' && e.date && e.status !== 'cancelled')
  const words = { train: 'by train', bus: 'by bus', boat: 'by boat', ship: 'by ship', walk: 'on foot' }
  return html`<section class="block">
    <h3 class="sec">The trip in numbers</h3>
    <div class="nums">
      <div><b>${Math.round(allKm).toLocaleString('en-GB')} km</b><span>traced on the map</span></div>
      <div><b>${fmtDur(travelMin)}</b><span>on the move, ${model.journeys.length} journeys</span></div>
      ${nights > 0 && html`<div><b>${nights}</b><span>night${nights === 1 ? '' : 's'} booked</span></div>`}
      ${ports > 0 && html`<div><b>${ports}</b><span>port call${ports === 1 ? '' : 's'}</span></div>`}
    </div>
    <p class="mute small">${Object.entries(by).filter(([, km]) => km >= 1).sort((a, b) => b[1] - a[1]).map(([m, km]) => `${Math.round(km).toLocaleString('en-GB')} km ${words[m] || m}`).join(' · ')}.${doneKm >= 1 ? ` ${Math.round(doneKm).toLocaleString('en-GB')} km behind us by the timetable.` : ''}${visits.length ? ` ${visits.filter(v => v.status === 'done').length} of ${visits.length} planned visits marked done.` : ''}</p>
  </section>`
}

// ── notes from the day ──────────────────────────────────────────────────────
export function Journal({ app }) {
  const [text, setText] = useState('')
  const list = S.all('moment').filter(m => m.data.date === app.date).sort((a, b) => (a.data.at || '').localeCompare(b.data.at || ''))
  const add = e => {
    e.preventDefault()
    const t = text.trim(); if (!t) return
    S.put(S.newId('m'), 'moment', { date: app.date, text: t.slice(0, 600), at: new Date().toISOString(), by: S.store.slot })
    setText('')
  }
  return html`<section class="tasks journal">
    <h3 class="sec">Notes from the day${list.length ? html` <span class="count">${list.length}</span>` : ''}</h3>
    <ul>${list.map(m => html`<li key=${m.id}>
      <span class="jr-t">${m.data.at && dateOf(Date.parse(m.data.at)) === app.date ? timeOf(Date.parse(m.data.at)) : ''}</span>
      <span class="task-text">${m.data.text}<small>${S.memberName(m.data.by, '')}</small></span>
      <button class="iconbtn quiet small" aria-label="Remove note" onClick=${() => S.change('Removed a note', () => S.remove(m.id))}><${Icon} name="x" size=${16} /></button></li>`)}</ul>
    <form class="inline-add" onSubmit=${add}>
      <input value=${text} onInput=${e => setText(e.target.value)} placeholder="Something to remember from today" aria-label="Add a note from the day" enterkeyhint="done" maxlength="600" />
      <button class="iconbtn" aria-label="Add note" disabled=${!text.trim()}><${Icon} name="plus" /></button></form>
  </section>`
}

// ── tomorrow ────────────────────────────────────────────────────────────────
/** In the evening, or when today is done: what tomorrow starts with. */
export function TomorrowCard({ app }) {
  const { model, T, st } = app
  if (!app.follow || !st.trip || st.trip.phase === 'after') return null
  const tomorrow = addDays(app.today, 1)
  if (!app.tripDates.includes(tomorrow)) return null
  const hour = +timeOf(T).slice(0, 2)
  const today = dayPlan(model, app.today)
  const left = today.rows.some(r => r.entry.active && (r.kind === 'journey' ? r.entry.eEst : r.e) > T && !(r.kind === 'journey' && !r.endsToday && !r.startsToday))
  if (hour < 17 && left) return null
  if (hour < 12 && today.rows.length === 0 && st.trip.phase !== 'before') return null
  const plan = dayPlan(model, tomorrow)
  const first = plan.rows.find(r => r.entry.active && (r.kind !== 'journey' || r.startsToday))
  const stay = today.stays.find(s => s.night || s.checkIn)
  const items = S.all('bag').filter(i => i.data.date === tomorrow)
  const bag = bagCount(items)
  const day = S.get(`day:${tomorrow}`)?.data
  let lead = null, sun = null
  if (first && first.kind === 'journey') {
    const b = boardInfo(model, first.entry, stay && hasCoords(stay.entry.place) ? stay.entry.place : null)
    lead = html`<p class="now-line">${b.walkMin > 1 ? html`Leave by <b>${timeOf(b.leaveByMs)}</b> · ${fmtDur(b.walkMin)} walk to ${b.place.name}` : html`Be at <b>${b.place.name}</b> by <b>${timeOf(b.beThereMs)}</b>`}</p>`
    if (hasCoords(b.place)) { try { const t = sunTimes(tomorrow, b.place.lat, b.place.lon); if (t && isFinite(t.rise) && isFinite(t.set) && t.rise && t.set) sun = t } catch {} }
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
      ${sun && html`<span class="fact"><${Icon} name="sun" size=${15} />${timeOf(sun.rise)}–${timeOf(sun.set)}</span>`}
      ${plan.issues.size > 0 && html`<span class="fact warn"><${Icon} name="alert" size=${15} />${plan.issues.size} tight</span>`}
    </div>
  </section>`
}
