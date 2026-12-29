// Pure planning rules that do not depend on the browser: copying a bag,
// working out what a move changes, and where a dropped item lands.
import { toMs, timeOf, hm, minOfDay } from './time.js'
import { checkFit, dayPlan } from './engine.js'

export const DEFAULT_CATS = ['Food & drinks', 'Clothing', 'Electronics', 'Tickets & documents', 'Health & personal care', 'Other']
export const DURATIONS = [15, 30, 45, 60, 90, 120]
const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')
export const bagKey = d => [norm(d.cat), norm(d.name), d.owner || 'shared'].join('|')

/**
 * What copying one day's bag onto another would do.
 * Merge (default) adds only what is missing and leaves existing items and
 * their ticks alone. Replace removes the target's items first. Copies always
 * start unpacked; the source is never touched.
 */
export function planBagCopy(source, target, mode = 'merge') {
  const fresh = s => ({ cat: s.data.cat, name: s.data.name, qty: s.data.qty || 1, owner: s.data.owner || 'shared', note: s.data.note || '', sort: s.data.sort ?? 0, packed: false, packedBy: null })
  const add = [], skip = []
  const have = new Set(mode === 'replace' ? [] : target.map(t => bagKey(t.data)))
  for (const s of [...source].sort((a, b) => (a.data.sort ?? 0) - (b.data.sort ?? 0))) {
    const k = bagKey(s.data)
    if (have.has(k)) { skip.push(s); continue }
    have.add(k); add.push(fresh(s))
  }
  return { mode, add, skip, remove: mode === 'replace' ? target.map(t => t.id) : [], keeps: mode === 'replace' ? 0 : target.length }
}

export function bagCount(items) {
  return { total: items.length, packed: items.filter(i => i.data.packed).length }
}

/** Group a day's bag by category; a pair of personal items with the same name shares one row. */
export function groupBag(items, cats, onlyMissing = false) {
  const order = [...cats]
  for (const i of items) if (!order.includes(i.data.cat)) order.push(i.data.cat)
  return order.map(cat => {
    const mine = items.filter(i => i.data.cat === cat).sort((a, b) => (a.data.sort ?? 0) - (b.data.sort ?? 0))
    const rows = []
    for (const it of mine) {
      const personal = it.data.owner === 'a' || it.data.owner === 'b'
      const row = personal ? rows.find(r => r.pair && norm(r.name) === norm(it.data.name) && !r.items.some(x => x.data.owner === it.data.owner)) : null
      if (row) row.items.push(it)
      else rows.push({ name: it.data.name, pair: personal, items: [it] })
    }
    const visible = onlyMissing ? rows.map(r => ({ ...r, items: r.items.filter(i => !i.data.packed) })).filter(r => r.items.length) : rows
    return { cat, rows: visible, total: mine.length, packed: mine.filter(i => i.data.packed).length }
  })
}

const fmtRange = e => (e.s === null || e.s === undefined ? 'no time' : `${timeOf(e.s)}–${timeOf(e.e)}`)

/**
 * Moving an entry to a date/time: whether it fits, and — only if asked — which
 * later flexible plans would be pushed back. Booked journeys and reservations
 * are never moved by this.
 */
export function planMove(model, entry, target, pushLater = false) {
  const dur = entry.dur || 60
  const draft = { type: 'visit', cat: entry.cat, title: entry.title, date: target.date, start: target.start || null, dur, place: entry.place, onboard: entry.onboard }
  const fit = checkFit(model, draft, entry.id)
  const shifts = []
  if (fit.timed && target.date) {
    let cursor = fit.endMs
    const later = model.timed.filter(v => v.id !== entry.id && !v.onboardOf && v.date === target.date && v.e > fit.startMs).sort((a, b) => a.s - b.s)
    for (const v of later) {
      if (v.s >= cursor) break
      if (v.plan === 'booked') { shifts.push({ id: v.id, title: v.title, fixed: true, from: fmtRange(v) }); break }
      const start = Math.ceil(cursor / 300000) * 300000
      shifts.push({ id: v.id, title: v.title, fixed: false, from: fmtRange(v), start: timeOf(start), to: `${timeOf(start)}–${timeOf(start + v.dur * 60000)}`, crossesMidnight: timeOf(start) < timeOf(v.s) })
      cursor = start + v.dur * 60000
    }
  }
  const movable = shifts.filter(s => !s.fixed && !s.crossesMidnight)
  const issues = pushLater ? fit.issues.filter(i => !(i.type === 'overlap' && movable.some(s => s.id === i.with))) : fit.issues
  return { fit, issues, ok: !issues.some(i => i.level === 'bad'), shifts, movable, draft, from: { date: entry.date || null, range: fmtRange(entry) } }
}

/** A start time just after the item that precedes a drop position. */
export function dropStart(model, date, afterEntry, dur = 60) {
  const plan = dayPlan(model, date)
  if (afterEntry && afterEntry.e) {
    const t = Math.ceil(afterEntry.e / 300000) * 300000
    return timeOf(t)
  }
  const first = plan.gaps[0]
  if (first) return timeOf(Math.ceil(first.s / 300000) * 300000)
  return '10:00'
}

/** A sort value between two neighbours. */
export function sortBetween(before, after) {
  const a = before ?? null, b = after ?? null
  if (a === null && b === null) return 1000
  if (a === null) return b - 10
  if (b === null) return a + 10
  return (a + b) / 2
}

export const addMinutes = (start, dur) => hm(minOfDay(start) + dur)
export const validRange = (date, start) => isFinite(toMs(`${date}T${start}`))

// ── expenses and the places they belong to ──

const KINDS = [
  [/\b(lunch|dinner|breakfast|brunch|supper|meal|food|restaurant|pizza|burger|sushi|soup|fish and chips)\b/, e => e.type === 'visit' && (e.cat === 'restaurant' || e.cat === 'meal')],
  [/\b(coffee|cafe|café|cake|bakery|pastry|bun|waffle|hot chocolate|tea|ice cream)\b/, e => e.type === 'visit' && (e.cat === 'cafe' || e.cat === 'meal')],
  // a named kind of transport only fits a journey of that kind
  [/\b(taxi|bus|train|tram|ferry|boat|ship|metro|transfer|seat|fare)\b/, (e, t) => e.type === 'transport' && (!/\b(taxi|bus|train|tram|ferry|boat|ship|metro)\b/.test(t) || (e.mode === 'boat' || e.mode === 'ship' ? /\b(ferry|boat|ship)\b/ : new RegExp(`\\b${e.mode}\\b`)).test(t))],
  [/\b(hotel|room|night|minibar|city tax)\b/, e => e.type === 'stay'],
  [/\b(museum|entrance|entry|admission|tour|cable car|funicular|aquarium|sauna|cruise|guide)\b/, e => e.type === 'visit' && e.cat === 'attraction'],
  [/\b(souvenir|gift|shop|shopping|market|store)\b/, e => e.type === 'visit' && e.cat === 'shopping'],
]
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'our', 'two', 'both', 'ticket', 'tickets', 'nok', 'kr'])
const words = t => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9æøåäöü]+/).filter(w => w.length >= 3 && !STOP.has(w))
/** What an expense can belong to on its day: what we visited, where we slept and how we travelled. */
export function expensePlaces(entries, date) {
  return entries.filter(e => e.status !== 'cancelled' && e.status !== 'skipped' && e.type !== 'task' && (e.type === 'stay' ? e.from && e.to && e.from <= date && date <= e.to : e.date === date))
}
/**
 * The plan item an expense most likely belongs to, or null when nothing stands out.
 * A shared word in the two names counts most ("Aquarium tickets" and "The aquarium");
 * after that the kind of thing ("lunch" and the one meal of that day).
 */
export function matchExpense(x, entries) {
  if (!x || !x.date) return null
  const title = String(x.title || '').toLowerCase(), mine = new Set(words(x.title))
  let best = null, score = 0, tie = false
  for (const e of expensePlaces(entries, x.date)) {
    const theirs = new Set([...words(e.title), ...words(e.place?.name)])
    let s = 0
    for (const w of mine) if (theirs.has(w)) s += 3
    for (const [re, is] of KINDS) if (re.test(title) && is(e, title)) { s += 1; break }
    // written down on the day itself: the clock helps to tell lunch from dinner
    if (s > 0 && x.at && e.s !== null && e.s !== undefined && e.e && x.at >= e.s - 30 * 60000 && x.at <= e.e + 90 * 60000) s += 0.5
    if (s > score) { best = e; score = s; tie = false } else if (s === score && s > 0) tie = true
  }
  return best && score >= 1 && !tie ? best : null
}
/** Sums per plan item: { [entryId]: { sum, n } }, counting only expenses whose place still exists. */
export function spentByEntry(expenses, byId) {
  const out = {}
  for (const x of expenses) {
    if (!x.ref || (byId && !byId.get(x.ref))) continue
    const o = out[x.ref] || (out[x.ref] = { sum: 0, n: 0 })
    o.sum += +x.amount || 0; o.n++
  }
  return out
}

/**
 * Every expense we know of, as one list: those written down in the app (they can be
 * changed there) and the list sealed with the app (fixed). A sealed one that was also
 * written down in the app is not listed twice. Each gets the plan items it belongs to:
 * the ones named for it, or else a guess from its name; and the trip day it counts
 * for, which for a ticket paid weeks ahead is the day of the journey.
 *   own:    [{ id, title, amount, date, ref, by, split, at }]
 *   sealed: [{ id, title, amount, date, refs, cat, city, cityGuess, note, src }]
 */
export function mergeExpenses(own, sealed, entries, byId) {
  const out = []
  const dayOf = e => (e ? e.date || (typeof e.from === 'string' ? e.from : '') || (e.dep ? String(e.dep).slice(0, 10) : '') : '')
  const settle = x => {
    let refs = (x.refs || []).filter(r => byId.get(r)), guessed = false
    if (!refs.length) { const g = matchExpense({ title: x.title, date: x.date, at: x.at }, entries); if (g) { refs = [g.id]; guessed = true } }
    const first = refs.length ? byId.get(refs[0]) : null
    return { ...x, amount: Math.round((+x.amount || 0) * 100) / 100, refs, guessed, day: dayOf(first) || x.date || '', early: !!(first && x.date && dayOf(first) && x.date < dayOf(first)) }
  }
  for (const x of own) out.push(settle({ ...x, own: true, refs: x.ref ? [x.ref] : [] }))
  for (const x of sealed) {
    const twin = out.some(o => o.own && Math.abs(o.amount - (+x.amount || 0)) < 0.005 && (o.date === x.date || o.refs.some(r => (x.refs || []).includes(r))))
    if (!twin) out.push(settle({ ...x, own: false }))
  }
  return out
}
/**
 * What was spent on each plan item. An expense that covers several items (one pass for
 * two bus rides, a cruise with its lunch) is counted once, on the first of them; the
 * others get a note that they were covered by it.
 */
export function spentOn(list) {
  const sums = {}, covered = {}
  for (const x of list) {
    if (!x.refs || !x.refs.length) continue
    const o = sums[x.refs[0]] || (sums[x.refs[0]] = { sum: 0, n: 0, items: [] })
    o.sum = Math.round((o.sum + x.amount) * 100) / 100; o.n++; o.items.push(x)
    for (const r of x.refs.slice(1)) (covered[r] || (covered[r] = [])).push(x)
  }
  return { sums, covered }
}
/** Filter and sort a merged list. f: { cat, city, place: 'all'|'with'|'without', q }, sort: 'day'|'high'|'low'|'name'. */
export function arrangeExpenses(list, f = {}, sort = 'day') {
  const q = String(f.q || '').trim().toLowerCase()
  const out = list.filter(x => (!f.cat || f.cat === 'all' || (x.cat || 'Other') === f.cat) && (!f.city || f.city === 'all' || (x.city || '') === f.city)
    && (f.place === 'with' ? x.refs.length > 0 : f.place === 'without' ? x.refs.length === 0 : true) && (!q || `${x.title} ${x.note || ''}`.toLowerCase().includes(q)))
  const by = { day: (a, b) => String(a.day).localeCompare(String(b.day)) || String(a.title).localeCompare(String(b.title)), high: (a, b) => b.amount - a.amount, low: (a, b) => a.amount - b.amount, name: (a, b) => String(a.title).localeCompare(String(b.title)) }
  return out.sort(by[sort] || by.day)
}

/**
 * A practical step of the plan rather than something we did: getting to a station,
 * a transfer with the luggage, checking in, a break pencilled in. Useful while
 * travelling; when looking back it is not told as a visit.
 */
export function isChore(e) {
  if (!e || e.type !== 'visit') return false
  if (e.cat === 'break') return true
  const t = String(e.title || '').toLowerCase()
  return /^(reach|get to|go to|walk to|transfer to|check[ -]?in\b|check[ -]?out\b|drop the bags|drop off|leave the bags|collect the|pick up the|early luggage|luggage|pack\b)/.test(t)
    || /\b(before (the )?departure|luggage drop|left luggage|with (both|the|our) (suitcases|bags))\b/.test(t)
}
