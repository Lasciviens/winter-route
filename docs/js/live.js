// Live running information for a booked train or bus, from Entur (the national
// journey planner). Read-only and optional: it finds the departure that
// matches our timetable and reports how late it is. Nothing here changes the
// plan; applying a delay is a separate tap.
const URL_ = 'https://api.entur.io/journey-planner/v3/graphql'
const HEAD = { 'Content-Type': 'application/json', 'ET-Client-Name': 'private-winterroute' }
const MODES = { train: ['rail'], bus: ['bus', 'coach'], boat: ['water'], ship: ['water'] }
const cache = new Map()

async function gql(query, variables) {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(URL_, { method: 'POST', headers: HEAD, body: JSON.stringify({ query, variables }), signal: ctl.signal })
    if (!r.ok) throw new Error(String(r.status))
    const j = await r.json()
    if (j.errors && !j.data) throw new Error('query')
    return j.data
  } finally { clearTimeout(timer) }
}

const NEAR = `query($lat:Float!,$lon:Float!){ nearest(latitude:$lat, longitude:$lon, maximumDistance:700, maximumResults:6, filterByPlaceTypes:[stopPlace]){ edges{ node{ distance place{ ... on StopPlace { id name transportMode } } } } } }`
const BOARD = `query($id:String!,$start:DateTime!){ stopPlace(id:$id){ id name estimatedCalls(startTime:$start, timeRange:9000, numberOfDepartures:160, includeCancelledTrips:true){ aimedDepartureTime expectedDepartureTime realtime cancellation quay{ publicCode } destinationDisplay{ frontText } serviceJourney{ id line{ publicCode transportMode } } situations{ summary{ value language } } } } }`
const CALLS = `query($id:String!,$date:Date!){ serviceJourney(id:$id){ estimatedCalls(date:$date){ quay{ name publicCode stopPlace{ name } } aimedArrivalTime expectedArrivalTime aimedDepartureTime expectedDepartureTime realtime cancellation } } }`

const ms = s => Date.parse(s)
const mins = d => Math.round(d / 60000)

/**
 * Look a journey up. `e` needs: mode, line, s (departure, epoch ms), date
 * ('YYYY-MM-DD'), and a first stop with lat/lon.
 * Resolves to null when Entur has no matching departure.
 */
export async function lookup(e, nowMs = Date.now()) {
  const first = e.stops?.[0] || e.from
  if (!first || !isFinite(first.lat) || !isFinite(first.lon) || first.lat === null) return null
  const hit = cache.get(e.id)
  if (hit && nowMs - hit.at < 60000) return hit.value
  let value = null
  let sj = hit?.sj || null, quay = hit?.value?.platform || ''
  let depCall = null
  if (!sj || nowMs < e.s + 120000) {
    const near = await gql(NEAR, { lat: first.lat, lon: first.lon })
    const want = MODES[e.mode] || []
    const places = (near?.nearest?.edges || []).map(x => x.node).filter(n => n.place?.id)
      .sort((a, b) => (want.includes(b.place.transportMode?.[0] || b.place.transportMode) - want.includes(a.place.transportMode?.[0] || a.place.transportMode)) || a.distance - b.distance).slice(0, 3)
    for (const p of places) {
      const b = await gql(BOARD, { id: p.place.id, start: new Date(e.s - 180000).toISOString() })
      const same = (b?.stopPlace?.estimatedCalls || []).filter(c => Math.abs(ms(c.aimedDepartureTime) - e.s) < 60000 && want.includes(c.serviceJourney?.line?.transportMode))
      const code = String(e.code || e.line || '').trim().toLowerCase()
      const dest = String(e.headsign || e.to?.name || '').trim().toLowerCase().split(/\s+/)[0]
      depCall = same.find(c => (c.serviceJourney?.line?.publicCode || '').toLowerCase() === code)
        || (same.length === 1 && dest && (same[0].destinationDisplay?.frontText || '').toLowerCase().includes(dest) ? same[0] : null)
      if (depCall) break
    }
    if (depCall) { sj = depCall.serviceJourney.id; quay = depCall.quay?.publicCode || '' }
  }
  if (sj) {
    let calls = (await gql(CALLS, { id: sj, date: e.date }))?.serviceJourney?.estimatedCalls || []
    if (!calls.some(c => Math.abs(ms(c.aimedDepartureTime) - e.s) <= 60000)) {
      // a departure just after midnight can belong to the previous service day
      const prev = new Date(Date.parse(e.date + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10)
      const alt = (await gql(CALLS, { id: sj, date: prev }))?.serviceJourney?.estimatedCalls || []
      if (alt.some(c => Math.abs(ms(c.aimedDepartureTime) - e.s) <= 60000)) calls = alt
      else calls = []
    }
    if (calls.length) {
      const a = calls.findIndex(c => Math.abs(ms(c.aimedDepartureTime) - e.s) <= 60000)
      const part = a >= 0 ? calls.slice(a) : calls
      let b = part.length - 1
      if (e.e) { const k = part.findIndex(c => Math.abs(ms(c.aimedArrivalTime) - e.e) <= 60000); if (k > 0) b = k }
      const ours = part.slice(0, b + 1)
      const dep = ours[0], arr = ours[ours.length - 1]
      const nextIdx = ours.findIndex((c, i) => i > 0 && ms(c.expectedArrivalTime) > nowMs)
      const next = nextIdx > 0 ? ours[nextIdx] : null
      value = {
        realtime: ours.some(c => c.realtime),
        cancelled: !!(depCall?.cancellation || dep.cancellation),
        platform: quay || dep.quay?.publicCode || '',
        depAimed: ms(dep.aimedDepartureTime), depExpected: ms(dep.expectedDepartureTime),
        arrAimed: ms(arr.aimedArrivalTime), arrExpected: ms(arr.expectedArrivalTime),
        depDelay: mins(ms(dep.expectedDepartureTime) - ms(dep.aimedDepartureTime)),
        arrDelay: mins(ms(arr.expectedArrivalTime) - ms(arr.aimedArrivalTime)),
        next: next ? { name: next.quay?.stopPlace?.name || next.quay?.name || '', expected: ms(next.expectedArrivalTime), delay: mins(ms(next.expectedArrivalTime) - ms(next.aimedArrivalTime)) } : null,
        notes: [...new Set((depCall?.situations || []).map(s => (s.summary.find(x => x.language === 'en') || s.summary[0])?.value).filter(Boolean))].slice(0, 2),
        checked: nowMs,
      }
    }
  }
  cache.set(e.id, { at: nowMs, value, sj })
  return value
}
