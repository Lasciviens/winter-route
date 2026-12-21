// Outside data that is nice to have and never needed: forecasts, weather
// warnings, wave heights and the aurora index. Everything is cached on the
// phone, refreshed when online, and simply absent when it cannot be fetched.
const mem = new Map()
const pending = new Set()
const subs = new Set()
const INDEX = 'wr.x.index'
const now = () => Date.now()

export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn) }
const emit = () => { for (const fn of subs) fn() }

function load(key) {
  if (mem.has(key)) return mem.get(key)
  let v = null
  try { v = JSON.parse(localStorage.getItem('wr.x.' + key) || 'null') } catch {}
  mem.set(key, v)
  return v
}
function save(key, value) {
  mem.set(key, value)
  try {
    let idx = JSON.parse(localStorage.getItem(INDEX) || '[]').filter(k => k !== key)
    idx.push(key)
    while (idx.length > 60) localStorage.removeItem('wr.x.' + idx.shift())
    localStorage.setItem(INDEX, JSON.stringify(idx))
    localStorage.setItem('wr.x.' + key, JSON.stringify(value))
  } catch {}
}

/** Cached value for a key, fetched again in the background when older than ttlMin. */
function cached(key, url, ttlMin, map) {
  const hit = load(key)
  if ((!hit || now() - hit.fetched > ttlMin * 60000) && !pending.has(key) && navigator.onLine !== false) {
    const tried = mem.get('!' + key) || 0
    if (now() - tried > 5 * 60000) {
      mem.set('!' + key, now())
      pending.add(key)
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 12000)
      fetch(url, { signal: ctl.signal })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then(j => { save(key, { fetched: now(), data: map(j) }); emit() })
        .catch(() => {})
        .finally(() => { clearTimeout(timer); pending.delete(key) })
    }
  }
  return hit
}

const ok = (lat, lon) => typeof lat === 'number' && typeof lon === 'number' && isFinite(lat) && isFinite(lon)

/** Hour-by-hour forecast near a point: [{t, temp, wind, gust, sym, mm, cloud}] */
export function forecast(lat, lon) {
  if (!ok(lat, lon)) return null
  const la = lat.toFixed(1), lo = lon.toFixed(1)
  return cached(`fc.${la},${lo}`, `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${la}&lon=${lo}`, 60, j =>
    (j.properties?.timeseries || []).slice(0, 110).map(t => {
      const i = t.data?.instant?.details || {}, n = t.data?.next_1_hours || t.data?.next_6_hours
      return { t: Date.parse(t.time), temp: i.air_temperature, wind: i.wind_speed, cloud: i.cloud_area_fraction, sym: n?.summary?.symbol_code || '', mm: n?.details?.precipitation_amount ?? null, h: t.data?.next_1_hours ? 1 : 6 }
    }))
}
/** The forecast step closest to a moment, if it is close enough to mean anything. */
export function at(series, ms) {
  if (!series) return null
  let best = null
  for (const s of series) if (!best || Math.abs(s.t - ms) < Math.abs(best.t - ms)) best = s
  return best && Math.abs(best.t - ms) <= 3.5 * 3600000 && typeof best.temp === 'number' ? best : null
}

/** Official weather warnings that cover a point. */
export function alerts(lat, lon) {
  if (!ok(lat, lon)) return null
  const la = lat.toFixed(1), lo = lon.toFixed(1)
  return cached(`al.${la},${lo}`, `https://api.met.no/weatherapi/metalerts/2.0/current.json?lat=${la}&lon=${lo}&lang=en`, 45, j =>
    (j.features || []).slice(0, 6).map(f => {
      const p = f.properties || {}, w = f.when?.interval || []
      return { id: p.id, title: p.eventAwarenessName || p.event || 'Warning', area: p.area || '', color: (p.riskMatrixColor || '').toLowerCase(), text: p.description || '', advice: p.instruction || '', from: Date.parse(w[0]) || null, to: Date.parse(w[1] || p.eventEndingTime) || null, marine: p.geographicDomain === 'marine' }
    }))
}

/** Wave height at a point of open water: [{t, m}] */
export function waves(lat, lon) {
  if (!ok(lat, lon)) return null
  const la = lat.toFixed(1), lo = lon.toFixed(1)
  return cached(`sea.${la},${lo}`, `https://api.met.no/weatherapi/oceanforecast/2.0/complete?lat=${la}&lon=${lo}`, 120, j =>
    (j.properties?.timeseries || []).slice(0, 200).map(t => ({ t: Date.parse(t.time), m: t.data?.instant?.details?.sea_surface_wave_height })).filter(x => typeof x.m === 'number'))
}

/** Planetary K index, observed and forecast, in three-hour steps: [{t, kp}] */
export function kp() {
  return cached('kp', 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json', 90, j =>
    (Array.isArray(j) ? j : []).map(r => (Array.isArray(r) ? { t: Date.parse(r[0].replace(' ', 'T') + 'Z'), kp: +r[1] } : { t: Date.parse(r.time_tag + 'Z'), kp: +r.kp })).filter(x => isFinite(x.t) && isFinite(x.kp)))
}

/** What the air feels like in wind (the standard wind-chill formula). */
export function feels(temp, wind) {
  if (typeof temp !== 'number' || typeof wind !== 'number' || temp > 10 || wind < 1.4) return temp
  const v = Math.pow(wind * 3.6, 0.16)
  return 13.12 + 0.6215 * temp - 11.37 * v + 0.3965 * temp * v
}

const WORDS = { clearsky: 'Clear', fair: 'Fair', partlycloudy: 'Some cloud', cloudy: 'Cloudy', fog: 'Fog', lightrain: 'Light rain', rain: 'Rain', heavyrain: 'Heavy rain', lightsnow: 'Light snow', snow: 'Snow', heavysnow: 'Heavy snow', sleet: 'Sleet', lightsleet: 'Light sleet', heavysleet: 'Heavy sleet', rainshowers: 'Showers', lightrainshowers: 'Light showers', heavyrainshowers: 'Heavy showers', snowshowers: 'Snow showers', lightsnowshowers: 'Light snow showers', heavysnowshowers: 'Heavy snow showers', sleetshowers: 'Sleet showers', lightsleetshowers: 'Light sleet showers', heavysleetshowers: 'Heavy sleet showers' }
export const skyWord = sym => WORDS[(sym || '').split('_')[0].replace(/andthunder$/, '')] || ''
/** 'snow' | 'rain' | 'sleet' | 'fog' | 'cloud' | 'clear' — for a small picture. */
export function skyKind(sym) {
  const s = (sym || '').split('_')[0]
  if (/snow/.test(s)) return 'snow'
  if (/sleet/.test(s)) return 'sleet'
  if (/rain/.test(s)) return 'rain'
  if (s === 'fog') return 'fog'
  if (s === 'cloudy' || s === 'partlycloudy') return 'cloud'
  return s ? 'clear' : ''
}

/**
 * A rough reading of the northern lights for one night at a latitude.
 * The Kp needed is a rule of thumb for southern and central Norway, not a promise.
 */
export function auroraFor(series, lat, fromMs, toMsEnd) {
  if (!series || !series.length) return null
  const night = series.filter(x => x.t + 3 * 3600000 > fromMs && x.t < toMsEnd)
  if (!night.length) return null
  const peak = night.reduce((a, b) => (b.kp > a.kp ? b : a))
  const need = Math.max(2, Math.min(7, 3 + (63.4 - lat) * 0.67))
  const d = peak.kp - need
  const level = d >= 1 ? 'good' : d >= 0 ? 'possible' : d >= -1 ? 'slim' : 'unlikely'
  return { kp: peak.kp, at: peak.t, need: Math.round(need * 2) / 2, level }
}
