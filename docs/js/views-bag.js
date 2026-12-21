// The day bag (what we carry when we leave the accommodation) and the separate
// preparation checklist for the suitcases.
import { html, useMemo, useState } from '../vendor/preact-htm.js'
import { Icon, Chips, Field, ConfirmButton, Progress } from './ui.js'
import { fmtDate, weekday } from './time.js'
import { planBagCopy, bagCount, groupBag, DEFAULT_CATS } from './logic.js'
import * as S from './store.js'

export const bagItems = date => S.all('bag').filter(i => i.data.date === date)
export const bagCats = () => S.get('bagcats')?.data.list || DEFAULT_CATS
const ownerWord = o => (o === 'shared' ? 'Shared' : o === S.store.slot ? 'Mine' : `${S.memberName(o, 'Partner')}’s`)
const who = slot => (slot === S.store.slot ? 'me' : S.memberName(slot, 'partner'))
const OWNERS = () => [{ id: 'shared', label: 'Shared' }, { id: S.store.slot, label: 'Mine' }, { id: S.partnerSlot(), label: `${S.memberName(S.partnerSlot(), 'Partner')}’s` }, { id: 'each', label: 'One each' }]

function togglePacked(it) {
  S.patch(it.id, { packed: !it.data.packed, packedBy: it.data.packed ? null : S.store.slot })
}
function addItem(date, cat, name, owner, qty = 1) {
  const sort = Math.max(0, ...bagItems(date).map(i => i.data.sort ?? 0)) + 10
  const base = { date, cat, name: name.trim(), qty, packed: false, packedBy: null, note: '', sort }
  S.change(`Added “${base.name}” to the bag`, () => {
    if (owner === 'each') { S.put(S.newId('bag'), 'bag', { ...base, owner: 'a' }); S.put(S.newId('bag'), 'bag', { ...base, owner: 'b', sort: sort + 1 }) }
    else S.put(S.newId('bag'), 'bag', { ...base, owner })
  }, { quiet: true })
}

function Tick({ it, label }) {
  const on = !!it.data.packed
  return html`<button class=${`tick ${on ? 'on' : ''}`} role="checkbox" aria-checked=${on} aria-label=${label} onClick=${() => togglePacked(it)}><${Icon} name="check" size=${15} /></button>`
}

function BagRow({ row, onEdit }) {
  const first = row.items[0].data
  if (row.pair) {
    const ordered = [...row.items].sort((a, b) => (a.data.owner === S.store.slot ? -1 : 1) - (b.data.owner === S.store.slot ? -1 : 1))
    return html`<li class="bagrow pair">
      <button class="bag-name" onClick=${() => onEdit(row.items[0].id)}>${first.name}${first.qty > 1 ? html` <span class="qty">×${first.qty}</span>` : ''}${first.note ? html`<small>${first.note}</small>` : ''}</button>
      <div class="pairticks">${ordered.map(it => html`<label key=${it.id} class=${`ptick ${it.data.packed ? 'on' : ''}`}>
        <${Tick} it=${it} label=${`${first.name}, ${ownerWord(it.data.owner)}`} /><span>${ownerWord(it.data.owner)}</span></label>`)}</div>
    </li>`
  }
  const it = row.items[0]
  return html`<li class=${`bagrow ${it.data.packed ? 'packed' : ''}`}>
    <${Tick} it=${it} label=${first.name} />
    <button class="bag-name" onClick=${() => onEdit(it.id)}>${first.name}${first.qty > 1 ? html` <span class="qty">×${first.qty}</span>` : ''}
      <small>${[ownerWord(first.owner), it.data.packed && it.data.packedBy ? `packed by ${who(it.data.packedBy)}` : '', first.note].filter(Boolean).join(' · ')}</small></button>
    ${S.isPending(it.id) && html`<span class="badge wait" title="Kept on this phone until a connection returns">not sent</span>`}
  </li>`
}

function AddInline({ date, cat }) {
  const [name, setName] = useState('')
  const [owner, setOwner] = useState('shared')
  const opts = OWNERS()
  const next = () => setOwner(opts[(opts.findIndex(o => o.id === owner) + 1) % opts.length].id)
  return html`<form class="inline-add" onSubmit=${e => { e.preventDefault(); if (name.trim()) { addItem(date, cat, name, owner); setName('') } }}>
    <input value=${name} onInput=${e => setName(e.target.value)} placeholder=${`Add to ${cat.toLowerCase()}`} aria-label=${`Add an item to ${cat}`} enterkeyhint="done" />
    <button type="button" class="chip small" onClick=${next} aria-label=${`Owner: ${opts.find(o => o.id === owner).label}. Tap to change.`}>${opts.find(o => o.id === owner).label}</button>
    <button class="iconbtn" aria-label="Add item" disabled=${!name.trim()}><${Icon} name="plus" /></button>
  </form>`
}

export function BagView({ app }) {
  const date = app.date
  const items = bagItems(date)
  const cats = bagCats()
  const [missing, setMissing] = useState(false)
  const [newCat, setNewCat] = useState(null)
  const groups = groupBag(items, cats, missing)
  const c = bagCount(items)
  const day = S.get(`day:${date}`)?.data
  const addCat = () => { const n = (newCat || '').trim(); if (n && !cats.some(x => x.toLowerCase() === n.toLowerCase())) S.put('bagcats', 'bagcats', { list: [...cats, n] }); setNewCat(null) }
  return html`<div class="page">
    <header class="pagehead">
      <div class="pagedate">
        <button class="iconbtn" aria-label="Previous day" onClick=${() => app.stepDate(-1)}><${Icon} name="left" /></button>
        <div><p class="kicker">Day bag</p><h1>${weekday(date, true)} ${fmtDate(date)}</h1></div>
        <button class="iconbtn" aria-label="Next day" onClick=${() => app.stepDate(1)}><${Icon} name="right" /></button>
      </div>
      <div class="bagsum">
        <span class="bagsum-n"><${Icon} name="bag" size=${22} /><b>${c.packed} of ${c.total}</b> packed</span>
        <${Progress} pct=${c.total ? c.packed / c.total : 0} tone="ink" label="Packed" />
      </div>
      <p class="sec-hint">${day?.title ? `${day.title}. ` : ''}What we carry when we leave the accommodation. Suitcases are on the preparation list.</p>
      <div class="btnrow wrap">
        <button class=${`chip ${missing ? 'on' : ''}`} aria-pressed=${missing} onClick=${() => setMissing(!missing)}>Only what is missing</button>
        <button class="chip" onClick=${() => app.open({ type: 'copybag' })}><${Icon} name="copy" size=${16} />Copy from another day</button>
        <button class="chip" onClick=${() => app.open({ type: 'prep' })}><${Icon} name="list" size=${16} />Preparation list</button>
      </div>
    </header>
    ${c.total === 0 && html`<p class="empty">This bag is empty. Type an item under a category, or copy the bag from another day and adjust it.</p>`}
    ${missing && c.total > 0 && c.packed === c.total && html`<p class="empty">Everything for this day is packed.</p>`}
    ${groups.map(g => (missing && !g.rows.length) ? null : html`<section class="bagcat" key=${g.cat}>
      <h3 class="sec">${g.cat} ${g.total ? html`<span class="count">${g.packed} of ${g.total}</span>` : ''}
        ${!g.total && !DEFAULT_CATS.includes(g.cat) && html`<button class="iconbtn quiet small" aria-label=${`Remove category ${g.cat}`} onClick=${() => S.put('bagcats', 'bagcats', { list: cats.filter(x => x !== g.cat) })}><${Icon} name="x" size=${15} /></button>`}</h3>
      <ul class="baglist">${g.rows.map(r => html`<${BagRow} key=${r.items.map(i => i.id).join()} row=${r} onEdit=${id => app.open({ type: 'bagitem', id })} />`)}</ul>
      ${!missing && html`<${AddInline} date=${date} cat=${g.cat} />`}
    </section>`)}
    ${!missing && (newCat === null
      ? html`<button class="btn ghost" onClick=${() => setNewCat('')}><${Icon} name="plus" size=${17} />New category</button>`
      : html`<form class="inline-add" onSubmit=${e => { e.preventDefault(); addCat() }}><input value=${newCat} onInput=${e => setNewCat(e.target.value)} placeholder="Category name" aria-label="New category name" autofocus /><button class="btn small">Add</button><button type="button" class="btn small ghost" onClick=${() => setNewCat(null)}>Cancel</button></form>`)}
  </div>`
}

export function BagItemBody({ app, id, onClose }) {
  const doc = S.get(id)
  if (!doc) return html`<p class="empty">That item was removed.</p>`
  const d = doc.data
  const cats = bagCats()
  const siblings = bagItems(d.date).filter(i => i.data.cat === d.cat).sort((a, b) => (a.data.sort ?? 0) - (b.data.sort ?? 0))
  const idx = siblings.findIndex(i => i.id === id)
  const twin = (d.owner === 'a' || d.owner === 'b') ? bagItems(d.date).find(i => i.id !== id && i.data.cat === d.cat && i.data.name.trim().toLowerCase() === d.name.trim().toLowerCase() && i.data.owner !== d.owner && i.data.owner !== 'shared') : null
  const both = fields => S.change(null, () => { S.patch(id, fields); if (twin) S.patch(twin.id, fields) })
  const swap = dir => { const o = siblings[idx + dir]; if (!o) return; S.change(null, () => { S.patch(id, { sort: o.data.sort ?? 0 }); S.patch(o.id, { sort: d.sort ?? 0 }); if ((o.data.sort ?? 0) === (d.sort ?? 0)) S.patch(id, { sort: (d.sort ?? 0) + dir }) }) }
  return html`<div class="stack">
    <${Field} label="Item"><input value=${d.name} onInput=${e => both({ name: e.target.value })} /><//>
    <div class="grid2">
      <${Field} label="Quantity"><div class="stepper"><button class="btn small ghost" aria-label="One less" onClick=${() => both({ qty: Math.max(1, (d.qty || 1) - 1) })}>−</button><b>${d.qty || 1}</b><button class="btn small ghost" aria-label="One more" onClick=${() => both({ qty: (d.qty || 1) + 1 })}>+</button></div><//>
      <${Field} label="Category"><select value=${d.cat} onChange=${e => both({ cat: e.target.value })}>${cats.map(c => html`<option key=${c}>${c}</option>`)}${!cats.includes(d.cat) && html`<option>${d.cat}</option>`}</select><//>
    </div>
    <div><span class="field-label">Whose</span>
      ${twin ? html`<p class="mute">One each: a separate tick for each of us.</p><button class="btn small ghost" onClick=${() => S.change('Made it one shared item', () => { S.patch(id, { owner: 'shared' }); S.remove(twin.id) })}>Make it one shared item</button>`
        : html`<${Chips} options=${OWNERS()} value=${d.owner} onChange=${o => { if (o === 'each') S.change('Made it one each', () => { S.patch(id, { owner: S.store.slot }); S.put(S.newId('bag'), 'bag', { ...d, owner: S.partnerSlot(), packed: false, packedBy: null, sort: (d.sort ?? 0) + 1 }) }); else S.patch(id, { owner: o }) }} cls="wrap" />`}
    </div>
    <${Field} label="Note"><input value=${d.note || ''} onInput=${e => both({ note: e.target.value })} placeholder="Optional" /><//>
    <div class="btnrow wrap">
      <button class="btn small ghost" disabled=${idx <= 0} onClick=${() => swap(-1)}><${Icon} name="up" size=${16} />Move up</button>
      <button class="btn small ghost" disabled=${idx < 0 || idx >= siblings.length - 1} onClick=${() => swap(1)}><${Icon} name="down" size=${16} />Move down</button>
      <${ConfirmButton} label=${twin ? 'Remove both' : 'Remove'} confirm="Tap again to remove" icon="trash" cls="btn small ghost danger" onConfirm=${() => { S.change(`Removed “${d.name}” from the bag`, () => { S.remove(id); if (twin) S.remove(twin.id) }); onClose() }} />
    </div>
    <div class="formfoot"><button class="btn primary" onClick=${onClose}>Done</button></div>
  </div>`
}

export function CopyBagBody({ app, onClose }) {
  const target = app.date
  const all = S.all('bag')
  const days = [...new Set(all.map(i => i.data.date))].filter(d => d !== target).sort()
  const [from, setFrom] = useState(days.includes(app.prevBagDate) ? app.prevBagDate : days[0] || '')
  const [mode, setMode] = useState('merge')
  const targetItems = all.filter(i => i.data.date === target)
  const plan = useMemo(() => (from ? planBagCopy(all.filter(i => i.data.date === from), targetItems, mode) : null), [from, mode, S.store.version])
  if (!days.length) return html`<p class="empty">No other day has a bag yet.</p>`
  const apply = () => {
    S.change(`Copied the bag from ${fmtDate(from)}`, () => {
      for (const id of plan.remove) S.remove(id)
      let sort = mode === 'replace' ? 0 : Math.max(0, ...targetItems.map(i => i.data.sort ?? 0))
      for (const it of plan.add) S.put(S.newId('bag'), 'bag', { ...it, date: target, sort: (sort += 10) })
      const cats = bagCats(); const extra = [...new Set(plan.add.map(i => i.cat))].filter(c => !cats.includes(c))
      if (extra.length) S.put('bagcats', 'bagcats', { list: [...cats, ...extra] })
    })
    onClose()
  }
  return html`<div class="stack">
    <p>Into <b>${weekday(target, true)} ${fmtDate(target)}</b>, which has ${targetItems.length} item${targetItems.length === 1 ? '' : 's'}.</p>
    <${Field} label="Copy from"><select value=${from} onChange=${e => setFrom(e.target.value)}>${days.map(d => html`<option key=${d} value=${d}>${weekday(d, true)} ${fmtDate(d)} · ${all.filter(i => i.data.date === d).length} items</option>`)}</select><//>
    <${Chips} options=${[{ id: 'merge', label: 'Merge' }, { id: 'replace', label: 'Replace' }]} value=${mode} onChange=${setMode} />
    ${plan && html`<div class="copyplan">
      <p><b>${plan.add.length}</b> item${plan.add.length === 1 ? '' : 's'} will be added, all unpacked.${mode === 'merge' ? html` <b>${plan.skip.length}</b> already here and left as they are, ticks included.` : html` The <b>${plan.remove.length}</b> item${plan.remove.length === 1 ? '' : 's'} here now will be removed.`}</p>
      <ul>${plan.add.slice(0, 60).map((i, k) => html`<li key=${k}><span>${i.name}${i.qty > 1 ? ` ×${i.qty}` : ''}</span><small>${i.cat} · ${ownerWord(i.owner)}</small></li>`)}</ul>
      ${plan.add.length === 0 && html`<p class="mute">Nothing new to add.</p>`}
    </div>`}
    <p class="field-hint">The source day is not changed, and later edits to either bag stay separate.</p>
    <div class="formfoot">
      <button class="btn ghost" onClick=${onClose}>Cancel</button>
      ${mode === 'replace' && targetItems.length > 0
        ? html`<${ConfirmButton} label=${`Replace ${targetItems.length} items`} confirm="Tap again to replace this bag" cls="btn primary" onConfirm=${apply} />`
        : html`<button class="btn primary" disabled=${!plan || (!plan.add.length && !plan.remove.length)} onClick=${apply}>${mode === 'merge' ? `Add ${plan ? plan.add.length : 0} items` : 'Copy'}</button>`}
    </div>
  </div>`
}

const PREP_GROUPS = ['Wash', 'Pack', 'Wear on departure', 'Last-minute checks']
export function PrepBody() {
  const items = S.all('prep').sort((a, b) => (a.data.sort ?? 0) - (b.data.sort ?? 0))
  const groups = [...PREP_GROUPS, ...new Set(items.map(i => i.data.group).filter(g => !PREP_GROUPS.includes(g)))]
  const done = items.filter(i => i.data.done).length
  const [draft, setDraft] = useState({})
  const [editing, setEditing] = useState(null)
  const add = g => { const t = (draft[g] || '').trim(); if (!t) return; S.put(S.newId('prep'), 'prep', { group: g, text: t, note: '', done: false, doneBy: null, sort: Math.max(0, ...items.map(i => i.data.sort ?? 0)) + 10 }); setDraft({ ...draft, [g]: '' }) }
  return html`<div class="stack prep">
    <div class="bagsum"><span class="bagsum-n"><b>${done} of ${items.length}</b> done</span><${Progress} pct=${items.length ? done / items.length : 0} tone="ink" label="Preparation done" /></div>
    <p class="sec-hint">For the suitcases and the morning we leave: one suitcase and one day bag each. The day bags have their own lists.</p>
    ${groups.map(g => html`<section key=${g}>
      <h3 class="sec">${g}</h3>
      <ul class="baglist">${items.filter(i => i.data.group === g).map(i => html`<li key=${i.id} class=${`bagrow ${i.data.done ? 'packed' : ''}`}>
        <button class=${`tick ${i.data.done ? 'on' : ''}`} role="checkbox" aria-checked=${!!i.data.done} aria-label=${i.data.text} onClick=${() => S.patch(i.id, { done: !i.data.done, doneBy: i.data.done ? null : S.store.slot })}><${Icon} name="check" size=${15} /></button>
        ${editing === i.id
          ? html`<input class="grow" value=${i.data.text} onInput=${e => S.patch(i.id, { text: e.target.value })} onBlur=${() => setEditing(null)} onKeyDown=${e => e.key === 'Enter' && setEditing(null)} autofocus aria-label="Edit item" />`
          : html`<button class="bag-name" onClick=${() => setEditing(i.id)}>${i.data.text}<small>${[i.data.note, i.data.done && i.data.doneBy ? `done by ${who(i.data.doneBy)}` : ''].filter(Boolean).join(' · ')}</small></button>`}
        <button class="iconbtn quiet small" aria-label=${`Remove ${i.data.text}`} onClick=${() => S.change(`Removed “${i.data.text}”`, () => S.remove(i.id))}><${Icon} name="x" size=${16} /></button>
      </li>`)}</ul>
      <form class="inline-add" onSubmit=${e => { e.preventDefault(); add(g) }}>
        <input value=${draft[g] || ''} onInput=${e => setDraft({ ...draft, [g]: e.target.value })} placeholder=${`Add to ${g.toLowerCase()}`} aria-label=${`Add to ${g}`} enterkeyhint="done" />
        <button class="iconbtn" aria-label="Add" disabled=${!(draft[g] || '').trim()}><${Icon} name="plus" /></button></form>
    </section>`)}
  </div>`
}
