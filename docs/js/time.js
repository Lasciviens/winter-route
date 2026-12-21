// All clock handling. Every day, departure and countdown follows Europe/Oslo,
// whatever time zone the device is set to. Wall-clock values are stored as
// 'YYYY-MM-DD' and 'YYYY-MM-DDTHH:MM' strings without an offset.
export const TZ = 'Europe/Oslo'

const dtf = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const pad = n => String(n).padStart(2, '0')

export function parts(ms) {
  const o = {}
  for (const p of dtf.formatToParts(new Date(ms))) o[p.type] = p.value
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second }
}
function offsetMs(ms) {
  const p = parts(ms)
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000
}
/** Oslo wall time ('YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM') → epoch milliseconds. */
export function toMs(local) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(local || '')
  if (!m) return NaN
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))
  const first = guess - offsetMs(guess)
  return guess - offsetMs(first)
}
export const dateOf = ms => { const p = parts(ms); return `${p.y}-${pad(p.mo)}-${pad(p.d)}` }
export const timeOf = ms => { const p = parts(ms); return `${pad(p.h)}:${pad(p.mi)}` }
export const localOf = ms => `${dateOf(ms)}T${timeOf(ms)}`

/** 'YYYY-MM-DD' → 'DD.MM.YYYY' */
export function fmtDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '')
  return m ? `${m[3]}.${m[2]}.${m[1]}` : ''
}
/** 'YYYY-MM-DD' → 'DD.MM' */
export const fmtDayMonth = d => fmtDate(d).slice(0, 5)
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export function weekday(d, short = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '')
  if (!m) return ''
  const name = DAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()]
  return short ? name.slice(0, 3) : name
}
export function addDays(d, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d)
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}
export function daysBetween(a, b) {
  const f = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d); return Date.UTC(+m[1], +m[2] - 1, +m[3]) }
  return Math.round((f(b) - f(a)) / 86400000)
}
export const minOfDay = hm => { const m = /^(\d{1,2}):(\d{2})/.exec(hm || ''); return m ? +m[1] * 60 + +m[2] : NaN }
export const hm = min => { const v = ((Math.round(min) % 1440) + 1440) % 1440; return `${pad(Math.floor(v / 60))}:${pad(v % 60)}` }
/** Minutes → '6 h 47 min', '43 min', '2 h'. */
export function fmtDur(min) {
  if (!isFinite(min)) return ''
  const v = Math.max(0, Math.round(min))
  const d = Math.floor(v / 1440), h = Math.floor((v % 1440) / 60), m = v % 60
  const out = []
  if (d) out.push(`${d} d`)
  if (h) out.push(`${h} h`)
  if (m || !out.length) out.push(`${m} min`)
  return out.join(' ')
}
/** A countdown that stays honest near zero: 'now', '8 min', '1 h 5 min', '2 d 3 h'. */
export function fmtCountdown(ms) {
  const min = Math.ceil(ms / 60000 - 1e-9)
  if (min <= 0) return 'now'
  if (min >= 2880) { const d = Math.floor(min / 1440); const h = Math.round((min % 1440) / 60); return h ? `${d} d ${h} h` : `${d} d` }
  return fmtDur(min)
}
/** 'YYYY-MM-DDTHH:MM' → 'HH:MM' */
export const clock = local => (local || '').slice(11, 16)
export const dayPart = local => (local || '').slice(0, 10)
export const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '')
export const isTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '')
