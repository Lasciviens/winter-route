// Places to offer on a day, their details (what to do, how long, is it open),
// the priority banner, and the review of the trip: what we did, day by day.
import { html, useMemo, useState } from '../vendor/preact-htm.js'
import { Icon, entryIcon, guessIcon, isDone, catLabel, CATS } from './ui.js'
import { timeOf, fmtDate, fmtDur, weekday } from './time.js'
import { hasCoords } from './engine.js'
import { RANKS, placeById, placeFor, openOn, openIssue, suggestionsFor, openDates } from './places.js'
import * as S from './store.js'
import { spentByEntry } from './logic.js'

const dm = d => fmtDate(d).slice(0, 5)
const catIcon = cat => (CATS.find(c => c.id === cat) || CATS[CATS.length - 1]).icon
/** The picture for a catalogue place. */
export const placeIcon = p => p.icon || (p.cat === 'restaurant' || p.cat === 'cafe' ? catIcon(p.cat) : guessIcon(p.n) || catIcon(p.cat))
/** The priority of a plan item: set on it, or taken from the place it is about. */
export const rankOf = e => (e ? e.rank || (e.priority ? 1 : null) || placeFor(e)?.pr || null : null)

export function Rank({ n, small = false, mine = false }) {
  if (mine) return html`<span class=${`rank r1 ${small ? 'small' : ''}`}><${Icon} name="attraction" size=${small ? 11 : 12} fill=${true} />Our pick</span>`
  if (!n || !RANKS[n]) return null
  return html`<span class=${`rank r${n} ${small ? 'small' : ''}`}>${n === 1 ? html`<${Icon} name="attraction" size=${small ? 11 : 12} fill=${true} />` : ''}${RANKS[n]}</span>`
}
export function OpenChip({ o, missed = false }) {
  if (!o) return null
  if (missed) return html`<span class="openchip bad">${o.h ? `${o.h}, not while we are there` : 'Not while we are there'}</span>`
  return html`<span class=${`openchip ${o.tone}`}>${o.text}${o.hedge ? html` <i>${o.hedge}</i>` : ''}</span>`
}
/** A short line for a row of the plan: is its place open that day? */
export function OpenLine({ e }) {
  const p = placeFor(e)
  if (!p || !e.date) return null
  const o = openOn(p, e.date)
  if (!o) return null
  return html`<span class="openline"><${OpenChip} o=${o} /><span class="mute">about ${fmtDur(p.dur)}</span></span>`
}
export { openIssue }
/** A street address a maps app can find, when the place has a house number. */
const query = p => (p.address && /\d/.test(p.address) ? `${p.address}, ${p.city}, Norway` : '')
const spot = p => ({ name: p.n, lat: p.lat, lon: p.lon, ...(query(p) ? { q: query(p) } : {}) })

function addToPlan(app, p, date) {
  const o = openOn(p, date)
  const id = S.newId('e')
  S.change(`Added “${p.n}” to ${dm(date)}`, () => S.put(id, 'entry', {
    type: 'visit', cat: p.cat === 'custom' ? 'attraction' : p.cat, title: p.n, date, plan: 'flexible', optional: true, status: 'planned', sort: Date.now() / 1000,
    dur: p.dur || 60, ref: p.id, rank: p.mine ? 1 : p.pr, icon: placeIcon(p), ...(p.start ? { start: p.start } : {}), ...(p.link ? { link: p.link } : {}),
    place: { ...spot(p), ...(p.address ? { address: `${p.address}, ${p.city}` } : {}) },
    ...(o ? { hours: `${fmtDate(date)}: ${o.text}${o.hedge ? ` (${o.hedge})` : ''}. Source: ${p.src || 'our check'}.` } : {}),
  }))
  return id
}

function Card({ app, s, date }) {
  const p = s.place, off = s.missed || s.open.s === 'closed'
  return html`<li class=${`sug ${off ? 'off' : ''}`}>
    <span class=${`sug-ic r${p.pr}`}><${Icon} name=${placeIcon(p)} size=${19} /></span>
    <div class="sug-main">
      <button class="sug-hit" onClick=${() => app.open({ type: 'place', pid: p.id, date })}>
        <span class="row-title">${p.n}</span>
        <span class="sug-meta"><${Rank} n=${p.pr} small=${true} mine=${p.mine} /><${OpenChip} o=${s.open} missed=${s.missed} /></span>
        <span class="row-sub">${[p.start ? `starts ${p.start}` : '', `about ${fmtDur(p.dur)}`, p.indoor ? 'indoors' : 'outdoors', p.cost].filter(Boolean).join(' · ')}</span>
        <span class="sug-what">${p.what}</span>
      </button>
      <div class="btnrow">
        <button class="btn small ghost" onClick=${() => app.open({ type: 'place', pid: p.id, date })}><${Icon} name="info" size=${15} />Details</button>
        ${!off && html`<button class="btn small" onClick=${() => addToPlan(app, p, date)}><${Icon} name="plus" size=${15} />Add to ${dm(date)}</button>`}
      </div>
      ${s.otherDays.length > 0 && html`<p class="mute small">Already in the plan on ${s.otherDays.map(dm).join(', ')}.</p>`}
    </div>
  </li>`
}
function Group({ app, list, date, first }) {
  const [all, setAll] = useState(false)
  const good = list.filter(s => !s.missed && s.open.s !== 'closed'), shut = list.length - good.length
  const shown = all ? list : good.slice(0, first)
  return html`<ul>${shown.map(s => html`<${Card} key=${s.place.id} app=${app} s=${s} date=${date} />`)}</ul>
    ${!all && list.length > shown.length && html`<button class="disclose" onClick=${() => setAll(true)}><${Icon} name="down" size=${16} />${[good.length > shown.length ? `${good.length - shown.length} more` : '', shut ? `${shut} closed or not possible that day` : ''].filter(Boolean).join(' · ')}</button>`}`
}
const isFood = s => s.place.cat === 'restaurant' || s.place.cat === 'cafe'
const possible = l => l.filter(s => !s.missed && s.open.s !== 'closed').length
/** In the day's list: what is worth doing where the plan puts us that day, whether it is open, and where to eat. */
export function Suggestions({ app }) {
  const { model, date } = app
  const list = useMemo(() => suggestionsFor(model, date), [model, date, app.pv])
  if (!list.length) return null
  // One block per town, in the order we are there (a town we return to in the evening comes last).
  const towns = [...new Map(list.map(s => [s.place.city, s.window])).values()]
    .map(w => ({ ...w, at: [...w.spans].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0][0] })).sort((a, b) => a.at - b.at)
  return html`<section class="suggest">
    <p class="sec-hint">Ranked from what visitors say afterwards. Opening was looked up for ${dm(date)}: check the door before relying on it.</p>
    ${towns.map(t => {
      const mine = list.filter(s => s.place.city === t.city)
      const brief = t.min < 180
      const sights = brief ? mine : mine.filter(s => !isFood(s)), food = brief ? [] : mine.filter(isFood)
      return html`<div key=${t.city + date} class="sug-town">
        ${sights.length > 0 && html`<h3 class="sec">${brief ? `In ${t.city}` : `Worth doing in ${t.city}`} <span class="count">${brief ? `about ${fmtDur(t.min)} there, ${timeOf(t.at)}–${timeOf(t.at + t.min * 60000)}` : `${possible(sights)} possible that day`}</span></h3>
          <${Group} app=${app} list=${sights} date=${date} first=${brief ? 3 : 4} />`}
        ${food.length > 0 && html`<h3 class="sec">Food and somewhere warm in ${t.city} <span class="count">${possible(food)} possible</span></h3>
          <${Group} app=${app} list=${food} date=${date} first=${2} />`}
      </div>` })}
  </section>`
}

function Facts({ p, date, year }) {
  const dates = openDates(p, year)
  return html`
    <section class="detail-sec"><h3>What it is</h3><p>${p.what}</p></section>
    ${p.do && html`<section class="detail-sec"><h3>What to do</h3><p>${p.do}</p></section>`}
    <dl class="facts">
      ${p.start && html`<div><dt>Starts</dt><dd>${p.start}</dd></div>`}
      <div><dt>Time to allow</dt><dd>about ${fmtDur(p.dur)}</dd></div>
      ${p.cost && html`<div><dt>Cost</dt><dd>${p.cost}</dd></div>`}
      <div><dt>Weather</dt><dd>${p.indoor ? 'Indoors: works in bad weather' : 'Outdoors: best in daylight and dry weather'}</dd></div>
      ${p.address && html`<div><dt>Address</dt><dd>${p.address}</dd></div>`}
      ${p.track && html`<div><dt>Route</dt><dd>${p.track.km ? `about ${Math.round(p.track.km)} km each way, ` : ''}drawn on the map${p.track.stops && p.track.stops.length ? `: ${p.track.stops.map(x => x.n).join(', ')}` : ''}</dd></div>`}
    </dl>
    ${p.track && p.track.note && html`<p class="field-hint">${p.track.note}</p>`}
    ${p.tips && html`<section class="detail-sec"><h3>Good to know</h3><p>${p.tips}</p></section>`}
    ${p.why && html`<p class="note"><${Icon} name="people" size=${16} /><span><b>${p.mine ? 'Our pick' : RANKS[p.pr]}.</b> ${p.why}</span></p>`}
    ${dates.length > 0 && html`<section class="detail-sec">
      <h3>Open on our days</h3>
      <ul class="opendays">${dates.map(d => { const o = openOn(p, d); return html`<li key=${d} class=${d === date ? 'on' : ''}><span>${weekday(d, true)} ${dm(d)}</span><${OpenChip} o=${o} /></li>` })}</ul>
      ${p.openNote && html`<p>${p.openNote}</p>`}
      <p class="field-hint">${p.src ? `Source: ${p.src}. ` : ''}${p.year && p.year < +year ? `These are the hours published for ${p.year}; this year's were not found. ` : ''}${p.conf === 'high' ? 'Taken from the place itself for these dates.' : p.conf === 'medium' ? 'From the usual pattern or an indirect source: check before going.' : 'Not confirmed: check before going.'}</p>
    </section>`}`
}

/** The details of an offered place, with the way into the plan. */
export function PlaceBody({ app, pid, date, onClose }) {
  const p = placeById(pid)
  if (!p) return html`<p class="empty">That place is no longer listed.</p>`
  const o = openOn(p, date)
  const mine = app.model.entries.filter(e => e.type === 'visit' && e.status !== 'cancelled' && placeFor(e) === p)
  const here = mine.find(e => e.date === date)
  const off = o && o.s === 'closed'
  return html`<div class="detail">
    <div class="detail-top">
      <span class=${`detail-ic sug-ic r${p.pr}`}><${Icon} name=${placeIcon(p)} size=${22} /></span>
      <div>
        <p class="kicker">${p.city} · ${catLabel({ type: 'visit', cat: p.cat })}</p>
        <div class="row-tags"><${Rank} n=${p.pr} mine=${p.mine} />${o && html`<${OpenChip} o=${o} />`}</div>
        <p class="mute">${weekday(date, true)} ${fmtDate(date)}</p>
      </div>
    </div>
    <${Facts} p=${p} date=${date} year=${date.slice(0, 4)} />
    <section class="detail-actions">
      ${here ? html`<p class="note"><${Icon} name="check" size=${16} /><span>Already in the plan for ${dm(date)}.</span></p>
        <div class="btnrow wrap"><button class="btn" onClick=${() => app.openEntry(here.id)}>Open it in the plan</button></div>`
        : html`${off && html`<p class="note warn"><${Icon} name="alert" size=${16} /><span>Closed on ${dm(date)}. It can still be added, for a look from outside.</span></p>`}
        <div class="btnrow wrap">
          <button class=${`btn ${off ? 'ghost' : 'primary'}`} onClick=${() => { addToPlan(app, p, date); onClose() }}><${Icon} name="plus" size=${17} />Add to ${dm(date)}</button>
          <button class="btn ghost" onClick=${() => { const id = addToPlan(app, p, date); app.open({ type: 'move', id, schedule: true }) }}><${Icon} name="clock" size=${17} />Add at a time…</button>
        </div>`}
      <div class="btnrow wrap">
        <button class="btn ghost small" onClick=${() => { onClose(); app.showOnMap(p) }}><${Icon} name="map" size=${16} />Show on map</button>
        <button class="btn ghost small" onClick=${() => app.open({ type: 'directions', place: spot(p) })}><${Icon} name="directions" size=${16} />Directions</button>
        ${p.link && html`<a class="btn ghost small" href=${p.link} target="_blank" rel="noopener"><${Icon} name="link" size=${16} />Booking page</a>`}
      </div>
      ${mine.filter(e => e.date && e.date !== date).length > 0 && html`<p class="mute small">Also in the plan on ${mine.filter(e => e.date && e.date !== date).map(e => dm(e.date)).join(', ')}.</p>`}
    </section>
  </div>`
}

/** Inside a plan item's own details: what we know about its place. */
export function AboutPlace({ app, e }) {
  const p = placeFor(e)
  if (!p) return null
  const date = e.date || app.date
  // looking back, only what the place is: no opening hours, tips or how long to allow
  if (app.over) return html`<div class="about"><section class="detail-sec"><h3>What it is</h3><p>${p.what}</p></section></div>`
  return html`<div class="about">
    <div class="row-tags"><${Rank} n=${rankOf(e)} />${e.date && html`<${OpenChip} o=${openOn(p, e.date)} />`}</div>
    <${Facts} p=${p} date=${date} year=${date.slice(0, 4)} />
  </div>`
}

// ── the review: what we did ─────────────────────────────────────────────────
const isPlace = e => e.type === 'visit' && e.status !== 'cancelled' && !!e.date && (e.rating || placeFor(e) || ((e.cat === 'attraction' || e.cat === 'walk' || e.cat === 'shopping' || e.cat === 'restaurant' || e.cat === 'cafe') && (hasCoords(e.place) || e.status === 'done')))
function Stars({ e }) {
  const set = n => S.patch(e.id, { rating: e.rating === n ? undefined : n })
  return html`<span class="stars" role="group" aria-label=${`Rate ${e.title}`}>${[1, 2, 3, 4, 5].map(n => html`<button key=${n} class=${n <= (e.rating || 0) ? 'on' : ''} aria-label=${`${n} of 5`} aria-pressed=${n <= (e.rating || 0)} onClick=${() => set(n)}><${Icon} name="attraction" size=${19} fill=${n <= (e.rating || 0)} /></button>`)}</span>`
}
export function reviewData(model, tripDates, today, now) {
  const days = []
  for (const d of tripDates) {
    if (d > today) break
    const journeys = model.entries.filter(e => e.type === 'transport' && e.s !== null && e.date === d && e.status !== 'cancelled').sort((a, b) => a.s - b.s)
    const places = model.entries.filter(e => isPlace(e) && e.date === d).sort((a, b) => (a.s ?? Infinity) - (b.s ?? Infinity) || (a.sort ?? 0) - (b.sort ?? 0))
    if (journeys.length || places.length) days.push({ d, journeys, places })
  }
  const all = days.flatMap(x => x.places)
  const went = all.filter(isDone), skipped = all.filter(e => e.status === 'skipped')
  let km = 0
  for (const j of model.journeys) { const r = model.routes.get(j.route); if (r) km += (+r.km || 0) * Math.max(0, Math.min(1, (now - j.s) / (j.eEst - j.s))) }
  const rated = went.filter(e => e.rating)
  return { days, went, skipped, pending: all.filter(e => !isDone(e) && e.status !== 'skipped'), km, rated, avg: rated.length ? rated.reduce((n, e) => n + e.rating, 0) / rated.length : null }
}
export function ReviewBody({ app, only = null }) {
  const { model, today } = app
  const r0 = reviewData(model, app.tripDates, today, app.now)
  const r = only ? { ...r0, days: r0.days.filter(x => x.d === only) } : r0 // one day as it was, or the whole trip
  const costs = app.money ? S.all('expense').map(x => x.data) : []
  const spent = costs.reduce((n, x) => n + (+x.amount || 0), 0)
  const paid = spentByEntry(costs, model.byId)
  const kr = v => `${Math.round(v).toLocaleString('en-GB')} NOK`
  const areas = (app.areas || []).filter(a => a.been && (a.nights || a.mins >= 45 || a.count))
  const notes = S.all('moment')
  const done = app.st.trip && app.st.trip.phase === 'after'
  const text = () => {
    const L = [`${S.store.tripName || 'Trip'}: what we did`, '']
    for (const day of r.days) {
      L.push(`${weekday(day.d)} ${fmtDate(day.d)}${S.get(`day:${day.d}`)?.data.title ? ` · ${S.get(`day:${day.d}`).data.title}` : ''}`)
      for (const j of day.journeys) if (isDone(j)) L.push(`  ${timeOf(j.s)}–${timeOf(j.e)} ${j.title}`)
      for (const e of day.places) if (isDone(e)) L.push(`  ✓ ${e.title}${e.rating ? ` ${'★'.repeat(e.rating)}` : ''}`)
      for (const m of notes.filter(m => m.data.date === day.d)) L.push(`  “${m.data.text}”`)
      L.push('')
    }
    L.push(`${r.went.length} places visited, about ${Math.round(r.km)} km travelled.`)
    return L.join('\n')
  }
  const copy = async () => { const t = text(); try { if (navigator.share) { await navigator.share({ text: t }); return } } catch {} try { await navigator.clipboard.writeText(t); S.showToast('Review copied') } catch { S.showToast('Copying is not possible here') } }
  if (!r.days.length) return html`<p class="empty">${only ? 'Nothing was planned on this day.' : 'Nothing to look back on yet. Once a planned time has passed it appears here as done.'}</p>`
  const daySpent = only ? costs.filter(x => x.date === only).reduce((n, x) => n + (+x.amount || 0), 0) : 0
  const best = [...r.rated].sort((a, b) => b.rating - a.rating).slice(0, 5)
  return html`<div class="stack review">
    ${!only && html`<div class="nums">
      <div><b>${r.went.length}</b><span>place${r.went.length === 1 ? '' : 's'} visited</span></div>
      <div><b>${Math.round(r.km).toLocaleString('en-GB')} km</b><span>travelled by the timetable</span></div>
      ${r.avg !== null && html`<div><b>${r.avg.toFixed(1)} ★</b><span>average of ${r.rated.length} rated</span></div>`}
      ${spent > 0 && html`<div><b>${Math.round(spent).toLocaleString('en-GB')} NOK</b><span>spent on the way</span></div>`}
    </div>`}
    ${!only && html`<p class="sec-hint">${done ? '' : 'Everything in the plan counts as done once its time has passed. '}Tap <b>Did not go</b> for what we left out, and the stars for how it was.</p>`}
    ${only && daySpent > 0 && html`<p class="mute">Spent this day: <b>${kr(daySpent)}</b></p>`}
    ${!only && areas.length > 0 && html`<section class="detail-sec"><h3>Where we were</h3>
      <ul class="rareas">${areas.map(a => html`<li key=${a.name}><button onClick=${() => app.showArea(a)} aria-label=${`${a.name}: show on the map`}>
        <span class=${`ra-ic ${a.nights ? 'bed' : ''}`}><${Icon} name=${a.nights ? 'stay' : 'check'} size=${16} /></span>
        <span class="ra-main"><b>${a.name}</b><small>${[a.spent, a.count ? `${a.count} place${a.count === 1 ? '' : 's'}` : '', a.first ? (a.first === a.last ? dm(a.first) : `${dm(a.first)}–${dm(a.last)}`) : ''].filter(Boolean).join(' · ')}</small></span>
        <${Icon} name="map" size=${16} /></button></li>`)}</ul>
      <p class="field-hint">A bed marks where we slept. Tap a town to see it on the map; its places appear once the map is close.</p></section>`}
    ${!only && best.length >= 2 && html`<section class="detail-sec"><h3>Our favourites</h3><ol class="favs">${best.map(e => html`<li key=${e.id}><span>${'★'.repeat(e.rating)}</span> ${e.title} <span class="mute">${dm(e.date)}</span></li>`)}</ol></section>`}
    ${r.days.map(day => { const title = S.get(`day:${day.d}`)?.data.title; const dn = notes.filter(m => m.data.date === day.d); return html`<section key=${day.d} class="rday">
      ${only ? null : html`<h3 class="sec">${app.over ? html`<button class="rday-go" onClick=${() => app.goDate(day.d)} aria-label=${`Show ${fmtDate(day.d)} on the map`}>${weekday(day.d, true)} ${fmtDate(day.d)}${title ? html` <span class="count">${title}</span>` : ''}<${Icon} name="map" size=${14} /></button>` : html`${weekday(day.d, true)} ${fmtDate(day.d)}${title ? html` <span class="count">${title}</span>` : ''}`}</h3>`}
      ${day.journeys.filter(isDone).map(j => html`<p key=${j.id} class="rj"><${Icon} name=${entryIcon(j)} size=${15} /><b>${timeOf(j.s)}–${timeOf(j.e)}</b> ${j.title}${model.routes.get(j.route)?.km ? html` <span class="mute">· ${Math.round(model.routes.get(j.route).km)} km</span>` : ''}</p>`)}
      <ul>${day.places.map(e => { const went = isDone(e), skip = e.status === 'skipped'; return html`<li key=${e.id} class=${`rplace ${went ? 'went' : skip ? 'skip' : 'wait'}`}>
        <span class="rp-ic"><${Icon} name=${went ? 'check' : entryIcon(e)} size=${16} /></span>
        <div class="rp-main">
          <button class="rp-title" onClick=${() => app.openEntry(e.id)}>${e.title}${e.s !== null ? html` <span class="mute">${timeOf(e.s)}</span>` : ''}</button>
          ${went && html`<${Stars} e=${e} />`}
          ${paid[e.id] && html`<span class="mute small">Spent here: ${kr(paid[e.id].sum)}</span>`}
          ${!went && !skip && !app.over && html`<span class="mute small">Later today. It counts as done when its time has passed.</span>`}
        </div>
        ${went ? html`<button class="btn small ghost" onClick=${() => S.change(`Did not go: “${e.title}”`, () => S.patch(e.id, { status: 'skipped' }))}>Did not go</button>`
          : skip ? html`<button class="btn small ghost" onClick=${() => S.change(`We went: “${e.title}”`, () => S.patch(e.id, { status: 'done' }))}>We went</button>`
          : html`<button class="btn small ghost" onClick=${() => S.change(`Done: “${e.title}”`, () => S.patch(e.id, { status: 'done' }))}>Done</button>`}
      </li>` })}</ul>
      ${dn.length > 0 && html`<ul class="rnotes">${dn.map(m => html`<li key=${m.id}>“${m.data.text}”${S.memberName(m.data.by, '') ? html` <span class="mute">${S.memberName(m.data.by, '')}</span>` : ''}</li>`)}</ul>`}
    </section>` })}
    ${!only && html`<div class="btnrow wrap"><button class="btn ghost" onClick=${copy}><${Icon} name="share" size=${17} />${done ? 'Share the review' : 'Share it so far'}</button></div>`}
  </div>`
}
