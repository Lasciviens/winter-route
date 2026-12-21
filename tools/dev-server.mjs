// Local development server: serves docs/ and stands in for the Supabase Data
// API by running sql/schema.sql in an in-process Postgres (PGlite). Calls are
// made as the `anon` role, exactly like the browser does against Supabase.
//
//   node tools/dev-server.mjs [--port 8787] [--setup path/to/private-setup.sql]
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const arg = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback }
const port = Number(arg('--port', 8787))
const setupFiles = args.flatMap((a, i) => (a === '--setup' ? [args[i + 1]] : []))

export async function createDb(extraSql = []) {
  const db = new PGlite()
  await db.exec('create role anon nologin; create role authenticated nologin;')
  await db.exec(fs.readFileSync(path.join(root, 'sql/schema.sql'), 'utf8'))
  for (const sql of extraSql) await db.exec(sql)
  return db
}

const RPC = {
  temp_trip_pull: ['p_code', 'p_since'],
  temp_trip_push: ['p_code', 'p_changes'],
}

export async function callRpc(db, name, body) {
  const names = RPC[name]
  if (!names) return { status: 404, json: { message: 'function not found' } }
  const params = names.map(n => {
    const v = body?.[n]
    return n === 'p_changes' ? JSON.stringify(v ?? null) : (v ?? null)
  })
  const casts = { p_code: 'text', p_since: 'bigint', p_changes: 'jsonb' }
  const sql = `select public.${name}(${names.map((n, i) => `$${i + 1}::${casts[n]}`).join(', ')}) as r`
  let out
  await db.transaction(async tx => {
    await tx.exec('set local role anon')
    const r = await tx.query(sql, params)
    out = r.rows[0].r
  })
  return { status: 200, json: out }
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' }

export async function startServer({ port, db, siteDir = path.join(root, 'docs') }) {
  let failMode = 'off' // off | down (no answer) | error (HTTP 500)
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', '*')
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
    if (url.pathname === '/__dev/fail') { failMode = url.searchParams.get('mode') || 'off'; res.writeHead(200); return res.end(failMode) }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      if (failMode === 'down') return req.socket.destroy()
      if (failMode === 'error') { res.writeHead(500, { 'Content-Type': 'application/json' }); return res.end('{"message":"simulated failure"}') }
      let raw = ''
      for await (const chunk of req) raw += chunk
      try {
        const r = await callRpc(db, url.pathname.split('/').pop(), raw ? JSON.parse(raw) : {})
        res.writeHead(r.status, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify(r.json))
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ message: String(e.message || e) }))
      }
    }
    let rel = decodeURIComponent(url.pathname).replace(/^\/winter-route/, '') || '/'
    if (rel.endsWith('/')) rel += 'index.html'
    const file = path.join(siteDir, rel)
    if (!file.startsWith(siteDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found') }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
    fs.createReadStream(file).pipe(res)
  })
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve))
  return server
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const db = await createDb(setupFiles.map(f => fs.readFileSync(f, 'utf8')))
  await startServer({ port, db })
  console.log(`dev server ready on http://localhost:${port}/ (setup files: ${setupFiles.length})`)
}
