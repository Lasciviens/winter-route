// Looking back: the trip told day by day, to remember it by and to show to
// others. No ratings and nothing to tick: what we did, how we travelled, where
// we slept. Built from the plan and the sealed extras; drawings are code, not
// photographs.
import { html } from '../vendor/preact-htm.js'
import { Icon, entryIcon } from './ui.js'
import { fmtDate, weekday, timeOf } from './time.js'
import { storyDays } from './engine.js'
import { EXTRAS } from './places.js'
import { nok } from './views-money.js'
import * as S from './store.js'

const dm = d => fmtDate(d || '').slice(0, 5)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const longDay = d => `${weekday(d)} ${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]}`

/** A small drawing for a place we have no photograph of. Always labelled as a drawing. */
export function Scene({ kind = 'farm', label = '' }) {
  if (kind !== 'farm') return null
  return html`<figure class="scene">
    <svg viewBox="0 0 320 150" role="img" aria-label=${label || 'A drawing of a farm by a fjord in winter'} preserveAspectRatio="xMidYMid slice">
      <defs><linearGradient id="sc-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#27456b" /><stop offset="1" stop-color="#e9b98a" /></linearGradient></defs>
      <rect width="320" height="150" fill="url(#sc-sky)" />
      <path d="M0 86 46 44l26 22 34-40 40 46 30-26 38 34 34-30 72 46V150H0z" fill="#51688a" />
      <path d="m106 26 14 16-9-3-6 7-5-8-8 4zM46 44l11 12-8-2-5 6-4-7zM214 46l10 9-7-1-4 5-4-6z" fill="#f4f7fa" />
      <path d="M0 104c50-10 110-12 160-6s110 6 160-4v56H0z" fill="#33597f" />
      <path d="M0 118c60-14 120-8 180-2s100 0 140-8v42H0z" fill="#f1f4f6" />
      <path d="M0 132c70-10 150-6 320-12v30H0z" fill="#e3e9ee" />
      <g>
        <path d="M150 112h56v26h-56z" fill="#a52a22" /><path d="M146 113l32-21 32 21z" fill="#f1f4f6" /><path d="M150 113l28-18 28 18z" fill="#3a3f47" />
        <path d="M160 120h9v10h-9zM187 120h9v10h-9z" fill="#ffe7a0" /><path d="M174 124h8v14h-8z" fill="#f1f4f6" />
        <path d="M216 118h34v20h-34z" fill="#8e241e" /><path d="M213 119l20-13 20 13z" fill="#f1f4f6" /><path d="M228 126h10v12h-10z" fill="#3a3f47" />
        <path d="M190 97h5v-9h-5z" fill="#3a3f47" /><path d="M192 86c3-5-2-7 1-12" stroke="#f1f4f6" stroke-width="2" fill="none" stroke-linecap="round" opacity="0.8" />
      </g>
      <g fill="#2d4a3a"><path d="M96 134l8-22 8 22zM112 136l6-17 6 17zM268 132l8-22 8 22z" /></g>
      <g fill="#f1f4f6"><path d="M99 124l5-12 5 12zM271 122l5-12 5 12z" /></g>
    </svg>
    <figcaption>A drawing, not a photograph${label ? ` · ${label}` : ''}</figcaption>
  </figure>`
}

/** One line of the story: an icon, what it was, a quiet second line. A tap opens it. */
function Line({ app, e, icon, cls = '', title, sub, tone = '' }) {
  return html`<li class=${`mline ${cls}`}>
    <span class=${`mline-ic ${tone}`}><${Icon} name=${icon} size=${16} /></span>
    ${e ? html`<button class="mline-main" onClick=${() => app.openEntry(e.id)}><b>${title}</b>${sub ? html`<small>${sub}</small>` : ''}</button>`
      : html`<span class="mline-main"><b>${title}</b>${sub ? html`<small>${sub}</small>` : ''}</span>`}
  </li>`
}

export function MemoBody({ app, only = null }) {
  const { model } = app
  const days = storyDays(model, only ? [only] : app.memDays || [])
  const notes = S.all('moment')
  const km = model.journeys.reduce((n, j) => n + (+model.routes.get(j.route)?.km || 0), 0)
  const all = storyDays(model, app.memDays || [])
  const places = all.reduce((n, x) => n + x.visits.length + [...x.inside.values()].reduce((m, v) => m + v.length, 0), 0)
  const areas = (app.areas || []).filter(a => a.been && (a.nights || a.mins >= 45 || a.count))
  const spentDay = d => (app.money ? (app.expenses || []).filter(x => x.day === d).reduce((n, x) => n + x.amount, 0) : 0)
  const total = app.money ? (app.expenses || []).reduce((n, x) => n + x.amount, 0) : 0
  const share = async () => {
    const L = [`${S.store.tripName || 'Our trip'} · ${dm(app.memDays[0])}–${fmtDate(app.memDays[app.memDays.length - 1])}`, '']
    for (const day of all) {
      L.push(`${longDay(day.d)}${S.get(`day:${day.d}`)?.data.title ? ` · ${S.get(`day:${day.d}`).data.title}` : ''}`)
      for (const r of day.rides) L.push(`  ${r.e.nick || r.e.title}: ${r.e.from?.name} → ${r.e.to?.name} (${r.when})`)
      for (const e of day.visits) L.push(`  ${e.nick || e.title}`)
      for (const n of day.nights) L.push(`  Night ${n.aboard ? 'on board' : 'at'} ${n.aboard ? n.e.vehicle || n.e.nick || n.e.title : n.e.title}`)
      L.push('')
    }
    const t = L.join('\n')
    try { if (navigator.share) { await navigator.share({ text: t }); return } } catch {}
    try { await navigator.clipboard.writeText(t); S.showToast('Copied') } catch { S.showToast('Copying is not possible here') }
  }
  const ride = r => { const j = r.e, route = model.routes.get(j.route); return html`
    <${Line} app=${app} e=${j} icon=${entryIcon(j)} tone=${`mode-${j.mode}`} title=${j.nick || j.title}
      sub=${[`${j.from?.name} → ${j.to?.name}`, r.when, route && route.km && r.starts && r.ends ? `${Math.round(route.km)} km` : ''].filter(Boolean).join(' · ')} />
    ${r.ashore.map(a => html`<${Line} key=${a.name} app=${app} icon="anchor" cls="sub" title=${`Ashore in ${a.name}`} sub=${`${a.from}–${a.to}`} />`)}` }
  const visit = (e, day) => { const kids = day.inside.get(e.id) || []
    if (e.travel) return html`<${Line} app=${app} e=${e} icon=${e.travel.mode || 'bus'} tone=${`mode-${e.travel.mode || 'bus'}`} title=${`${e.travel.mode === 'bus' ? 'Bus' : 'Ride'}${e.travel.line ? ` ${e.travel.line}` : ''}`} sub=${`${e.travel.from} → ${e.travel.to}${e.s !== null ? ` · ${timeOf(e.s)}` : ''} · route not recorded`} />`
    return html`
    <${Line} app=${app} e=${e} icon=${entryIcon(e)} tone=${`cat-${e.cat || 'custom'}`} title=${e.nick || e.title}
      sub=${[e.s !== null ? `${timeOf(e.s)}–${timeOf(e.e)}` : '', e.onboard || e.onboardOf ? 'on board' : '', e.place?.name && e.place.name !== e.title && !e.legs ? e.place.name : ''].filter(Boolean).join(' · ')} />
    ${(e.legs || []).map((l, i) => l.stop
      ? (() => { const k = kids.find(x => x.id === l.stop); return html`<${Line} key=${i} app=${app} e=${k || null} icon=${k ? entryIcon(k) : 'pin'} cls="sub" title=${l.name || (k && k.title)} sub=${k && k.xnote ? k.xnote : ''} />` })()
      : html`<${Line} key=${i} app=${app} icon=${l.mode} cls="sub" tone=${`mode-${l.mode}`} title=${l.name || (l.mode === 'boat' ? 'Boat' : 'Bus')} sub=${`${l.from} → ${l.to}`} />`)}
    ${kids.filter(k => !(e.legs || []).some(l => l.stop === k.id)).map(k => html`<${Line} key=${k.id} app=${app} e=${k} icon=${entryIcon(k)} cls="sub" title=${k.title} />`)}
    ${e.flag && html`<li class="mflag"><${Icon} name="info" size=${14} />${e.flag}</li>`}` }
  if (only && !days[0]) return html`<p class="empty">Nothing is recorded for this day.</p>`
  return html`<div class="memo">
    ${!only && html`<header class="memo-hero">
      <p class="memo-kicker">${dm(app.memDays[0])}–${fmtDate(app.memDays[app.memDays.length - 1])}</p>
      <h1>${S.store.tripName || 'Our trip'}</h1>
      ${model.trip.summary && html`<p class="memo-lead">${model.trip.summary}</p>`}
      <ul class="memo-nums">
        <li><b>${app.memDays.length}</b> days</li>
        <li><b>${Math.round(km).toLocaleString('en-GB')}</b> km</li>
        <li><b>${places}</b> things we did</li>
        ${total > 0 && html`<li><b>${Math.round(total).toLocaleString('en-GB')}</b> NOK</li>`}
      </ul>
      ${app.film && app.film.segs.length > 2 && html`<button class="btn primary wide memo-play" onClick=${app.startFilm}><${Icon} name="play" fill=${true} size=${18} />Play the trip · ${Math.round(app.film.dur / 5) * 5} seconds</button>`}
      ${areas.length > 0 && html`<ul class="memo-towns">${areas.map(a => html`<li key=${a.name}><button onClick=${() => app.showArea(a)} aria-label=${`${a.name}: show on the map`}>
        <span class=${`ra-ic ${a.nights ? 'bed' : ''}`}><${Icon} name=${a.nights ? 'stay' : 'check'} size=${14} /></span><b>${a.name}</b>${a.spent ? html`<small>${a.spent}</small>` : ''}</button></li>`)}</ul>`}
    </header>`}
    ${days.map((day, i) => { const title = S.get(`day:${day.d}`)?.data.title, n = (app.memDays || []).indexOf(day.d) + 1, dn = notes.filter(m => m.data.date === day.d), flags = EXTRAS.days[day.d]?.flags || [], sp = spentDay(day.d)
      const empty = !day.rides.length && !day.visits.length && !day.nights.length
      return html`<section key=${day.d} class="memo-day">
        ${!only && html`<header><span class="memo-n">Day ${n}</span><div><h2>${title || longDay(day.d)}</h2><p>${longDay(day.d)}</p></div>
          <button class="iconbtn quiet" aria-label=${`Show ${fmtDate(day.d)} on the map`} onClick=${() => app.goDate(day.d)}><${Icon} name="map" size=${18} /></button></header>`}
        ${empty && html`<p class="mute">Nothing is recorded for this day.</p>`}
        <ul class="mlines">
          ${[...day.rides.map(r => ({ at: r.at, r })), ...day.visits.filter(e => e.s !== null).map(e => ({ at: e.s, e }))].sort((a, b) => a.at - b.at).map(x => (x.r ? ride(x.r) : visit(x.e, day)))}
          ${day.visits.filter(e => e.s === null).map(e => visit(e, day))}
          ${day.nights.map(nt => html`<${Line} key=${`n${nt.e.id}`} app=${app} e=${nt.e} icon="stay" tone="night" title=${nt.aboard ? `Night on board ${nt.e.vehicle || nt.e.nick || ''}`.trim() : `Night at ${nt.e.title}`} />`)}
        </ul>
        ${dn.length > 0 && html`<ul class="memo-notes">${dn.map(m => html`<li key=${m.id}>“${m.data.text}”</li>`)}</ul>`}
        ${flags.map((f, k) => html`<p key=${k} class="mflag"><${Icon} name="info" size=${14} />${f}</p>`)}
        ${sp > 0 && html`<p class="memo-spent">Spent this day: <b>${nok(Math.round(sp))}</b></p>`}
      </section>` })}
    ${!only && html`<div class="btnrow wrap"><button class="btn ghost" onClick=${share}><${Icon} name="share" size=${17} />Share as text</button></div>`}
  </div>`
}

/** Under More: what the review leaves out, with the way back in. Nothing here is removed from the plan. */
export function KeptAside({ app }) {
  const { model } = app
  const inTrip = e => e.type === 'visit' && e.date && (app.memDays || []).includes(e.date)
  const hidden = model.entries.filter(e => e.hidden && e.type !== 'task')
  const open = app.strict ? model.entries.filter(e => inTrip(e) && !e.hidden && e.status !== 'done' && e.status !== 'skipped' && e.status !== 'cancelled') : []
  const skipped = model.entries.filter(e => inTrip(e) && !e.hidden && e.status === 'skipped')
  if (!hidden.length && !open.length && !skipped.length) return null
  const row = (e, btns) => html`<li key=${e.id}><button class="ka-main" onClick=${() => app.openEntry(e.id)}><b>${e.title}</b><small>${e.date ? `${weekday(e.date, true)} ${dm(e.date)}` : e.from ? dm(e.from) : 'no date'}</small></button>${btns}</li>`
  const set = (e, status, label) => S.change(`${label}: “${e.title}”`, () => S.patch(e.id, { status }))
  return html`<section class="block">
    <h3 class="sec">Left out of the review</h3>
    ${open.length > 0 && html`<p class="mute"><b>${open.length} planned, not confirmed.</b> They were in the plan, but nobody marked them as done, so the review does not claim we went.</p>
      <ul class="kalist">${open.map(e => row(e, html`<button class="btn small" onClick=${() => set(e, 'done', 'We went')}>We went</button><button class="btn small ghost" onClick=${() => set(e, 'skipped', 'Did not go')}>Did not</button>`))}</ul>`}
    ${hidden.length > 0 && html`<p class="mute"><b>${hidden.length} hidden.</b></p>
      <ul class="kalist">${hidden.map(e => row(e, html`<button class="btn small" onClick=${() => S.change(`Shown again: “${e.title}”`, () => S.patch(e.id, { hidden: undefined }))}>Show again</button>`))}</ul>`}
    ${skipped.length > 0 && html`<details class="ka-more"><summary>${skipped.length} we did not go to</summary>
      <ul class="kalist">${skipped.map(e => row(e, html`<button class="btn small ghost" onClick=${() => set(e, 'done', 'We went')}>We went</button>`))}</ul></details>`}
  </section>`
}
