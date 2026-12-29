// The dated plan (every day in one list, with drag and drop), the shortlist,
// the More page and the sign-in screen.
import { html, useRef, useState } from '../vendor/preact-htm.js'
import { Icon, Chips, Field, ConfirmButton, Progress, entryIcon, planLabel, FOOD_CATS, isDone } from './ui.js'
import { timeOf, fmtDate, fmtDur, fmtCountdown, weekday, dateOf } from './time.js'
import { dayPlan } from './engine.js'
import { sortBetween, dropStart } from './logic.js'
import { BASE_OPTIONS } from './map.js'
import * as S from './store.js'
import { Safe, ExtrasBlock } from './views-extra.js'
import { TripNumbers } from './views-road.js'
import { KeptAside } from './views-memo.js'

// ── drag and drop (pointer events, so it works with a thumb) ────────────────
function useDrag(onDrop) {
  const st = useRef(null)
  const clear = () => { document.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach(n => n.classList.remove('drop-before', 'drop-after', 'drop-into')) }
  const locate = (x, y) => {
    const s = st.current
    s.ghost.style.display = 'none'
    const el = document.elementFromPoint(x, y)
    s.ghost.style.display = ''
    if (!el) return null
    const row = el.closest('[data-drop-row]')
    if (row && row !== s.row) { const r = row.getBoundingClientRect(); return { el: row, date: row.dataset.date, id: row.dataset.dropRow, pos: y < r.top + r.height / 2 ? 'before' : 'after' } }
    const day = el.closest('[data-drop-day]')
    if (day) return { el: day, date: day.dataset.dropDay, id: null, pos: 'into' }
    return null
  }
  const move = e => {
    const s = st.current; if (!s) return
    s.ghost.style.transform = `translate(${e.clientX - s.offX}px, ${e.clientY - s.offY}px)`
    clear()
    const t = locate(e.clientX, e.clientY); s.target = t
    if (t) t.el.classList.add(t.pos === 'into' ? 'drop-into' : `drop-${t.pos}`)
    const sc = s.scroller
    if (sc) { const r = sc.getBoundingClientRect(); s.auto = e.clientY < r.top + 70 ? -1 : e.clientY > r.bottom - 70 ? 1 : 0 }
  }
  const finish = commit => {
    const s = st.current; if (!s) return
    st.current = null
    clearInterval(s.timer); clear()
    s.ghost.remove(); s.row.classList.remove('dragging'); document.body.classList.remove('is-dragging')
    s.grip.removeEventListener('pointermove', move); s.grip.removeEventListener('pointerup', s.up); s.grip.removeEventListener('pointercancel', s.cancel)
    if (commit && s.target) onDrop(s.id, s.target)
  }
  return (e, id) => {
    if (e.button !== undefined && e.button > 0) return
    e.preventDefault()
    const grip = e.currentTarget, row = grip.closest('[data-drop-row]')
    const r = row.getBoundingClientRect()
    const ghost = row.cloneNode(true)
    ghost.className += ' drag-ghost'; ghost.style.width = `${r.width}px`; ghost.removeAttribute('data-drop-row')
    document.body.appendChild(ghost)
    row.classList.add('dragging'); document.body.classList.add('is-dragging')
    const s = st.current = { id, row, grip, ghost, offX: e.clientX - r.left, offY: e.clientY - r.top, target: null, auto: 0, scroller: row.closest('.panel-scroll') }
    s.up = () => finish(true); s.cancel = () => finish(false)
    s.timer = setInterval(() => { if (s.auto && s.scroller) s.scroller.scrollBy(0, s.auto * 14) }, 16)
    try { grip.setPointerCapture(e.pointerId) } catch {}
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', s.up); grip.addEventListener('pointercancel', s.cancel)
    move(e)
  }
}

function PlanRow({ app, e, row, date, onGrip }) {
  const journey = e.type === 'transport'
  const b = planLabel(e)
  const draggable = e.type === 'visit'
  return html`<li class=${`prow ${journey ? `journey mode-${e.mode}` : `cat-${e.cat}`} ${e.active ? '' : 'off'} ${isDone(e) && !journey ? 'done' : ''}`} data-drop-row=${e.id} data-date=${date ?? ''}>
    <span class="prow-time">${e.s !== null && row ? (row.startsToday === false ? '···' : timeOf(e.s)) : ''}</span>
    <span class="prow-ic"><${Icon} name=${entryIcon(e)} size=${16} /></span>
    <button class="prow-main" onClick=${() => app.openEntry(e.id)}>
      <span class="row-title">${e.title}</span>
      ${e.s !== null && html`<span class="row-sub">${journey ? `${row && row.endsToday === false ? 'continues' : `arrives ${timeOf(e.e)}`}` : `until ${timeOf(e.e)}`}${e.onboardOf ? ' · on board' : ''}</span>`}
      ${e.s === null && e.area && !date && html`<span class="row-sub">${e.area}</span>`}
    </button>
    ${b && html`<span class=${`badge ${b.cls}`}>${b.text}</span>`}
    ${draggable
      ? html`<button class="grip" aria-label=${`Drag ${e.title} to another time or day. Or use Move to in its details.`} onPointerDown=${ev => onGrip(ev, e.id)}><${Icon} name="grip" size=${18} /></button>`
      : html`<span class="grip fixed" title="Booked times stay fixed"></span>`}
  </li>`
}

export function PlanView({ app }) {
  const { model } = app
  const onDrop = (id, t) => {
    const e = model.byId.get(id); if (!e) return
    const date = t.date || null
    if (!date) {
      if (!e.date) { // reorder inside the shortlist
        const list = ideas(model); const i = list.findIndex(x => x.id === t.id)
        if (i < 0) return
        const before = t.pos === 'before' ? list[i - 1] : list[i], after = t.pos === 'before' ? list[i] : list[i + 1]
        return S.change(`Reordered “${e.title}”`, () => S.patch(id, { sort: sortBetween(before && before.id !== id ? before.sort ?? 0 : null, after && after.id !== id ? after.sort ?? 0 : null) }), { quiet: true })
      }
      return S.change(`Moved “${e.title}” to the shortlist`, () => S.patch(id, { date: null, start: undefined, plan: 'idea' }))
    }
    const plan = dayPlan(model, date)
    const order = [...plan.rows.map(r => r.entry), ...plan.untimed].filter(x => x.id !== id)
    let idx = t.id ? order.findIndex(x => x.id === t.id) : -1
    if (idx >= 0 && t.pos === 'after') idx += 1
    if (idx < 0) idx = t.pos === 'into' ? order.length : 0
    const prev = order[idx - 1] || null, next = order[idx] || null
    const prevTimed = prev && prev.s !== null, nextTimed = next && next.s !== null
    const intoUntimed = (prev && !prevTimed) || (!nextTimed && (e.s === null || (!prev && !next ? false : !prevTimed && !!next)))
    if (intoUntimed || (!prev && !next && e.s === null)) {
      return S.change(e.date === date ? `Reordered “${e.title}”` : `Moved “${e.title}” to ${fmtDate(date)}`, () => S.patch(id, { date, start: undefined, plan: e.plan === 'idea' || !e.plan ? 'flexible' : e.plan, sort: sortBetween(prev && !prevTimed ? prev.sort ?? 0 : null, next && !nextTimed ? next.sort ?? 0 : null) }), { quiet: e.date === date && e.s === null })
    }
    // A slot on the clock: propose the time and show what it changes before anything moves.
    let start
    if (!prev && !next) start = timeOf(e.s)
    else if (prevTimed) start = dropStart(model, date, prev, e.dur || 60)
    else start = timeOf(Math.floor((next.s - (e.dur || 60) * 60000) / 300000) * 300000)
    app.open({ type: 'move', id, target: { date, start } })
  }
  const grip = useDrag(onDrop)
  const list = ideas(model)
  const food = list.filter(e => FOOD_CATS.has(e.cat)), other = list.filter(e => !FOOD_CATS.has(e.cat))
  return html`<div class="page plan">
    <header class="pagehead">
      <p class="kicker">${model.trip.name || 'Trip'}</p>
      <h1>Plan</h1>
      <p class="sec-hint">Drag the handle to reorder, or to move something to another day. Booked journeys stay where they are. A drop onto the clock asks before it changes any time.</p>
    </header>
    ${app.tripDates.map(d => {
      const plan = dayPlan(model, d)
      const day = S.get(`day:${d}`)?.data
      const empty = !plan.rows.length && !plan.untimed.length
      return html`<section class=${`pday ${d === app.today ? 'today' : ''}`} key=${d} data-drop-day=${d}>
        <header class="pday-head">
          <button class="pday-title" onClick=${() => { app.goDate(d); app.setTab('today') }}>
            <span class="pday-date">${weekday(d, true)} <b>${fmtDate(d)}</b></span>
            <span class="pday-name">${day?.title || ''}</span>
          </button>
          <button class="iconbtn quiet" aria-label=${`Add to ${fmtDate(d)}`} onClick=${() => app.open({ type: 'edit', draft: { date: d } })}><${Icon} name="plus" size=${18} /></button>
        </header>
        <ul class="prows">
          ${plan.rows.map(r => html`<${PlanRow} key=${r.entry.id} app=${app} e=${r.entry} row=${r} date=${d} onGrip=${grip} />`)}
          ${plan.untimed.map(e => html`<${PlanRow} key=${e.id} app=${app} e=${e} date=${d} onGrip=${grip} />`)}
          ${empty && html`<li class="pempty">${plan.tasks.length ? 'No visits or journeys yet. Drop something on this day.' : 'Nothing here yet. Drop something on this day.'}</li>`}
        </ul>
        ${plan.tasks.length > 0 && html`<button class="ptasks" onClick=${() => { app.goDate(d); app.setTab('today') }}><${Icon} name="task" size=${16} />To do: ${plan.tasks.filter(t => t.status === 'done').length} of ${plan.tasks.length} done</button>`}
        ${plan.issues.size > 0 && html`<p class="pday-warn"><${Icon} name="alert" size=${15} />${plan.issues.size} item${plan.issues.size > 1 ? 's' : ''} with a conflict or a tight margin</p>`}
      </section>`
    })}
    <section class="pday shortlist" data-drop-day="">
      <header class="pday-head"><div class="pday-title"><span class="pday-date"><b>Shortlist</b></span><span class="pday-name">Ideas without a date</span></div>
        <button class="iconbtn quiet" aria-label="Add an idea" onClick=${() => app.open({ type: 'edit', draft: { date: null, when: 'idea' } })}><${Icon} name="plus" size=${18} /></button></header>
      ${food.length > 0 && html`<h3 class="sec">Places to eat</h3><ul class="prows">${food.map(e => html`<${PlanRow} key=${e.id} app=${app} e=${e} date=${null} onGrip=${grip} />`)}</ul>`}
      ${other.length > 0 && html`<h3 class="sec">${food.length ? 'Other ideas' : 'Ideas'}</h3><ul class="prows">${other.map(e => html`<${PlanRow} key=${e.id} app=${app} e=${e} date=${null} onGrip=${grip} />`)}</ul>`}
      ${!list.length && html`<ul class="prows"><li class="pempty">No ideas saved. A name is enough to keep one for later.</li></ul>`}
    </section>
  </div>`
}
const ideas = model => model.entries.filter(e => e.type === 'visit' && !e.date).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))

/** Shortlist picker used on Today: nearby ideas and places to eat, ready to schedule. */
export function ShortlistBody({ app, onClose }) {
  const list = ideas(app.model)
  const [only, setOnly] = useState('all')
  const shown = list.filter(e => only === 'all' || (only === 'food' ? FOOD_CATS.has(e.cat) : !FOOD_CATS.has(e.cat)))
  return html`<div class="stack">
    <${Chips} options=${[{ id: 'all', label: 'Everything' }, { id: 'food', label: 'Places to eat' }, { id: 'see', label: 'Things to see' }]} value=${only} onChange=${setOnly} />
    ${shown.length === 0 && html`<p class="empty">Nothing on the shortlist here. Add an idea with just a name and decide the day later.</p>`}
    <ul class="prows">${shown.map(e => html`<li key=${e.id} class="prow">
      <span class="prow-ic"><${Icon} name=${entryIcon(e)} size=${16} /></span>
      <button class="prow-main" onClick=${() => app.openEntry(e.id)}><span class="row-title">${e.title}</span><span class="row-sub">${[e.area, e.place?.name !== e.title ? e.place?.name : '', (e.notes || '').split('. ')[0]].filter(Boolean).join(' · ')}</span></button>
      <button class="btn small" onClick=${() => app.open({ type: 'move', id: e.id, schedule: true })}>Schedule</button></li>`)}</ul>
    <div class="formfoot"><button class="btn ghost" onClick=${onClose}>Close</button><button class="btn primary" onClick=${() => app.open({ type: 'edit', draft: { date: null, when: 'idea', cat: only === 'food' ? 'restaurant' : 'attraction' } })}><${Icon} name="plus" size=${17} />New idea</button></div>
  </div>`
}

// ── more ────────────────────────────────────────────────────────────────────
const fieldName = f => ({ title: 'Name', start: 'Start time', dur: 'Duration', date: 'Day', notes: 'Notes', place: 'Place', status: 'Status', packed: 'Packed', qty: 'Quantity', owner: 'Whose', name: 'Name', text: 'Text', done: 'Done', __deleted: 'Deleted', plan: 'Booking state', stops: 'Timetable', delay: 'Delay', hours: 'Opening hours', link: 'Booking link', ticket: 'Ticket link', list: 'Categories', cat: 'Category', sort: 'Order' }[f] || f)
const show = v => (v === undefined || v === null || v === '' ? 'empty' : typeof v === 'object' ? (v.name || JSON.stringify(v).slice(0, 60)) : v === true ? 'yes' : v === false ? 'no' : String(v))

export function ConflictsBody({ onClose }) {
  const list = S.store.conflicts
  if (!list.length) return html`<div class="stack"><p class="empty">Nothing to settle. Both phones agree.</p><div class="formfoot"><button class="btn primary" onClick=${onClose}>Close</button></div></div>`
  return html`<div class="stack">
    <p>You both changed the same thing while one phone was out of touch. Nothing was thrown away: the other phone’s version is showing, and yours is kept here until you choose.</p>
    <ul class="conflicts">${list.map(c => html`<li key=${c.id + c.field}>
      <p><b>${c.title}</b> · ${fieldName(c.field)}</p>
      ${c.field === '__deleted'
        ? html`<p class="mute">You deleted it; ${S.memberName(c.by, 'your partner')} edited it. It was kept.</p>`
        : html`<dl class="facts"><div><dt>Mine</dt><dd>${show(c.mine)}</dd></div><div><dt>${S.memberName(c.by, 'Partner')}’s (showing now)</dt><dd>${show(c.theirs)}</dd></div></dl>`}
      <div class="btnrow"><button class="btn small" onClick=${() => S.resolveConflict(c, true)}>${c.field === '__deleted' ? 'Delete it after all' : 'Use mine'}</button><button class="btn small ghost" onClick=${() => S.resolveConflict(c, false)}>${c.field === '__deleted' ? 'Keep it' : 'Keep theirs'}</button></div>
    </li>`)}</ul>
  </div>`
}

export function MoreView({ app }) {
  const { model, st } = app
  const me = S.store.slot
  const profile = S.get(`profile:${me}`)?.data || {}
  const status = S.saveStatus()
  const trip = st.trip
  const prep = S.all('prep'); const prepDone = prep.filter(p => p.data.done).length
  const routes = [...model.routes.values()].sort((a, b) => (a.mode === 'walk') - (b.mode === 'walk') || String(a.name || '').localeCompare(String(b.name || '')))
  const untraced = model.journeys.filter(j => !model.routes.get(j.route)?.line.len)
  const q = r => (r.quality === 'operator' ? 'Verified' : r.quality === 'historic-track' ? 'Approximation' : r.quality === 'routed' ? 'Routed on paths' : 'Direct line')
  const setCfg = (k, v) => S.put('settings', 'settings', { ...(S.get('settings')?.data || {}), [k]: Math.max(0, Math.min(120, +v || 0)) })
  return html`<div class="page more">
    <header class="pagehead"><p class="kicker">${S.store.tripName || 'Trip'}</p><h1>More</h1></header>

    ${trip && html`<section class="block">
      <h3 class="sec">Whole trip</h3>
      ${model.trip.summary && !app.over && html`<p>${model.trip.summary}</p>`}
      ${app.money && (() => { const priced = model.entries.filter(e => e.status !== 'cancelled' && typeof e.price === 'number'); if (!priced.length) return null; const sum = priced.reduce((n, e) => n + e.price, 0); return html`<p><b>${sum.toLocaleString('en-GB')} NOK</b> in prices entered on ${priced.length} items.${model.trip.priceNote ? ` ${model.trip.priceNote}` : ''}</p>` })()}
      ${!app.over && html`<${Progress} pct=${trip.pct} tone="ink" label="Whole trip elapsed" />`}
      ${!app.over && html`<p class="mute">${trip.phase === 'before' ? `Starts in ${fmtCountdown(trip.toStartMs)}: first departure ${fmtDate(dateOf(trip.startMs))} ${timeOf(trip.startMs)}.` : trip.phase === 'after' ? `Finished ${fmtDate(dateOf(trip.endMs))} ${timeOf(trip.endMs)}.` : `${Math.round(trip.pct * 100)}% of the time between the first departure and the final arrival has passed. ${fmtCountdown(trip.remainingMs)} until we are back (${fmtDate(dateOf(trip.endMs))} ${timeOf(trip.endMs)}).`}</p>`}
      ${!app.over && html`<div class="btnrow wrap">
        <button class="btn" onClick=${() => app.open({ type: 'prep' })}><${Icon} name="list" size=${17} />Preparation · ${prepDone} of ${prep.length}</button>
        <button class="btn ghost" onClick=${() => app.open({ type: 'shortlist' })}><${Icon} name="attraction" size=${17} />Shortlist</button>
      </div>`}
    </section>`}

    <${Safe}><${ExtrasBlock} app=${app} /><//>

    <section class="block">
      <h3 class="sec">Expenses</h3>
      <label class="check"><input type="checkbox" checked=${app.money} onChange=${e => app.setMoney(e.target.checked)} /> Show expenses and prices on this phone</label>
      ${app.money
        ? html`<div class="btnrow wrap"><button class="btn" onClick=${() => app.open({ type: 'costs' })}><${Icon} name="coins" size=${17} />Expenses · ${(app.expenses || []).length}</button></div>`
        : html`<p class="mute">Hidden: no amounts are shown anywhere in the app. Nothing is removed, and the other phone decides for itself.</p>`}
    </section>

    <section class="block">
      <h3 class="sec">${app.over ? 'Keeping it' : 'For the road'}</h3>
      <div class="tools">
        ${!app.over && html`<button onClick=${() => app.open({ type: 'review' })}><${Icon} name="attraction" size=${20} /><span><b>${st.trip && st.trip.phase === 'after' ? 'Trip review' : 'The trip so far'}</b><small>What we did, day by day, with our ratings</small></span><${Icon} name="right" size=${16} /></button>`}
        <button onClick=${() => app.open({ type: 'offline' })}><${Icon} name="download" size=${20} /><span><b>${app.over ? 'A copy to keep' : 'Ready for no signal'}</b><small>${app.over ? 'A backup file of everything, and the saved maps' : 'Save the map along the route, a backup file'}</small></span><${Icon} name="right" size=${16} /></button>
        ${!app.over && html`<button onClick=${() => app.open({ type: 'safety' })}><${Icon} name="phone" size=${20} /><span><b>If something goes wrong</b><small>Emergency numbers and our key information</small></span><${Icon} name="right" size=${16} /></button>`}
        <button onClick=${() => app.open({ type: 'activity' })}><${Icon} name="people" size=${20} /><span><b>From the other phone</b><small>${S.store.unseen > 0 ? `${S.store.unseen} new change${S.store.unseen > 1 ? 's' : ''}` : 'Recent changes, and a note to send'}</small></span>${S.store.unseen > 0 ? html`<i class="newdot"></i>` : ''}<${Icon} name="right" size=${16} /></button>
      </div>
    </section>

    ${app.over && html`<${Safe}><${KeptAside} app=${app} /><//>`}

    <${Safe}><${TripNumbers} app=${app} /><//>

    <section class="block">
      <h3 class="sec">Saving and the other phone</h3>
      <p class=${`statusline ${status.tone}`}><span class="dot"></span><b>${status.label}</b></p>
      ${status.detail && html`<p class="mute">${status.detail}</p>`}
      <p class="mute">${S.store.sync.lastOk ? `Last contact with the server ${fmtDate(dateOf(S.store.sync.lastOk))} ${timeOf(S.store.sync.lastOk)}.` : 'No contact with the server yet.'} Changes from the other phone appear within a few seconds while this page is open and online.</p>
      <div class="btnrow wrap">
        <button class="btn ghost" onClick=${() => S.syncNow()}>Sync now</button>
        ${S.store.conflicts.length > 0 && html`<button class="btn" onClick=${() => app.open({ type: 'conflicts' })}><${Icon} name="alert" size=${17} />${S.store.conflicts.length} edit${S.store.conflicts.length > 1 ? 's' : ''} to settle</button>`}
        ${S.store.undoStack.length > 0 && html`<button class="btn ghost" onClick=${() => S.undo()}><${Icon} name="undo" size=${17} />Undo: ${S.store.undoStack[S.store.undoStack.length - 1].label}</button>`}
      </div>
    </section>

    <section class="block">
      <h3 class="sec">Who is holding this phone</h3>
      <${Field} label="My name" hint="Shown on the other phone next to what you pack or change."><input value=${profile.name || ''} onInput=${e => S.put(`profile:${me}`, 'profile', { ...profile, name: e.target.value.slice(0, 40) })} placeholder=${me === 'a' ? 'Traveller 1' : 'Traveller 2'} autocomplete="given-name" /><//>
      <p class="mute">Travelling with ${S.memberName(S.partnerSlot(), 'your partner')}.</p>
    </section>

    <section class="block">
      <h3 class="sec">Appearance</h3>
      <${Chips} options=${[{ id: 'auto', label: 'Same as the phone' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]} value=${app.theme} onChange=${app.setTheme} />
      ${app.wakeLock && !app.over && html`<label class="check"><input type="checkbox" checked=${app.awake} onChange=${e => app.setAwake(e.target.checked)} /> Keep the screen on while a departure, a transfer or an all-aboard time is counting down</label>`}
    </section>

    <section class="block">
      <h3 class="sec">Map</h3>
      <${Chips} options=${BASE_OPTIONS} value=${app.base} onChange=${app.setBase} />
      <p class="mute">Map is a colour street map (OpenFreeMap, OpenStreetMap data). Terrain and Quiet come from Kartverket. Areas you have looked at stay on this phone and open without a signal; an area you never opened online shows as a plain background, with routes, stops and the plan still there.</p>
      ${!app.over && html`<p class="note"><${Icon} name="info" size=${16} />This planner never asks for your location and has no GPS. The marker is where the timetable says we should be.</p>`}
    </section>

    ${!app.over && html`<section class="block">
      <h3 class="sec">Margins</h3>
      <div class="grid2">
        <${Field} label="At a boarding point before departure (min)"><input type="number" inputmode="numeric" min="0" max="120" value=${model.cfg.bufferMin} onInput=${e => setCfg('bufferMin', e.target.value)} /><//>
        <${Field} label="Spare before all aboard (min)"><input type="number" inputmode="numeric" min="0" max="120" value=${model.cfg.shoreBufferMin} onInput=${e => setCfg('shoreBufferMin', e.target.value)} /><//>
      </div>
      <p class="mute">Used where a journey or port call has no margin of its own.</p>
    </section>`}

    <section class="block">
      <h3 class="sec">Route lines and where they come from</h3>
      <ul class="sources">${routes.map(r => html`<li key=${r.id}><p><b>${r.name}</b> <span class=${`q ${r.quality}`}>${q(r)}</span> <span class="mute">${r.mode === 'walk' ? `${Math.round(r.km * 1000)} m` : `${r.km} km`}</span></p><p class="mute">${r.src}${r.checked ? `. Checked ${r.checked}.` : ''} ${r.note || ''}</p></li>`)}
        ${untraced.map(j => html`<li key=${j.id}><p><b>${j.title}</b> <span class="q gap">Not traced</span></p><p class="mute">Only the known stops are shown; no line is drawn between them.</p></li>`)}</ul>
    </section>

    <section class="block">
      <h3 class="sec">This phone</h3>
      <p class="mute">Signing out removes the saved trip from this phone only. Unsent changes would be lost${S.store.outbox.size ? html` — <b>${S.store.outbox.size} waiting now</b>` : ''}.</p>
      <${ConfirmButton} label="Sign out on this phone" confirm="Tap again to sign out" cls="btn ghost danger" onConfirm=${() => S.signOut()} />
      <p class="mute">App version ${app.release || ''}. <button class="linkbtn" onClick=${() => location.reload()}>Restart the app</button> to pick up a newer one.</p>
    </section>
  </div>`
}

export function SignIn() {
  const [code, setCode] = useState(() => { const m = /[#&]code=([A-Za-z0-9-]+)/.exec(location.hash); return m ? m[1] : '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (location.hash.includes('code=')) history.replaceState(null, '', location.pathname + location.search)
  const go = async e => {
    e.preventDefault(); setBusy(true); setError('')
    const r = await S.signIn(code)
    setBusy(false)
    if (!r.ok) setError(r.error)
  }
  return html`<main class="signin">
    <div class="signin-card">
      <svg class="signin-mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M6 46 22 22l9 13 7-9 20 20z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M8 54c6 0 6-3 12-3s6 3 12 3 6-3 12-3 6 3 12 3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>
      <h1>Winter Route</h1>
      <p>A private trip planner for two. Enter your personal access code to open the trip on this device.</p>
      <form onSubmit=${go}>
        <label class="field"><span class="field-label">Access code</span>
          <input value=${code} onInput=${e => { setCode(e.target.value); setError('') }} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck=${false} inputmode="text" /></label>
        ${error && html`<p class="formerror" role="alert"><${Icon} name="alert" size=${16} />${error}</p>`}
        <button class="btn primary wide" disabled=${busy || code.replace(/[^A-Za-z0-9]/g, '').length < 16}>${busy ? 'Opening…' : 'Open the trip'}</button>
      </form>
      <p class="mute small">Nothing about the trip is stored on this website. The plan is fetched after the code is accepted, then kept on this device so it also opens without a signal. On an iPhone, the Home Screen app asks for the code once more.</p>
    </div>
  </main>`
}
