// Daylight, spending, the calendar file, map tiles to save, and the list of
// files the offline worker stores. Invented data only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sunTimes, lightAt } from '../docs/js/sun.js'
import { spendTotals } from '../docs/js/logic.js'
import { buildModel } from '../docs/js/engine.js'
import { calendarEvents, buildIcs } from '../docs/js/ics.js'
import { tilesFor } from '../docs/js/offline.js'
import { timeOf, toMs } from '../docs/js/time.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const near = (ms, hhmm, tol = 3) => { const [h, m] = hhmm.split(':').map(Number); const [H, M] = timeOf(ms).split(':').map(Number); return Math.abs(H * 60 + M - (h * 60 + m)) <= tol }

test('sun times match the almanac for three latitudes in midwinter and one in midsummer', () => {
  const south = sunTimes('2030-12-24', 59.91, 10.75)   // published: 09:18 / 15:13
  assert.ok(near(south.rise, '09:18') && near(south.set, '15:13'), `${timeOf(south.rise)} ${timeOf(south.set)}`)
  const west = sunTimes('2030-12-24', 60.39, 5.32)     // published: 09:44 / 15:30
  assert.ok(near(west.rise, '09:44') && near(west.set, '15:30'))
  const mid = sunTimes('2030-12-24', 63.43, 10.39)     // published: 10:02 / 14:33
  assert.ok(near(mid.rise, '10:02') && near(mid.set, '14:33'))
  assert.ok(mid.dawn < mid.rise && mid.dusk > mid.set)
  const summer = sunTimes('2030-06-21', 59.91, 10.75)  // published: 03:54 / 22:44 (summer time)
  assert.ok(near(summer.rise, '03:54') && near(summer.set, '22:44'))
})

test('north of the polar circle in midwinter there is twilight but no sunrise', () => {
  const s = sunTimes('2030-12-24', 69.65, 18.96)
  assert.equal(s.rise, null); assert.equal(s.set, null); assert.equal(s.polarNight, true); assert.equal(s.dayMin, 0)
  assert.ok(s.dawn && s.dusk && s.dusk > s.dawn)
  assert.equal(lightAt(toMs('2030-12-24T12:00'), 69.65, 18.96).phase, 'twilight')
  assert.equal(lightAt(toMs('2030-12-24T20:00'), 69.65, 18.96).phase, 'night')
})

test('the phase of the day follows the clock', () => {
  const at = t => lightAt(toMs(`2030-12-24T${t}`), 60.39, 5.32).phase
  assert.deepEqual(['06:00', '09:00', '12:00', '16:00', '18:00'].map(at), ['night', 'dawn', 'day', 'dusk', 'night'])
})

test('spending: shared costs are halved, personal ones are owed in full', () => {
  assert.deepEqual(spendTotals([]), { a: 0, b: 0, total: 0, owedToA: 0 })
  const t = spendTotals([
    { amount: 200, paidBy: 'a', forWhom: 'both' },   // b owes a 100
    { amount: 90, paidBy: 'b', forWhom: 'both' },    // a owes b 45
    { amount: 60, paidBy: 'a', forWhom: 'b' },       // b owes a 60
    { amount: 500, paidBy: 'b', forWhom: 'b' },      // own cost, nobody owes
    { amount: 'x', paidBy: 'a', forWhom: 'both' },   // ignored
    { amount: -5, paidBy: 'a', forWhom: 'both' },    // ignored
  ])
  assert.deepEqual(t, { a: 260, b: 590, total: 850, owedToA: 115 })
  assert.equal(spendTotals([{ amount: 33.33, paidBy: 'b', forWhom: 'a' }]).owedToA, -33.33)
})

const docs = [
  { id: 'trip', kind: 'trip', data: { name: 'Test loop', start: '2031-01-10', end: '2031-01-11' } },
  { id: 'j1', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'R1 Ålvik → Østby', line: 'R1', dep: '2031-01-10T08:00', arr: '2031-01-10T10:00', from: { name: 'Ålvik' }, to: { name: 'Østby' }, plan: 'booked', details: { seat: 'Coach 2, seats 11–12', booking: 'ABC123' } } },
  { id: 'j2', kind: 'entry', data: { type: 'transport', mode: 'ship', title: 'MS Test', vehicle: 'MS Test', dep: '2031-01-10T20:00', arr: '2031-01-11T12:00', from: { name: 'Østby' }, to: { name: 'Nordvik' }, stops: [{ name: 'Østby', dep: '2031-01-10T20:00' }, { name: 'Mellomhavn', arr: '2031-01-11T08:00', dep: '2031-01-11T10:00', shore: { allAboard: '09:30' } }, { name: 'Nordvik', arr: '2031-01-11T12:00' }] } },
  { id: 'v1', kind: 'entry', data: { type: 'visit', cat: 'restaurant', title: 'Dinner; with, commas', date: '2031-01-10', start: '18:00', dur: 60, plan: 'booked', notes: 'Line one\nLine two' } },
  { id: 'v2', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Maybe a museum', date: '2031-01-10' } },
  { id: 'j3', kind: 'entry', data: { type: 'transport', mode: 'bus', title: 'Cancelled bus', dep: '2031-01-10T12:00', arr: '2031-01-10T13:00', status: 'cancelled' } },
]

test('the calendar holds journeys, all-aboard times and timed visits, with alarms', () => {
  const model = buildModel(docs)
  const ev = calendarEvents(model)
  assert.deepEqual(ev.map(e => e.title), ['R1 Ålvik → Østby', 'Dinner; with, commas', 'MS Test', 'All aboard · Mellomhavn'])
  const aboard = ev[3]
  assert.equal(timeOf(aboard.s), '09:30'); assert.equal(timeOf(aboard.e), '10:00')
  const ics = buildIcs(ev, 'Test loop')
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'))
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 4)
  assert.ok(ics.includes('DTSTART:20310110T070000Z'), 'the 08:00 departure is 07:00 UTC in winter')
  assert.ok(ics.includes('SUMMARY:Dinner\\; with\\, commas'))
  assert.ok(ics.includes('Line one\\nLine two'))
  assert.ok(ics.includes('TRIGGER:-PT30M') && ics.includes('TRIGGER:-PT10M'))
  assert.ok(!ics.includes('Cancelled bus') && !ics.includes('Maybe a museum'))
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `line too long: ${line}`)
  assert.ok(ics.includes('Ålvik'), 'Norwegian letters survive')
})

test('tiles to save: a corridor along a line and street zooms around a place', () => {
  const line = { coords: [[10.0, 60.0], [10.5, 60.2], [11.0, 60.4]], detail: 12 }
  const t = tilesFor([line], [[10.0, 60.0]])
  const zooms = [...new Set(t.map(x => x.z))]
  assert.deepEqual(zooms, [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
  assert.equal(new Set(t.map(x => `${x.z}/${x.x}/${x.y}`)).size, t.length, 'no duplicates')
  // the tile holding the middle of the line is there at the line's own zoom
  const z = 12, n = 2 ** z, x = Math.floor(((10.5 + 180) / 360) * n), r = (60.2 * Math.PI) / 180, y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  assert.ok(t.some(q => q.z === z && q.x === x && q.y === y))
  // street zooms only around the place, not along the whole line
  assert.ok(t.filter(q => q.z === 14).length === 9)
  assert.ok(t.length < 400, `a 60 km line should stay small, got ${t.length}`)
  const sea = tilesFor([{ coords: line.coords, detail: 10 }], [])
  assert.equal(Math.max(...sea.map(q => q.z)), 10)
})

test('the offline worker stores every file the app loads', () => {
  const sw = fs.readFileSync(path.join(root, 'docs/sw.js'), 'utf8')
  const listed = new Set([...sw.matchAll(/'((?:js|css|vendor|icons)\/[^']+)'/g)].map(m => m[1]))
  for (const f of fs.readdirSync(path.join(root, 'docs/js'))) assert.ok(listed.has(`js/${f}`), `docs/sw.js does not store js/${f}`)
  for (const f of listed) assert.ok(fs.existsSync(path.join(root, 'docs', f)), `docs/sw.js lists a missing file: ${f}`)
  assert.match(sw, /const VERSION = '[^']+'/)
})
