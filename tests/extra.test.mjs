// Daylight, landmarks along a line and the small readings built on outside data.
// Invented journeys; the landmark list itself is public geography.
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildModel } from '../docs/js/engine.js'
import { sunTimes, sunAlt, lightOf } from '../docs/js/sun.js'
import { highlights, journeyLight, timeAtF, nextHighlight } from '../docs/js/scenic.js'
import { auroraFor, feels, at, skyKind } from '../docs/js/wx.js'
import { toMs, timeOf } from '../docs/js/time.js'

const enc = pts => { let out = '', pl = 0, po = 0; for (const [la, lo] of pts) { for (const d0 of [Math.round(la * 1e5) - pl, Math.round(lo * 1e5) - po]) { let d = d0 < 0 ? ~(d0 << 1) : d0 << 1; while (d >= 0x20) { out += String.fromCharCode((0x20 | (d & 0x1f)) + 63); d >>= 5 } out += String.fromCharCode(d + 63) } pl = Math.round(la * 1e5); po = Math.round(lo * 1e5) } return out }
// A straight line running west past Finse (60.6018, 7.5038), with the glacier to the south.
const line = [[60.6018, 8.0], [60.6018, 7.5038], [60.6018, 7.0]]
const mk = (id, dep, arr, pts) => [
  { id: `route:${id}`, kind: 'route', data: { name: id, mode: 'train', enc: enc(pts), quality: 'operator' } },
  { id: `e-${id}`, kind: 'entry', data: { type: 'transport', mode: 'train', line: 'X', title: id, dep, arr, route: `route:${id}`, from: { name: 'East', lat: pts[0][0], lon: pts[0][1] }, to: { name: 'West', lat: pts.at(-1)[0], lon: pts.at(-1)[1] } } },
]
const model = buildModel([...mk('west', '2030-12-22T10:00', '2030-12-22T12:00', line), ...mk('east', '2030-12-22T16:00', '2030-12-22T18:00', [...line].reverse())].map(d => ({ ...d, rev: 1 })))
const west = model.byId.get('e-west'), east = model.byId.get('e-east')

test('sunrise and sunset at midwinter match the published times to the minute', () => {
  const b = sunTimes('2026-12-22', 60.39, 5.32)
  assert.equal(timeOf(b.rise), '09:45'); assert.equal(timeOf(b.set), '15:29')
  const t = sunTimes('2026-12-22', 63.43, 10.39)
  assert.equal(timeOf(t.rise), '10:01'); assert.equal(timeOf(t.set), '14:32')
  assert.ok(t.dawn < t.rise && t.set < t.dusk && t.noonAlt > 2 && t.noonAlt < 4)
  assert.equal(lightOf(sunAlt(toMs('2026-12-22T12:00'), 60.39, 5.32)), 'day')
  assert.equal(lightOf(sunAlt(toMs('2026-12-22T19:00'), 60.39, 5.32)), 'dark')
})
test('midsummer north of the Arctic Circle has no sunset; midwinter has no sunrise', () => {
  assert.equal(sunTimes('2026-06-21', 69.65, 18.96).set, null)
  assert.equal(sunTimes('2026-12-21', 69.65, 18.96).rise, null)
})
test('a landmark is timed from the timetable and its side follows the direction of travel', () => {
  const w = highlights(model, west), e = highlights(model, east)
  const finse = w.find(h => h.name === 'Finse'), ice = w.find(h => h.name === 'Hardangerjøkulen')
  assert.ok(finse && ice, 'both are near the line')
  assert.equal(finse.side, null, 'a station on the line has no side')
  assert.equal(timeOf(finse.ms), '10:59', 'just short of halfway along a two-hour journey')
  assert.equal(ice.side, 'left', 'south of a westbound train')
  assert.equal(e.find(h => h.name === 'Hardangerjøkulen').side, 'right', 'and on the right going east')
  assert.equal(ice.light, 'day'); assert.equal(e.find(h => h.name === 'Finse').light, 'dark')
  assert.ok(!w.some(h => h.name === 'Munkholmen'), 'a far-away landmark is not attached')
})
test('a delay moves the landmark times with the train', () => {
  const late = buildModel([...mk('west', '2030-12-22T10:00', '2030-12-22T12:00', line)].map(d => ({ ...d, rev: 1, data: d.kind === 'entry' ? { ...d.data, delay: 20 } : d.data })))
  const j = late.byId.get('e-west')
  assert.equal(timeOf(highlights(late, j).find(h => h.name === 'Finse').ms), '11:19')
  assert.equal(timeOf(timeAtF(j, 0)), '10:20')
  assert.equal(nextHighlight(late, j, toMs('2030-12-22T11:10')).name, 'Finse')
})
test('daylight along a journey', () => {
  assert.equal(journeyLight(model, west).kind, 'day')
  assert.equal(journeyLight(model, east).kind, 'mixed')
  assert.equal(journeyLight(model, east).dayMs, 0)
  assert.equal(journeyLight(model, east).segs.at(-1).light, 'dark')
})
test('the northern-lights reading needs more activity further south', () => {
  const night = [{ t: toMs('2030-12-22T19:00'), kp: 2 }, { t: toMs('2030-12-22T22:00'), kp: 4.3 }, { t: toMs('2030-12-23T12:00'), kp: 8 }]
  const from = toMs('2030-12-22T17:00'), to = toMs('2030-12-23T07:00')
  assert.equal(auroraFor(night, 63.4, from, to).level, 'good')
  assert.equal(auroraFor(night, 60.4, from, to).level, 'slim')
  assert.equal(auroraFor(night, 63.4, from, to).kp, 4.3, 'daytime activity the next day is ignored')
  assert.equal(auroraFor([], 63.4, from, to), null)
})
test('wind chill, nearest forecast step and sky kinds', () => {
  assert.ok(Math.abs(feels(-5, 8) - -12.4) < 0.5); assert.equal(feels(15, 8), 15); assert.equal(feels(-5, 0.5), -5)
  const series = [{ t: 0, temp: 1 }, { t: 3600000, temp: 2 }]
  assert.equal(at(series, 3000000).temp, 2); assert.equal(at(series, 5 * 3600000), null)
  assert.equal(skyKind('heavysnowshowers_night'), 'snow'); assert.equal(skyKind('partlycloudy_day'), 'cloud'); assert.equal(skyKind('clearsky_night'), 'clear')
})
