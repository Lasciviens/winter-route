// The schedule engine on a small invented trip (no real itinerary lives in this repository).
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildModel, stateAt, dayPlan, checkFit, mapData } from '../docs/js/engine.js'
import { planBagCopy, groupBag, planMove } from '../docs/js/logic.js'
import { toMs, timeOf, fmtDate, fmtDur, fmtCountdown, hm } from '../docs/js/time.js'

// polyline for (60.0,10.0) → (60.0,10.1) → (60.1,10.1): an L-shaped route
const enc = pts => { let out = '', pl = 0, po = 0; for (const [la, lo] of pts) { for (const d0 of [Math.round(la * 1e5) - pl, Math.round(lo * 1e5) - po]) { let d = d0 < 0 ? ~(d0 << 1) : d0 << 1; while (d >= 0x20) { out += String.fromCharCode((0x20 | (d & 0x1f)) + 63); d >>= 5 } out += String.fromCharCode(d + 63) } pl = Math.round(la * 1e5); po = Math.round(lo * 1e5) } return out }
const docs = [
  { id: 'route:l', kind: 'route', data: { name: 'L', mode: 'train', enc: enc([[60, 10], [60, 10.1], [60.1, 10.1]]), quality: 'operator' } },
  { id: 'e-train', kind: 'entry', data: { type: 'transport', mode: 'train', line: 'T1', title: 'T1 A → C', plan: 'booked', dep: '2030-01-02T10:00', arr: '2030-01-02T12:00', route: 'route:l', from: { name: 'A', lat: 60, lon: 10 }, to: { name: 'C', lat: 60.1, lon: 10.1 },
    stops: [{ name: 'A', lat: 60, lon: 10, dep: '2030-01-02T10:00' }, { name: 'B', lat: 60, lon: 10.1, arr: '2030-01-02T10:30', dep: '2030-01-02T10:40' }, { name: 'C', lat: 60.1, lon: 10.1, arr: '2030-01-02T12:00' }] } },
  { id: 'e-bus', kind: 'entry', data: { type: 'transport', mode: 'bus', line: 'B9', title: 'B9 C → D', plan: 'booked', dep: '2030-01-02T12:30', arr: '2030-01-02T13:00', from: { name: 'C stop', lat: 60.1, lon: 10.101 }, to: { name: 'D', lat: 60.2, lon: 10.2 }, board: { walkMin: 4, bufferMin: 6 } } },
  { id: 'e-snack', kind: 'entry', data: { type: 'visit', cat: 'meal', title: 'Snack', date: '2030-01-02', start: '11:00', dur: 20 } },
  { id: 'e-idea', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Tower', date: null } },
].map(d => ({ ...d, rev: 1 }))
const model = buildModel(docs)
const at = t => stateAt(model, toMs(t))

test('formatting: DD.MM.YYYY, 24-hour clock, durations and countdowns', () => {
  assert.equal(fmtDate('2030-01-02'), '02.01.2030'); assert.equal(hm(65), '01:05'); assert.equal(timeOf(toMs('2030-01-02T07:05')), '07:05')
  assert.equal(fmtDur(407), '6 h 47 min'); assert.equal(fmtCountdown(8 * 60000), '8 min'); assert.equal(fmtCountdown(0), 'now')
})
test('progress follows the timetable and the traced line, not a straight line', () => {
  const s = at('2030-01-02T10:15')
  assert.equal(s.now.kind, 'journey'); assert.equal(s.now.pct, 0.125); assert.equal(s.now.segPct, 0.5)
  assert.ok(Math.abs(s.position.lat - 60) < 1e-6 && Math.abs(s.position.lon - 10.05) < 1e-4, 'halfway along the first side of the L')
  const stop = at('2030-01-02T10:35')
  assert.equal(stop.now.atStop.name, 'B'); assert.ok(Math.abs(stop.position.lon - 10.1) < 1e-6)
  const later = at('2030-01-02T11:20')  // halfway between B (dep 10:40) and C (arr 12:00)
  assert.ok(Math.abs(later.position.lat - 60.05) < 1e-4 && Math.abs(later.position.lon - 10.1) < 1e-6)
})
test('a transfer shows total time, time left and usable time', () => {
  const s = at('2030-01-02T12:10')
  assert.equal(s.now.kind, 'transfer'); assert.equal(s.now.totalMin, 30); assert.equal(Math.round(s.now.leftMs / 60000), 20); assert.equal(s.now.usableMin, 10)
})
test('an on-board snack is fine; an hour before a departure is not', () => {
  assert.equal(model.byId.get('e-snack').onboardOf.line, 'Train')
  assert.equal(model.byId.get('e-train').title, 'Train A → C'); assert.equal(model.byId.get('e-train').code, 'T1'); assert.equal(model.byId.get('e-bus').title, 'Bus C → D')
  assert.equal(dayPlan(model, '2030-01-02').issues.size, 0)
  const fit = checkFit(model, { cat: 'cafe', date: '2030-01-02', start: '12:05', dur: 60 })
  assert.equal(fit.ok, false); assert.equal(fit.end, '13:05'); assert.equal(fit.availMin, 15)
})
test('an untraced journey is never bridged with a straight line', () => {
  const md = mapData(model, '2030-01-02', toMs('2030-01-02T12:45'))
  assert.equal(md.all.length, 1); assert.equal(md.day.some(d => d.entryId === 'e-bus'), false); assert.equal(md.gaps[0].entryId, 'e-bus')
  assert.ok(md.stops.some(s => s.entryId === 'e-bus'), 'its known stops are still shown')
})
test('moving a plan onto the clock reports what it would push, and leaves bookings alone', () => {
  const m2 = buildModel([...docs, { id: 'e-a', kind: 'entry', rev: 1, data: { type: 'visit', cat: 'attraction', title: 'Museum', date: '2030-01-03', start: '10:00', dur: 60 } }, { id: 'e-b', kind: 'entry', rev: 1, data: { type: 'visit', cat: 'restaurant', title: 'Table', plan: 'booked', date: '2030-01-03', start: '12:00', dur: 60 } }])
  const p = planMove(m2, m2.byId.get('e-idea'), { date: '2030-01-03', start: '09:30' }, true)
  assert.deepEqual(p.movable.map(s => [s.title, s.to]), [['Museum', '10:30–11:30']]); assert.equal(p.ok, true)
  const q = planMove(m2, m2.byId.get('e-idea'), { date: '2030-01-03', start: '11:30' }, true)
  assert.equal(q.ok, false); assert.equal(q.shifts[0].fixed, true)
})
test('bag copy rules and paired personal items', () => {
  const it = (id, name, owner, packed = false, date = 'd1') => ({ id, kind: 'bag', data: { date, cat: 'Other', name, owner, qty: 1, packed, sort: 0 } })
  const src = [it('1', 'Water', 'a', true), it('2', 'Water', 'b'), it('3', 'Charger', 'shared', true)]
  const merge = planBagCopy(src, [it('9', 'charger ', 'shared', true, 'd2')])
  assert.equal(merge.add.length, 2); assert.equal(merge.skip.length, 1); assert.ok(merge.add.every(a => a.packed === false)); assert.deepEqual(merge.remove, [])
  assert.deepEqual(planBagCopy(src, [it('9', 'Old', 'shared', false, 'd2')], 'replace').remove, ['9'])
  const g = groupBag(src, ['Other'])[0]
  assert.equal(g.rows.length, 2); assert.equal(g.rows[0].pair, true); assert.equal(g.rows[0].items.length, 2); assert.equal(g.packed, 2)
})

test('a journey over two days keeps its whole line on the map on both days', () => {
  const night = buildModel([docs[0], { id: 'e-night', kind: 'entry', rev: 1, data: { type: 'transport', mode: 'ship', vehicle: 'MS Night', title: 'A → C overnight', dep: '2030-01-02T22:00', arr: '2030-01-03T02:00', route: 'route:l', from: { name: 'A', lat: 60, lon: 10 }, to: { name: 'C', lat: 60.1, lon: 10.1 } } }])
  const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6
  const ends = c => [c[0], c[c.length - 1]]
  const first = mapData(night, '2030-01-02', toMs('2030-01-02T12:00'))
  const bold = first.day.filter(s => s.entryId === 'e-night')
  assert.equal(bold.length, 1); assert.equal(bold[0].state, 'upcoming')
  assert.ok(same(ends(bold[0].coords)[0], [10, 60]), 'this evening starts at the quay')
  const rest = first.all.filter(a => a.entryId === 'e-night' && !a.today)
  assert.equal(rest.length, 1, 'the stretch after midnight is still drawn, as a calmer line')
  assert.equal(rest[0].part, 'after')
  assert.ok(same(ends(rest[0].coords)[0], ends(bold[0].coords)[1]), 'it starts where this evening ends, with no gap')
  assert.ok(same(ends(rest[0].coords)[1], [10.1, 60.1]), 'and runs to the destination')
  const second = mapData(night, '2030-01-03', toMs('2030-01-03T01:00'))
  const before = second.all.filter(a => a.entryId === 'e-night' && !a.today)
  assert.equal(before.length, 1); assert.equal(before[0].part, 'before')
  assert.ok(same(ends(before[0].coords)[0], [10, 60]) && same(ends(before[0].coords)[1], ends(rest[0].coords)[0]), 'on the second day the first evening stays visible')
  assert.equal(second.legs.filter(l => l.entryId === 'e-night').length, 2, 'a badge on each stretch')
  // a journey inside one day has nothing to add
  const plain = mapData(model, '2030-01-02', toMs('2030-01-02T10:15'))
  assert.equal(plain.all.filter(a => a.entryId === 'e-train').length, 1)
  assert.equal(plain.legs.filter(l => l.entryId === 'e-train').length, 1)
})
