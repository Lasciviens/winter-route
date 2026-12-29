// Looking back at a trip: where we spent time, and what we spent where.
// An invented trip: nothing here is from a real itinerary.
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildModel, areasOf, mapData, didIt } from '../docs/js/engine.js'
import { matchExpense, spentByEntry, expensePlaces } from '../docs/js/logic.js'
import { toMs } from '../docs/js/time.js'

const A = { name: 'Aby S', lat: 60, lon: 10 }, B = { name: 'Bvik stasjon', lat: 60.5, lon: 11 }, C = { name: 'Cnes', lat: 61, lon: 12 }
const docs = [
  { id: 'j1', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'Aby → Bvik', dep: '2031-05-01T08:00', arr: '2031-05-01T10:00', from: A, to: B } },
  { id: 'j2', kind: 'entry', data: { type: 'transport', mode: 'bus', title: 'Bvik → Cnes', dep: '2031-05-03T09:00', arr: '2031-05-03T10:00', from: B, to: C } },
  { id: 'j3', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'Cnes → Aby', dep: '2031-05-03T15:00', arr: '2031-05-03T19:00', from: C, to: A } },
  { id: 'inn', kind: 'entry', data: { type: 'stay', title: 'The inn', from: '2031-05-01', to: '2031-05-03', place: { name: 'The inn', lat: 60.51, lon: 11.01 } } },
  { id: 'mus', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Boat museum', date: '2031-05-02', start: '11:00', dur: 90, place: { name: 'Boat museum', lat: 60.505, lon: 11.02 } } },
  { id: 'lun', kind: 'entry', data: { type: 'visit', cat: 'meal', title: 'Lunch', date: '2031-05-02', start: '13:00', dur: 60 } },
  { id: 'din', kind: 'entry', data: { type: 'visit', cat: 'meal', title: 'Dinner', date: '2031-05-02', start: '19:00', dur: 90 } },
  { id: 'hut', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Hut on the hill', date: '2031-05-02', start: '15:00', dur: 60, place: { name: 'Hut on the hill', lat: 60.8, lon: 11.5 } } },
  { id: 'gone', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Closed tower', date: '2031-05-02', status: 'skipped', place: { name: 'Tower', lat: 60.2, lon: 10.4 } } },
].map(d => ({ ...d, rev: 1 }))
const after = toMs('2031-05-04T10:00'), during = toMs('2031-05-01T12:00')
const build = now => { const m = buildModel(docs); for (const e of m.entries) e.did = didIt(e, now); return m }

test('where we spent time: nights, hours and places, town by town', () => {
  const m = build(after), areas = areasOf(m, after), by = n => areas.find(a => a.name === n)
  assert.deepEqual(areas.map(a => a.name), ['Aby', 'Bvik', 'Hut on the hill', 'Cnes'], 'in the order we came to them; a skipped place makes no town')
  assert.equal(by('Bvik').nights, 2); assert.equal(by('Bvik').spent, '2 nights'); assert.equal(by('Bvik').count, 1); assert.equal(by('Bvik').first, '2031-05-01'); assert.equal(by('Bvik').last, '2031-05-03')
  assert.equal(by('Cnes').nights, 0); assert.equal(by('Cnes').mins, 300); assert.equal(by('Cnes').spent, '5 h')
  assert.equal(by('Aby').home, true, 'where the trip starts and ends is not a visit')
  assert.equal(by('Hut on the hill').mins, 60, 'a place of our own, away from every station, is a town of its own')
  assert.ok(by('Bvik').bounds[1][0] >= 11.02 && by('Bvik').bounds[0][0] <= 11, 'the frame holds the station, the inn and the museum')
  assert.ok(areas.every(a => a.been))
  const mid = areasOf(build(during), during)
  assert.equal(mid.find(a => a.name === 'Bvik').been, true); assert.equal(mid.find(a => a.name === 'Cnes').been, false, 'not before we have been there')
})

test('the towns on the map carry a bed or a tick, and a frame to zoom to', () => {
  const m = build(after), md = mapData(m, '2031-05-04', after, after), hub = n => md.hubs.find(h => h.name === n)
  assert.equal(hub('Bvik').kind, 'bed'); assert.match(hub('Bvik').sub, /^2 nights · 01\.05/); assert.ok(hub('Bvik').bounds)
  assert.equal(hub('Cnes').kind, 'been'); assert.match(hub('Cnes').sub, /^5 h · /)
  assert.equal(hub('Aby').kind, '', 'home gets no mark')
  assert.equal(hub('Hut on the hill').kind, 'been'); assert.equal(hub('Hut on the hill').own, true)
  assert.equal(mapData(build(during), '2031-05-01', during, during).hubs.find(h => h.name === 'Cnes').kind, '', 'no tick before we were there')
  assert.equal(mapData(build(during), '2031-05-01', during, during).hubs.find(h => h.name === 'Bvik').ahead, false)
  const before = toMs('2031-04-30T12:00'), early = mapData(build(before), '2031-05-01', before, before).hubs.find(h => h.name === 'Bvik')
  assert.equal(early.kind, 'bed'); assert.equal(early.ahead, true, 'a bed we have not slept in yet is marked as ahead')
})

test('an expense finds its place by name, then by the kind of thing and the clock', () => {
  const m = build(after), E = m.entries, id = x => matchExpense(x, E)?.id ?? null
  assert.equal(id({ title: 'Museum tickets', date: '2031-05-02' }), 'mus', 'a shared word')
  assert.equal(id({ title: 'Boat museum', date: '2031-05-02' }), 'mus')
  assert.equal(id({ title: 'Room at the inn', date: '2031-05-02' }), 'inn', 'a stay covers each of its days')
  assert.equal(id({ title: 'Bus fare', date: '2031-05-03' }), 'j2', 'the kind of transport named')
  assert.equal(id({ title: 'Taxi', date: '2031-05-02' }), null, 'nothing to travel with that day')
  assert.equal(id({ title: 'Lunch', date: '2031-05-02' }), 'lun')
  assert.equal(id({ title: 'Pizza', date: '2031-05-02' }), null, 'two meals that day: no guess')
  assert.equal(id({ title: 'Pizza', date: '2031-05-02', at: toMs('2031-05-02T20:00') }), 'din', 'written down at dinner time')
  assert.equal(id({ title: 'Museum tickets', date: '2031-05-01' }), null, 'only places of that day')
  assert.equal(id({ title: 'Tower entrance', date: '2031-05-02' }), null, 'we did not go to the tower, and two other sights fit as well')
  assert.equal(id({ title: 'Train seats', date: '2031-05-03' }), 'j3')
  assert.equal(id({ title: 'Lunch' }), null)
  assert.deepEqual(expensePlaces(E, '2031-05-03').map(e => e.id).sort(), ['inn', 'j2', 'j3'])
})

test('sums per place ignore what has no place, or a place that is gone', () => {
  const m = build(after)
  const out = spentByEntry([{ ref: 'mus', amount: 120 }, { ref: 'mus', amount: '80.5' }, { ref: 'nowhere', amount: 50 }, { amount: 30 }, { ref: 'lun', amount: 200 }], m.byId)
  assert.deepEqual(out, { mus: { sum: 200.5, n: 2 }, lun: { sum: 200, n: 1 } })
})
