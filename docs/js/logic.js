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

/**
 * Shared spending: who paid what, and who owes whom.
 * An expense is { amount, paidBy: 'a'|'b', forWhom: 'both'|'a'|'b' }. "both" is split evenly.
 * owedToA > 0 means b owes a that much; < 0 means a owes b.
 */
export function spendTotals(expenses) {
  let a = 0, b = 0, owedToA = 0
  for (const x of expenses) {
    const amt = +x.amount
    if (!isFinite(amt) || amt <= 0) continue
    const payer = x.paidBy === 'b' ? 'b' : 'a', other = payer === 'a' ? 'b' : 'a'
    if (payer === 'a') a += amt; else b += amt
    const share = x.forWhom === other ? amt : x.forWhom === payer ? 0 : amt / 2
    owedToA += payer === 'a' ? share : -share
  }
  const r = n => Math.round(n * 100) / 100
  return { a: r(a), b: r(b), total: r(a + b), owedToA: r(owedToA) }
}
