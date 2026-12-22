// Turns research notes (JSON files, one array of places each) into
// docs/js/places-data.js, checking every entry on the way.
//   node tools/build-places.mjs notes/a.json notes/b.json ...
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const files = process.argv.slice(2)
if (!files.length) { console.error('usage: node tools/build-places.mjs <notes.json>...'); process.exit(2) }
const STATUS = new Set(['open', 'limited', 'closed', 'always', 'unknown'])
const CATS = new Set(['attraction', 'walk', 'cafe', 'restaurant', 'shopping', 'custom'])
const bad = [], out = [], seen = new Set()
const cut = []
let cur = ''
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; cut.push(`${cur}: ${s.length} > ${n}`); return s.slice(0, n - 1).replace(/[\s,;:]+\S*$/, '') + '…' }
for (const f of files) for (const p of JSON.parse(fs.readFileSync(f, 'utf8'))) {
  const err = m => bad.push(`${path.basename(f)} · ${p.id || p.n}: ${m}`)
  cur = p.id
  if (!p.id || !/^[a-z0-9-]+$/.test(p.id)) { err('bad id'); continue }
  if (seen.has(p.id)) { err('duplicate id'); continue }
  if (typeof p.lat !== 'number' || typeof p.lon !== 'number' || p.lat < 57 || p.lat > 72 || p.lon < 4 || p.lon > 32) { err('coordinates'); continue }
  if (!p.n || !p.city || !p.what) { err('name, city or description missing'); continue }
  if (![1, 2, 3].includes(p.pr)) { err('priority'); continue }
  const open = {}
  for (const [k, v] of Object.entries(p.open || {})) {
    if (!/^\d\d-\d\d$/.test(k) || !Array.isArray(v) || !STATUS.has(v[0])) { err(`opening for ${k}`); continue }
    open[k] = [v[0], String(v[1] || '').replace(/\s*-\s*/g, '–').replace(/(\d)\.(\d\d)/g, '$1:$2')]
  }
  if (!Object.keys(open).length) { err('no opening information'); continue }
  seen.add(p.id)
  out.push({
    id: p.id, n: clip(p.n, 60), city: p.city, lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), ...(p.address ? { address: clip(p.address, 80) } : {}),
    cat: CATS.has(p.cat) ? p.cat : 'attraction', pr: p.pr, dur: Math.max(5, Math.min(480, Math.round(+p.dur || 60))),
    what: clip(p.what, 230), ...(p.do ? { do: clip(p.do, 400) } : {}), ...(p.tips ? { tips: clip(p.tips, 340) } : {}), ...(p.why ? { why: clip(p.why, 220) } : {}),
    ...(p.cost ? { cost: clip(p.cost, 80) } : {}), indoor: !!p.indoor, open, ...(p.openNote ? { openNote: clip(p.openNote, 240) } : {}),
    ...(p.src ? { src: clip(p.src, 120) } : {}), year: +p.year || 2026, conf: ['high', 'medium', 'low'].includes(p.conf) ? p.conf : 'low', ...(p.inPlan ? { aka: p.inPlan } : {}), ...(p.icon ? { icon: p.icon } : {}),
  })
}
out.sort((a, b) => a.city.localeCompare(b.city) || a.pr - b.pr || a.n.localeCompare(b.n))
const body = `// Generated from research notes. Do not edit by hand: see tools/build-places.mjs.\n// Public information about public places. Opening hours were looked up for the\n// dates given and can change; each entry names its source and how sure it is.\nexport const PLACES = [\n${out.map(p => '  ' + JSON.stringify(p)).join(',\n')},\n]\n`
fs.writeFileSync(path.join(root, 'docs/js/places-data.js'), body)
if (cut.length) console.log(`${cut.length} texts shortened:\n  ${cut.join('\n  ')}`)
console.log(`${out.length} places written` + (bad.length ? `\n${bad.length} left out:\n  ${bad.join('\n  ')}` : ''))
const by = {}; for (const p of out) by[p.city] = (by[p.city] || 0) + 1
console.log(Object.entries(by).map(([c, n]) => `${c} ${n}`).join(' · '))
