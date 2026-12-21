// The plan as a calendar file. The phone's own calendar can then ring before a
// departure or an all-aboard time even when this app is closed and there is no
// signal. Built on the phone; nothing is uploaded.
import { shoreInfo, boardInfo } from './engine.js'

const pad = n => String(n).padStart(2, '0')
const utc = ms => { const d = new Date(ms); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z` }
const esc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
// Lines are folded at 75 octets, as the format asks; counted in UTF-8 so å, ø and æ stay whole.
function fold(line) {
  const enc = new TextEncoder()
  if (enc.encode(line).length <= 75) return line
  const out = []; let cur = '', bytes = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0 }
    cur += ch; bytes += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

/** What would go into the calendar: booked journeys, all-aboard times, and visits with a clock time. */
export function calendarEvents(model, { visits = true } = {}) {
  const ev = []
  for (const j of model.journeys) {
    const b = boardInfo(model, j, null)
    const D = j.details || {}
    const lines = [j.line || j.vehicle || '', D.platform ? `Platform ${D.platform}` : '', D.seat ? `Seats ${D.seat}` : '', D.cabin ? `Cabin ${D.cabin}` : '', D.booking ? `Booking ${D.booking}` : '', b.text || ''].filter(Boolean)
    ev.push({ uid: `${j.id}@winter-route`, s: j.s, e: j.e, title: j.title || `${j.from?.name || ''} → ${j.to?.name || ''}`, where: b.place?.name || j.from?.name || '', notes: lines.join('\n'), alarms: [30, 10] })
    for (const st of j.stops.slice(1, -1)) {
      if (!st.shore) continue
      const sh = shoreInfo(model, j, st)
      ev.push({ uid: `${j.id}-${st.name.replace(/[^A-Za-z0-9]/g, '')}-aboard@winter-route`, s: sh.allAboardMs, e: st.depMs, title: `All aboard · ${st.name}`, where: `${st.name} quay`, notes: `${j.vehicle || j.title} sails at the end of this event. ${sh.confirmed ? 'Time given by the crew.' : 'Our own estimate until the crew announces it.'}`, alarms: [45, 20] })
    }
  }
  if (visits) for (const v of model.timed) {
    if (v.onboardOf && v.plan !== 'booked') continue
    ev.push({ uid: `${v.id}@winter-route`, s: v.s, e: v.e, title: v.title, where: [v.place?.name !== v.title ? v.place?.name : '', v.place?.address].filter(Boolean).join(', '), notes: [v.plan === 'booked' ? 'Booked' : '', v.details?.booking ? `Booking ${v.details.booking}` : '', v.notes || ''].filter(Boolean).join('\n'), alarms: v.plan === 'booked' ? [30] : [] })
  }
  return ev.sort((a, b) => a.s - b.s)
}

export function buildIcs(events, name = 'Trip') {
  const now = utc(Date.now())
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Winter Route//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`]
  for (const e of events) {
    out.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${now}`, `DTSTART:${utc(e.s)}`, `DTEND:${utc(Math.max(e.e, e.s + 60000))}`, `SUMMARY:${esc(e.title)}`)
    if (e.where) out.push(`LOCATION:${esc(e.where)}`)
    if (e.notes) out.push(`DESCRIPTION:${esc(e.notes)}`)
    for (const m of e.alarms || []) out.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, `TRIGGER:-PT${m}M`, 'END:VALARM')
    out.push('END:VEVENT')
  }
  out.push('END:VCALENDAR')
  return out.map(fold).join('\r\n') + '\r\n'
}

/** Hand a file to the phone: the share sheet where it exists, a download otherwise. */
export async function giveFile(name, type, text) {
  const file = new File([text], name, { type })
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return 'shared' }
  } catch (e) { if (e && e.name === 'AbortError') return 'cancelled' }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.rel = 'noopener'
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  return 'downloaded'
}
