// Local-first trip store. Everything is kept in IndexedDB so the plan opens
// without a signal; changes queue in an outbox and are sent when a connection
// exists. Nothing is overwritten silently: a save based on an outdated copy is
// merged field by field, and a field both people changed is kept for a choice.
import { CONFIG } from './config.js'

const LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
const API = LOCAL ? location.origin : CONFIG.supabaseUrl
const CODE_KEY = 'wr.code'
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))

async function rpc(fn, args) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 20000)
  try {
    const res = await fetch(`${API}/rest/v1/rpc/${fn}`, {
      method: 'POST', cache: 'no-store', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', apikey: CONFIG.publishableKey, Authorization: `Bearer ${CONFIG.publishableKey}` },
      body: JSON.stringify(args),
    })
    if (!res.ok) { const e = new Error(`The server answered ${res.status}.`); e.http = res.status; throw e }
    return await res.json()
  } catch (e) {
    if (e.http) throw e
    const err = new Error('No connection.'); err.offline = true; throw err
  } finally { clearTimeout(timer) }
}

// ── IndexedDB ───────────────────────────────────────────────────────────────
let dbp = null
function db() {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open('winter-route', 1)
    req.onupgradeneeded = () => { for (const n of ['docs', 'outbox', 'kv']) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n) }
    req.onsuccess = () => { req.result.onclose = () => { dbp = null }; req.result.onversionchange = () => { req.result.close(); dbp = null }; resolve(req.result) }
    req.onerror = () => { dbp = null; reject(req.error) }
  })
  return dbp
}
let idbWarned = false
async function idb(storeName, mode, fn) {
  // A phone can drop the database connection while the app sleeps: open it again and retry once.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const d = await db()
      return await new Promise((resolve, reject) => {
        const tx = d.transaction(storeName, mode)
        const out = fn(tx.objectStore(storeName))
        tx.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    } catch (e) {
      dbp = null
      if (attempt === 1) {
        console.warn('local storage failed', e)
        if (mode === 'readwrite' && !idbWarned && store.ready) { idbWarned = true; showToast('This phone could not store a change. Keep the app open until it shows Saved.', { kind: 'bad' }) }
      }
    }
  }
  return undefined
}
const idbPut = (s, k, v) => idb(s, 'readwrite', o => o.put(v, k))
const idbDel = (s, k) => idb(s, 'readwrite', o => o.delete(k))
const idbAll = s => idb(s, 'readonly', o => o.getAll())
const idbGet = (s, k) => idb(s, 'readonly', o => o.get(k))
const idbClear = s => idb(s, 'readwrite', o => o.clear())

// ── state ───────────────────────────────────────────────────────────────────
const listeners = new Set()
export const store = {
  ready: false, signedIn: false,
  docs: new Map(), outbox: new Map(), conflicts: [],
  members: [], me: null, slot: null, tripName: '', rev: 0,
  version: 0,              // bumps on every change to documents
  sync: { state: 'idle', error: '', lastOk: 0, online: navigator.onLine !== false },
  undoStack: [], toast: null,
  activity: [],            // what the other phone changed, newest first (this device's record)
}
let batch = null, emitQueued = false, syncTimer = null, syncing = false, pollTimer = null

function emit() {
  if (emitQueued) return
  emitQueued = true
  queueMicrotask(() => { emitQueued = false; for (const fn of listeners) fn() })
}
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }
const touch = () => { store.version++; emit() }

export const code = () => { try { return localStorage.getItem(CODE_KEY) || '' } catch { return '' } }
export const newId = prefix => `${prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`
export const get = id => { const d = store.docs.get(id); return d && !d.deleted ? d : null }
export function all(kind) { const out = []; for (const d of store.docs.values()) if (d.kind === kind && !d.deleted) out.push(d); return out }
export const memberName = (id, fallback = '') => {
  const m = store.members.find(x => x.id === id || x.slot === id)
  if (!m) return fallback
  const p = get(`profile:${m.slot}`)
  return (p && p.data.name) || m.name || (m.slot === 'a' ? 'Traveller 1' : 'Traveller 2')
}
export const partnerSlot = () => (store.slot === 'a' ? 'b' : 'a')

export async function init() {
  const [docs, outbox, kv] = await Promise.all([idbAll('docs'), idbAll('outbox'), idbGet('kv', 'state')])
  for (const d of docs || []) store.docs.set(d.id, d)
  for (const o of outbox || []) store.outbox.set(o.id, o)
  if (kv) Object.assign(store, { members: kv.members || [], me: kv.me || null, slot: kv.slot || null, tripName: kv.tripName || '', rev: kv.rev || 0, conflicts: kv.conflicts || [], activity: kv.activity || [] })
  store.signedIn = !!code() && !!store.me
  store.ready = true
  store.sync.lastOk = kv?.lastOk || 0
  window.addEventListener('online', () => { store.sync.online = true; emit(); syncNow() })
  window.addEventListener('offline', () => { store.sync.online = false; emit() })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow() })
  window.addEventListener('focus', () => syncNow())
  window.addEventListener('pageshow', () => syncNow())
  try { navigator.storage?.persist?.() } catch {}
  touch()
  if (code()) { syncNow(); startPolling() }
}
function saveKv() {
  return idbPut('kv', 'state', { members: store.members, me: store.me, slot: store.slot, tripName: store.tripName, rev: store.rev, conflicts: store.conflicts, lastOk: store.sync.lastOk, activity: store.activity })
}
function startPolling() {
  clearInterval(pollTimer)
  pollTimer = setInterval(() => { if (!document.hidden && store.signedIn) syncNow() }, 10000)
}

/** First sign-in on a device: check the code and load the trip. */
export async function signIn(input) {
  const c = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (c.length < 16) return { ok: false, error: 'That code is too short. Paste the whole code.' }
  let r
  try { r = await rpc('temp_trip_pull', { p_code: c, p_since: 0 }) } catch (e) {
    return { ok: false, error: e.offline ? 'No connection. The first sign-in needs to be online.' : (e.http === 404 ? 'The trip database is not set up yet.' : e.message) }
  }
  if (!r || !r.ok) return { ok: false, error: 'This code does not open the trip. Check it and try again.' }
  try { localStorage.setItem(CODE_KEY, c) } catch { return { ok: false, error: 'This browser blocks local storage (private mode?). The planner needs it to work offline.' } }
  applyPull(r, true)
  store.signedIn = true
  store.sync = { ...store.sync, state: 'idle', error: '', lastOk: Date.now() }
  await saveKv()
  startPolling()
  touch()
  return { ok: true }
}
export async function signOut() {
  clearInterval(pollTimer)
  try { localStorage.removeItem(CODE_KEY) } catch {}
  await Promise.all([idbClear('docs'), idbClear('outbox'), idbClear('kv')])
  store.docs.clear(); store.outbox.clear()
  Object.assign(store, { signedIn: false, members: [], me: null, slot: null, tripName: '', rev: 0, conflicts: [], undoStack: [], activity: [] })
  touch()
}

// ── writing ─────────────────────────────────────────────────────────────────
function write(id, kind, data, deleted = false) {
  const cur = store.docs.get(id)
  if (cur && cur.deleted === deleted && eq(cur.data, data)) return
  if (batch && !batch.prev.has(id)) batch.prev.set(id, cur ? clone(cur) : null)
  if (!store.outbox.has(id)) {
    const o = { id, base: cur ? cur.rev || 0 : 0, baseData: cur ? clone(cur.data) : null, baseDeleted: cur ? !!cur.deleted : false }
    store.outbox.set(id, o); idbPut('outbox', id, o)
  }
  const doc = { id, kind, data: clone(data), deleted, rev: cur ? cur.rev || 0 : 0, at: new Date().toISOString(), by: store.me }
  store.docs.set(id, doc); idbPut('docs', id, doc)
  if (!batch) { touch(); scheduleSync(400) }
}
/** Create or replace a document. */
export const put = (id, kind, data) => write(id, kind, data, false)
/** Change some fields of a document. A value of undefined removes the field. */
export function patch(id, fields) {
  const cur = store.docs.get(id)
  if (!cur) return
  const data = { ...cur.data }
  for (const [k, v] of Object.entries(fields)) { if (v === undefined) delete data[k]; else data[k] = v }
  write(id, cur.kind, data, false)
}
export function remove(id) { const cur = store.docs.get(id); if (cur && !cur.deleted) write(id, cur.kind, cur.data, true) }

/** Run several writes as one step. With a label it becomes undoable and announces itself. */
export function change(label, fn, opts = {}) {
  if (batch) return fn()
  batch = { prev: new Map() }
  let out
  try { out = fn() } finally {
    const done = batch; batch = null
    if (done.prev.size) {
      if (label) {
        store.undoStack.push({ label, prev: done.prev })
        if (store.undoStack.length > 30) store.undoStack.shift()
        if (!opts.quiet) showToast(label, { undo: true })
      }
      touch(); scheduleSync(400)
    }
  }
  return out
}
export function undo() {
  const step = store.undoStack.pop()
  if (!step) return false
  batch = { prev: new Map() }
  try {
    for (const [id, prev] of step.prev) {
      const cur = store.docs.get(id)
      if (!prev) { if (cur) write(id, cur.kind, cur.data, true) } else write(id, prev.kind, prev.data, prev.deleted)
    }
  } finally { batch = null }
  touch(); scheduleSync(200)
  showToast(`Undone: ${step.label}`)
  return true
}
let toastTimer = null
export function showToast(text, opts = {}) {
  store.toast = { text, undo: !!opts.undo, kind: opts.kind || 'info', id: Date.now() }
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { store.toast = null; emit() }, opts.undo || opts.long ? 10000 : 3500)
  emit()
}
export function clearToast() { store.toast = null; clearTimeout(toastTimer); emit() }

// ── merging ─────────────────────────────────────────────────────────────────
/** Bring a newer server copy together with unsent local edits to the same document. */
function merge(server, o) {
  const local = store.docs.get(server.id)
  const base = o.baseData || {}
  const who = server.by
  if (server.deleted && !local.deleted) {
    // They deleted it while we were editing: our edit keeps it alive.
    return { data: local.data, deleted: false, notes: [] }
  }
  if (local.deleted && !server.deleted) {
    if (eq(server.data, base)) return { data: local.data, deleted: true, notes: [] }
    return { data: server.data, deleted: false, notes: [{ id: server.id, field: '__deleted', mine: true, theirs: false, by: who }] }
  }
  const out = {}, notes = []
  for (const k of new Set([...Object.keys(local.data || {}), ...Object.keys(server.data || {}), ...Object.keys(base)])) {
    const m = local.data?.[k], s = server.data?.[k], b = base[k]
    let v
    if (eq(m, s)) v = m
    else if (eq(m, b)) v = s
    else if (eq(s, b)) v = m
    else { v = s; notes.push({ id: server.id, field: k, mine: clone(m), theirs: clone(s), by: who }) }
    if (v !== undefined) out[k] = v
  }
  return { data: out, deleted: local.deleted && server.deleted, notes }
}
function integrate(server) {
  const o = store.outbox.get(server.id)
  const local = store.docs.get(server.id)
  if (!o || !local) {
    if (local && local.rev > server.rev) return
    const doc = { id: server.id, kind: server.kind, data: server.data, deleted: !!server.deleted, rev: server.rev, at: server.at, by: server.by }
    store.docs.set(doc.id, doc); idbPut('docs', doc.id, doc)
    return
  }
  if (server.rev <= o.base) return
  const m = merge(server, o)
  const doc = { ...local, data: m.data, deleted: m.deleted, rev: server.rev }
  store.docs.set(doc.id, doc); idbPut('docs', doc.id, doc)
  if (m.notes.length) {
    store.conflicts = store.conflicts.filter(c => !m.notes.some(n => n.id === c.id && n.field === c.field)).concat(m.notes.map(n => ({ ...n, kind: doc.kind, title: doc.data.title || doc.data.name || doc.data.text || 'Item', at: Date.now() })))
  }
  if (eq(m.data, server.data) && m.deleted === !!server.deleted) { store.outbox.delete(doc.id); idbDel('outbox', doc.id) }
  else { const n = { id: doc.id, base: server.rev, baseData: clone(server.data), baseDeleted: !!server.deleted }; store.outbox.set(doc.id, n); idbPut('outbox', doc.id, n) }
}
/** Settle a field both people changed. */
export function resolveConflict(c, keepMine) {
  store.conflicts = store.conflicts.filter(x => !(x.id === c.id && x.field === c.field))
  if (keepMine) {
    if (c.field === '__deleted') remove(c.id)
    else patch(c.id, { [c.field]: c.mine })
  }
  saveKv(); touch()
}

/** One line for the feed of what the other phone did. */
function describe(d, before) {
  const x = d.data || {}, b = before && !before.deleted ? before.data || {} : null
  const title = x.title || x.name || x.text || x.what || x.label || x.note || (d.kind === 'expense' ? 'a cost' : d.kind === 'day' ? 'day note' : d.kind === 'settings' ? 'margins' : d.kind === 'info' ? 'key information' : 'an item')
  let verb = d.deleted ? 'removed' : !b ? 'added' : 'changed'
  if (b && !d.deleted) {
    if (d.kind === 'bag' && !!x.packed !== !!b.packed) verb = x.packed ? 'packed' : 'unpacked'
    else if (d.kind === 'prep' && !!x.done !== !!b.done) verb = x.done ? 'ticked off' : 'reopened'
    else if (d.kind === 'entry' && x.status !== b.status) verb = x.status === 'done' ? 'marked done' : x.status === 'skipped' ? 'skipped' : x.status === 'cancelled' ? 'cancelled' : 'reopened'
    else if (d.kind === 'entry' && (x.date !== b.date || x.start !== b.start)) verb = 'moved'
    else if (d.kind === 'entry' && (x.delay || 0) !== (b.delay || 0)) verb = x.delay ? `set +${x.delay} min delay on` : 'cleared the delay on'
  }
  // amounts stay out of the notices on a phone that keeps expenses hidden
  let shown = false; try { shown = localStorage.getItem('wr.money') === '1' } catch {}
  if (d.kind === 'expense' && !b && !d.deleted) verb = shown ? `paid ${x.amount ?? ''} for` : 'wrote down an expense:'
  if (d.kind === 'ping') verb = 'says'
  if (d.kind === 'moment' && !b && !d.deleted) verb = 'noted'
  return { id: d.id, kind: d.kind, by: d.by, at: d.at || new Date().toISOString(), verb, title: String(title).slice(0, 80) }
}
function applyPull(r, quiet = false) {
  const first = quiet || store.rev === 0
  const news = []
  for (const d of r.docs || []) {
    const before = store.docs.get(d.id)
    if (!first && d.by && r.me && d.by !== r.me && d.kind !== 'profile' && (!before || (before.rev || 0) < d.rev) && !(d.deleted && !before)) news.push(describe(d, before))
    integrate(d)
  }
  if (news.length) {
    store.activity = news.reverse().concat(store.activity).slice(0, 60)
    store.unseen = (store.unseen || 0) + news.length
    const who = memberName(news[0].by, 'Your partner')
    if (!(store.toast && store.toast.undo)) { const ping = news.find(n => n.kind === 'ping'); showToast(ping ? `${who}: “${ping.title}”` : news.length === 1 ? `${who} ${news[0].verb} “${news[0].title}”` : `${who} made ${news.length} changes`, { kind: 'partner', long: !!ping }) }
  }
  store.members = r.members || store.members
  store.me = r.me || store.me
  store.slot = r.slot || store.slot
  store.tripName = r.trip?.name || store.tripName
  if (typeof r.rev === 'number' && r.rev > store.rev) store.rev = r.rev
  return (r.docs || []).length
}

// ── sync loop ───────────────────────────────────────────────────────────────
function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms) }
export async function syncNow() {
  const c = code()
  if (!c || syncing) return
  syncing = true
  const hadPending = store.outbox.size > 0
  if (hadPending) { store.sync = { ...store.sync, state: 'saving' }; emit() }
  let changed = false
  try {
    if (store.outbox.size) {
      const ids = [...store.outbox.keys()].slice(0, 200)
      const sent = new Map()
      const changes = ids.map(id => {
        const d = store.docs.get(id), o = store.outbox.get(id)
        if (!d) { store.outbox.delete(id); idbDel('outbox', id); return null } // a note of a change whose document never reached storage
        sent.set(id, JSON.stringify([d.data, d.deleted]))
        return { id, kind: d.kind, data: d.data, deleted: d.deleted, base: o.base }
      }).filter(Boolean)
      const r = changes.length ? await rpc('temp_trip_push', { p_code: c, p_changes: changes }) : { ok: true, results: [] }
      if (!r || !r.ok) throw Object.assign(new Error(r?.error === 'no_access' ? 'This access code is no longer valid.' : 'The server refused the save.'), { denied: r?.error === 'no_access', refused: true })
      for (const res of r.results || []) {
        const d = store.docs.get(res.id), o = store.outbox.get(res.id)
        if (!d || !o) continue
        if (res.status === 'ok') {
          const still = JSON.stringify([d.data, d.deleted]) !== sent.get(res.id)
          const doc = { ...d, rev: res.rev }
          store.docs.set(res.id, doc); idbPut('docs', res.id, doc)
          if (still) { const [data, deleted] = JSON.parse(sent.get(res.id)); const n = { id: res.id, base: res.rev, baseData: data, baseDeleted: deleted }; store.outbox.set(res.id, n); idbPut('outbox', res.id, n) }
          else { store.outbox.delete(res.id); idbDel('outbox', res.id) }
        } else if (res.status === 'conflict' && res.doc) {
          integrate(res.doc); changed = true
        } else {
          store.outbox.delete(res.id); idbDel('outbox', res.id)
          showToast('One change could not be saved and was dropped.', { kind: 'bad' })
        }
      }
      changed = true
    }
    const r = await rpc('temp_trip_pull', { p_code: c, p_since: store.rev })
    if (!r || !r.ok) throw Object.assign(new Error('This access code is no longer valid.'), { denied: true })
    if (applyPull(r) > 0) changed = true
    store.signedIn = true
    store.sync = { state: 'idle', error: '', lastOk: Date.now(), online: true }
    saveKv()
  } catch (e) {
    if (e.offline) store.sync = { ...store.sync, state: 'offline', error: '', online: false }
    else store.sync = { ...store.sync, state: e.denied ? 'denied' : 'error', error: e.message || 'Saving failed.' }
  } finally {
    syncing = false
    if (changed) store.version++
    emit()
    if (store.outbox.size && store.sync.state === 'idle') scheduleSync(300)
  }
}

/** One line for the interface: are my changes safe on the server? */
export function saveStatus() {
  const n = store.outbox.size, s = store.sync
  if (s.state === 'denied') return { tone: 'bad', label: 'Access code rejected', detail: s.error }
  if (s.state === 'error') return { tone: 'bad', label: n ? `Not saved · ${n} change${n > 1 ? 's' : ''}` : 'Sync problem', detail: `${s.error} Your changes are kept on this phone. Tap to retry.` }
  if (s.state === 'offline' || !s.online) return n
    ? { tone: 'wait', label: `Waiting for connection · ${n}`, detail: `${n} change${n > 1 ? 's are' : ' is'} kept on this phone and will be sent when a connection returns.` }
    : { tone: 'off', label: 'Offline', detail: 'Showing the plan saved on this phone.' }
  if (n) return { tone: 'busy', label: 'Saving…', detail: '' }
  return { tone: 'ok', label: 'Saved', detail: '' }
}
export const isPending = id => store.outbox.has(id)
export function seenActivity() { if (store.unseen) { store.unseen = 0; emit() } }
