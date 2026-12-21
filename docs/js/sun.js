// Daylight for a place and a date, worked out on the phone (no network).
// Standard NOAA solar equations; good to about a minute at these latitudes,
// before mountains and fjord walls take their share.
import { toMs, dateOf } from './time.js'

const rad = Math.PI / 180
function solar(ms) {
  const jc = (ms / 86400000 + 2440587.5 - 2451545) / 36525
  const L0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360
  const M = 357.52911 + jc * (35999.05029 - 0.0001537 * jc)
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)
  const C = Math.sin(M * rad) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * jc) + Math.sin(3 * M * rad) * 0.000289
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * jc) * rad)
  const eps0 = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60
  const eps = eps0 + 0.00256 * Math.cos((125.04 - 1934.136 * jc) * rad)
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad)) / rad
  const y = Math.tan(eps * rad / 2) ** 2
  const eqt = 4 * (y * Math.sin(2 * L0 * rad) - 2 * e * Math.sin(M * rad) + 4 * e * y * Math.sin(M * rad) * Math.cos(2 * L0 * rad) - 0.5 * y * y * Math.sin(4 * L0 * rad) - 1.25 * e * e * Math.sin(2 * M * rad)) / rad
  return { decl, eqt }
}

/**
 * Sun times for an Oslo calendar date at a place.
 * → { rise, set, dawn, dusk, noon } in epoch ms (null where the sun does not
 * cross that line that day), plus dayMin (minutes of sun above the horizon).
 * dawn/dusk are civil twilight (sun 6° below): still light enough to see by.
 */
export function sunTimes(date, lat, lon) {
  const midday = toMs(`${date}T12:00`)
  if (!isFinite(midday) || !isFinite(lat) || !isFinite(lon)) return null
  const utc0 = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10))
  const { decl, eqt } = solar(midday)
  const noon = utc0 + (720 - 4 * lon - eqt) * 60000
  const ha = alt => {
    const c = (Math.sin(alt * rad) - Math.sin(lat * rad) * Math.sin(decl * rad)) / (Math.cos(lat * rad) * Math.cos(decl * rad))
    return c > 1 ? null : c < -1 ? 180 : Math.acos(c) / rad
  }
  const h0 = ha(-0.833), h6 = ha(-6)
  const at = (h, sign) => (h === null || h === 180 ? null : noon + sign * h * 4 * 60000)
  return { noon, rise: at(h0, -1), set: at(h0, 1), dawn: at(h6, -1), dusk: at(h6, 1), dayMin: h0 === null ? 0 : h0 === 180 ? 1440 : Math.round(h0 * 8), polarNight: h0 === null, date }
}

/** Where a moment falls in its day: 'night' | 'dawn' | 'day' | 'dusk' ('twilight' where the sun never rises). */
export function lightAt(ms, lat, lon) {
  const s = sunTimes(dateOf(ms), lat, lon)
  if (!s) return null
  let phase = 'night'
  if (s.rise === null) return { ...s, phase: s.dawn !== null && ms >= s.dawn && ms < s.dusk ? 'twilight' : 'night' }
  if (ms >= s.rise && ms < s.set) phase = 'day'
  else if (s.dawn !== null && ms >= s.dawn && ms < (s.rise ?? s.noon)) phase = 'dawn'
  else if (s.dusk !== null && ms >= (s.set ?? s.noon) && ms < s.dusk) phase = 'dusk'
  return { ...s, phase }
}
