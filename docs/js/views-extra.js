// Things for the road beyond the plan itself: every booking in one list,
// shared spending, what the other phone changed, a card for when something
// goes wrong, getting ready for no signal, the trip in numbers and day notes.
import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact-htm.js'
import { Icon, Chips, Field, Progress, entryIcon, safeUrl, catLabel, appleMaps } from './ui.js'
import { timeOf, fmtDate, fmtDur, weekday, dateOf, toMs, addDays } from './time.js'
import { dayPlan, hasCoords } from './engine.js'
import { spendTotals } from './logic.js'
import { calendarEvents, buildIcs, giveFile } from './ics.js'
import { tilesFor, saveMaps, savedCount, clearSaved } from './offline.js'
import * as S from './store.js'

const money = n => `${Number(n).toLocaleString('en-GB', Number.isInteger(+n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })} NOK`
const dm = d => fmtDate(d).slice(0, 5)
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
async function copyText(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); S.showToast(`${what}: ${text}`) } catch { S.showToast(text) }
}

// ── tickets and bookings ────────────────────────────────────────────────────
const whenOf = e => (e.s !== null && e.s !== undefined ? e.s : toMs(e.type === 'stay' ? e.from : e.date) || Infinity)
export const bookings = model => model.entries
  .filter(e => e.status !== 'cancelled' && e.type !== 'task' && (e.plan === 'booked' || e.type === 'stay' || e.details?.booking || e.ticket || e.link))
  .sort((a, b) => whenOf(a) - whenOf(b))

export function BookingsBody({ app }) {
  const { model, T } = app
  const list = bookings(model)
  const [past, setPast] = useState(false)
  const endOf = e => (e.type === 'stay' ? toMs(addDays(e.to, 1)) : e.e ?? (e.date ? toMs(addDays(e.date, 1)) : Infinity))
  const shown = list.filter(e => past || endOf(e) > T)
  const hidden = list.length - shown.length
  const priced = list.filter(e => typeof e.price === 'number')
  return html`<div class="stack">
    <p class="sec-hint">Every booking in the order we need it. Tap a reference to copy it; tap the row for everything else.</p>
    ${shown.length === 0 && html`<p class="empty">No bookings ahead.</p>`}
    <ul class="wallet">${shown.map(e => {
      const D = e.details || {}
      const ticket = safeUrl(e.ticket)
      const facts = [D.seat && `Seats ${D.seat}`, D.cabin && (e.mode === 'ship' ? `Cabin ${D.cabin}` : D.cabin), D.platform && `Platform ${D.platform}`, D.checkin && `Check-in ${D.checkin}`, D.checkout && `Check-out ${D.checkout}`, D.boarding && `Boarding ${D.boarding}`, e.resTime && `Reservation ${e.resTime}`].filter(Boolean)
      const now = e.s !== null && e.s <= T && T < (e.e ?? 0)
      return html`<li key=${e.id} class=${`wcard ${now ? 'cur' : ''} ${e.type === 'transport' ? `mode-${e.mode}` : ''}`}>
        <button class="wcard-main" onClick=${() => app.openEntry(e.id)}>
          <span class="wcard-when">${e.type === 'stay' ? html`<b>${dm(e.from)}</b><small>to ${dm(e.to)}</small>` : html`<b>${e.s !== null ? timeOf(e.s) : '––:––'}</b><small>${e.date ? `${weekday(e.date, true)} ${dm(e.date)}` : ''}</small>`}</span>
          <span class="wcard-ic"><${Icon} name=${entryIcon(e)} size=${18} /></span>
          <span class="wcard-text"><b>${e.title}</b><small>${[catLabel(e), e.type === 'transport' && e.line, typeof e.price === 'number' && money(e.price)].filter(Boolean).join(' · ')}</small>
            ${facts.length > 0 && html`<small class="wcard-facts">${facts.join(' · ')}</small>`}
            ${e.type === 'stay' && e.place?.address && html`<small class="wcard-facts">${e.place.address}</small>`}</span>
        </button>
        ${(D.booking || ticket) && html`<div class="wcard-foot">
          ${D.booking && html`<button class="refchip" onClick=${() => copyText(D.booking, 'Copied')} aria-label=${`Copy booking reference ${D.booking}`}><${Icon} name="copy" size=${15} /><span>Ref</span><b>${D.booking}</b></button>`}
          ${ticket && html`<a class="btn small" href=${ticket} target="_blank" rel="noopener"><${Icon} name="ticket" size=${16} />Ticket</a>`}
        </div>`}
      </li>` })}</ul>
    ${hidden > 0 && html`<button class="disclose" onClick=${() => setPast(true)}><${Icon} name="down" size=${16} />Show ${hidden} already used</button>`}
    ${priced.length > 0 && html`<p class="mute small"><b>${money(priced.reduce((n, e) => n + e.price, 0))}</b> booked in total on ${priced.length} items.${model.trip.priceNote ? ` ${model.trip.priceNote}` : ''}</p>`}
    <p class="field-hint">Ticket links open the seller's page and usually need a signal. Keep the real tickets downloaded in their own apps or as screenshots.</p>
  </div>`
}

// ── spending ────────────────────────────────────────────────────────────────
export function SpendingBody({ app }) {
  const me = S.store.slot || 'a'
  const name = s => S.memberName(s, s === 'a' ? 'Traveller 1' : 'Traveller 2')
  const list = S.all('expense').sort((a, b) => (b.data.date || '').localeCompare(a.data.date || '') || (b.data.at || '').localeCompare(a.data.at || ''))
  const t = spendTotals(list.map(x => x.data))
  const inTrip = app.tripDates.includes(app.today) ? app.today : app.tripDates.includes(app.date) ? app.date : app.tripDates[0] || app.today
  const [f, setF] = useState({ amount: '', title: '', paidBy: me, forWhom: 'both', date: inTrip })
  const set = p => setF(x => ({ ...x, ...p }))
  const amt = +String(f.amount).replace(',', '.')
  const ok = isFinite(amt) && amt > 0
  const add = e => {
    e.preventDefault()
    if (!ok) return
    const title = f.title.trim() || 'Expense'
    S.change(`Added ${money(amt)} · ${title}`, () => S.put(S.newId('x'), 'expense', { amount: Math.round(amt * 100) / 100, title, paidBy: f.paidBy, forWhom: f.forWhom, date: f.date, at: new Date().toISOString() }))
    set({ amount: '', title: '' })
  }
  const priced = app.model.entries.filter(e => e.status !== 'cancelled' && typeof e.price === 'number')
  const booked = priced.reduce((n, e) => n + e.price, 0)
  const owes = t.owedToA === 0 ? null : t.owedToA > 0 ? { from: 'b', to: 'a', n: t.owedToA } : { from: 'a', to: 'b', n: -t.owedToA }
  const days = [...new Set(list.map(x => x.data.date))]
  return html`<div class="stack">
    <div class="spend-top">
      <div><span class="kicker">Spent on the way</span><b class="spend-n">${money(t.total)}</b></div>
      <div class="spend-split"><span>${name('a')} paid <b>${money(t.a)}</b></span><span>${name('b')} paid <b>${money(t.b)}</b></span></div>
    </div>
    ${list.length > 0 && html`<p class=${`note ${owes ? '' : 'even'}`}><${Icon} name="people" size=${17} />${owes ? html`<span><b>${name(owes.from)}</b> owes <b>${name(owes.to)}</b> <b>${money(owes.n)}</b> to be even.</span>` : html`<span>You are even.</span>`}</p>`}
    <form class="spend-form" onSubmit=${add}>
      <div class="grid2">
        <${Field} label="Amount (NOK)"><input type="text" inputmode="decimal" value=${f.amount} onInput=${e => set({ amount: e.target.value })} placeholder="0" autocomplete="off" /><//>
        <${Field} label="What for"><input value=${f.title} onInput=${e => set({ title: e.target.value })} placeholder="Coffee, taxi, museum…" enterkeyhint="done" /><//>
      </div>
      <span class="field-label">Paid by</span>
      <${Chips} options=${[{ id: 'a', label: name('a') }, { id: 'b', label: name('b') }]} value=${f.paidBy} onChange=${paidBy => set({ paidBy })} />
      <span class="field-label">For</span>
      <${Chips} options=${[{ id: 'both', label: 'Both of us' }, { id: 'a', label: `Only ${name('a')}` }, { id: 'b', label: `Only ${name('b')}` }]} value=${f.forWhom} onChange=${forWhom => set({ forWhom })} cls="wrap" />
      <div class="spend-foot">
        <select value=${f.date} onChange=${e => set({ date: e.target.value })} aria-label="Day">${[...new Set([...app.tripDates, f.date])].sort().map(d => html`<option key=${d} value=${d}>${weekday(d, true)} ${fmtDate(d)}</option>`)}</select>
        <button class="btn primary" disabled=${!ok}><${Icon} name="plus" size=${17} />Add</button>
      </div>
    </form>
    ${days.map(d => { const items = list.filter(x => x.data.date === d); return html`<section key=${d} class="spend-day">
      <h3 class="sec">${weekday(d, true)} ${fmtDate(d)} <span class="count">${money(items.reduce((n, x) => n + (+x.data.amount || 0), 0))}</span></h3>
      <ul>${items.map(x => html`<li key=${x.id}>
        <span class="spend-what"><b>${x.data.title}</b><small>${name(x.data.paidBy)} paid${x.data.forWhom === 'both' ? ' · shared' : ` · for ${name(x.data.forWhom)}`}${S.isPending(x.id) ? ' · not sent yet' : ''}</small></span>
        <b class="spend-amt">${money(x.data.amount)}</b>
        <button class="iconbtn quiet small" aria-label=${`Remove ${x.data.title}`} onClick=${() => S.change(`Removed ${money(x.data.amount)} · ${x.data.title}`, () => S.remove(x.id))}><${Icon} name="x" size=${16} /></button></li>`)}</ul>
    </section>` })}
    ${priced.length > 0 && html`<p class="mute small">Booked before the trip: <b>${money(booked)}</b> on ${priced.length} items${t.total > 0 ? html` · with spending on the way <b>${money(booked + t.total)}</b>` : ''}. Bookings are not part of who owes whom.</p>`}
  </div>`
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
  const events = useMemo(() => calendarEvents(model), [model])
  const cal = async () => { const r = await giveFile('winter-route.ics', 'text/calendar', buildIcs(events, S.store.tripName || 'Trip')); if (r === 'downloaded') S.showToast('Calendar file saved. Open it to add the events.') }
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
      <h3>Alarms from the phone's own calendar</h3>
      <p>This planner cannot ring when it is closed. The calendar can: this adds <b>${events.length}</b> events with alarms 30 and 10 minutes before each departure, and before every all-aboard time.</p>
      <div class="btnrow"><button class="btn" onClick=${cal}><${Icon} name="bell" size=${17} />Add to the calendar</button></div>
      <p class="field-hint">A copy as of now. If a time changes later, add it again: the calendar replaces the old events.</p>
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
