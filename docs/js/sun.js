// Where the sun is. Pure arithmetic (NOAA's solar position formulas), so
// daylight works without a signal. Times are astronomical: a mountain wall or
// a fjord side can hide the sun long before it "sets".
import { toMs, addDays } from './time.js'

const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI
export const RISE = -0.833   // upper edge of the sun on the horizon, with refraction
export const CIVIL = -6      // end of usable twilight

/** Altitude of the sun in degrees above the horizon. */
export function sunAlt(ms, lat, lon) {
  const jc = (ms / 86400000 + 2440587.5 - 2451545) / 36525
  const L0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360
  const M = 357.52911 + jc * (35999.05029 - 0.0001537 * jc)
  const C = Math.sin(rad(M)) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) + Math.sin(rad(2 * M)) * (0.019993 - 0.000101 * jc) + Math.sin(rad(3 * M)) * 0.000289
  const omega = 125.04 - 1934.136 * jc
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(rad(omega))
  const eps = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(rad(omega))
  const decl = Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lambda)))
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)
  const y = Math.tan(rad(eps / 2)) ** 2
  const eqT = 4 * deg(y * Math.sin(2 * rad(L0)) - 2 * e * Math.sin(rad(M)) + 4 * e * y * Math.sin(rad(M)) * Math.cos(2 * rad(L0)) - 0.5 * y * y * Math.sin(4 * rad(L0)) - 1.25 * e * e * Math.sin(2 * rad(M)))
  const utcMin = ((ms % 86400000) + 86400000) % 86400000 / 60000
  const ha = rad((utcMin + eqT + 4 * lon) / 4 - 180)
  return deg(Math.asin(Math.sin(rad(lat)) * Math.sin(decl) + Math.cos(rad(lat)) * Math.cos(decl) * Math.cos(ha)))
}

/** 'day' | 'twilight' | 'dark' */
export const lightOf = alt => (alt > RISE ? 'day' : alt > CIVIL ? 'twilight' : 'dark')
export const lightAt = (ms, lat, lon) => lightOf(sunAlt(ms, lat, lon))

const cache = new Map()
/** Sunrise, sunset and civil twilight for an Oslo-time date at a place (epoch ms, or null). */
export function sunTimes(date, lat, lon) {
  const key = `${date}|${lat.toFixed(2)}|${lon.toFixed(2)}`
  const hit = cache.get(key)
  if (hit) return hit
  const d0 = toMs(date), d1 = toMs(addDays(date, 1))
  const out = { dawn: null, rise: null, set: null, dusk: null, noonAlt: -90, d0, d1 }
  let prev = sunAlt(d0, lat, lon)
  const cross = (a, b, t, level) => t - 60000 + 60000 * (level - a) / (b - a)
  for (let t = d0 + 60000; t <= d1; t += 60000) {
    const a = sunAlt(t, lat, lon)
    if (a > out.noonAlt) out.noonAlt = a
    if (prev <= CIVIL && a > CIVIL && out.dawn === null) out.dawn = cross(prev, a, t, CIVIL)
    if (prev <= RISE && a > RISE && out.rise === null) out.rise = cross(prev, a, t, RISE)
    if (prev > RISE && a <= RISE) out.set = cross(prev, a, t, RISE)
    if (prev > CIVIL && a <= CIVIL) out.dusk = cross(prev, a, t, CIVIL)
    prev = a
  }
  out.dayMin = out.rise !== null && out.set !== null ? Math.round((out.set - out.rise) / 60000) : 0
  if (cache.size > 400) cache.clear()
  cache.set(key, out)
  return out
}
