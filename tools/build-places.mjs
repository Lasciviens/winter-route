// Turns research notes (JSON files, one array of places each) into the sealed
// catalogue docs/js/places-data.js, checking every entry on the way.
//   node tools/build-places.mjs --keys hashes.txt notes/a.json notes/b.json ...
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const STATUS = new Set(['open', 'limited', 'closed', 'always', 'unknown'])
const CATS = new Set(['attraction', 'walk', 'cafe', 'restaurant', 'shopping', 'custom'])

const pt = q => Array.isArray(q) && q.length >= 2 && typeof q[0] === 'number' && typeof q[1] === 'number' && isFinite(q[0]) && isFinite(q[1]) && Math.abs(q[0]) <= 180 && Math.abs(q[1]) <= 85
/** A route that belongs to a place (a boat tour's way): { mode, line, spur, stops, km, note }, or null when it is not usable. */
export function trackOf(t) {
  if (!t || !Array.isArray(t.line) || t.line.length < 2 || t.line.length > 1500 || !t.line.every(pt)) return null
  const r = q => [+q[0].toFixed(5), +q[1].toFixed(5)]
  const spurs = [t.spur, ...(Array.isArray(t.spurs) ? t.spurs : [])].filter(x => Array.isArray(x) && x.length > 1 && x.length <= 300 && x.every(pt)).slice(0, 6).map(x => x.map(r))
  const stops = (Array.isArray(t.stops) ? t.stops : []).filter(x => x && x.n && pt([x.lon, x.lat])).slice(0, 30)
    .map(x => ({ n: String(x.n).slice(0, 40), lat: +x.lat.toFixed(5), lon: +x.lon.toFixed(5), ...(x.note ? { note: String(x.note).slice(0, 90) } : {}) }))
  return { mode: ['boat', 'ship', 'bus', 'train', 'walk'].includes(t.mode) ? t.mode : 'boat', line: t.line.map(r), ...(spurs.length ? { spurs } : {}), stops, ...(typeof t.km === 'number' && isFinite(t.km) ? { km: +t.km.toFixed(1) } : {}), ...(t.note ? { note: String(t.note).slice(0, 260) } : {}) }
}

/** Check and tidy research notes. Returns { places, bad, cut }. */
export function tidy(files) {
  const bad = [], out = [], cut = [], seen = new Set()
  let cur = ''
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; cut.push(`${cur}: ${s.length} > ${n}`); return s.slice(0, n - 1).replace(/[\s,;:]+\S*$/, '') + '…' }
  for (const f of files) for (const p of JSON.parse(fs.readFileSync(f, 'utf8'))) {
    const err = m => bad.push(`${path.basename(f)} · ${p.id || p.n}: ${m}`)
    cur = p.id
    if (!p.id || !/^[a-z0-9-]+$/.test(p.id)) { err('bad id'); continue }
    if (seen.has(p.id)) { err('duplicate id'); continue }
    if (typeof p.lat !== 'number' || typeof p.lon !== 'number' || Math.abs(p.lat) > 85 || Math.abs(p.lon) > 180) { err('coordinates'); continue }
    if (!p.n || !p.city || !p.what) { err('name, town or description missing'); continue }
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
      ...(typeof p.link === 'string' && /^https:\/\//.test(p.link) ? { link: p.link } : {}), ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(p.start || '') ? { start: p.start } : {}), ...(p.mine ? { mine: true } : {}),
      ...(trackOf(p.track) ? { track: trackOf(p.track) } : {}),
    })
  }
  out.sort((a, b) => a.city.localeCompare(b.city) || a.pr - b.pr || a.n.localeCompare(b.n))
  return { places: out, bad, cut }
}

/**
 * Seal a catalogue so that only someone holding one of the access codes can
 * read it. `hashes` are the stored SHA-256 hashes of the codes: the phone
 * derives the same value from the code it was given, so the codes themselves
 * are never needed here. The result is safe to publish.
 */
export function seal(places, hashes, salt = 'winter-route places v1', extras = null) {
  const enc = (key, iv, buf) => { const c = crypto.createCipheriv('aes-256-gcm', key, iv); return Buffer.concat([c.update(buf), c.final(), c.getAuthTag()]) }
  const ck = crypto.randomBytes(32), iv = crypto.randomBytes(12)
  const keys = hashes.map(h => { const kek = crypto.createHash('sha256').update(`${salt}|${h}`).digest(), kiv = crypto.randomBytes(12); return { iv: kiv.toString('base64'), wrap: enc(kek, kiv, ck).toString('base64') } })
  return { v: 1, salt, iv: iv.toString('base64'), data: enc(ck, iv, Buffer.from(JSON.stringify(extras ? { places, extras } : places), 'utf8')).toString('base64'), keys }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const ki = args.indexOf('--keys')
  const keyFile = ki >= 0 ? args.splice(ki, 2)[1] : null
  const xi = args.indexOf('--extras')
  const extras = xi >= 0 ? JSON.parse(fs.readFileSync(args.splice(xi, 2)[1], 'utf8')) : null // names, legs, expenses: see EXTRAS in places.js
  if (!args.length || !keyFile) { console.error('usage: node tools/build-places.mjs --keys <file of code hashes, one per line> [--extras <extras.json>] <notes.json>...'); process.exit(2) }
  const hashes = fs.readFileSync(keyFile, 'utf8').split(/\s+/).filter(h => /^[0-9a-f]{64}$/.test(h))
  if (!hashes.length) { console.error('no code hashes in the key file'); process.exit(2) }
  const { places, bad, cut } = tidy(args)
  const body = `// The catalogue of places, sealed: it names the towns and days of one trip, and\n// this site is public. It opens on a phone that holds an access code (see\n// unlockPlaces in places.js). Built by tools/build-places.mjs; do not edit.\nexport const SEALED = ${JSON.stringify(seal(places, hashes, undefined, extras))}\n`
  fs.writeFileSync(path.join(root, 'docs/js/places-data.js'), body)
  if (cut.length) console.log(`${cut.length} texts shortened:\n  ${cut.join('\n  ')}`)
  if (extras) console.log(`with extras: ${Object.keys(extras.entries || {}).length} plan items, ${(extras.expenses || []).length} expenses`)
  console.log(`${places.length} places sealed for ${hashes.length} codes` + (bad.length ? `\n${bad.length} left out:\n  ${bad.join('\n  ')}` : ''))
  const by = {}; for (const p of places) by[p.city] = (by[p.city] || 0) + 1
  console.log(Object.entries(by).map(([c, n]) => `${c} ${n}`).join(' · '))
}
