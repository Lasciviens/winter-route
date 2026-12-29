// Details, add/edit, move and shore-leave sheets for plan entries.
import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact-htm.js'
import { Icon, Chips, Field, ConfirmButton, TimeInput, CATS, MODES, MEALS, FOOD_CATS, entryIcon, catLabel, planLabel, modeWord, safeUrl } from './ui.js'
import { timeOf, fmtDur, fmtDate, weekday, dateOf, isTime, isDate, toMs, localOf, clock, dayPart, addDays } from './time.js'
import { checkFit, suggestStart, shoreInfo, issuesFor, hasCoords, sequence } from './engine.js'
import { planMove, DURATIONS, addMinutes } from './logic.js'
import * as S from './store.js'
import { Safe, Scenery, Live, SeaState } from './views-extra.js'
import { AboutPlace, Rank, rankOf, openIssue } from './views-places.js'
import { placeFor } from './places.js'
import { Scene, About, aboutOf } from './views-memo.js'

const clean = o => { const out = {}; for (const [k, v] of Object.entries(o)) if (v !== '' && v !== null && v !== undefined && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)) out[k] = v; return out }
const dayLabel = d => `${weekday(d, true)} ${fmtDate(d)}`

export function DateSelect({ app, value, onChange, allowNone = false }) {
  // The phone's own date picker. The name of the trip day is shown beside it, since the picker cannot.
  const title = value ? S.get(`day:${value}`)?.data.title || '' : ''
  return html`<div class="datesel">
    <input class="datein" type="date" value=${value || ''} required=${!allowNone} onInput=${e => { const v = e.target.value; if (isDate(v)) onChange(v); else if (allowNone && !v) onChange(null) }} aria-label="Date" />
    ${title && html`<small class="datesel-day">${weekday(value, true)} · ${title}</small>`}
  </div>`
}

export function DurationPicker({ value, onChange }) {
  const [custom, setCustom] = useState(!DURATIONS.includes(+value))
  // What is typed is kept as typed, so the field can be emptied before a new number goes in.
  const [txt, setTxt] = useState(String(value ?? ''))
  const type = e => { const t = e.target.value.replace(/\D/g, '').slice(0, 4); setTxt(t); if (t !== '' && +t >= 1) onChange(Math.min(1440, +t)) }
  return html`<div class="durs">
    <div class="chips wrap" role="group" aria-label="Time to spend there">
      ${DURATIONS.map(d => html`<button type="button" key=${d} class=${`chip ${!custom && +value === d ? 'on' : ''}`} aria-pressed=${!custom && +value === d} onClick=${() => { setCustom(false); setTxt(String(d)); onChange(d) }}>${d < 60 ? `${d} min` : fmtDur(d)}</button>`)}
      <button type="button" class=${`chip ${custom ? 'on' : ''}`} aria-pressed=${custom} onClick=${() => { setCustom(true); setTxt(String(value ?? '')) }}>Custom</button>
    </div>
    ${custom && html`<label class="inline-num"><input type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value=${txt} onInput=${type} onBlur=${() => { if (txt === '' || +txt < 1) setTxt(String(value ?? '')) }} aria-label="Minutes" /> minutes</label>`}
  </div>`
}

function FitNote({ fit, issues }) {
  if (!fit || !fit.timed) return null
  const list = issues || fit.issues
  const bad = list.some(i => i.level === 'bad')
  const w = fit.window
  return html`<div class=${`fit ${bad ? 'bad' : list.length ? 'warn' : 'ok'}`} role="status">
    <p class="fit-head"><${Icon} name=${bad ? 'alert' : 'check'} size=${17} />
      <b>${timeOf(fit.startMs)}–${fit.end}</b>
      ${bad ? ' does not fit' : fit.onboardOf ? ` on board ${fit.onboardOf.line || fit.onboardOf.title}` : ' fits'}
      ${!bad && !fit.onboardOf && fit.availMin !== null && w.toMs ? html`<span class="mute"> · free until ${timeOf(w.toMs)}${w.next?.kind === 'journey' ? ` (${w.next.entry.title})` : ''}</span>` : ''}</p>
    ${list.map((i, k) => html`<p key=${k} class=${`fit-line ${i.level}`}>${i.msg}</p>`)}
  </div>`
}

// ── place search (OpenStreetMap data via Photon; only what is typed is sent) ─
function PlaceSearch({ app, value, onChange, onPin, label = 'Place or address' }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState(null)
  const [state, setState] = useState('')
  const seq = useRef(0)
  useEffect(() => {
    const text = q.trim()
    if (text.length < 3) { setResults(null); setState(''); return }
    const mine = ++seq.current
    const t = setTimeout(async () => {
      setState('Searching…')
      try {
        const bias = app.st.position
        const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=6&lang=en&bbox=3.5,57.5,32,71.5${bias ? `&lat=${bias.lat.toFixed(3)}&lon=${bias.lon.toFixed(3)}` : ''}`
        const r = await fetch(url)
        if (!r.ok) throw new Error('search')
        const j = await r.json()
        if (mine !== seq.current) return
        const list = (j.features || []).map(f => {
          const p = f.properties || {}
          const street = [p.street, p.housenumber].filter(Boolean).join(' ')
          const name = p.name || street || p.city || 'Unnamed place'
          const address = [p.name ? street : '', p.postcode, p.city || p.county].filter(Boolean).join(', ')
          return { name, address, lat: +f.geometry.coordinates[1].toFixed(5), lon: +f.geometry.coordinates[0].toFixed(5), kind: (p.osm_value || '').replace(/_/g, ' ') }
        })
        setResults(list); setState(list.length ? '' : 'Nothing found. Try another spelling, or pin it on the map.')
      } catch { if (mine === seq.current) { setResults(null); setState('Search needs a connection. Save the name now and add the pin later.') } }
    }, 380)
    return () => clearTimeout(t)
  }, [q])
  const has = hasCoords(value)
  return html`<div class="place">
    <span class="field-label">${label}</span>
    ${value && (value.name || has) ? html`<div class="place-set">
      <${Icon} name="pin" size=${18} />
      <span><b>${value.name || 'Pinned place'}</b>${value.address ? html`<small>${value.address}</small>` : ''}${has ? html`<small class="mute">${value.lat.toFixed(4)}, ${value.lon.toFixed(4)}</small>` : html`<small class="mute">No pin yet</small>`}</span>
      <button type="button" class="iconbtn quiet" aria-label="Remove place" onClick=${() => onChange(null)}><${Icon} name="x" size=${18} /></button>
    </div>` : null}
    <div class="place-row">
      <div class="searchbox"><${Icon} name="search" size=${17} /><input value=${q} onInput=${e => setQ(e.target.value)} placeholder=${has ? 'Search for a different place' : 'Search by name or address'} aria-label="Search by name or address" enterkeyhint="search" autocomplete="off" /></div>
      <button type="button" class="btn ghost small" onClick=${onPin}><${Icon} name="map" size=${16} />Pin on map</button>
    </div>
    ${state && html`<p class="field-hint">${state}</p>`}
    ${results && results.length > 0 && html`<ul class="results">${results.map((r, i) => html`<li key=${i}><button type="button" onClick=${() => { onChange({ name: r.name, address: r.address, lat: r.lat, lon: r.lon }); setQ(''); setResults(null) }}>
      <b>${r.name}</b><small>${[r.kind, r.address].filter(Boolean).join(' · ')}</small></button></li>`)}</ul>`}
  </div>`
}

// ── add / edit ──────────────────────────────────────────────────────────────
export function Editor({ app, id, draft, onClose }) {
  const existing = id ? S.get(id) : null
  const init = useMemo(() => {
    const d = existing ? existing.data : {}
    const base = { type: 'visit', cat: 'attraction', title: '', date: app.date, start: '', dur: 60, plan: 'flexible', notes: '', hours: '', price: '', resTime: '', link: '', ticket: '', meal: '', mode: 'train', line: '', ...d, ...(draft || {}) }
    return {
      ...base,
      when: base.type === 'stay' || base.type === 'transport' ? 'time' : !base.date ? 'idea' : base.start ? 'time' : 'day',
      fromName: base.from?.name || '', toName: base.to?.name || '',
      depDate: dayPart(base.dep) || base.date || app.date, depTime: clock(base.dep), arrDate: dayPart(base.arr) || dayPart(base.dep) || base.date || app.date, arrTime: clock(base.arr),
      stayFrom: base.type === 'stay' ? base.from : app.date, stayTo: base.type === 'stay' ? base.to : addDays(app.date, 1),
      platform: base.details?.platform || '', stop: base.details?.stop || '', seat: base.details?.seat || '', checkin: base.details?.checkin || '', boarding: base.details?.boarding || '',
      booking: base.details?.booking || '', cabin: base.details?.cabin || '', checkout: base.details?.checkout || '',
      onboardSet: base.onboard,
    }
  }, [])
  const [f, setF] = useState(init)
  const [more, setMore] = useState(!!(existing && (init.notes || init.hours || init.link || init.ticket || init.price || init.resTime || init.platform)))
  const [error, setError] = useState('')
  const set = patch => { setF(x => ({ ...x, ...patch })); setError('') }
  const kind = f.type === 'transport' ? 'transport' : f.type === 'stay' ? 'stay' : f.type === 'task' ? 'task' : f.cat
  const kinds = [...CATS, { id: 'transport', label: 'Transport', icon: 'train' }, { id: 'stay', label: 'Stay', icon: 'stay' }]
  const pickKind = k => {
    if (k === 'transport') set({ type: 'transport', when: 'time', plan: f.plan === 'flexible' && !existing ? 'booked' : f.plan })
    else if (k === 'stay') set({ type: 'stay', when: 'time' })
    else set({ type: 'visit', cat: k, when: f.when })
  }
  const isVisit = f.type === 'visit'
  const timed = isVisit && f.when === 'time' && isTime(f.start) && f.date
  const fit = useMemo(() => (timed ? checkFit(app.model, { type: 'visit', cat: f.cat, title: f.title, date: f.date, start: f.start, dur: f.dur, place: f.place, onboard: f.onboardSet }, id) : null), [timed, f.cat, f.date, f.start, f.dur, f.place, f.onboardSet, app.model])
  const insideJourney = timed && app.model.journeys.find(j => fit && fit.startMs >= j.s && fit.endMs <= j.e)

  const pin = () => app.pickOnMap(place => app.open({ type: 'edit', id, draft: { ...snapshot(), place: { ...(f.place || {}), ...place } } }))
  const snapshot = () => ({ ...f })

  function save() {
    const title = f.title.trim() || (f.place?.name || '').trim()
    if (!title) return setError('Give it a name.')
    let data
    const details = clean({ ...(existing?.data.details || {}), platform: f.platform.trim(), stop: f.stop.trim(), seat: f.seat.trim(), checkin: f.checkin.trim(), boarding: f.boarding.trim(), booking: f.booking.trim(), cabin: f.cabin.trim(), checkout: f.checkout.trim() })
    const common = clean({ notes: f.notes.trim(), hours: f.hours.trim(), price: f.price === '' ? '' : Math.max(0, +f.price || 0), resTime: isTime(f.resTime) ? f.resTime : '', link: safeUrl(f.link) || '', ticket: safeUrl(f.ticket) || '', details })
    if ((f.link && !safeUrl(f.link)) || (f.ticket && !safeUrl(f.ticket))) return setError('Links must start with https://')
    const keep = existing ? existing.data : {}
    if (f.type === 'transport') {
      if (!isDate(f.depDate) || !isTime(f.depTime) || !isDate(f.arrDate) || !isTime(f.arrTime)) return setError('A journey needs a departure and an arrival time.')
      const dep = `${f.depDate}T${f.depTime}`, arr = `${f.arrDate}T${f.arrTime}`
      if (toMs(arr) <= toMs(dep)) return setError('The arrival must be after the departure.')
      let stops = keep.stops
      if (stops && keep.dep && (keep.dep !== dep || keep.arr !== arr)) {
        const delta = toMs(dep) - toMs(keep.dep), last = stops.length - 1
        stops = stops.map((s, i) => { const o = { ...s }; if (s.arr) o.arr = i === last ? arr : localOf(toMs(s.arr) + delta); if (s.dep) o.dep = i === 0 ? dep : localOf(toMs(s.dep) + delta); return o })
      }
      data = { ...keep, ...common, type: 'transport', title, mode: f.mode, line: f.line.trim(), plan: f.plan === 'booked' ? 'booked' : 'flexible', dep, arr,
        from: { ...(keep.from || {}), name: f.fromName.trim() || keep.from?.name || 'Start' }, to: { ...(keep.to || {}), name: f.toName.trim() || keep.to?.name || 'End' }, status: keep.status || 'planned', sort: keep.sort ?? Date.now() / 1000 }
      if (stops) data.stops = stops
      delete data.date; delete data.start
    } else if (f.type === 'stay') {
      if (!isDate(f.stayFrom) || !isDate(f.stayTo) || f.stayTo < f.stayFrom) return setError('Check the stay dates.')
      data = { ...keep, ...common, type: 'stay', title, from: f.stayFrom, to: f.stayTo, place: f.place || { name: title }, status: keep.status || 'planned' }
    } else {
      const date = f.when === 'idea' ? null : f.date
      const start = f.when === 'time' ? f.start : ''
      if (f.when === 'time' && !isTime(start)) return setError('Set a start time, or choose "Any time".')
      data = { ...keep, ...common, type: 'visit', cat: f.cat, title, date, plan: f.plan === 'booked' ? 'booked' : date ? 'flexible' : 'idea', status: keep.status || 'planned', sort: keep.sort ?? Date.now() / 1000 }
      if (start) { data.start = start; data.dur = Math.max(1, +f.dur || 60) } else { delete data.start; data.dur = Math.max(1, +f.dur || 60) }
      if (f.place && (f.place.name || hasCoords(f.place))) data.place = clean(f.place); else delete data.place
      if (f.meal) data.meal = f.meal; else delete data.meal
      if (f.onboardSet === true || f.onboardSet === false) data.onboard = f.onboardSet; else delete data.onboard
      if (f.optional && !existing) data.optional = true
      for (const k of ['from', 'to', 'dep', 'arr', 'mode', 'line', 'stops', 'route', 'board']) delete data[k]
    }
    for (const k of ['notes', 'hours', 'price', 'resTime', 'link', 'ticket', 'details']) if (!(k in common)) delete data[k]
    if (f.hidden) data.hidden = true; else delete data.hidden
    const newId = id || S.newId('e')
    S.change(existing ? `Saved “${title}”` : `Added “${title}”`, () => S.put(newId, 'entry', data), { quiet: !!existing })
    onClose()
    if (!existing) { if (data.date && data.date !== app.date) app.goDate(data.date); S.showToast(`Added “${title}”${data.start ? ` · ${data.start}–${addMinutes(data.start, data.dur)}` : data.date ? '' : ' to the shortlist'}`, { undo: true }) }
  }

  return html`<form class="editor" onSubmit=${e => { e.preventDefault(); save() }}>
    <${Chips} options=${kinds} value=${kind} onChange=${pickKind} cls="wrap" />
    <${Field} label=${f.type === 'transport' ? 'Name' : 'What'}>
      <input value=${f.title} onInput=${e => set({ title: e.target.value })} placeholder=${f.type === 'transport' ? 'e.g. Bus to the harbour' : f.type === 'stay' ? 'e.g. Hotel name' : FOOD_CATS.has(f.cat) ? 'e.g. Lunch, or the restaurant name' : 'e.g. Museum, viewpoint, a walk'} autofocus=${!existing && !f.title} enterkeyhint="done" />
    <//>

    ${f.type === 'transport' && html`
      <${Chips} options=${MODES} value=${f.mode} onChange=${mode => set({ mode })} />
      <div class="grid2">
        <${Field} label="From"><input value=${f.fromName} onInput=${e => set({ fromName: e.target.value })} /><//>
        <${Field} label="To"><input value=${f.toName} onInput=${e => set({ toName: e.target.value })} /><//>
        <${Field} label="Departure"><div class="dt"><${DateSelect} app=${app} value=${f.depDate} onChange=${v => set({ depDate: v, arrDate: f.arrDate < v ? v : f.arrDate })} /><${TimeInput} value=${f.depTime} onChange=${v => set({ depTime: v })} label="Departure time" /></div><//>
        <${Field} label="Arrival"><div class="dt"><${DateSelect} app=${app} value=${f.arrDate} onChange=${v => set({ arrDate: v })} /><${TimeInput} value=${f.arrTime} onChange=${v => set({ arrTime: v })} label="Arrival time" /></div><//>
        <${Field} label="Line or ship"><input value=${f.line} onInput=${e => set({ line: e.target.value })} placeholder="Line number or ship name" /><//>
      </div>
      ${existing?.data.stops && html`<p class="field-hint">Changing the departure moves the intermediate timetable references by the same amount. The traced route stays as it is.</p>`}`}

    ${f.type === 'stay' && html`<div class="grid2">
      <${Field} label="First night"><${DateSelect} app=${app} value=${f.stayFrom} onChange=${v => set({ stayFrom: v })} /><//>
      <${Field} label="Check-out day"><${DateSelect} app=${app} value=${f.stayTo} onChange=${v => set({ stayTo: v })} /><//>
    </div>`}

    ${f.type !== 'transport' && html`<${PlaceSearch} app=${app} value=${f.place} onChange=${place => set({ place, title: f.title || place?.name || '' })} onPin=${pin} />`}

    ${isVisit && html`
      <div class="when">
        <span class="field-label">When</span>
        <${Chips} cls="wrap" options=${[{ id: 'time', label: 'At a time' }, { id: 'day', label: 'Any time that day' }, { id: 'idea', label: 'Idea, no date yet' }]} value=${f.when} onChange=${when => set({ when, date: when === 'idea' ? f.date : (f.date || app.date), start: when === 'time' && !f.start ? (suggestStart(app.model, f.date || app.date, +f.dur || 60, dateOf(app.T) === (f.date || app.date) ? app.T : null) || '12:00') : f.start })} />
        ${f.when !== 'idea' && html`<div class="dt">
          <${DateSelect} app=${app} value=${f.date} onChange=${date => set({ date })} />
          ${f.when === 'time' && html`<${TimeInput} value=${f.start} onChange=${v => set({ start: v })} label="Start time" />`}
        </div>`}
        ${f.when === 'time' && html`
          <span class="field-label">Time to spend there</span>
          <${DurationPicker} value=${f.dur} onChange=${dur => set({ dur })} />
          ${isTime(f.start) && html`<p class="endline">Ends <b>${addMinutes(f.start, +f.dur || 60)}</b></p>`}
          <${FitNote} fit=${fit} />
          ${insideJourney && html`<label class="check"><input type="checkbox" checked=${fit?.onboardOf ? true : f.onboardSet === true} onChange=${e => set({ onboardSet: e.target.checked ? true : false })} /> Happens on board ${insideJourney.line || insideJourney.title}</label>`}`}
      </div>
      ${FOOD_CATS.has(f.cat) && html`<${Chips} options=${[{ id: '', label: 'No meal type' }, ...MEALS]} value=${f.meal || ''} onChange=${meal => set({ meal })} cls="wrap" />`}`}

    <label class="check"><input type="checkbox" checked=${f.plan === 'booked'} onChange=${e => set({ plan: e.target.checked ? 'booked' : 'flexible' })} /> Confirmed booking (its time is fixed)</label>
    <p class="field-hint tight">Adding a link does not confirm anything. Tick this only when the booking is real.</p>

    <button type="button" class="disclose" aria-expanded=${more} onClick=${() => setMore(!more)}><${Icon} name=${more ? 'up' : 'down'} size=${16} />${more ? 'Fewer details' : 'More details: notes, hours, links, price'}</button>
    ${more && html`<div class="stack">
      <${Field} label="Notes"><textarea rows="3" value=${f.notes} onInput=${e => set({ notes: e.target.value })}></textarea><//>
      ${f.type !== 'transport' && html`<${Field} label="Opening hours" hint="Write what you checked and when. Nothing here is verified by the planner."><input value=${f.hours} onInput=${e => set({ hours: e.target.value })} placeholder="e.g. 10:00–16:00, checked 24.12" /><//>`}
      ${f.type !== 'transport' && html`<${Field} label="Address"><input value=${f.place?.address || ''} onInput=${e => set({ place: { ...(f.place || {}), address: e.target.value } })} /><//>`}
      <div class="grid2">
        <${Field} label="Reservation time"><${TimeInput} value=${f.resTime} onChange=${v => set({ resTime: v })} /><//>
        <${Field} label="Price (NOK)"><input type="number" inputmode="decimal" min="0" value=${f.price} onInput=${e => set({ price: e.target.value })} /><//>
      </div>
      <${Field} label="Booking link"><input type="url" inputmode="url" value=${f.link} onInput=${e => set({ link: e.target.value })} placeholder="https://" /><//>
      <${Field} label="Ticket link" hint="Tickets behind a login may not open without a signal."><input type="url" inputmode="url" value=${f.ticket} onInput=${e => set({ ticket: e.target.value })} placeholder="https://" /><//>
      <div class="grid2">
        <${Field} label="Platform or track"><input value=${f.platform} onInput=${e => set({ platform: e.target.value })} /><//>
        <${Field} label="Bus stop"><input value=${f.stop} onInput=${e => set({ stop: e.target.value })} /><//>
        <${Field} label="Seats or preferred side"><input value=${f.seat} onInput=${e => set({ seat: e.target.value })} placeholder="e.g. left, facing forward" /><//>
        <${Field} label="Check-in"><input value=${f.checkin} onInput=${e => set({ checkin: e.target.value })} /><//>
        <${Field} label="Latest boarding"><input value=${f.boarding} onInput=${e => set({ boarding: e.target.value })} /><//>
        <${Field} label="Check-out"><input value=${f.checkout} onInput=${e => set({ checkout: e.target.value })} /><//>
        <${Field} label="Booking reference"><input value=${f.booking} onInput=${e => set({ booking: e.target.value })} /><//>
        <${Field} label="Seats or cabin note"><input value=${f.cabin} onInput=${e => set({ cabin: e.target.value })} /><//>
      </div>
    </div>`}
    ${existing && html`<div class="editmore">
      <label class="check"><input type="checkbox" checked=${!!f.hidden} onChange=${e => set({ hidden: e.target.checked })} /> Hide from the review and the map</label>
      <p class="field-hint tight">Nothing is removed. Hidden items are listed under More, where they can be shown again.</p>
      <${ConfirmButton} label="Delete" confirm="Tap again to delete for good" icon="trash" cls="btn ghost danger" onConfirm=${() => { S.change(`Deleted “${f.title || existing.data.title}”`, () => S.remove(id)); onClose(); app.close() }} />
    </div>`}
    ${error && html`<p class="formerror" role="alert"><${Icon} name="alert" size=${16} />${error}</p>`}
    <div class="formfoot">
      <button type="button" class="btn ghost" onClick=${onClose}>Cancel</button>
      <button type="submit" class="btn primary">${existing ? 'Save' : fit && !fit.ok ? 'Add anyway' : 'Add'}</button>
    </div>
  </form>`
}

// ── move ────────────────────────────────────────────────────────────────────
export function MoveBody({ app, id, schedule, target, onClose }) {
  const e = app.model.byId.get(id)
  if (!e) return html`<p>That item no longer exists.</p>`
  const startDate = target?.date !== undefined ? target.date : (e.date || e.forDate || app.date)
  const [date, setDate] = useState(startDate)
  const [timedOn, setTimedOn] = useState(target ? !!target.start : (schedule || e.s !== null))
  const [start, setStart] = useState(() => target?.start || (e.s !== null && !schedule ? timeOf(e.s) : suggestStart(app.model, startDate, e.dur || 60, dateOf(app.T) === startDate ? app.T : null) || '12:00'))
  const [dur, setDur] = useState(e.dur || 60)
  const [push, setPush] = useState(false)
  const timed = !!date && timedOn && isTime(start)
  const plan = useMemo(() => (timed ? planMove(app.model, { ...e, dur }, { date, start }, push) : null), [timed, date, start, dur, push, app.model])
  const same = (e.date || null) === (date || null) && ((e.s !== null && timed && timeOf(e.s) === start && e.dur === dur) || (e.s === null && !timed))
  const apply = () => {
    const title = e.title
    const label = !date ? `Moved “${title}” to the shortlist` : timed ? `“${title}” ${fmtDate(date).slice(0, 5)} ${start}–${addMinutes(start, dur)}` : `Moved “${title}” to ${fmtDate(date)}`
    S.change(label, () => {
      const patch = { date: date || null, start: timed ? start : undefined, dur, plan: !date ? 'idea' : (e.plan === 'idea' || !e.plan ? 'flexible' : e.plan) }
      S.patch(id, patch)
      if (push && plan) for (const s of plan.movable) S.patch(s.id, { start: s.start })
    })
    onClose()
    if (date && date !== app.date && app.tab === 'today') app.goDate(date)
  }
  return html`<div class="stack">
    <p class="mute">${e.s !== null ? `Now: ${dayLabel(e.date)} ${timeOf(e.s)}–${timeOf(e.e)}` : e.date ? `Now: ${dayLabel(e.date)}, no time set` : 'Now: on the shortlist, no date'}</p>
    <${Field} label="Day"><${DateSelect} app=${app} value=${date} onChange=${d => { setDate(d); if (!d) setTimedOn(false) }} allowNone=${true} /><//>
    ${date && html`<${Chips} options=${[{ id: 'time', label: 'At a time' }, { id: 'day', label: 'Any time that day' }]} value=${timedOn ? 'time' : 'day'} onChange=${v => setTimedOn(v === 'time')} />`}
    ${date && timedOn && html`
      <${Field} label="Start"><${TimeInput} value=${start} onChange=${v => setStart(v)} /><//>
      <span class="field-label">Time to spend there</span>
      <${DurationPicker} value=${dur} onChange=${setDur} />
      ${plan && html`<${FitNote} fit=${plan.fit} issues=${plan.issues} />`}
      ${plan && plan.shifts.length > 0 && html`<div class="shifts">
        ${plan.movable.length > 0 && html`<label class="check"><input type="checkbox" checked=${push} onChange=${ev => setPush(ev.target.checked)} /> Push later flexible plans back to make room</label>`}
        <ul>${plan.shifts.map(s => html`<li key=${s.id} class=${s.fixed ? 'fixed' : ''}>${s.fixed ? html`<b>${s.title}</b> ${s.from} is booked and stays where it is.` : s.crossesMidnight ? html`<b>${s.title}</b> ${s.from} cannot be pushed past midnight.` : html`<b>${s.title}</b> ${s.from} ${push ? html`→ <b>${s.to}</b>` : `would move to ${s.to}`}`}</li>`)}</ul>
      </div>`}`}
    <p class="field-hint">Booked trains, buses, boats and reservations are never moved by this. Undo is offered afterwards.</p>
    <div class="formfoot">
      <button class="btn ghost" onClick=${onClose}>Cancel</button>
      <button class="btn primary" disabled=${same || (!!date && timedOn && !isTime(start))} onClick=${apply}>${plan && !plan.ok ? 'Move anyway' : date ? (schedule && e.s === null ? 'Set time' : 'Move') : 'Move to shortlist'}</button>
    </div>
  </div>`
}

// ── shore leave ─────────────────────────────────────────────────────────────
export function ShoreBody({ app, id, stopName, onClose }) {
  const e = app.model.byId.get(id), doc = S.get(id)
  const stop = e?.stops.find(s => s.name === stopName)
  if (!e || !stop) return html`<p>That port call no longer exists.</p>`
  const sh = shoreInfo(app.model, e, stop)
  const [time, setTime] = useState(timeOf(sh.allAboardMs))
  const [buffer, setBuffer] = useState(sh.bufferMin)
  const [confirmed, setConfirmed] = useState(sh.confirmed)
  const late = isTime(time) && toMs(`${dateOf(stop.depMs)}T${time}`) >= stop.depMs
  const save = () => {
    const stops = doc.data.stops.map(s => (s.name === stopName ? { ...s, shore: { ...(s.shore || {}), allAboard: time, bufferMin: Math.max(0, +buffer || 0), confirmed } } : s))
    S.change(`All aboard ${time} in ${stopName}`, () => S.patch(id, { stops }))
    onClose()
  }
  return html`<div class="stack">
    <p>${e.vehicle || e.title} is scheduled in <b>${stop.name}</b> from ${timeOf(stop.arrMs)} to ${timeOf(stop.depMs)}: a port window of ${fmtDur((stop.depMs - stop.arrMs) / 60000)}. These are timetable references.</p>
    <p class="note"><${Icon} name="info" size=${16} />${timeOf(stop.depMs)} is when the ship sails, not the last safe boarding time. Set the all-aboard time from what the crew announces. Their instructions always take priority.</p>
    <div class="grid2">
      <${Field} label="All aboard"><${TimeInput} value=${time} onChange=${v => setTime(v)} /><//>
      <${Field} label="Spare time before it (min)"><input type="number" inputmode="numeric" min="0" max="120" step="5" value=${buffer} onInput=${ev => setBuffer(ev.target.value)} /><//>
    </div>
    ${late && html`<p class="formerror"><${Icon} name="alert" size=${16} />That is not before the ${timeOf(stop.depMs)} sailing.</p>`}
    <label class="check"><input type="checkbox" checked=${confirmed} onChange=${ev => setConfirmed(ev.target.checked)} /> This is the time the crew gave us</label>
    ${stop.shore?.note && html`<p>${stop.shore.note}</p>`}
    <p class="field-hint">The return walk is added from the last place planned ashore, so "head back by" moves with the shore plan.</p>
    <div class="formfoot"><button class="btn ghost" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!isTime(time) || late} onClick=${save}>Save</button></div>
  </div>`
}

// ── details ─────────────────────────────────────────────────────────────────
export function EntryDetail({ app, id, onClose }) {
  const e = app.model.byId.get(id)
  const [showStops, setShowStops] = useState(false)
  if (!e) return html`<p class="empty">That item was removed.</p>`
  const { T, model } = app
  const route = e.route ? model.routes.get(e.route) : null
  const issues = e.s !== null ? issuesFor(model, e) : []
  const oi = e.type === 'visit' && e.active ? openIssue(e) : null
  if (oi) issues.push(oi)
  const badge = planLabel(e)
  const ticket = safeUrl(e.ticket), link = safeUrl(e.link)
  const place = e.type === 'transport' ? null : e.place
  const setStatus = status => { S.change(`${status === 'planned' ? 'Reopened' : status[0].toUpperCase() + status.slice(1)}: “${e.title}”`, () => S.patch(id, { status })); if (status !== 'done' && status !== 'planned') onClose() }
  const setDelay = d => S.patch(id, { delay: Math.max(0, d) || undefined })
  const D = e.details || {}
  const money = v => `${Number(v).toLocaleString('en-GB')} NOK`
  const links = (Array.isArray(e.links) ? e.links : []).map(l => ({ label: l.label, url: safeUrl(l.url) })).filter(l => l.url)
  const seq = e.s !== null ? sequence(model) : []
  const at = seq.findIndex(x => x.id === id)
  const prevE = at > 0 ? seq[at - 1] : null, nextE = at >= 0 && at < seq.length - 1 ? seq[at + 1] : null
  const walkRoute = e.board?.walk ? model.routes.get(e.board.walk) : null
  const quality = r => (r.quality === 'operator' ? 'Verified' : r.quality === 'historic-track' ? 'Approximation' : r.quality === 'routed' ? 'Routed on paths' : 'Direct line')
  return html`<div class="detail">
    <div class="detail-top">
      <span class=${`detail-ic ${e.type === 'transport' ? `mode-${e.mode}` : `cat-${e.cat || e.type}`}`}><${Icon} name=${entryIcon(e)} size=${22} /></span>
      <div>
        <p class="kicker">${app.over && aboutOf(e)?.kind ? aboutOf(e).kind : html`${catLabel(e)}${e.line && e.type === 'transport' && e.line !== catLabel(e) ? ` · ${e.line}` : ''}${e.operator ? ` · ${e.operator}` : ''}`}</p>
        ${e.type === 'transport' && e.s !== null && html`<p class="detail-times"><b>${timeOf(e.s)}</b> ${e.from?.name}${e.from?.detail ? html` <small>${e.from.detail}</small>` : ''}<br /><b>${timeOf(e.e)}</b> ${e.to?.name}${e.to?.detail ? html` <small>${e.to.detail}</small>` : ''}${dateOf(e.e) !== dateOf(e.s) ? html` <small>${fmtDate(dateOf(e.e))}</small>` : ''}</p>
          <p class="mute">${weekday(e.date)} ${fmtDate(e.date)} · ${fmtDur(e.dur)}${e.group ? ` · ${e.group}, leg ${e.leg}` : ''}</p>`}
        ${e.type === 'visit' && html`<p class="detail-times">${e.s !== null ? html`<b>${timeOf(e.s)}–${timeOf(e.e)}</b> · ${fmtDur(e.dur)}` : e.date ? (app.over ? '' : 'Any time that day') : 'No date yet'}</p>
          <p class="mute">${e.date ? `${weekday(e.date)} ${fmtDate(e.date)}` : e.area ? `Idea for ${e.area}` : 'Shortlist'}${e.onboardOf ? ` · on board ${e.onboardOf.title}` : ''}</p>`}
        ${e.type === 'stay' && html`<p class="detail-times">${fmtDate(e.from)} → ${fmtDate(e.to)}</p>`}
        ${e.type === 'task' && html`<p class="mute">${e.date ? `${weekday(e.date)} ${fmtDate(e.date)}` : ''}${e.start ? ` · ${e.start}` : ''}</p>`}
        <div class="row-tags">${badge && !(app.over && badge.text === 'Done') && html`<span class=${`badge ${badge.cls}`}>${badge.text}</span>`}${e.type === 'visit' && !app.over && html`<${Rank} n=${rankOf(e)} />`}${S.isPending(id) && html`<span class="badge wait">not sent yet</span>`}</div>
      </div>
    </div>

    ${e.scene && html`<${Scene} kind=${e.scene} label=${e.place?.name || e.title} />`}
    ${app.over && aboutOf(e) && html`<section class="detail-sec"><${About} e=${e} bare=${true} /></section>`}
    ${(e.legs || e.travel || e.xnote) && html`<section class="detail-sec">
      ${e.xnote && html`<p>${e.xnote}</p>`}
      ${e.legs && html`<h3>How we went</h3><ol class="legs">${e.legs.map((l, i) => html`<li key=${i}><${Icon} name=${l.stop ? 'pin' : l.mode} size=${15} /><span>${l.stop ? l.name : html`<b>${l.name || (l.mode === 'boat' ? 'Boat' : 'Bus')}</b> · ${l.from} → ${l.to}`}</span></li>`)}</ol>`}
      ${e.travel && html`<p><b>${e.travel.mode === 'bus' ? 'Bus' : 'Ride'}${e.travel.line ? ` ${e.travel.line}` : ''}</b> · ${e.travel.from} → ${e.travel.to}</p>`}
      ${e.xsrc && html`<p class="field-hint">${e.xsrc}</p>`}
    </section>`}
    ${!app.over && issues.length > 0 && html`<ul class="issues block">${issues.map((i, k) => html`<li key=${k} class=${i.level}><${Icon} name="alert" size=${16} />${i.msg}</li>`)}</ul>`}

    ${e.type === 'transport' && e.board && !app.over && html`<section class="detail-sec">
      <h3>Boarding</h3>
      <p><b>${e.board.place?.name}</b>${e.board.walkMin ? ` · ${fmtDur(e.board.walkMin)} walk from the previous arrival` : ''} · be there ${fmtDur(e.board.bufferMin ?? model.cfg.bufferMin)} before${e.board.target ? ` · safer target ${e.board.target}` : ''}</p>
      ${e.board.text && html`<p>${e.board.text}</p>`}
      ${hasCoords(e.board.place) && !app.over && html`<button class="btn small" onClick=${() => app.open({ type: 'directions', place: e.board.place })}><${Icon} name="directions" size=${16} />Directions to boarding</button>`}
    </section>`}
    ${e.arrive && !app.over && html`<section class="detail-sec"><h3>On arrival</h3><p>${e.arrive}</p></section>`}
    ${!app.over && (D.platform || D.stop || D.seat || D.checkin || D.checkout || D.boarding || D.booking || D.cabin || e.resTime || (app.money && e.price !== undefined) || e.headsign) && html`<dl class="facts">
      ${e.headsign && e.type === 'transport' && html`<div><dt>Destination shown</dt><dd>${e.headsign}</dd></div>`}
      ${D.platform && html`<div><dt>Platform</dt><dd>${D.platform}</dd></div>`}
      ${D.stop && html`<div><dt>Stop</dt><dd>${D.stop}</dd></div>`}
      ${D.seat && html`<div><dt>Seats</dt><dd>${D.seat}</dd></div>`}
      ${D.checkin && html`<div><dt>Check-in</dt><dd>${D.checkin}</dd></div>`}
      ${D.checkout && html`<div><dt>Check-out</dt><dd>${D.checkout}</dd></div>`}
      ${D.boarding && html`<div><dt>Latest boarding</dt><dd>${D.boarding}</dd></div>`}
      ${D.cabin && html`<div><dt>${e.mode === 'ship' ? 'Cabin' : 'Seating'}</dt><dd>${D.cabin}</dd></div>`}
      ${D.booking && html`<div><dt>Booking</dt><dd>${D.booking}</dd></div>`}
      ${e.resTime && html`<div><dt>Reservation</dt><dd>${e.resTime}</dd></div>`}
      ${app.money && e.price !== undefined && html`<div><dt>Price</dt><dd>${money(e.price)}${e.priceNote ? html` <span class="mute">${e.priceNote}</span>` : ''}</dd></div>`}
    </dl>`}
    ${place && (place.name || place.address) && html`<section class="detail-sec">
      <h3>Place</h3>
      <p><b>${place.name}</b>${place.address ? html`<br />${place.address}` : ''}${!hasCoords(place) ? html`<br /><span class="mute">No pin on the map yet.</span>` : ''}</p>
      ${e.hours && !app.over && html`<p><span class="mute">Opening hours as noted:</span> ${e.hours}</p>`}
      ${hasCoords(place) && html`<div class="btnrow">${!app.over && html`<button class="btn small" onClick=${() => app.open({ type: 'directions', place })}><${Icon} name="directions" size=${16} />Directions</button>`}
        <button class="btn small ghost" onClick=${() => { onClose(); app.showOnMap({ ...place, name: e.title || place.name }, placeFor(e)?.track) }}><${Icon} name="map" size=${16} />Show on map</button></div>`}
    </section>`}
    ${app.money && e.type !== 'task' && (!app.over || app.spent?.sums[e.id] || (app.spent?.covered[e.id] || []).length > 0) && (() => { const o = app.spent?.sums[e.id], also = app.spent?.covered[e.id] || []; return html`<section class="detail-sec">
      <h3>Spent here${o ? html` <span class="count">${money(o.sum)}</span>` : ''}</h3>
      ${o && html`<ul class="spent-here">${o.items.map(x => html`<li key=${x.id}><span>${x.title}${x.guessed ? html` <span class="mute">(matched by its name)</span>` : ''}</span><b>${money(x.amount)}</b></li>`)}</ul>`}
      ${also.map(x => html`<p key=${x.id} class="mute">Covered by “${x.title}” (${money(x.amount)}), which is counted under ${app.model.byId.get(x.refs[0])?.title || 'another item'}.</p>`)}
      ${!o && !also.length && html`<p class="mute">Nothing matched with this.</p>`}
      ${!app.over && html`<div class="btnrow"><button class="btn small ghost" onClick=${() => app.open({ type: 'costs', preset: { ref: e.id, date: e.date || (e.type === 'stay' ? e.from : app.date) } })}><${Icon} name="plus" size=${16} />Add an expense here</button></div>`}
    </section>` })()}
    ${e.type === 'visit' && html`<${Safe}><${AboutPlace} app=${app} e=${e} /><//>`}
    ${e.notes && !app.over && html`<section class="detail-sec"><h3>Notes</h3><p class="pre">${e.notes}</p></section>`}
    ${e.notes && app.over && html`<details class="plan-note"><summary>Note written while planning</summary><p class="pre">${e.notes}</p></details>`}
    ${(ticket || link) && html`<div class="btnrow">
      ${ticket && html`<a class="btn" href=${ticket} target="_blank" rel="noopener"><${Icon} name="ticket" size=${17} />Open ticket</a>`}
      ${link && html`<a class="btn ghost" href=${link} target="_blank" rel="noopener"><${Icon} name="link" size=${17} />Booking page</a>`}
    </div>`}
    ${links.length > 0 && html`<div class="linklist">${links.map((l, k) => html`<a key=${k} class="btn ghost" href=${l.url} target="_blank" rel="noopener"><${Icon} name="link" size=${17} />${l.label || l.url}</a>`)}</div>`}
    ${(ticket || link || links.length > 0) && html`<p class="field-hint">A saved link is only a shortcut. It may need a signal to open, and it does not confirm the booking.</p>`}

    ${e.type === 'transport' && e.stops && e.s !== null && html`<section class="detail-sec">
      <button class="disclose" aria-expanded=${showStops} onClick=${() => setShowStops(!showStops)}><${Icon} name=${showStops ? 'up' : 'down'} size=${16} />Timetable · ${e.stops.length} points</button>
      ${showStops && html`<ol class="stops full">${e.stops.map((s, i) => html`<li key=${i} class=${(i === 0 ? e.s : s.arrMs) <= T ? 'passed' : ''}>
        <span class="t">${i === 0 ? timeOf(e.s) : timeOf(s.arrMs)}${i > 0 && i < e.stops.length - 1 && s.depMs > s.arrMs ? `–${timeOf(s.depMs)}` : ''}</span>
        <span>${s.name}${s.quay ? html` <i>${s.quay}</i>` : ''}${s.plat ? html` <i>track ${s.plat}</i>` : ''}${s.timing ? html` <i>passing</i>` : ''}${s.shore ? html` <i>shore time</i>` : ''}${dateOf(s.arrMs) !== dateOf(e.s) && i > 0 ? html` <i>${fmtDate(dateOf(s.arrMs)).slice(0, 5)}</i>` : ''}</span></li>`)}</ol>`}
    </section>`}
    ${e.type === 'transport' && e.s !== null && !app.over && html`<${Safe}><${Live} app=${app} e=${e} /><//><${Safe}><${SeaState} app=${app} j=${e} /><//>`}
    ${e.type === 'transport' && e.s !== null && html`<${Safe}><${Scenery} app=${app} e=${e} /><//>`}
    ${e.type === 'transport' && !app.over && html`<section class="detail-sec source">
      <h3>Route on the map</h3>
      ${route ? html`<p><span class=${`q ${route.quality}`}>${quality(route)}</span> ${route.km} km. ${route.src}.</p>${route.note && html`<p>${route.note}</p>`}`
        : html`<p><span class="q gap">Not traced</span> No route line is drawn for this journey. The map shows only its known stops, never a straight line between them.</p>`}
      ${walkRoute && html`<p class="mute">Walk to boarding: ${walkRoute.name}, ${Math.round(walkRoute.km * 1000)} m. ${walkRoute.src}.</p>`}
    </section>`}

    ${e.type === 'transport' && e.s !== null && !app.over && html`<section class="detail-sec">
      <h3>Running late?</h3>
      <div class="stepper"><button class="btn small ghost" onClick=${() => setDelay((e.delay || 0) - 5)} disabled=${!(e.delay > 0)} aria-label="5 minutes less">−5</button>
        <span><b>${e.delay > 0 ? `+${e.delay} min` : 'On time'}</b>${e.delay > 0 ? ` · estimated arrival ${timeOf(e.eEst)}` : ''}</span>
        <button class="btn small ghost" onClick=${() => setDelay((e.delay || 0) + 5)} aria-label="5 minutes more">+5</button></div>
      <p class="field-hint">A delay changes the estimates and warns about a threatened connection. It never changes another booking.</p>
    </section>`}

    ${!app.over && (prevE || nextE) && html`<div class="navrow">
      <button class="btn ghost" disabled=${!prevE} onClick=${() => prevE && app.openEntry(prevE.id)} aria-label=${prevE ? `Previous: ${prevE.title}` : 'No earlier step'}><${Icon} name="left" size=${17} />Previous</button>
      <button class="btn" disabled=${!nextE} onClick=${() => nextE && app.openEntry(nextE.id)} aria-label=${nextE ? `Next: ${nextE.title}` : 'No later step'}>Next<${Icon} name="right" size=${17} /></button>
    </div>
    ${nextE && html`<p class="field-hint">Next: ${nextE.title}, ${fmtDate(nextE.date).slice(0, 5)} ${timeOf(nextE.s)}</p>`}`}
    <section class="detail-actions">
      ${app.over ? html`
      ${e.type === 'visit' && html`<div class="statusrow" role="group" aria-label="Did we go">
        <button class=${`chip ${e.status !== 'skipped' && e.status !== 'cancelled' ? 'on' : ''}`} onClick=${() => S.change(`We went: “${e.title}”`, () => S.patch(id, { status: 'done' }))}><${Icon} name="check" size=${16} />We went</button>
        <button class=${`chip ${e.status === 'skipped' ? 'on' : ''}`} onClick=${() => S.change(`Did not go: “${e.title}”`, () => S.patch(id, { status: 'skipped' }))}>Did not go</button>
      </div>`}
      <div class="btnrow wrap"><button class="btn ghost" onClick=${() => app.open({ type: 'edit', id })}><${Icon} name="edit" size=${17} />Correct the details</button></div>` : html`
      ${e.type !== 'stay' && html`<div class="statusrow" role="group" aria-label="Status">
        <button class=${`chip ${e.status === 'done' || e.did ? 'on' : ''}`} onClick=${() => setStatus(e.status === 'done' ? 'planned' : 'done')}><${Icon} name="check" size=${16} />Done</button>
        ${e.type !== 'task' && html`<button class=${`chip ${e.status === 'skipped' ? 'on' : ''}`} onClick=${() => setStatus(e.status === 'skipped' ? 'planned' : 'skipped')}>Skipped</button>
        <button class=${`chip ${e.status === 'cancelled' ? 'on' : ''}`} onClick=${() => setStatus(e.status === 'cancelled' ? 'planned' : 'cancelled')}>Cancelled</button>`}
      </div>`}
      <p class="field-hint">${e.type === 'task' ? 'Tick it when it is done.' : 'What is in the plan counts as done once its time has passed. Mark it skipped if we did not go.'}</p>
      <div class="btnrow wrap">
        <button class="btn" onClick=${() => app.open({ type: 'edit', id })}><${Icon} name="edit" size=${17} />Edit</button>
        ${e.type === 'visit' && html`<button class="btn ghost" onClick=${() => app.open({ type: 'move', id, schedule: e.s === null })}><${Icon} name="move" size=${17} />Move to…</button>`}
        ${e.type !== 'stay' && html`<button class="btn ghost" onClick=${() => { const nid = S.newId('e'); const d = { ...S.get(id).data, status: 'planned', sort: (e.sort ?? 0) + 1 }; if (e.type === 'visit') { delete d.start } S.change(`Duplicated “${e.title}”`, () => S.put(nid, 'entry', d)); if (e.type === 'transport') app.open({ type: 'edit', id: nid }); else onClose() }}><${Icon} name="duplicate" size=${17} />Duplicate</button>`}
        <${ConfirmButton} label="Delete" confirm="Tap again to delete" icon="trash" onConfirm=${() => { S.change(`Deleted “${e.title}”`, () => S.remove(id)); onClose() }} />
      </div>
`}
    </section>
  </div>`
}
