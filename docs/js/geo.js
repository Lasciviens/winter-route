// Geometry helpers: encoded polylines, distance along a traced route, and the
// point a given fraction of the way along it. Coordinates are [lon, lat].
const R = 6371008.8
const rad = d => d * Math.PI / 180

export function haversine(a, b) {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
export function bearing(a, b) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]))
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]))
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
}
/** Google encoded polyline → [[lon, lat], …] */
export function decode(str, precision = 5) {
  const f = 10 ** precision, out = []
  let i = 0, lat = 0, lon = 0
  while (i < str.length) {
    for (let k = 0; k < 2; k++) {
      let shift = 0, res = 0, b
      do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20)
      const d = res & 1 ? ~(res >> 1) : res >> 1
      if (k === 0) lat += d; else lon += d
    }
    out.push([lon / f, lat / f])
  }
  return out
}
/** Straight-line walking estimate: 30 % detour factor at 4.5 km/h, at least 1 minute. */
export function walkMinutes(a, b) {
  if (!a || !b) return null
  return Math.max(1, Math.ceil(haversine(a, b) * 1.3 / 75))
}
export const lonLat = p => (p && isFinite(p.lat) && isFinite(p.lon) && p.lat !== null && p.lon !== null ? [p.lon, p.lat] : null)

export class Line {
  constructor(coords) {
    this.c = coords
    this.d = new Float64Array(coords.length)
    for (let i = 1; i < coords.length; i++) this.d[i] = this.d[i - 1] + haversine(coords[i - 1], coords[i])
    this.len = coords.length ? this.d[coords.length - 1] : 0
  }
  _index(m) {
    let lo = 0, hi = this.c.length - 1
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.d[mid] <= m) lo = mid; else hi = mid }
    return lo
  }
  /** Point a fraction f (0–1) of the travelled distance along the line. */
  pointAt(f) {
    const n = this.c.length
    if (!n) return null
    if (n === 1 || this.len === 0) return { lon: this.c[0][0], lat: this.c[0][1], bearing: 0 }
    const m = Math.min(1, Math.max(0, f)) * this.len
    const i = Math.min(this._index(m), n - 2)
    const seg = this.d[i + 1] - this.d[i]
    const t = seg > 0 ? (m - this.d[i]) / seg : 0
    const a = this.c[i], b = this.c[i + 1]
    return { lon: a[0] + t * (b[0] - a[0]), lat: a[1] + t * (b[1] - a[1]), bearing: bearing(a, b) }
  }
  /** Coordinates of the part of the line between two fractions. */
  slice(f0, f1) {
    if (!this.c.length) return []
    const a = Math.min(1, Math.max(0, Math.min(f0, f1))), b = Math.min(1, Math.max(0, Math.max(f0, f1)))
    if (b - a <= 0) { const p = this.pointAt(a); return [[p.lon, p.lat]] }
    const p0 = this.pointAt(a), p1 = this.pointAt(b)
    const i0 = this._index(a * this.len), i1 = this._index(b * this.len)
    const out = [[p0.lon, p0.lat]]
    for (let i = i0 + 1; i <= i1; i++) out.push(this.c[i])
    out.push([p1.lon, p1.lat])
    return out
  }
  /** Fraction of the nearest point on the line (a flat-earth projection is fine at this scale). */
  project(lon, lat) {
    let best = Infinity, bestM = 0
    const k = Math.cos(rad(lat))
    for (let i = 1; i < this.c.length; i++) {
      const ax = (this.c[i - 1][0] - lon) * k, ay = this.c[i - 1][1] - lat
      const bx = (this.c[i][0] - lon) * k, by = this.c[i][1] - lat
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy
      const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0
      const cx = ax + t * dx, cy = ay + t * dy, dist = cx * cx + cy * cy
      if (dist < best) { best = dist; bestM = this.d[i - 1] + t * (this.d[i] - this.d[i - 1]) }
    }
    return this.len ? bestM / this.len : 0
  }
  bounds(f0 = 0, f1 = 1) {
    let w = 180, s = 90, e = -180, n = -90
    for (const [x, y] of (f0 === 0 && f1 === 1 ? this.c : this.slice(f0, f1))) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y }
    return [[w, s], [e, n]]
  }
}
