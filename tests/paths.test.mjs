import test from 'node:test'
import assert from 'node:assert/strict'
import { pathBetween, readRoute, straight, pathKey, onPaths, forgetPaths, walkMin, fmtMetres, WALK_MAX } from '../docs/js/paths.js'

// An invented town: nothing here is from a real trip.
const A = [9.49, 61.5], B = [9.5, 61.505]
const answer = (coords, distance = 900) => ({ code: 'Ok', routes: [{ distance, duration: 700, geometry: { type: 'LineString', coordinates: coords } }] })
const settle = () => new Promise(r => setTimeout(r, 20))

test('a router answer is read, and refused when it leads somewhere else', () => {
  const r = readRoute(answer([[9.4901, 61.5001], [9.495, 61.502], [9.4999, 61.5049]]), A, B)
  assert.equal(r.m, 900); assert.equal(r.c.length, 3); assert.deepEqual(r.c[0], [9.4901, 61.5001])
  assert.equal(readRoute({ code: 'NoRoute', routes: [] }, A, B), null)
  assert.equal(readRoute(answer([[9.6, 61.6], [9.4999, 61.5049]]), A, B), null, 'starts far from where we are')
  assert.equal(readRoute(answer([[9.4901, 61.5001], [9.6, 61.6]]), A, B), null, 'ends far from the place')
  assert.equal(readRoute(answer([[9.4901, 61.5001], ['x', 1]]), A, B), null)
  assert.equal(readRoute(null, A, B), null)
  const long = Array.from({ length: 2000 }, (_, i) => [9.49 + i * 0.000005, 61.5 + i * 0.0000025])
  const thin = readRoute(answer(long, 1200), A, B)
  assert.ok(thin.c.length <= 330, 'a very detailed line is thinned')
  assert.deepEqual(thin.c[thin.c.length - 1], [+long[1999][0].toFixed(5), +long[1999][1].toFixed(5)], 'and still ends where it ended')
})

test('a straight line at once, the walking route once it has been looked up', async () => {
  forgetPaths()
  let calls = 0, told = 0, asked = ''
  const off = onPaths(() => told++)
  const fetcher = async url => { calls++; asked = url; return { ok: true, json: async () => answer([[9.4901, 61.5001], [9.495, 61.503], [9.4999, 61.5049]], 950) } }
  const first = pathBetween(A, B, fetcher)
  assert.equal(first.straight, true); assert.equal(first.c.length, 2); assert.ok(first.m > 700 && first.m < 800)
  await settle()
  assert.equal(calls, 1); assert.equal(told, 1)
  assert.match(asked, /routed-foot\/route\/v1\/driving\/9\.49000,61\.50000;9\.50000,61\.50500\?overview=full&geometries=geojson$/)
  const second = pathBetween(A, B, fetcher)
  assert.equal(second.straight, undefined); assert.equal(second.m, 950); assert.equal(second.c.length, 3)
  assert.equal(calls, 1, 'not looked up again')
  off()
})

test('no walk is drawn for the same spot or for another town, and a failed lookup keeps the straight line', async () => {
  forgetPaths()
  let calls = 0
  const failing = async () => { calls++; throw new Error('no signal') }
  assert.equal(pathBetween(A, [9.4901, 61.5], failing), null, 'a few metres away')
  assert.equal(pathBetween(A, [10.4, 61.9], failing), null, 'far beyond a walk')
  assert.equal(pathBetween(null, B, failing), null)
  assert.equal(calls, 0)
  assert.equal(pathBetween(A, B, failing).straight, true)
  await settle()
  assert.equal(pathBetween(A, B, failing).straight, true)
  assert.equal(calls, 1, 'not hammered after a failure')
  const refused = async () => ({ ok: false, json: async () => ({}) })
  assert.equal(pathBetween(B, A, refused).straight, true)
  await settle()
  assert.equal(pathBetween(B, A, refused).straight, true)
  assert.ok(WALK_MAX >= 5000)
})

test('distances and walking times read naturally', () => {
  assert.equal(pathKey(A, B), '9.4900,61.5000;9.5000,61.5050')
  assert.equal(straight(A, B).c[1], B)
  assert.equal(walkMin(10), 1); assert.equal(walkMin(750), 10); assert.equal(walkMin(1100), 15)
  assert.equal(fmtMetres(84), '80 m'); assert.equal(fmtMetres(640), '640 m'); assert.equal(fmtMetres(1240), '1.2 km'); assert.equal(fmtMetres(12400), '12 km')
})

import { roadBetween } from '../docs/js/paths.js'
test('a ride by road is drawn along the road or not at all: never as a straight line', async () => {
  forgetPaths()
  const C = [9.49, 61.5], D = [9.56, 61.53]
  let calls = 0, asked = ''
  const fetcher = async url => { calls++; asked = url; return { ok: true, json: async () => answer([[9.4905, 61.5003], [9.52, 61.505], [9.54, 61.52], [9.5597, 61.5298]], 5200) } }
  assert.equal(roadBetween(C, D, fetcher), null, 'nothing until the road is known')
  await settle()
  assert.match(asked, /routed-car\/route\/v1\/driving\//)
  const r = roadBetween(C, D, fetcher)
  assert.equal(r.c.length, 4); assert.equal(r.straight, undefined); assert.equal(calls, 1)
  const back = roadBetween(D, C, fetcher)
  assert.deepEqual(back.c[0], r.c[3], 'the same road serves the way back'); assert.equal(calls, 1)
  const failing = async () => { throw new Error('no signal') }
  assert.equal(roadBetween([10, 61], [10.1, 61.05], failing), null); await settle()
  assert.equal(roadBetween([10, 61], [10.1, 61.05], failing), null, 'no road, no line')
  assert.equal(roadBetween(C, [9.4901, 61.5], fetcher), null, 'too near to be a ride')
})
