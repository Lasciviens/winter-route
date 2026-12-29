// Expenses: one list of what the trip cost, each matched with the place or the
// journey it was for. It joins what was written down in the app with the list
// sealed with the app (see EXTRAS in places.js). Nothing here writes to the plan.
import { html, useState } from '../vendor/preact-htm.js'
import { Icon, Chips } from './ui.js'
import { fmtDate, weekday } from './time.js'
import { arrangeExpenses } from './logic.js'

export const nok = v => { const r = Math.round((+v || 0) * 100) / 100; return `${r.toLocaleString('en-GB', Number.isInteger(r) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })} NOK` }
const dm = d => fmtDate(d || '').slice(0, 5)
const sum = list => Math.round(list.reduce((n, x) => n + x.amount, 0) * 100) / 100
const tally = (list, key) => { const m = new Map(); for (const x of list) m.set(key(x), (m.get(key(x)) || 0) + x.amount); return [...m.entries()].sort((a, b) => b[1] - a[1]) }

export function ExpensesBody({ app }) {
  const all = app.expenses || []
  const [cat, setCat] = useState('all'); const [city, setCity] = useState('all'); const [place, setPlace] = useState('all')
  const [sort, setSort] = useState('day'); const [q, setQ] = useState(''); const [open, setOpen] = useState(false)
  const list = arrangeExpenses(all, { cat, city, place, q }, sort)
  const cats = tally(all, x => x.cat || 'Other'), cities = tally(all, x => x.city || 'No town')
  const total = sum(all), shown = sum(list), narrowed = list.length !== all.length
  const top = Math.max(1, ...cats.map(c => c[1]))
  const loose = all.filter(x => !x.refs.length).length, guessed = all.filter(x => x.guessed).length
  const where = x => x.refs.map(r => app.model.byId.get(r)).filter(Boolean)
  const row = x => { const at = where(x); return html`<li key=${x.id}>
    <span class="c-main"><b>${x.title}</b>
      <small>${[x.cat, x.city ? `${x.city}${x.cityGuess ? ' (town guessed)' : ''}` : '', x.early ? `paid ${dm(x.date)}` : '', x.own ? 'written down in the app' : ''].filter(Boolean).join(' · ')}</small>
      ${x.note && html`<small class="c-note">${x.note}</small>`}
      <span class="c-where">${at.length
        ? at.map(e => html`<button key=${e.id} class="c-sel set" onClick=${() => app.openEntry(e.id)}><${Icon} name="pin" size=${13} />${e.nick || e.title}${x.guessed ? ' (guessed)' : ''}</button>`)
        : html`<span class="c-sel"><${Icon} name="pin" size=${13} />No place in the plan</span>`}</span></span>
    <span class="c-amt">${nok(x.amount)}</span></li>` }
  const days = [...new Set(list.map(x => x.day || ''))]
  if (!all.length) return html`<div class="stack costs"><p class="empty">No expenses yet.</p>
    <div class="btnrow"><button class="btn" onClick=${() => app.open({ type: 'costs-own' })}><${Icon} name="plus" size=${17} />Write one down</button></div></div>`
  return html`<div class="stack costs">
    <div class="balance">
      <p class="balance-big"><b>${nok(total)}</b> for the whole trip</p>
      <p class="mute">${all.length} expenses · ${all.length - loose} matched with a place or a journey${guessed ? ` (${guessed} by its name)` : ''} · ${loose} without one.</p>
      <button class="linkbtn" aria-expanded=${open} onClick=${() => setOpen(!open)}>${open ? 'Hide the summary' : 'By kind and by town'}</button>
      ${open && html`<div class="xsum">
        <ul class="xbars">${cats.map(([c, v]) => html`<li key=${c}><button onClick=${() => setCat(cat === c ? 'all' : c)} aria-pressed=${cat === c}><span>${c}</span><i style=${`--w:${Math.round((v / top) * 100)}%`}></i><b>${nok(Math.round(v))}</b></button></li>`)}</ul>
        <ul class="xtowns">${cities.map(([c, v]) => html`<li key=${c}><button onClick=${() => setCity(city === c ? 'all' : c)} aria-pressed=${city === c}>${c} <b>${nok(Math.round(v))}</b></button></li>`)}</ul>
      </div>`}
    </div>

    <div class="xfilters">
      <div class="chips scroll" role="group" aria-label="Kind of expense">
        <button class=${`chip ${cat === 'all' ? 'on' : ''}`} aria-pressed=${cat === 'all'} onClick=${() => setCat('all')}>All</button>
        ${cats.map(([c]) => html`<button key=${c} class=${`chip ${cat === c ? 'on' : ''}`} aria-pressed=${cat === c} onClick=${() => setCat(c)}>${c}</button>`)}
      </div>
      <div class="xrow">
        <label class="xsel"><span>Town</span><select value=${city} onChange=${e => setCity(e.target.value)}><option value="all">All towns</option>${cities.map(([c]) => html`<option key=${c} value=${c} selected=${c === city}>${c}</option>`)}</select></label>
        <label class="xsel"><span>Place</span><select value=${place} onChange=${e => setPlace(e.target.value)}><option value="all">All</option><option value="with" selected=${place === 'with'}>Matched</option><option value="without" selected=${place === 'without'}>Without a place</option></select></label>
        <label class="xsel"><span>Sort</span><select value=${sort} onChange=${e => setSort(e.target.value)}><option value="day">By day</option><option value="high" selected=${sort === 'high'}>Highest first</option><option value="low" selected=${sort === 'low'}>Lowest first</option><option value="name" selected=${sort === 'name'}>By name</option></select></label>
      </div>
      <div class="searchbox"><${Icon} name="search" size=${17} /><input value=${q} onInput=${e => setQ(e.target.value)} placeholder="Search the expenses" aria-label="Search the expenses" autocomplete="off" /></div>
    </div>

    ${narrowed && html`<p class="xshown"><b>${nok(shown)}</b> in ${list.length} of ${all.length} · <button class="linkbtn" onClick=${() => { setCat('all'); setCity('all'); setPlace('all'); setQ('') }}>Show all</button></p>`}
    ${!list.length && html`<p class="empty">Nothing matches.</p>`}
    ${sort === 'day'
      ? days.map(d => { const rows = list.filter(x => (x.day || '') === d); return html`<section key=${d} class="cday">
          <h3 class="sec">${d ? `${weekday(d, true)} ${fmtDate(d)}` : 'No day'} <span class="count">${nok(sum(rows))}</span></h3>
          <ul class="costlist">${rows.map(row)}</ul></section>` })
      : html`<ul class="costlist">${list.map(row)}</ul>`}

    <div class="btnrow wrap"><button class="btn ghost" onClick=${() => app.open({ type: 'costs-own' })}><${Icon} name="plus" size=${17} />Write down another, or change our own</button></div>
    <p class="field-hint">A ticket paid before the trip is listed on the day of its journey. One payment for several things (a pass for two rides, a cruise with its lunch) is counted once. Whether expenses show at all is a choice on each phone, under More.</p>
  </div>`
}
