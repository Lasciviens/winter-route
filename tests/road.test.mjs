// Map tiles to save for the route, and the list of files the offline worker
// stores. Invented data only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tilesFor } from '../docs/js/offline.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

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
  const main = fs.readFileSync(path.join(root, 'docs/js/main.js'), 'utf8')
  assert.equal(/export const RELEASE = '([^']+)'/.exec(main)?.[1], /const VERSION = '([^']+)'/.exec(sw)[1], 'the release named in the app and in sw.js must be the same')
})
