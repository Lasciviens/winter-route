// One simulated phone: the real docs/js/store.js running in its own thread
// with just enough of a browser around it (storage, events, fetch).
import { parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const mem = new Map()
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }
globalThis.location = { hostname: 'localhost', origin: workerData.origin, hash: '', pathname: '/', search: '' }
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
const noop = () => {}
globalThis.window = { addEventListener: noop, removeEventListener: noop }
globalThis.document = { addEventListener: noop, removeEventListener: noop, hidden: false }

// a tiny IndexedDB stand-in
const stores = new Map()
globalThis.indexedDB = {
  open() {
    const req = {}
    const db = {
      objectStoreNames: { contains: n => stores.has(n) },
      createObjectStore: n => stores.set(n, new Map()),
      transaction(name) {
        const tx = {}
        const s = stores.get(name)
        const wrap = fn => { const r = {}; try { r.result = fn() } catch (e) { r.error = e } return r }
        tx.objectStore = () => ({ put: (v, k) => wrap(() => { s.set(k, structuredClone(v)) }), delete: k => wrap(() => { s.delete(k) }), getAll: () => wrap(() => [...s.values()].map(v => structuredClone(v))), get: k => wrap(() => structuredClone(s.get(k))), clear: () => wrap(() => { s.clear() }) })
        setTimeout(() => tx.oncomplete && tx.oncomplete(), 0)
        return tx
      },
    }
    setTimeout(() => { req.result = db; if (!stores.size) req.onupgradeneeded && req.onupgradeneeded(); req.onsuccess && req.onsuccess() }, 0)
    return req
  },
}

// network conditions for this phone only
let net = 'on' // on | off | lose-answer
const realFetch = globalThis.fetch
globalThis.fetch = async (...a) => {
  if (net === 'off') throw new TypeError('offline')
  const res = await realFetch(...a)
  if (net === 'lose-answer') { await res.arrayBuffer(); net = 'on'; throw new TypeError('connection dropped after the request arrived') }
  return res
}

const S = await import(pathToFileURL(path.join(workerData.root, 'docs/js/store.js')).href)
const L = await import(pathToFileURL(path.join(workerData.root, 'docs/js/logic.js')).href)
await S.init()

const view = () => ({
  docs: Object.fromEntries([...S.store.docs.values()].filter(d => !d.deleted).map(d => [d.id, d.data])),
  deleted: [...S.store.docs.values()].filter(d => d.deleted).map(d => d.id),
  pending: S.store.outbox.size, conflicts: S.store.conflicts, status: S.saveStatus(), slot: S.store.slot, signedIn: S.store.signedIn, undo: S.store.undoStack.length,
})
const ops = {
  signIn: code => S.signIn(code),
  net: mode => { net = mode; navigator.onLine = mode !== 'off' },
  put: ([id, kind, data]) => S.put(id, kind, data),
  patch: ([id, fields]) => S.patch(id, fields),
  remove: id => S.remove(id),
  change: ([label, list]) => S.change(label, () => { for (const [op, ...args] of list) S[op](...args) }),
  undo: () => S.undo(),
  resolve: ([id, field, keepMine]) => { const c = S.store.conflicts.find(x => x.id === id && x.field === field); S.resolveConflict(c, keepMine) },
  sync: async () => { for (let i = 0; i < 6; i++) { await S.syncNow(); if (!S.store.outbox.size || S.store.sync.state !== 'idle') break } },
  copyBag: ([from, to, mode]) => {
    const all = S.all('bag'), target = all.filter(i => i.data.date === to)
    const plan = L.planBagCopy(all.filter(i => i.data.date === from), target, mode)
    S.change(`Copied the bag from ${from}`, () => {
      for (const id of plan.remove) S.remove(id)
      let sort = mode === 'replace' ? 0 : Math.max(0, ...target.map(i => i.data.sort ?? 0))
      for (const it of plan.add) S.put(S.newId('bag'), 'bag', { ...it, date: to, sort: (sort += 10) })
    })
    return { added: plan.add.length, skipped: plan.skip.length, removed: plan.remove.length }
  },
  view,
}
parentPort.on('message', async ({ id, op, arg }) => {
  try { const out = await ops[op](arg); parentPort.postMessage({ id, ok: true, out: op === 'view' ? out : (out === undefined ? null : out) }) }
  catch (e) { parentPort.postMessage({ id, ok: false, error: String(e && e.stack || e) }) }
})
parentPort.postMessage({ ready: true })
