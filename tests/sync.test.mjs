// Two simulated phones (the real store.js, each in its own thread) against a
// real in-process Postgres running sql/schema.sql. Fictional data only.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { createDb, startServer } from '../tools/dev-server.mjs'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const hash = c => crypto.createHash('sha256').update(c.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex')
const CODE = { a: 'TEST-AAAA-AAAA-AAAA-AAAA-0001', b: 'TEST-BBBB-BBBB-BBBB-BBBB-0002' }
const TRIP = '22222222-2222-4222-8222-222222222222'
const seed = [
  { id: 'e-museum', kind: 'entry', data: { type: 'visit', cat: 'attraction', title: 'Museum', date: '2030-01-02', start: '10:00', dur: 60, notes: '' } },
  { id: 'e-dinner', kind: 'entry', data: { type: 'visit', cat: 'restaurant', title: 'Dinner', date: '2030-01-02', start: '19:00', dur: 90 } },
  ...['Water bottle|a', 'Water bottle|b', 'Power bank|shared', 'Gloves|a'].map((s, i) => ({ id: `bag-d2-${i}`, kind: 'bag', data: { date: '2030-01-02', cat: 'Other', name: s.split('|')[0], owner: s.split('|')[1], qty: 1, packed: i === 2, packedBy: i === 2 ? 'a' : null, sort: i * 10 } })),
  { id: 'bag-d5-0', kind: 'bag', data: { date: '2030-01-05', cat: 'Other', name: 'Power bank', owner: 'shared', qty: 1, packed: true, packedBy: 'b', sort: 10 } },
]
const db = await createDb([`
  insert into public.temp_trip (id, name, rev) values ('${TRIP}', 'Test trip', 1);
  insert into public.temp_trip_members (trip_id, slot, code_hash) values ('${TRIP}', 'a', '${hash(CODE.a)}'), ('${TRIP}', 'b', '${hash(CODE.b)}');
  insert into public.temp_trip_docs (trip_id, id, kind, data, rev) select '${TRIP}', x->>'id', x->>'kind', x->'data', 1 from jsonb_array_elements('${JSON.stringify(seed).replace(/'/g, "''")}'::jsonb) x;`])
const server = await startServer({ port: 0, db })
const origin = `http://localhost:${server.address().port}`

function phone() {
  const w = new Worker(path.join(root, 'tests/helpers/client-worker.mjs'), { workerData: { origin, root } })
  let n = 0; const waiting = new Map()
  const ready = new Promise(res => w.on('message', m => { if (m.ready) return res(); const p = waiting.get(m.id); waiting.delete(m.id); m.ok ? p.resolve(m.out) : p.reject(new Error(m.error)) }))
  const call = async (op, arg) => { await ready; return new Promise((resolve, reject) => { const id = ++n; waiting.set(id, { resolve, reject }); w.postMessage({ id, op, arg }) }) }
  return new Proxy({ worker: w }, { get: (t, op) => (op in t ? t[op] : arg => call(op, arg)) })
}
const A = phone(), B = phone(), X = phone()
after(async () => { await Promise.all([A, B, X].map(p => p.worker.terminate())); server.close() })
const both = async () => { await A.sync(); await B.sync(); await A.sync(); await B.sync() }
const serverCount = async where => (await db.query(`select count(*)::int n from public.temp_trip_docs where ${where}`)).rows[0].n

test('a non-member gets nothing', async () => {
  const r = await X.signIn('WRONG-CODE-0000-0000-0000-0000')
  assert.equal(r.ok, false)
  const v = await X.view()
  assert.equal(v.signedIn, false); assert.deepEqual(v.docs, {})
})

test('both phones sign in and see the same plan once', async () => {
  assert.equal((await A.signIn(CODE.a)).ok, true)
  assert.equal((await B.signIn(CODE.b.toLowerCase())).ok, true)
  const a = await A.view(), b = await B.view()
  assert.equal(a.slot, 'a'); assert.equal(b.slot, 'b')
  assert.deepEqual(Object.keys(a.docs).sort(), seed.map(d => d.id).sort())
  assert.deepEqual(a.docs, b.docs)
  assert.equal(a.status.label, 'Saved')
  await A.sync(); await A.sync()
  assert.equal(await serverCount('true'), seed.length, 'opening again duplicates nothing')
})

test('a change on one phone appears on the other', async () => {
  await A.put(['e-cafe', 'entry', { type: 'visit', cat: 'cafe', title: 'Café', date: '2030-01-02', start: '12:30', dur: 60 }])
  await both()
  assert.equal((await B.view()).docs['e-cafe'].title, 'Café')
  await B.patch(['e-cafe', { dur: 40 }])
  await both()
  assert.equal((await A.view()).docs['e-cafe'].dur, 40)
})

test('simultaneous changes to different items both survive', async () => {
  await A.patch(['bag-d2-0', { packed: true, packedBy: 'a' }])
  await B.patch(['bag-d2-1', { packed: true, packedBy: 'b' }])
  await both()
  for (const p of [A, B]) { const v = await p.view(); assert.equal(v.docs['bag-d2-0'].packedBy, 'a'); assert.equal(v.docs['bag-d2-1'].packedBy, 'b'); assert.equal(v.conflicts.length, 0) }
})

test('different fields of the same item are merged without a conflict', async () => {
  await A.patch(['e-museum', { notes: 'Bring the audio guide' }])
  await B.patch(['e-museum', { dur: 90 }])
  await both()
  for (const p of [A, B]) { const v = await p.view(); assert.equal(v.docs['e-museum'].notes, 'Bring the audio guide'); assert.equal(v.docs['e-museum'].dur, 90); assert.equal(v.conflicts.length, 0); assert.equal(v.pending, 0) }
})

test('the same field changed on both phones: nobody’s work is lost', async () => {
  await A.patch(['e-dinner', { start: '18:30' }])
  await B.patch(['e-dinner', { start: '20:00' }])
  await A.sync()          // A reaches the server first
  await B.sync()          // B is refused, merges, and keeps its own value aside
  const b = await B.view()
  assert.equal(b.docs['e-dinner'].start, '18:30', 'the other phone’s saved value is showing')
  assert.equal(b.conflicts.length, 1)
  assert.deepEqual([b.conflicts[0].field, b.conflicts[0].mine, b.conflicts[0].theirs], ['start', '20:00', '18:30'])
  assert.equal((await A.view()).docs['e-dinner'].start, '18:30')
  await B.resolve(['e-dinner', 'start', true])   // "Use mine"
  await both()
  for (const p of [A, B]) { const v = await p.view(); assert.equal(v.docs['e-dinner'].start, '20:00'); assert.equal(v.conflicts.length, 0) }
})

test('offline edits wait, then arrive once', async () => {
  await A.net('off')
  await A.put(['e-walk', 'entry', { type: 'visit', cat: 'walk', title: 'Harbour walk', date: '2030-01-03' }])
  await A.patch(['e-cafe', { start: '13:00' }])
  await A.patch(['bag-d2-3', { packed: true, packedBy: 'a' }])
  await A.sync()
  let a = await A.view()
  assert.equal(a.pending, 3); assert.equal(a.status.tone, 'wait'); assert.match(a.status.label, /Waiting for connection · 3/)
  assert.equal(a.docs['e-walk'].title, 'Harbour walk', 'still usable offline')
  assert.equal((await B.view()).docs['e-walk'], undefined)
  await A.net('on'); await both()
  a = await A.view()
  assert.equal(a.pending, 0); assert.equal(a.status.label, 'Saved')
  assert.equal((await B.view()).docs['e-walk'].title, 'Harbour walk')
  assert.equal(await serverCount(`id = 'e-walk'`), 1)
})

test('a save whose answer is lost is repeated without duplicates or false conflicts', async () => {
  await A.put(['e-shop', 'entry', { type: 'visit', cat: 'shopping', title: 'Bookshop', date: null }])
  await A.net('lose-answer')
  await A.sync()
  assert.equal((await A.view()).pending, 1, 'the phone does not know it was saved')
  assert.equal(await serverCount(`id = 'e-shop'`), 1)
  await both()
  const a = await A.view()
  assert.equal(a.pending, 0); assert.equal(a.conflicts.length, 0)
  assert.equal(await serverCount(`id = 'e-shop'`), 1)
  assert.equal((await B.view()).docs['e-shop'].title, 'Bookshop')
})

test('moving an entry to another day, then undo, on both phones', async () => {
  const before = (await A.view()).docs['e-dinner']
  await A.change(['Moved “Dinner”', [['patch', 'e-dinner', { date: '2030-01-04', start: '19:30' }]]])
  await both()
  assert.equal((await B.view()).docs['e-dinner'].date, '2030-01-04')
  assert.equal(await A.undo(), true)
  await both()
  assert.deepEqual((await B.view()).docs['e-dinner'], before)
  assert.deepEqual((await A.view()).docs['e-dinner'], before)
})

test('delete with undo; an edit on the other phone keeps a deleted item alive', async () => {
  await A.change(['Deleted “Café”', [['remove', 'e-cafe']]])
  await both()
  assert.equal((await B.view()).docs['e-cafe'], undefined)
  await A.undo(); await both()
  assert.equal((await B.view()).docs['e-cafe'].title, 'Café')
  await A.remove('e-cafe'); await B.patch(['e-cafe', { notes: 'Try the cinnamon bun' }])
  await B.sync(); await A.sync()
  const a = await A.view()
  assert.equal(a.docs['e-cafe'].notes, 'Try the cinnamon bun', 'the edit won over the delete')
  assert.equal(a.conflicts.some(c => c.id === 'e-cafe' && c.field === '__deleted'), true)
  await A.resolve(['e-cafe', '__deleted', false])
  await both()
  assert.equal((await B.view()).docs['e-cafe'].title, 'Café')
})

test('copying a bag: merge by default, copies start unpacked, the source is untouched, the partner sees it', async () => {
  const src = Object.entries((await A.view()).docs).filter(([, d]) => d.date === '2030-01-02' && d.cat)
  const r = await A.copyBag(['2030-01-02', '2030-01-05', 'merge'])
  assert.deepEqual(r, { added: 3, skipped: 1, removed: 0 })   // the shared power bank is already there
  await both()
  const b = await B.view()
  const d5 = Object.entries(b.docs).filter(([, d]) => d.date === '2030-01-05')
  assert.equal(d5.length, 4)
  const kept = d5.find(([id]) => id === 'bag-d5-0')[1]
  assert.equal(kept.packed, true, 'an existing tick is kept')
  for (const [id, d] of d5) if (id !== 'bag-d5-0') { assert.equal(d.packed, false); assert.equal(d.packedBy, null) }
  assert.deepEqual(d5.map(([, d]) => `${d.name}|${d.owner}`).sort(), ['Gloves|a', 'Power bank|shared', 'Water bottle|a', 'Water bottle|b'])
  assert.deepEqual(Object.entries(b.docs).filter(([, d]) => d.date === '2030-01-02' && d.cat), src, 'the source day is unchanged')
  assert.deepEqual(await A.copyBag(['2030-01-02', '2030-01-05', 'merge']), { added: 0, skipped: 4, removed: 0 })
  // later edits stay independent
  const copy = d5.find(([, d]) => d.name === 'Gloves')[0]
  await B.patch([copy, { qty: 2 }]); await both()
  assert.equal((await A.view()).docs['bag-d2-3'].qty, 1)
  // replace
  assert.deepEqual(await A.copyBag(['2030-01-02', '2030-01-05', 'replace']), { added: 4, skipped: 0, removed: 4 })
  await A.undo(); await both()
  assert.equal(Object.values((await B.view()).docs).filter(d => d.date === '2030-01-05').length, 4)
})
