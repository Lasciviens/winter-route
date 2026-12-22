// Places on offer, opening on the day, the planned-means-done rule and icons.
// The catalogue is checked for shape; the logic runs on an invented plan placed
// at whatever town the catalogue lists first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildModel, didIt } from '../docs/js/engine.js'
import { PLACES, placeFor, openOn, openIssue, citiesOn, suggestionsFor } from '../docs/js/places.js'
import { guessIcon, entryIcon, isDone } from '../docs/js/ui.js'
import { toMs } from '../docs/js/time.js'

test('every place in the catalogue is complete', () => {
  const ids = new Set()
  for (const p of PLACES) {
    assert.match(p.id, /^[a-z0-9-]+$/); assert.ok(!ids.has(p.id), `duplicate ${p.id}`); ids.add(p.id)
    assert.ok(p.n && p.city && p.what, `${p.id}: name, town and description`)
    assert.ok([1, 2, 3].includes(p.pr), `${p.id}: priority`)
    assert.ok(p.dur >= 5 && p.dur <= 480, `${p.id}: duration`)
    assert.ok(isFinite(p.lat) && isFinite(p.lon), `${p.id}: position`)
    assert.ok(Object.keys(p.open).length > 0, `${p.id}: opening`)
    for (const [k, v] of Object.entries(p.open)) {
      assert.match(k, /^\d\d-\d\d$/)
      assert.ok(['open', 'limited', 'closed', 'always', 'unknown'].includes(v[0]), `${p.id} ${k}: ${v[0]}`)
      if (v[1]) assert.match(v[1], /^\d{2}:\d{2}–\d{2}:\d{2}/, `${p.id} ${k}: hours "${v[1]}"`)
      const o = openOn(p, `2031-${k}`)
      assert.ok(o && o.text, `${p.id} ${k}: readable`)
    }
  }
})

test('planned things count as done once their time has passed', () => {
  const at = t => toMs(t)
  const visit = { type: 'visit', status: 'planned', date: '2031-03-02', s: at('2031-03-02T10:00'), e: at('2031-03-02T11:00') }
  assert.equal(didIt(visit, at('2031-03-02T10:30')), false)
  assert.equal(didIt(visit, at('2031-03-02T11:00')), true)
  const loose = { type: 'visit', status: 'planned', date: '2031-03-02', s: null, e: null }
  assert.equal(didIt(loose, at('2031-03-02T23:59')), false, 'without a time: when the day is over')
  assert.equal(didIt(loose, at('2031-03-03T00:00')), true)
  assert.equal(didIt({ ...visit, status: 'skipped' }, at('2031-03-05T00:00')), false)
  assert.equal(didIt({ ...visit, status: 'cancelled' }, at('2031-03-05T00:00')), false)
  assert.equal(didIt({ ...loose, status: 'done' }, at('2031-03-01T00:00')), true, 'marked by us: at once')
  assert.equal(didIt({ ...loose, date: null }, at('2032-01-01T00:00')), false, 'an idea without a day is never done by itself')
  const ride = { type: 'transport', status: 'planned', s: at('2031-03-02T08:00'), e: at('2031-03-02T09:00'), eEst: at('2031-03-02T09:20') }
  assert.equal(didIt(ride, at('2031-03-02T09:10')), false, 'a late train is done when it arrives')
  assert.equal(didIt(ride, at('2031-03-02T09:20')), true)
  assert.equal(didIt({ type: 'task', status: 'planned', date: '2031-03-02' }, at('2031-04-01T00:00')), false, 'reminders are ticked by hand')
  assert.equal(isDone({ status: 'planned', did: true }), true); assert.equal(isDone({ status: 'planned' }), false)
})

test('a place gets a picture from its name', () => {
  assert.equal(guessIcon('St Mary church'), 'church'); assert.equal(guessIcon('Old Town Bridge'), 'bridge')
  assert.equal(guessIcon('Maritime museum'), 'museum'); assert.equal(guessIcon('Harbour viewpoint'), 'viewpoint')
  assert.equal(guessIcon('Christmas market'), 'market'); assert.equal(guessIcon('Lunch'), null)
  assert.equal(entryIcon({ type: 'visit', cat: 'attraction', title: 'The fortress' }), 'fortress')
  assert.equal(entryIcon({ type: 'visit', cat: 'attraction', title: 'Something else' }), 'attraction')
  assert.equal(entryIcon({ type: 'visit', cat: 'meal', title: 'Lunch by the church' }), 'meal', 'a meal stays a meal')
  assert.equal(entryIcon({ type: 'visit', cat: 'attraction', title: 'X', icon: 'tram' }), 'tram', 'a saved icon wins')
})

test('places are offered for the town and the day, and what is planned is matched', { skip: PLACES.length < 3 }, () => {
  const town = PLACES[0].city
  const here = PLACES.filter(p => p.city === town)
  const key = Object.keys(here[0].open)[0], date = `2031-${key}`
  const a = here[0], spot = { name: 'Rooms', lat: a.lat + 0.004, lon: a.lon + 0.004 }
  const docs = [
    { id: 'arrive', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'In', dep: `${date}T06:00`, arr: `${date}T07:00`, from: { name: 'Far', lat: a.lat + 2, lon: a.lon }, to: spot } },
    { id: 'leave', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'Out', dep: `${date}T22:00`, arr: `${date}T23:00`, from: spot, to: { name: 'Far', lat: a.lat + 2, lon: a.lon } } },
    { id: 'v', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: a.aka || a.n, date, place: { name: a.n, lat: a.lat, lon: a.lon } } },
  ].map(d => ({ ...d, rev: 1 }))
  const model = buildModel(docs)
  const cities = citiesOn(model, date)
  assert.equal(cities.length, 1); assert.equal(cities[0].city, town)
  assert.ok(cities[0].min >= 14 * 60, `in town from the arrival to the departure, got ${cities[0].min} min`)
  assert.equal(placeFor(model.byId.get('v')), a, 'the planned visit is recognised as the catalogue place')
  const offered = suggestionsFor(model, date)
  assert.ok(!offered.some(s => s.place.id === a.id), 'what is already planned that day is not offered again')
  assert.ok(offered.every(s => s.place.city === town && s.open))
  const rank = s => (s.missed ? 3 : { open: 0, always: 0, limited: 1, unknown: 2, closed: 3 }[s.open.s])
  for (let i = 1; i < offered.length; i++) assert.ok(rank(offered[i - 1]) <= rank(offered[i]), 'open places come first')
  assert.deepEqual(suggestionsFor(model, '2031-07-01'), [], 'no word on a date: nothing is offered')
  const shut = here.find(p => Object.values(p.open).some(v => v[0] === 'closed'))
  if (shut) { const k = Object.entries(shut.open).find(([, v]) => v[0] === 'closed')[0]; assert.equal(openIssue({ type: 'visit', ref: shut.id, date: `2031-${k}`, s: null }).level, 'bad') }
})
