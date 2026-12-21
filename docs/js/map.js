// The map. Real geography from Kartverket (or OpenStreetMap) tiles, with the
// traced routes drawn on top. It never asks for, reads or shows a device
// location: the marker is the SCHEDULED position worked out from the timetable.
import { iconSvg, entryIcon } from './ui.js'

const BASES = {
  quiet: { tiles: ['https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png'], attribution: '© Kartverket', maxzoom: 18 },
  topo: { tiles: ['https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png'], attribution: '© Kartverket', maxzoom: 18 },
  streets: { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attribution: '© OpenStreetMap contributors', maxzoom: 19 },
}
export const BASE_OPTIONS = [{ id: 'quiet', label: 'Quiet' }, { id: 'topo', label: 'Terrain' }, { id: 'streets', label: 'Streets' }]
const C = { ink: '#16283a', signal: '#d8432b', fjord: '#1c6ea4', loop: '#5d7fa6', paper: '#fbfcfd' }
const fc = features => ({ type: 'FeatureCollection', features })
const line = (coords, props) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } })

function arrowImage() {
  const s = 44, c = document.createElement('canvas'); c.width = c.height = s
  const g = c.getContext('2d')
  g.translate(s / 2, s / 2)
  g.beginPath(); g.moveTo(-9, -11); g.lineTo(11, 0); g.lineTo(-9, 11); g.lineTo(-4, 0); g.closePath()
  g.fillStyle = '#ffffff'; g.strokeStyle = C.ink; g.lineWidth = 3; g.lineJoin = 'round'
  g.stroke(); g.fill()
  return g.getImageData(0, 0, s, s)
}

export class MapController {
  constructor(el, handlers = {}) {
    this.el = el; this.h = handlers
    this.ok = false; this.loaded = false
    this.labels = []; this.places = new Map()
    this.sig = {}; this.pending = null
    this.pad = { top: 70, bottom: 140, left: 30, right: 30 }
    this.userMoved = false; this.tileErrors = 0
    this.base = 'quiet'
  }

  init(base = 'quiet') {
    const gl = window.maplibregl
    if (!gl) { this.h.onStatus?.({ ok: false, reason: 'The map library could not be loaded. The plan below still works.' }); return false }
    this.base = BASES[base] ? base : 'quiet'
    try {
      this.map = new gl.Map({
        container: this.el,
        style: {
          version: 8,
          sources: { base: { type: 'raster', tileSize: 256, ...BASES[this.base] } },
          layers: [
            { id: 'bg', type: 'background', paint: { 'background-color': '#e6ecf0' } },
            { id: 'base', type: 'raster', source: 'base', paint: { 'raster-fade-duration': 120 } },
          ],
        },
        center: [8.2, 61.6], zoom: 4.6, minZoom: 3, maxZoom: 17.5,
        attributionControl: false, dragRotate: true, pitchWithRotate: false, touchPitch: false,
        fadeDuration: 0,
      })
    } catch (e) {
      this.h.onStatus?.({ ok: false, reason: 'This device could not start the map. The plan below still works.' })
      return false
    }
    const map = this.map
    this.ok = true
    map.addControl(new gl.AttributionControl({ compact: true }), 'top-left')
    map.touchZoomRotate.enableRotation()
    map.on('load', () => { this.loaded = true; this._layers(); if (this.pending) { const p = this.pending; this.pending = null; this.update(p) } this.h.onStatus?.({ ok: true }) })
    map.on('error', e => {
      if (e && e.sourceId === 'base') { this.tileErrors++; if (this.tileErrors === 3) this.h.onStatus?.({ ok: true, tiles: false }) }
    })
    map.on('data', e => { if (e.sourceId === 'base' && e.tile && this.tileErrors) { this.tileErrors = 0; this.h.onStatus?.({ ok: true, tiles: true }) } })
    const moved = e => { if (e.originalEvent) { this.userMoved = true; this.h.onUserMove?.() } }
    map.on('dragstart', moved); map.on('rotatestart', moved); map.on('zoomstart', moved)
    map.on('moveend', () => this._declutter())
    map.on('rotate', () => this.h.onBearing?.(map.getBearing()))
    map.on('click', e => {
      if (this.pickMode) return this.h.onPick?.({ lat: e.lngLat.lat, lon: e.lngLat.lng })
      const f = map.queryRenderedFeatures([[e.point.x - 9, e.point.y - 9], [e.point.x + 9, e.point.y + 9]], { layers: ['wr-stops', 'wr-day-current', 'wr-day-upcoming', 'wr-day-covered', 'wr-day-walk'] })[0]
      if (f && f.properties.entryId) this.h.onEntry?.(f.properties.entryId)
    })
    map.on('contextmenu', e => this.h.onPick?.({ lat: e.lngLat.lat, lon: e.lngLat.lng, longPress: true }))
    this._longPress()
    return true
  }

  // A long press on a touch screen offers "add a place here".
  _longPress() {
    const c = this.map.getCanvasContainer()
    let timer = null, start = null
    const cancel = () => { clearTimeout(timer); timer = null }
    c.addEventListener('touchstart', e => {
      cancel()
      if (e.touches.length !== 1) return
      const t = e.touches[0]; start = [t.clientX, t.clientY]
      timer = setTimeout(() => {
        const r = c.getBoundingClientRect()
        const ll = this.map.unproject([start[0] - r.left, start[1] - r.top])
        this.h.onPick?.({ lat: ll.lat, lon: ll.lng, longPress: true })
      }, 650)
    }, { passive: true })
    c.addEventListener('touchmove', e => { const t = e.touches[0]; if (start && Math.hypot(t.clientX - start[0], t.clientY - start[1]) > 10) cancel() }, { passive: true })
    c.addEventListener('touchend', cancel, { passive: true })
    c.addEventListener('touchcancel', cancel, { passive: true })
  }

  _layers() {
    const map = this.map
    map.addImage('wr-arrow', arrowImage(), { pixelRatio: 2 })
    for (const id of ['wr-all', 'wr-day', 'wr-stops']) map.addSource(id, { type: 'geojson', data: fc([]) })
    const round = { 'line-cap': 'round', 'line-join': 'round' }
    const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 4, a, 12, b]
    const off = ['interpolate', ['linear'], ['zoom'], 8, 0, 11, 2.5, 15, 4]
    map.addLayer({ id: 'wr-all-casing', type: 'line', source: 'wr-all', layout: round, paint: { 'line-color': C.paper, 'line-width': w(4.2, 6), 'line-opacity': ['case', ['get', 'today'], 0, 0.85] } })
    map.addLayer({ id: 'wr-all', type: 'line', source: 'wr-all', layout: round, paint: { 'line-color': C.loop, 'line-width': w(2, 3), 'line-opacity': ['case', ['get', 'today'], 0, 0.9] } })
    map.addLayer({ id: 'wr-day-casing', type: 'line', source: 'wr-day', layout: round, filter: ['!=', ['get', 'mode'], 'walk'], paint: { 'line-color': C.paper, 'line-width': w(5.5, 9), 'line-opacity': 0.9, 'line-offset': off } })
    map.addLayer({ id: 'wr-day-covered', type: 'line', source: 'wr-day', layout: round, filter: ['all', ['==', ['get', 'state'], 'covered'], ['!=', ['get', 'mode'], 'walk']], paint: { 'line-color': C.ink, 'line-width': w(2.6, 4.2), 'line-opacity': 0.82, 'line-offset': off } })
    map.addLayer({ id: 'wr-day-upcoming', type: 'line', source: 'wr-day', layout: { 'line-cap': 'butt', 'line-join': 'round' }, filter: ['all', ['==', ['get', 'state'], 'upcoming'], ['!=', ['get', 'mode'], 'walk']], paint: { 'line-color': C.fjord, 'line-width': w(3, 4.6), 'line-dasharray': [2.2, 1.3], 'line-offset': off } })
    map.addLayer({ id: 'wr-day-current', type: 'line', source: 'wr-day', layout: round, filter: ['all', ['==', ['get', 'state'], 'current'], ['!=', ['get', 'mode'], 'walk']], paint: { 'line-color': C.signal, 'line-width': w(3.6, 5.6), 'line-offset': off } })
    map.addLayer({ id: 'wr-day-walk', type: 'line', source: 'wr-day', layout: round, filter: ['==', ['get', 'mode'], 'walk'], paint: { 'line-color': ['match', ['get', 'state'], 'current', C.signal, 'covered', C.ink, C.fjord], 'line-width': w(2, 4), 'line-dasharray': [0.2, 1.8] } })
    map.addLayer({ id: 'wr-arrows', type: 'symbol', source: 'wr-day', filter: ['!=', ['get', 'mode'], 'walk'], layout: { 'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 5, 70, 12, 130], 'icon-image': 'wr-arrow', 'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 12, 0.72], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-offset': [0, 0] }, paint: { 'icon-opacity': ['match', ['get', 'state'], 'covered', 0.55, 1] } })
    map.addLayer({ id: 'wr-stops', type: 'circle', source: 'wr-stops', paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['match', ['get', 'role'], 'end', 3.6, 'port', 3.2, 1.6], 11, ['match', ['get', 'role'], 'end', 6, 'port', 5.5, 'timing', 4, 4.2]],
      'circle-color': ['case', ['==', ['get', 'role'], 'timing'], C.paper, ['get', 'passed'], C.ink, C.paper],
      'circle-stroke-color': ['case', ['get', 'passed'], C.ink, C.fjord], 'circle-stroke-width': ['match', ['get', 'role'], 'timing', 1.4, 2],
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 6.5, ['match', ['get', 'role'], 'stop', 0, 1], 8, 1],
      'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 6.5, ['match', ['get', 'role'], 'stop', 0, 1], 8, 1],
    } })
  }

  setBase(name) {
    if (!this.ok || !BASES[name] || name === this.base) return
    this.base = name
    const apply = () => { const s = this.map.getSource('base'); if (s && s.setTiles) { s.maxzoom = BASES[name].maxzoom; s.setTiles(BASES[name].tiles) } }
    if (this.loaded) apply(); else this.map.once('load', apply)
  }
  setPadding(pad) { this.pad = { ...this.pad, ...pad } }
  setPickMode(on) { this.pickMode = !!on; if (this.ok) this.map.getCanvas().style.cursor = on ? 'crosshair' : '' }
  resize() { if (this.ok) this.map.resize() }
  resetNorth() { if (this.ok) this.map.easeTo({ bearing: 0, duration: 300 }) }

  /** Draw the current data. `d` = { md, st, selectedId }. */
  update(d) {
    if (!this.ok) return
    if (!this.loaded) { this.pending = d; return }
    const { md, st } = d
    const map = this.map
    const allSig = md.all.map(a => a.entryId + (a.today ? 't' : 'n') + a.coords.length).join('|')
    if (allSig !== this.sig.all) { this.sig.all = allSig; map.getSource('wr-all').setData(fc(md.all.map(a => line(a.coords, { entryId: a.entryId, mode: a.mode, today: a.today })))) }
    map.getSource('wr-day').setData(fc(md.day.filter(s => s.coords.length > 1).map(s => line(s.coords, { entryId: s.entryId, mode: s.mode, state: s.state }))))
    const stopSig = md.stops.map(s => s.entryId + s.name + (s.passed ? 1 : 0)).join('|')
    if (stopSig !== this.sig.stops) {
      this.sig.stops = stopSig
      map.getSource('wr-stops').setData(fc(md.stops.map(s => ({ type: 'Feature', properties: { entryId: s.entryId, role: s.role, passed: s.passed, name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } }))))
      this._labels(md, st)
    }
    this._places(md, d.selectedId)
    this._traveller(st)
    this._declutter()
  }

  _marker(html, cls, anchor = 'center', onClick) {
    const el = document.createElement('div'); el.className = cls; el.innerHTML = html
    if (onClick) el.addEventListener('click', e => { e.stopPropagation(); onClick() })
    return new window.maplibregl.Marker({ element: el, anchor })
  }
  _labels(md, st) {
    for (const l of this.labels) l.marker.remove()
    this.labels = []
    const seen = new Set()
    const next = st?.now?.nextStop?.name
    for (const s of md.stops) {
      const key = s.name + '@' + s.lon.toFixed(3) + ',' + s.lat.toFixed(3)
      const major = s.role !== 'stop'
      if (seen.has(key)) { if (!major) continue } else seen.add(key)
      const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
      const m = this._marker(`<b>${esc(s.name)}</b><i>${esc(s.time)}${s.role === 'timing' ? ' · passing' : ''}</i>`, `wr-label ${s.role} ${s.passed ? 'passed' : ''}`, 'left', () => this.h.onEntry?.(s.entryId))
      m.setLngLat([s.lon, s.lat]).setOffset([9, 0]).addTo(this.map)
      this.labels.push({ marker: m, el: m.getElement(), lon: s.lon, lat: s.lat, prio: (s.name === next ? 0 : s.role === 'end' ? 1 : s.role === 'port' ? 2 : s.role === 'timing' ? 3 : 5), w: Math.max(s.name.length, 6) * 6.6 + 14, minZoom: s.role === 'stop' ? 9.2 : 0 })
    }
  }
  _places(md, selectedId) {
    const keep = new Set()
    for (const p of md.places) {
      keep.add(p.entryId)
      const sig = `${p.lon},${p.lat},${p.cat},${p.status},${p.idea},${p.time},${p.name},${selectedId === p.entryId}`
      const cur = this.places.get(p.entryId)
      if (cur && cur.sig === sig) continue
      if (cur) cur.marker.remove()
      const icon = p.cat === 'stay' ? 'stay' : entryIcon({ type: 'visit', cat: p.cat })
      const m = this._marker(`${iconSvg(icon, 15)}`, `wr-place cat-${p.cat} ${p.idea ? 'idea' : ''} ${p.status === 'done' ? 'done' : ''} ${p.timed ? 'timed' : ''} ${selectedId === p.entryId ? 'sel' : ''}`, 'center', () => this.h.onEntry?.(p.entryId))
      m.getElement().title = p.title
      m.getElement().setAttribute('aria-label', p.title)
      m.setLngLat([p.lon, p.lat]).addTo(this.map)
      this.places.set(p.entryId, { marker: m, sig })
    }
    for (const [id, v] of this.places) if (!keep.has(id)) { v.marker.remove(); this.places.delete(id) }
  }
  _traveller(st) {
    const p = st?.position
    if (!p || !isFinite(p.lat)) { this.me?.remove(); this.me = null } else {
      const icon = p.mode === 'pin' ? 'pin' : p.mode
      const cls = `wr-me ${p.certain ? 'certain' : 'uncertain'} mode-${p.mode}`
      if (!this.me) { this.me = this._marker('', cls, 'center', () => this.h.onMe?.()); this.me.setLngLat([p.lon, p.lat]).addTo(this.map) }
      const el = this.me.getElement()
      if (el.dataset.k !== cls + icon) { el.className = `maplibregl-marker maplibregl-marker-anchor-center ${cls}`; el.innerHTML = `<span class="ring"></span><span class="dot">${iconSvg(icon, 17)}</span>`; el.dataset.k = cls + icon }
      el.title = `Scheduled position: ${p.label || ''}`
      this.me.setLngLat([p.lon, p.lat])
    }
    const s = st?.ship
    if (!s) { this.ship?.remove(); this.ship = null } else {
      if (!this.ship) { this.ship = this._marker(`<span class="dot">${iconSvg('ship', 16)}</span><b></b>`, 'wr-ship', 'center', () => this.h.onEntry?.(s.entry.id)); this.ship.setLngLat([s.lon, s.lat]).addTo(this.map) }
      this.ship.getElement().querySelector('b').textContent = s.name
      this.ship.setLngLat([s.lon, s.lat])
    }
  }
  /** Hide labels that would collide; the most important ones win. */
  _declutter() {
    if (!this.ok || !this.labels.length) return
    const z = this.map.getZoom(), placed = []
    const me = this.me ? this.map.project(this.me.getLngLat()) : null
    for (const l of [...this.labels].sort((a, b) => a.prio - b.prio)) {
      const p = this.map.project([l.lon, l.lat])
      const box = [p.x + 4, p.y - 15, p.x + 12 + l.w, p.y + 15]
      let hide = z < l.minZoom
      if (!hide && me && me.x > box[0] - 16 && me.x < box[2] && Math.abs(me.y - p.y) < 20 && l.prio > 0) hide = true
      if (!hide) for (const b of placed) if (box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3]) { hide = true; break }
      l.el.classList.toggle('hid', hide)
      if (!hide) placed.push(box)
    }
  }

  _fit(bounds, maxZoom, animate = true) {
    if (!this.ok || !bounds) return
    const [[w, s], [e, n]] = bounds
    const opts = { padding: this.pad, maxZoom, duration: animate ? 650 : 0, essential: true }
    if (Math.abs(e - w) < 1e-5 && Math.abs(n - s) < 1e-5) this.map.easeTo({ center: [w, s], zoom: Math.min(maxZoom, 15.5), padding: this.pad, duration: opts.duration, essential: true })
    else this.map.fitBounds([[w, s], [e, n]], opts)
  }
  /** Frame something. `key` identifies the subject so the camera only moves when the subject changes. */
  frame(bounds, maxZoom, key, force = false) {
    if (!this.ok || !this.loaded || !bounds) return
    if (!force && key === this.sig.frame) return this.keepVisible()
    this.sig.frame = key
    this.userMoved = false
    this._fit(bounds, maxZoom, this.sig.framed === true)
    this.sig.framed = true
  }
  /** While following: nudge the camera if the marker drifts out of the clear area. */
  keepVisible() {
    if (!this.ok || !this.me) return
    const p = this.map.project(this.me.getLngLat()), c = this.map.getContainer()
    const m = 46
    if (p.x < this.pad.left + m || p.x > c.clientWidth - this.pad.right - m || p.y < this.pad.top + m || p.y > c.clientHeight - this.pad.bottom - m) {
      this.map.easeTo({ center: this.me.getLngLat(), padding: this.pad, duration: 400, essential: true })
    }
  }
  flyTo(lon, lat, zoom = 14.5) {
    if (!this.ok) return
    this.sig.frame = `point:${lon},${lat}`
    this.map.easeTo({ center: [lon, lat], zoom: Math.max(this.map.getZoom(), zoom), padding: this.pad, duration: 600, essential: true })
  }
  destroy() { if (this.ok) this.map.remove() }
}
