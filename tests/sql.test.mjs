// Runs sql/schema.sql in a real (in-process) Postgres and checks the access
// rules and the save protocol as the browser role would meet them.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createDb, callRpc } from '../tools/dev-server.mjs'

const hash = code => crypto.createHash('sha256').update(code.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex')
const CODE_A = 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF'
const CODE_B = 'QQQQ-RRRR-SSSS-TTTT-UUUU-VVVV'
const TRIP = '11111111-1111-4111-8111-111111111111'
const setup = `
insert into public.temp_trip (id, name) values ('${TRIP}', 'Test trip');
insert into public.temp_trip_members (trip_id, slot, name, code_hash) values
  ('${TRIP}', 'a', 'A', '${hash(CODE_A)}'), ('${TRIP}', 'b', 'B', '${hash(CODE_B)}');
insert into public.temp_trip_docs (trip_id, id, kind, data, rev) values ('${TRIP}', 'seed-1', 'entry', '{"title":"Seeded"}', 1);
update public.temp_trip set rev = 1 where id = '${TRIP}';`

const db = await createDb([setup])
const pull = (code, since = 0) => callRpc(db, 'temp_trip_pull', { p_code: code, p_since: since }).then(r => r.json)
const push = (code, changes) => callRpc(db, 'temp_trip_push', { p_code: code, p_changes: changes }).then(r => r.json)

test('schema can be run twice', async () => {
  const fs = await import('node:fs')
  await db.exec(fs.readFileSync(new URL('../sql/schema.sql', import.meta.url), 'utf8'))
})

test('the browser role cannot touch the tables or the internal lookup', async () => {
  for (const sql of [
    'select * from public.temp_trip', 'select * from public.temp_trip_members', 'select * from public.temp_trip_docs',
    `insert into public.temp_trip_docs (trip_id, id, kind, rev) values ('${TRIP}', 'x', 'entry', 9)`,
    `select public.temp_trip_member('${CODE_A}')`,
  ]) {
    for (const role of ['anon', 'authenticated']) {
      await assert.rejects(db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(sql) }), /permission denied/, `${role}: ${sql}`)
    }
  }
})

test('no code, a wrong code or a short code reveals nothing', async () => {
  for (const code of [null, '', 'nope', 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFX', 'x'.repeat(500)]) {
    assert.deepEqual(await pull(code), { ok: false, error: 'no_access' })
    assert.deepEqual(await push(code, [{ id: 'evil', kind: 'entry', data: {} }]), { ok: false, error: 'no_access' })
  }
  const r = await db.query(`select count(*)::int as n from public.temp_trip_docs where id = 'evil'`)
  assert.equal(r.rows[0].n, 0)
})

test('a member reads the trip; codes ignore case, spaces and dashes', async () => {
  const a = await pull(CODE_A.toLowerCase().replace(/-/g, ' '))
  assert.equal(a.ok, true)
  assert.equal(a.slot, 'a')
  assert.equal(a.members.length, 2)
  assert.deepEqual(a.docs.map(d => d.id), ['seed-1'])
  assert.equal((await pull(CODE_B)).slot, 'b')
})

test('new documents, clean updates and incremental pulls', async () => {
  const before = (await pull(CODE_A)).rev
  const r1 = await push(CODE_A, [{ id: 'e1', kind: 'entry', data: { title: 'Café' }, base: 0 }])
  assert.equal(r1.results[0].status, 'ok')
  const seen = await pull(CODE_B, before)
  assert.deepEqual(seen.docs.map(d => [d.id, d.data.title]), [['e1', 'Café']])
  const r2 = await push(CODE_B, [{ id: 'e1', kind: 'entry', data: { title: 'Café', dur: 40 }, base: r1.results[0].rev }])
  assert.equal(r2.results[0].status, 'ok')
  assert.ok(r2.rev > r1.rev)
  assert.equal((await pull(CODE_A, seen.rev)).docs[0].data.dur, 40)
  assert.equal((await pull(CODE_A, r2.rev)).docs.length, 0)
})

test('a stale save is refused and returns the server copy; nothing is overwritten', async () => {
  const cur = (await pull(CODE_A)).docs.find(d => d.id === 'e1')
  const ok = await push(CODE_A, [{ id: 'e1', kind: 'entry', data: { title: 'Café A', dur: 40 }, base: cur.rev }])
  assert.equal(ok.results[0].status, 'ok')
  const stale = await push(CODE_B, [{ id: 'e1', kind: 'entry', data: { title: 'Café', dur: 30 }, base: cur.rev }])
  assert.equal(stale.results[0].status, 'conflict')
  assert.equal(stale.results[0].doc.data.title, 'Café A')
  assert.equal((await pull(CODE_A)).docs.find(d => d.id === 'e1').data.title, 'Café A')
})

test('repeating a save whose answer was lost creates no duplicate and no conflict', async () => {
  const change = { id: 'e2', kind: 'entry', data: { title: 'Lunch' }, base: 0 }
  const first = await push(CODE_A, [change])
  const again = await push(CODE_A, [change])
  assert.equal(again.results[0].status, 'ok')
  assert.equal(again.results[0].rev, first.results[0].rev)
  const n = await db.query(`select count(*)::int as n from public.temp_trip_docs where id = 'e2'`)
  assert.equal(n.rows[0].n, 1)
})

test('changes to different documents from both phones all survive', async () => {
  const base = await pull(CODE_A)
  const [ra, rb] = await Promise.all([
    push(CODE_A, [{ id: 'bag-1', kind: 'bag', data: { name: 'Water' }, base: 0 }]),
    push(CODE_B, [{ id: 'bag-2', kind: 'bag', data: { name: 'Power bank' }, base: 0 }]),
  ])
  assert.equal(ra.results[0].status, 'ok'); assert.equal(rb.results[0].status, 'ok')
  assert.notEqual(ra.rev, rb.rev)
  assert.deepEqual((await pull(CODE_A, base.rev)).docs.map(d => d.id).sort(), ['bag-1', 'bag-2'])
})

test('deletes are kept as tombstones and can be undone', async () => {
  const cur = (await pull(CODE_A)).docs.find(d => d.id === 'e2')
  const del = await push(CODE_A, [{ id: 'e2', kind: 'entry', data: cur.data, deleted: true, base: cur.rev }])
  assert.equal((await pull(CODE_B)).docs.find(d => d.id === 'e2').deleted, true)
  await push(CODE_A, [{ id: 'e2', kind: 'entry', data: cur.data, deleted: false, base: del.results[0].rev }])
  assert.equal((await pull(CODE_B)).docs.find(d => d.id === 'e2').deleted, false)
})

test('malformed changes are rejected one by one', async () => {
  const r = await push(CODE_A, [{ kind: 'entry', data: {} }, { id: 'ok-1', kind: 'entry', data: [] }, { id: 'ok-2', kind: 'entry', data: {} }])
  assert.deepEqual(r.results.map(x => x.status), ['invalid', 'invalid', 'ok'])
  assert.equal((await push(CODE_A, { not: 'a list' })).error, 'bad_request')
})

test('places can be written with plain SQL and reach the phones', async () => {
  const before = (await pull(CODE_A)).rev
  await db.exec(`insert into public.temp_trip_places (day, name, address, start_time, minutes, category, note) values ('2030-01-03', 'Old Church', 'Kirkegata 1, Byen', '9:30', 45, 'attraction', 'West door')`)
  await db.exec(`insert into public.temp_trip_places (name) values ('Some café')`)
  const p = await pull(CODE_A, before)
  assert.equal(p.docs.length, 2); assert.ok(p.rev > before, 'each write takes a new revision')
  const church = p.docs.find(d => d.data.title === 'Old Church')
  assert.deepEqual({ ...church.data, sort: 0 }, { type: 'visit', plan: 'flexible', sort: 0, title: 'Old Church', cat: 'attraction', status: 'planned', date: '2030-01-03', start: '09:30', dur: 45, notes: 'West door', place: { name: 'Old Church', address: 'Kirkegata 1, Byen' } })
  assert.equal(p.docs.find(d => d.data.title === 'Some café').data.plan, 'idea')

  // the phone adds the pin; the row shows it; a change in SQL keeps what the phone stored
  const withPin = { ...church.data, place: { ...church.data.place, lat: 60.1, lon: 10.2, geoq: 'Kirkegata 1, Byen' }, rank: 1 }
  const r = await push(CODE_B, [{ id: church.id, kind: 'entry', data: withPin, deleted: false, base: church.rev }])
  assert.equal(r.results[0].status, 'ok')
  let row = (await db.query(`select * from public.temp_trip_places where id = '${church.id}'`)).rows[0]
  assert.equal(row.lat, 60.1); assert.equal(row.minutes, 45); assert.equal(row.start_time, '09:30'); assert.equal(row.status, 'planned')
  await db.exec(`update public.temp_trip_places set status = 'done', start_time = null where id = '${church.id}'`)
  let doc = (await pull(CODE_A, r.rev)).docs.find(d => d.id === church.id)
  assert.equal(doc.data.status, 'done'); assert.equal(doc.data.start, undefined); assert.equal(doc.data.rank, 1); assert.equal(doc.data.place.lat, 60.1)
  // a new address drops the old pin so that it is looked up again
  await db.exec(`update public.temp_trip_places set address = 'Storgata 5, Byen' where id = '${church.id}'`)
  doc = (await pull(CODE_A, doc.rev)).docs.find(d => d.id === church.id)
  assert.deepEqual(doc.data.place, { name: 'Old Church', address: 'Storgata 5, Byen' })
  await db.exec(`delete from public.temp_trip_places where id = '${church.id}'`)
  assert.equal((await pull(CODE_A, doc.rev)).docs.find(d => d.id === church.id).deleted, true)
  assert.equal((await db.query(`select count(*)::int n from public.temp_trip_places where id = '${church.id}'`)).rows[0].n, 0)
  // what the app adds shows up as a row
  await push(CODE_A, [{ id: 'e-app', kind: 'entry', data: { type: 'visit', cat: 'cafe', title: 'From the app', date: '2030-01-04', place: { name: 'From the app', lat: 1, lon: 2 } }, deleted: false, base: 0 }])
  assert.equal((await db.query(`select name, category, day::text from public.temp_trip_places where id = 'e-app'`)).rows[0].day, '2030-01-04')
})
test('a bad row is refused with a plain reason, and the browser roles cannot use the places table', async () => {
  await assert.rejects(db.exec(`insert into public.temp_trip_places (name, category) values ('X', 'museum')`), /category must be/)
  await assert.rejects(db.exec(`insert into public.temp_trip_places (name, start_time) values ('X', 'noon')`), /start_time/)
  await assert.rejects(db.exec(`insert into public.temp_trip_places (day) values ('2030-01-03')`), /needs a name/)
  await assert.rejects(db.exec(`insert into public.temp_trip_places (name, lat) values ('X', 60)`), /both lat and lon/)
  for (const role of ['anon', 'authenticated']) for (const sql of ['select * from public.temp_trip_places', `insert into public.temp_trip_places (name) values ('x')`]) {
    await assert.rejects(db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(sql) }), /permission denied/, `${role}: ${sql}`)
  }
})
