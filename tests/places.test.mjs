// Places on offer, opening on the day, the sealed catalogue, the
// planned-means-done rule and icons. Invented places in an invented town.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { buildModel, didIt } from '../docs/js/engine.js'
import * as P from '../docs/js/places.js'
import { SEALED } from '../docs/js/places-data.js'
import { seal, tidy } from '../tools/build-places.mjs'
import { guessIcon, entryIcon, isDone } from '../docs/js/ui.js'
import { toMs } from '../docs/js/time.js'

const TOWN = [
  { id: 'x-tower', n: 'Old Tower', city: 'Xby', lat: 61.5, lon: 9.5, cat: 'attraction', pr: 1, dur: 60, what: 'A tower.', indoor: false, aka: 'The tower', open: { '03-02': ['open', '10:00–16:00'], '03-03': ['closed', ''] }, src: 'tower.example', year: 2031, conf: 'high' },
  { id: 'x-museum', n: 'Town Museum', city: 'Xby', lat: 61.502, lon: 9.503, cat: 'attraction', pr: 2, dur: 90, what: 'A museum.', indoor: true, open: { '03-02': ['open', '11:00–15:00'], '03-03': ['open', '11:00–15:00'] }, year: 2030, conf: 'medium' },
  { id: 'x-park', n: 'River Park', city: 'Xby', lat: 61.498, lon: 9.498, cat: 'walk', pr: 3, dur: 30, what: 'A park.', indoor: false, open: { '03-02': ['always', ''], '03-03': ['always', ''] }, year: 2031, conf: 'high' },
  { id: 'x-cafe', n: 'Corner Café', city: 'Xby', lat: 61.501, lon: 9.501, cat: 'cafe', pr: 2, dur: 30, what: 'Coffee.', indoor: true, open: { '03-02': ['unknown', ''], '03-03': ['limited', '09:00–12:00'] }, year: 2031, conf: 'low' },
  { id: 'y-kiosk', n: 'Platform Kiosk', city: 'Yvik', lat: 62.5, lon: 8.0, cat: 'cafe', pr: 2, dur: 10, what: 'A kiosk.', indoor: true, open: { '03-02': ['open', '06:00–20:00'] }, year: 2031, conf: 'high' },
  { id: 'y-hall', n: 'Great Hall', city: 'Yvik', lat: 62.501, lon: 8.001, cat: 'attraction', pr: 1, dur: 90, what: 'A hall.', indoor: true, open: { '03-02': ['open', '06:00–20:00'] }, year: 2031, conf: 'high' },
]
// A day that changes trains in Yvik for 40 minutes, then stays in Xby from 09:00 until an evening train.
const far = { name: 'Far', lat: 63.9, lon: 9.5 }
const xby = { name: 'Xby', lat: 61.5005, lon: 9.5005 }, yvik = { name: 'Yvik', lat: 62.5, lon: 8.0 }
const docs = [
  { id: 'j1', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'Far → Yvik', dep: '2031-03-02T06:00', arr: '2031-03-02T07:00', from: far, to: yvik } },
  { id: 'j2', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'Yvik → Xby', dep: '2031-03-02T07:40', arr: '2031-03-02T09:00', from: yvik, to: xby } },
  { id: 'j3', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'Xby → Far', dep: '2031-03-02T19:00', arr: '2031-03-02T21:00', from: xby, to: far } },
  { id: 'v1', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'The tower', date: '2031-03-02', start: '16:30', dur: 60, place: { name: 'Tower hill', lat: 61.5001, lon: 9.5001 } } },
  { id: 'v2', kind: 'entry', data: { type: 'visit', cat: 'walk', title: 'A stroll', date: '2031-03-02', place: { name: 'Somewhere', lat: 61.502, lon: 9.503 } } },
].map(d => ({ ...d, rev: 1 }))

test('places are offered for the town and the day, and what is planned is recognised', () => {
  P.loadPlaces(TOWN)
  const model = buildModel(docs)
  const cities = P.citiesOn(model, '2031-03-02')
  assert.deepEqual(cities.map(c => c.city).sort(), ['Xby', 'Yvik'])
  assert.equal(cities.find(c => c.city === 'Yvik').min, 40, 'the change of trains')
  assert.ok(cities.find(c => c.city === 'Xby').min >= 590, 'from the arrival to the evening train')
  assert.equal(P.placeFor(model.byId.get('v1')).id, 'x-tower', 'recognised by its other title')
  assert.equal(P.placeFor(model.byId.get('v2')), null, 'a walk that passes a place is not a visit to it')
  const offered = P.suggestionsFor(model, '2031-03-02')
  const ids = offered.map(s => s.place.id)
  assert.ok(!ids.includes('x-tower'), 'what is already planned that day is not offered again')
  assert.ok(ids.includes('y-kiosk') && !ids.includes('y-hall'), 'during a short change only what fits inside it')
  assert.deepEqual(ids.filter(i => i.startsWith('x-')), ['x-museum', 'x-park', 'x-cafe'], 'open first by priority, unconfirmed last')
  assert.deepEqual(P.suggestionsFor(model, '2031-03-05'), [], 'no word on a date: nothing is offered')
  // planned 16:30–17:30, but the tower closes at 16:00
  const issue = P.openIssue(model.byId.get('v1'))
  assert.equal(issue.level, 'warn'); assert.match(issue.msg, /10:00–16:00/)
  assert.equal(P.openIssue({ type: 'visit', ref: 'x-tower', date: '2031-03-03', s: null }).level, 'bad', 'closed that day')
  assert.equal(P.openIssue({ type: 'visit', ref: 'x-park', date: '2031-03-03', s: null }), null)
  assert.equal(P.openOn(TOWN[1], '2031-03-02').hedge, `last year's hours`)
  assert.equal(P.openOn(TOWN[0], '2031-03-09'), null)
})

test('what we picked ourselves is offered first, with its start time and booking page kept', async () => {
  const own = { id: 'x-boat', n: 'Boat trip', city: 'Xby', lat: 61.5, lon: 9.49, cat: 'attraction', pr: 3, dur: 240, what: 'A trip.', indoor: false, mine: true, start: '10:00', link: 'https://example.org/trip', open: { '03-02': ['unknown', ''], '03-03': ['closed', ''] }, year: 2031, conf: 'low' }
  P.loadPlaces([...TOWN, own])
  const model = buildModel(docs)
  assert.equal(P.suggestionsFor(model, '2031-03-02').filter(s => s.place.city === 'Xby')[0].place.id, 'x-boat', 'first although its opening is not confirmed and its priority is low')
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path')
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wr-')), 'n.json')
  fs.writeFileSync(f, JSON.stringify([own, { ...own, id: 'x-bad', link: 'javascript:alert(1)', start: '25:00', mine: 0 }]))
  const { places } = tidy([f])
  assert.equal(places.find(p => p.id === 'x-boat').link, 'https://example.org/trip'); assert.equal(places.find(p => p.id === 'x-boat').start, '10:00'); assert.equal(places.find(p => p.id === 'x-boat').mine, true)
  const bad = places.find(p => p.id === 'x-bad')
  assert.ok(!('link' in bad) && !('start' in bad) && !('mine' in bad), 'only an https link and a real clock time are kept')
})

test('a place can carry a route of its own, drawn when it is offered and when it is planned', async () => {
  const { trackOf } = await import('../tools/build-places.mjs')
  const track = { mode: 'boat', km: 12.34, line: [[9.49, 61.5], [9.52, 61.48], [9.55, 61.45]], spur: [[9.52, 61.48], [9.51, 61.47]], stops: [{ n: 'Far quay', lat: 61.45, lon: 9.55, note: 'photo stop' }, { n: '', lat: 1, lon: 1 }, { n: 'Nowhere', lat: 'x', lon: 2 }], note: 'Traced.' }
  const t = trackOf(track)
  assert.equal(t.line.length, 3); assert.deepEqual(t.spurs, [[[9.52, 61.48], [9.51, 61.47]]]); assert.equal(t.km, 12.3)
  assert.equal(trackOf({ ...track, spurs: [[[9.5, 61.4], [9.6, 61.4]], [[1, 2]], 'x'] }).spurs.length, 2, 'side arms: the single one and every usable one of a list')
  assert.deepEqual(t.stops, [{ n: 'Far quay', lat: 61.45, lon: 9.55, note: 'photo stop' }], 'stops without a name or a position are dropped')
  assert.equal(trackOf({ line: [[9, 61]] }), null); assert.equal(trackOf({ line: [[9, 61], [9, 200]] }), null); assert.equal(trackOf(null), null)
  assert.equal(trackOf({ mode: 'rocket', line: [[9, 61], [9.1, 61]] }).mode, 'boat')

  const tour = { id: 'x-tour', n: 'Fjord trip', city: 'Xby', lat: 61.5, lon: 9.49, cat: 'attraction', pr: 2, dur: 240, what: 'A trip.', indoor: false, open: { '03-02': ['unknown', ''], '03-03': ['closed', ''] }, year: 2031, conf: 'low', track: t }
  P.loadPlaces([...TOWN, tour])
  const offered = P.tracksFor(buildModel(docs), '2031-03-02')
  assert.equal(offered.length, 1); assert.equal(offered[0].planned, false); assert.equal(offered[0].id, 'x-tour'); assert.equal(offered[0].line.length, 3)
  assert.equal(P.tracksFor(buildModel(docs), '2031-03-03').length, 0, 'not drawn on a day it is closed')
  // the plan takes us far out of town for the rest of the day: the route is still drawn
  const away = [...docs.filter(d => d.id !== 'v1' && d.id !== 'v2'), { id: 'out', kind: 'entry', rev: 1, data: { type: 'visit', cat: 'attraction', title: 'Inn at the head of the fjord', date: '2031-03-02', start: '09:20', dur: 60, place: { name: 'Inn', lat: 61.2, lon: 10.4 } } }]
  assert.equal(P.tracksFor(buildModel(away), '2031-03-02').length, 1, 'a stop far away does not hide the route')
  const withIt = [...docs, { id: 'trip', kind: 'entry', rev: 1, data: { type: 'visit', cat: 'attraction', title: 'Fjord trip', date: '2031-03-02', plan: 'flexible', status: 'planned', ref: 'x-tour', place: { name: 'Fjord trip', lat: 61.5, lon: 9.49 } } }]
  const planned = P.tracksFor(buildModel(withIt), '2031-03-02')
  assert.equal(planned.length, 1); assert.equal(planned[0].planned, true); assert.equal(planned[0].entryId, 'trip')
  assert.equal(P.tracksFor(buildModel(withIt), '2031-03-01').length, 0)
})

test('a place open only while we are elsewhere is marked as missed', () => {
  P.loadPlaces(TOWN)
  // in Xby only from 17:00: the museum (11:00–15:00) cannot be reached, the park can
  const late = [
    { id: 'a', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'In', dep: '2031-03-03T15:00', arr: '2031-03-03T17:00', from: far, to: xby } },
    { id: 'b', kind: 'entry', data: { type: 'transport', mode: 'train', title: 'Out', dep: '2031-03-04T08:00', arr: '2031-03-04T10:00', from: xby, to: far } },
  ].map(d => ({ ...d, rev: 1 }))
  const offered = P.suggestionsFor(buildModel(late), '2031-03-03')
  const by = Object.fromEntries(offered.map(s => [s.place.id, s]))
  assert.equal(by['x-museum'].missed, true); assert.equal(by['x-park'].missed, false)
  assert.equal(offered[0].place.id, 'x-park', 'what is possible comes first')
  assert.equal(by['x-tower'].open.s, 'closed')
})

test('the catalogue is sealed and opens only with an access code', async () => {
  const code = 'ABCD-EFGH-JKLM-NPQR-2345'
  const hash = crypto.createHash('sha256').update(code.replace(/[^A-Z0-9]/g, '')).digest('hex')
  const sealed = seal(TOWN, [crypto.createHash('sha256').update('SOMEONEELSESCODE0000').digest('hex'), hash])
  assert.ok(!JSON.stringify(sealed).includes('Xby') && !JSON.stringify(sealed).includes('Tower'), 'nothing readable in what is published')
  P.loadPlaces([])
  assert.equal(await P.unlockPlaces('WRONG-CODE-WRONG-CODE', sealed), false); assert.equal(P.PLACES.length, 0)
  let told = 0; const off = P.onPlaces(() => told++)
  assert.equal(await P.unlockPlaces('abcd efgh-jklm npqr 2345', sealed), true, 'spaces, dashes and case do not matter')
  off()
  assert.equal(P.PLACES.length, TOWN.length); assert.equal(P.placeById('x-park').n, 'River Park'); assert.equal(told, 1)
  assert.equal(await P.unlockPlaces('', sealed), false); assert.equal(await P.unlockPlaces(code, null), false)
  // what ships with the app
  if (SEALED) { assert.equal(SEALED.v, 1); assert.ok(SEALED.data.length > 100 && SEALED.keys.length >= 1 && SEALED.iv && SEALED.salt); assert.doesNotMatch(SEALED.data, /[^A-Za-z0-9+/=]/) }
})

test('research notes are checked before they are sealed', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path')
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wr-')), 'n.json')
  fs.writeFileSync(f, JSON.stringify([
    { id: 'ok-one', n: 'Fine', city: 'Xby', lat: 61.5, lon: 9.5, cat: 'walk', pr: 2, dur: 20, what: 'Fine.', open: { '03-02': ['open', '10.00-16.00'] }, inPlan: 'A title' },
    { id: 'Bad Id', n: 'x', city: 'Xby', lat: 61, lon: 9, pr: 1, what: 'x', open: { '03-02': ['open', ''] } },
    { id: 'no-open', n: 'x', city: 'Xby', lat: 61, lon: 9, pr: 1, what: 'x', open: {} },
    { id: 'bad-status', n: 'x', city: 'Xby', lat: 61, lon: 9, pr: 1, what: 'x', open: { '03-02': ['maybe', ''] } },
    { id: 'ok-one', n: 'Again', city: 'Xby', lat: 61.5, lon: 9.5, pr: 2, what: 'Dup.', open: { '03-02': ['always', ''] } },
  ]))
  const { places, bad } = tidy([f])
  assert.equal(places.length, 1); assert.ok(bad.length >= 4, 'each faulty entry is reported')
  assert.deepEqual(places[0].open['03-02'], ['open', '10:00–16:00'], 'hours are written one way')
  assert.equal(places[0].aka, 'A title')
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

test('a place gets a picture from its name, or from the place it is about', () => {
  assert.equal(guessIcon('St Mary church'), 'church'); assert.equal(guessIcon('Old Town Bridge'), 'bridge')
  assert.equal(guessIcon('Maritime museum'), 'museum'); assert.equal(guessIcon('Harbour viewpoint'), 'viewpoint')
  assert.equal(guessIcon('Christmas market'), 'market'); assert.equal(guessIcon('Lunch'), null)
  assert.equal(entryIcon({ type: 'visit', cat: 'attraction', title: 'The fortress' }), 'fortress')
  assert.equal(entryIcon({ type: 'visit', cat: 'attraction', title: 'Something else' }), 'attraction')
  assert.equal(entryIcon({ type: 'visit', cat: 'meal', title: 'Lunch by the church' }), 'meal', 'a meal stays a meal')
  assert.equal(entryIcon({ type: 'visit', cat: 'attraction', title: 'X', icon: 'tram' }), 'tram', 'a saved icon wins')
  assert.equal(entryIcon({ type: 'visit', cat: 'attraction', title: 'X', pic: 'tower' }), 'tower')
})
