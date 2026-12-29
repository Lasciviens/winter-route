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

import { mergeExpenses, spentOn, arrangeExpenses } from '../docs/js/logic.js'
test('one list of expenses: ours and the sealed ones, each counted once and on the right day', () => {
  const m = build(after)
  const own = [{ id: 'x1', title: 'Museum tickets', amount: 120, date: '2031-05-02', ref: 'mus' }, { id: 'x2', title: 'Snacks', amount: 45.5, date: '2031-05-02' }]
  const sealed = [
    { id: 'd1', title: 'Train out', amount: 600, date: '2031-03-01', refs: ['j1'], cat: 'Transport', city: 'Bvik' },
    { id: 'd2', title: 'Boat museum', amount: 120, date: '2031-05-02', refs: ['mus'], cat: 'Museums', city: 'Bvik' },      // the same as x1: listed once
    { id: 'd3', title: 'Day pass', amount: 100, date: '2031-05-03', refs: ['j2', 'j3'], cat: 'Transport', city: 'Cnes' },
    { id: 'd4', title: 'Lunch', amount: 250, date: '2031-05-02', refs: [], cat: 'Food and drink', city: 'Bvik' },           // no place named: found by its name
    { id: 'd5', title: 'Kiosk', amount: 30, date: '2031-05-02', refs: ['gone-item'], cat: 'Groceries', city: 'Bvik' },
  ]
  const all = mergeExpenses(own, sealed, m.entries, m.byId), by = id => all.find(x => x.id === id)
  assert.deepEqual(all.map(x => x.id), ['x1', 'x2', 'd1', 'd3', 'd4', 'd5'])
  assert.equal(by('d1').day, '2031-05-01'); assert.equal(by('d1').early, true, 'a ticket paid ahead counts for the day of the journey')
  assert.deepEqual(by('d4').refs, ['lun']); assert.equal(by('d4').guessed, true)
  assert.deepEqual(by('d5').refs, [], 'a place that is not in the plan is not a place'); assert.equal(by('x2').refs.length, 0)
  const { sums, covered } = spentOn(all)
  assert.equal(sums.j2.sum, 100); assert.equal(sums.j3, undefined, 'one pass for two rides is counted once'); assert.equal(covered.j3[0].id, 'd3')
  assert.equal(Math.round(all.reduce((n, x) => n + x.amount, 0) * 100) / 100, 1145.5)
  assert.deepEqual(arrangeExpenses(all, { cat: 'Transport' }, 'high').map(x => x.id), ['d1', 'd3'])
  assert.deepEqual(arrangeExpenses(all, { place: 'without' }).map(x => x.id), ['d5', 'x2'])
  assert.deepEqual(arrangeExpenses(all, { city: 'Cnes' }).map(x => x.id), ['d3'])
  assert.deepEqual(arrangeExpenses(all, { q: 'lunch' }).map(x => x.id), ['d4'])
  assert.deepEqual(arrangeExpenses(all, {}, 'low').map(x => x.amount).slice(0, 2), [30, 45.5])
})

test('after the trip only confirmed visits are visits, once any have been confirmed', () => {
  const m = buildModel(docs)
  const mus = m.byId.get('mus'), hut = m.byId.get('hut'), j1 = m.byId.get('j1')
  assert.equal(didIt(hut, after), true); assert.equal(didIt(hut, after, true), false, 'its time has passed, but nobody said we went')
  assert.equal(didIt({ ...mus, status: 'done' }, after, true), true); assert.equal(didIt(j1, after, true), true, 'a journey needs no confirming')
})

test('an excursion from a port is a place of its own, and its hours are not counted twice', () => {
  const P = { name: 'Port', lat: 62, lon: 6 }, far = { name: 'Farm', lat: 62.2, lon: 6.5 }
  const d = [
    { id: 's', kind: 'entry', data: { type: 'transport', mode: 'ship', title: 'North', dep: '2031-06-01T20:00', arr: '2031-06-03T08:00', from: { name: 'South', lat: 60, lon: 5 }, to: { name: 'North', lat: 64, lon: 10 },
      stops: [{ name: 'South', lat: 60, lon: 5, dep: '2031-06-01T20:00' }, { ...P, arr: '2031-06-02T09:00', dep: '2031-06-02T19:00', shore: true }, { name: 'North', lat: 64, lon: 10, arr: '2031-06-03T08:00' }] } },
    { id: 'tour', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Fjord tour', date: '2031-06-02', start: '10:00', dur: 360, status: 'done', place: { name: 'Village', lat: 62.21, lon: 6.48 } } },
    { id: 'meal', kind: 'entry', data: { type: 'visit', cat: 'meal', title: 'Lunch at the farm', date: '2031-06-02', status: 'done', place: far } },
  ].map(x => ({ ...x, rev: 1 }))
  const now = toMs('2031-06-05T10:00'), m = buildModel(d)
  for (const e of m.entries) e.did = didIt(e, now, true)
  m.byId.get('tour').away = true; m.byId.get('tour').areaName = 'The fjord'; m.byId.get('meal').partOf = 'tour'
  const areas = areasOf(m, now), port = areas.find(a => a.name === 'Port'), fjord = areas.find(a => a.name === 'The fjord')
  assert.equal(fjord.mins, 360); assert.equal(fjord.count, 2, 'the tour and the lunch that was part of it')
  assert.equal(port.mins, 600 - 360, 'ten hours in port, six of them away on the tour')
  assert.equal(areas.some(a => a.name === 'Farm' || a.name === 'Lunch at the farm'), false, 'the farm is not a town of its own')
})

import { buildFilm, frameAt, zoomFor } from '../docs/js/film.js'
test('the film: rides in order, each town once in full, the route home, all from the plan', () => {
  const m = build(after)
  m.byId.get('mus').status = 'done'; for (const e of m.entries) e.did = didIt(e, after)
  const film = buildFilm(m, { name: 'Our trip', dates: '01.05–03.05.2031' })
  const kinds = film.segs.map(s => `${s.kind}:${s.title}`)
  assert.deepEqual(kinds, ['title:Our trip', 'ride:Aby → Bvik', 'stay:Bvik', 'ride:Bvik → Cnes', 'stay:Cnes', 'ride:Cnes → Aby', 'title:Our trip'])
  const bvik = film.segs[2]
  assert.equal(bvik.sub, '2 nights'); assert.deepEqual(bvik.places, ['Boat museum'], 'what we did there, not what was far away or skipped')
  assert.ok(film.dur > 15 && film.dur < 40, `a short film: ${film.dur.toFixed(1)} s`)
  assert.ok(film.segs.every((s, i) => i === 0 || Math.abs(s.at - (film.segs[i - 1].at + film.segs[i - 1].dur)) < 1e-9), 'scenes follow one another without a gap')
  const mid = frameAt(film, film.segs[1].at + film.segs[1].dur / 2)
  assert.equal(mid.seg.kind, 'ride'); assert.equal(mid.date, '2031-05-01'); assert.ok(mid.T > m.byId.get('j1').s && mid.T < m.byId.get('j1').e, 'the clock of the plan runs with the ride')
  assert.equal(frameAt(film, 0).seg.kind, 'title'); assert.equal(frameAt(film, 9999).seg.end, true)
  assert.ok(zoomFor(500) < zoomFor(40) && zoomFor(5) <= 10.5 && zoomFor(5000) >= 5.2)
})

test('the film follows an excursion leg by leg along its own lines', () => {
  const P = { name: 'Port', lat: 62, lon: 6 }
  const d = [
    { id: 's', kind: 'entry', data: { type: 'transport', mode: 'ship', title: 'North', dep: '2031-06-01T20:00', arr: '2031-06-03T08:00', from: { name: 'South', lat: 60, lon: 5 }, to: { name: 'North', lat: 64, lon: 10 },
      stops: [{ name: 'South', lat: 60, lon: 5, dep: '2031-06-01T20:00' }, { ...P, arr: '2031-06-02T09:00', dep: '2031-06-02T19:00', shore: true }, { name: 'North', lat: 64, lon: 10, arr: '2031-06-03T08:00' }] } },
    { id: 'tour', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Fjord tour', date: '2031-06-02', start: '10:00', dur: 360, status: 'done', place: { name: 'Village', lat: 62.21, lon: 6.48 } } },
    { id: 'meal', kind: 'entry', data: { type: 'visit', cat: 'meal', title: 'Lunch at the farm', date: '2031-06-02', status: 'done', place: { name: 'Farm', lat: 62.2, lon: 6.4 } } },
  ].map(x => ({ ...x, rev: 1 }))
  const now = toMs('2031-06-05T10:00'), m = buildModel(d)
  for (const e of m.entries) e.did = didIt(e, now, true)
  const tour = m.byId.get('tour'); tour.away = true; m.byId.get('meal').partOf = 'tour'
  tour.legs = [{ mode: 'boat', name: 'The boat', from: 'Port', to: 'Village', line: [[6, 62], [6.3, 62.1], [6.48, 62.21]], approx: true }, { stop: 'meal', name: 'Lunch at the farm' }, { mode: 'boat', name: 'The boat', from: 'Village', to: 'Port', line: [[6.48, 62.21], [6.3, 62.1], [6, 62]], approx: true }]
  const film = buildFilm(m, { name: 'T' })
  assert.deepEqual(film.segs.map(s => s.kind), ['title', 'ride', 'stay', 'leg', 'pause', 'leg', 'ride', 'stay', 'title'], 'the voyage stops in port, the excursion runs, the voyage goes on')
  const leg = film.segs[3], f = frameAt(film, leg.at + leg.dur * 0.999)
  assert.ok(Math.abs(f.pos.lon - 6.48) < 0.01 && f.pos.mode === 'boat', 'the marker rides the excursion’s own line'); assert.equal(leg.approx, true)
  assert.deepEqual(film.segs[4].ll, [6.4, 62.2], 'the stop is where the farm is')
  assert.equal(film.segs[2].title, 'Port'); assert.deepEqual(film.segs[2].places, [], 'the excursion is not listed as a place in the port')
})

import { storyDays } from '../docs/js/engine.js'
test('the story of the trip: every day of a voyage, nights, and only what we did', () => {
  const d = [
    { id: 's', kind: 'entry', data: { type: 'transport', mode: 'ship', title: 'North', dep: '2031-06-01T20:00', arr: '2031-06-03T08:00', from: { name: 'South', lat: 60, lon: 5 }, to: { name: 'North', lat: 64, lon: 10 },
      stops: [{ name: 'South', lat: 60, lon: 5, dep: '2031-06-01T20:00' }, { name: 'Port', lat: 62, lon: 6, arr: '2031-06-02T09:00', dep: '2031-06-02T19:00', shore: true }, { name: 'North', lat: 64, lon: 10, arr: '2031-06-03T08:00' }] } },
    { id: 'inn', kind: 'entry', data: { type: 'stay', title: 'The inn', from: '2031-06-03', to: '2031-06-04', place: { name: 'The inn', lat: 64, lon: 10 } } },
    { id: 'tour', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Fjord tour', date: '2031-06-02', start: '10:00', dur: 360, status: 'done' } },
    { id: 'meal', kind: 'entry', data: { type: 'visit', cat: 'meal', title: 'Lunch at the farm', date: '2031-06-02', status: 'done' } },
    { id: 'shop', kind: 'entry', data: { type: 'visit', cat: 'shopping', title: 'Souvenirs', date: '2031-06-02', status: 'done', sort: 5 } },
    { id: 'din', kind: 'entry', data: { type: 'visit', cat: 'meal', title: 'Dinner on board', date: '2031-06-01', status: 'done', onboard: true } },
    { id: 'idea', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'The viewpoint', date: '2031-06-02' } },
    { id: 'hid', kind: 'entry', data: { type: 'visit', cat: 'cafe', title: 'A café', date: '2031-06-02', status: 'done', hidden: true } },
  ].map(x => ({ ...x, rev: 1 }))
  const now = toMs('2031-06-10T10:00'), m = buildModel(d)
  for (const e of m.entries) e.did = didIt(e, now, true)
  m.byId.get('meal').partOf = 'tour'
  const [a, b, c] = storyDays(m, ['2031-06-01', '2031-06-02', '2031-06-03'])
  assert.equal(a.rides[0].when, 'leaves 20:00'); assert.equal(b.rides[0].when, 'on board all day'); assert.equal(c.rides[0].when, 'arrives 08:00', 'the voyage is there on each of its days')
  assert.deepEqual(b.rides[0].ashore, [{ name: 'Port', from: '09:00', to: '19:00' }])
  assert.deepEqual(a.nights.map(n => [n.e.id, n.aboard]), [['s', true]]); assert.deepEqual(b.nights.map(n => n.e.id), ['s']); assert.deepEqual(c.nights.map(n => [n.e.id, n.aboard]), [['inn', false]])
  assert.deepEqual(a.visits.map(e => e.id), ['din'], 'a meal on board is told too')
  assert.deepEqual(b.visits.map(e => e.id), ['tour', 'shop'], 'timed first; not the plan nobody confirmed, not what was hidden')
  assert.deepEqual(b.inside.get('tour').map(e => e.id), ['meal'], 'the lunch sits inside the tour it was part of')
})

test('the film leaves out a leg it has no road for, and follows the road when there is one', () => {
  const d = [
    { id: 'j', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'A → B', dep: '2031-07-01T08:00', arr: '2031-07-01T10:00', from: { name: 'A', lat: 60, lon: 10 }, to: { name: 'B', lat: 60.5, lon: 11 } } },
    { id: 'k', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'B → A', dep: '2031-07-02T08:00', arr: '2031-07-02T10:00', from: { name: 'B', lat: 60.5, lon: 11 }, to: { name: 'A', lat: 60, lon: 10 } } },
    { id: 'out', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Out to the farm', date: '2031-07-01', start: '12:00', dur: 120, status: 'done', place: { name: 'Farm', lat: 60.56, lon: 11.1 } } },
  ].map(x => ({ ...x, rev: 1 }))
  const now = toMs('2031-07-05T10:00'), m = buildModel(d)
  for (const e of m.entries) e.did = didIt(e, now, true)
  m.byId.get('out').legs = [{ mode: 'bus', name: 'Bus', from: 'B', to: 'Farm', line: [[11, 60.5], [11.1, 60.56]], straight: true, approx: true }]
  assert.equal(buildFilm(m, { name: 'T' }).segs.some(s => s.kind === 'leg'), false, 'no road known: the leg is not flown')
  const road = () => [[11, 60.5], [11.02, 60.53], [11.08, 60.54], [11.1, 60.56]]
  const leg = buildFilm(m, { name: 'T', road }).segs.find(s => s.kind === 'leg')
  assert.equal(leg.line.c.length, 4, 'with the road, the marker follows it')
})

import { isChore } from '../docs/js/logic.js'
test('a practical step of the plan is told apart from something we did', () => {
  const v = (title, cat = 'walk') => ({ type: 'visit', cat, title })
  for (const t of ['Reach the station before departure', 'Transfer to the terminal with both suitcases', 'Check in at the hotel', 'Check-in', 'Drop the bags at the hotel', 'Early luggage drop at the terminal', 'Check out']) assert.equal(isChore(v(t)), true, t)
  assert.equal(isChore(v('Warm indoor break', 'break')), true)
  for (const t of ['The old bridge', 'Harbour walk', 'Lunch at the farm', 'Checkpoint museum', 'Packhouse café', 'Walk along the river']) assert.equal(isChore(v(t)), false, t)
  assert.equal(isChore({ type: 'transport', title: 'Transfer to the airport' }), false, 'a journey is a journey')
})
