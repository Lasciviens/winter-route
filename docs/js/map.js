// The map. A real, colourful basemap with the traced routes drawn boldly on
// top, coloured by transport. It never asks for, reads or shows a device
// location: the marker is the SCHEDULED position worked out from the timetable.
import { iconSvg, entryIcon } from './ui.js'

const VECTOR = 'https://tiles.openfreemap.org/styles/liberty'
const RASTER = {
  terrain: { tiles: ['https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png'], attribution: '© Kartverket', maxzoom: 18 },
  quiet: { tiles: ['https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png'], attribution: '© Kartverket', maxzoom: 18 },
}
export const BASE_OPTIONS = [{ id: 'map', label: 'Map' }, { id: 'terrain', label: 'Terrain' }, { id: 'quiet', label: 'Quiet' }]
/** One colour per kind of transport, used on the map and in the lists. */
export const MODE_COLORS = { train: '#e03131', bus: '#8f3fd1', boat: '#0c8599', ship: '#1f4fd6', walk: '#2f9e44' }
const M = MODE_COLORS
const modeColor = ['match', ['get', 'mode'], 'train', M.train, 'bus', M.bus, 'boat', M.boat, 'ship', M.ship, 'walk', M.walk, M.train]
const C = { ink: '#16283a', now: '#ffd43b', paper: '#ffffff' }
/** Place pins appear from this zoom; further out a town is one marker that says we were there. */
const PIN_ZOOM = 9.2, OPEN_ZOOM = 11.4
const fc = features => ({ type: 'FeatureCollection', features })
const line = (coords, props) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } })
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

function styleFor(base) {
  if (base === 'map') return VECTOR
  const r = RASTER[base] || RASTER.terrain
  return {
    version: 8,
    sources: { base: { type: 'raster', tileSize: 256, ...r } },
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8eef2' } }, { id: 'base', type: 'raster', source: 'base', paint: { 'raster-fade-duration': 120 } }],
  }
}
function arrowImage() {
  const s = 48, c = document.createElement('canvas'); c.width = c.height = s
  const g = c.getContext('2d')
  g.translate(s / 2, s / 2)
  g.beginPath(); g.moveTo(-9, -12); g.lineTo(12, 0); g.lineTo(-9, 12); g.lineTo(-3, 0); g.closePath()
  g.fillStyle = '#ffffff'; g.strokeStyle = C.ink; g.lineWidth = 3.4; g.lineJoin = 'round'
  g.stroke(); g.fill()
  return g.getImageData(0, 0, s, s)
}

export class MapController {
  constructor(el, handlers = {}) {
    this.el = el; this.h = handlers
    this.ok = false; this.loaded = false
    this.labels = []; this.hubs = []; this.legs = []; this.tlabels = []; this.places = new Map(); this.sugs = new Map()
    this.sig = {}; this.last = null
    this.pad = { top: 70, bottom: 140, left: 30, right: 30 }
    this.userMoved = false; this.tileErrors = 0
    this.base = 'map'
  }

  init(base = 'map') {
    const gl = window.maplibregl
    if (!gl) { this.h.onStatus?.({ ok: false, reason: 'The map library could not be loaded. The plan below still works.' }); return false }
    this.base = base === 'map' || RASTER[base] ? base : 'map'
    try {
      this.map = new gl.Map({
        container: this.el, style: styleFor(this.base),
        center: [8.2, 61.6], zoom: 4.6, minZoom: 3, maxZoom: 17.5,
        attributionControl: false, dragRotate: true, pitchWithRotate: false, touchPitch: false,
      })
    } catch (e) {
      this.h.onStatus?.({ ok: false, reason: 'This device could not start the map. The plan below still works.' })
      return false
    }
    const map = this.map
    this.ok = true
    map.addControl(new gl.AttributionControl({ compact: true }), 'top-left')
    map.touchZoomRotate.enableRotation()
    // Runs for the first style and again after every change of background map.
    map.on('style.load', () => {
      this.loaded = true; this.styleReady = true
      this._layers()
      this.sig = { frame: this.sig.frame, framed: this.sig.framed }
      if (this.last) this.update(this.last)
      this.h.onStatus?.({ ok: true, base: this.base })
      const fold = () => { const a = this.el.querySelector('.maplibregl-ctrl-attrib'); if (a) { a.classList.remove('maplibregl-compact-show'); a.removeAttribute('open') } }
      this.map.once('idle', () => setTimeout(fold, 1500))
    })
    // If the colourful map cannot be fetched (no signal and never opened before), use Kartverket's instead.
    setTimeout(() => { if (!this.styleReady && this.base === 'map') this.setBase('terrain', true) }, 7000)
    map.on('error', e => {
      if (!this.styleReady && this.base === 'map' && !this.fellBack) return this.setBase('terrain', true)
      if (e && e.sourceId && e.tile) { this.tileErrors++; if (this.tileErrors === 4) this.h.onStatus?.({ ok: true, tiles: false }) }
    })
    map.on('data', e => { if (e.tile && this.tileErrors) { this.tileErrors = 0; this.h.onStatus?.({ ok: true, tiles: true }) } })
    const moved = e => { if (e.originalEvent) { this.userMoved = true; this.h.onUserMove?.() } }
    map.on('dragstart', moved); map.on('rotatestart', moved); map.on('zoomstart', moved)
    map.on('moveend', () => this._declutter())
    map.on('zoom', () => this._zoomClass())
    map.on('rotate', () => this.h.onBearing?.(map.getBearing()))
    map.on('click', e => {
      if (this.pickMode) return this.h.onPick?.({ lat: e.lngLat.lat, lon: e.lngLat.lng })
      if (map.getLayer('wr-sights')) {
        const sg = map.queryRenderedFeatures([[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]], { layers: ['wr-sights'] })[0]
        if (sg) return this.h.onSight?.(sg.properties)
      }
      if (map.getLayer('wr-tstops')) {
        const ts = map.queryRenderedFeatures([[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]], { layers: ['wr-tstops'] })[0]
        if (ts) return this.h.onTrackStop?.(ts.properties)
      }
      const hit = ['wr-stops', 'wr-day-current', 'wr-day-upcoming', 'wr-day-covered', 'wr-day-walk', 'wr-all'].filter(id => map.getLayer(id))
      const f = map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers: hit })[0]
      if (f && f.properties.entryId) return this.h.onEntry?.(f.properties.entryId)
      const tr = ['wr-track', 'wr-track-offer'].filter(id => map.getLayer(id))
      const t = tr.length ? map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers: tr })[0] : null
      if (t) this.h.onTrack?.(t.properties)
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
    if (map.getSource('wr-all')) return
    if (!map.hasImage('wr-arrow')) map.addImage('wr-arrow', arrowImage(), { pixelRatio: 2 })
    for (const id of ['wr-all', 'wr-day', 'wr-stops', 'wr-sights', 'wr-track', 'wr-tstops', 'wr-path']) map.addSource(id, { type: 'geojson', data: fc([]) })
    const round = { 'line-cap': 'round', 'line-join': 'round' }
    const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 4, a, 12, b]
    const off = ['interpolate', ['linear'], ['zoom'], 8, 0, 11, 3, 15, 5]
    const notWalk = ['!=', ['get', 'mode'], 'walk']
    const st = v => ['all', ['==', ['get', 'state'], v], notWalk]
    // the whole trip (other days): clear, but calmer than the selected day
    map.addLayer({ id: 'wr-all-casing', type: 'line', source: 'wr-all', layout: round, paint: { 'line-color': C.paper, 'line-width': w(6, 8.5), 'line-opacity': ['case', ['get', 'today'], 0, 0.95] } })
    map.addLayer({ id: 'wr-all', type: 'line', source: 'wr-all', layout: round, paint: { 'line-color': modeColor, 'line-width': w(3.4, 4.8), 'line-opacity': ['case', ['get', 'today'], 0, 0.78] } })
    // a route that belongs to a place (a boat tour): solid once it is in the plan, dashed while it is only on offer
    map.addLayer({ id: 'wr-track-casing', type: 'line', source: 'wr-track', layout: round, paint: { 'line-color': C.paper, 'line-width': w(5.6, 8.6), 'line-opacity': 0.92 } })
    map.addLayer({ id: 'wr-track', type: 'line', source: 'wr-track', layout: round, filter: ['==', ['get', 'planned'], true], paint: { 'line-color': modeColor, 'line-width': w(3.4, 5.4) } })
    map.addLayer({ id: 'wr-track-offer', type: 'line', source: 'wr-track', layout: { 'line-join': 'round' }, filter: ['!=', ['get', 'planned'], true], paint: { 'line-color': modeColor, 'line-width': w(2.8, 4.4), 'line-dasharray': [2, 1.4] } })
    map.addLayer({ id: 'wr-all-arrows', type: 'symbol', source: 'wr-all', filter: ['!=', ['get', 'today'], true], layout: { 'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 4, 46, 8, 90, 12, 150], 'icon-image': 'wr-arrow', 'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.46, 9, 0.62, 12, 0.74], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map' }, paint: { 'icon-opacity': 0.95 } })
    // the selected day: bold, with a yellow glow on what is being travelled now
    map.addLayer({ id: 'wr-day-glow', type: 'line', source: 'wr-day', layout: round, filter: st('current'), paint: { 'line-color': C.now, 'line-width': w(15, 22), 'line-opacity': 0.75, 'line-blur': 3, 'line-offset': off } })
    map.addLayer({ id: 'wr-day-casing', type: 'line', source: 'wr-day', layout: round, filter: notWalk, paint: { 'line-color': C.paper, 'line-width': w(9.5, 13), 'line-offset': off } })
    map.addLayer({ id: 'wr-day-covered', type: 'line', source: 'wr-day', layout: round, filter: st('covered'), paint: { 'line-color': modeColor, 'line-width': w(5.5, 8), 'line-opacity': 0.4, 'line-offset': off } })
    map.addLayer({ id: 'wr-day-covered-core', type: 'line', source: 'wr-day', layout: round, filter: st('covered'), paint: { 'line-color': C.ink, 'line-width': w(1.4, 2), 'line-opacity': 0.55, 'line-dasharray': [1, 2.2], 'line-offset': off } })
    map.addLayer({ id: 'wr-day-upcoming', type: 'line', source: 'wr-day', layout: round, filter: st('upcoming'), paint: { 'line-color': modeColor, 'line-width': w(5.5, 8), 'line-offset': off } })
    map.addLayer({ id: 'wr-day-current', type: 'line', source: 'wr-day', layout: round, filter: st('current'), paint: { 'line-color': modeColor, 'line-width': w(6.5, 9.5), 'line-offset': off } })
    map.addLayer({ id: 'wr-day-walk-casing', type: 'line', source: 'wr-day', layout: round, filter: ['==', ['get', 'mode'], 'walk'], paint: { 'line-color': C.paper, 'line-width': w(5, 8) } })
    map.addLayer({ id: 'wr-day-walk', type: 'line', source: 'wr-day', layout: round, filter: ['==', ['get', 'mode'], 'walk'], paint: { 'line-color': M.walk, 'line-width': w(3, 5), 'line-dasharray': [0.3, 1.7], 'line-opacity': ['match', ['get', 'state'], 'covered', 0.5, 1] } })
    map.addLayer({ id: 'wr-arrows', type: 'symbol', source: 'wr-day', filter: notWalk, layout: { 'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 5, 80, 12, 150], 'icon-image': 'wr-arrow', 'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 12, 0.82], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map' }, paint: { 'icon-opacity': ['match', ['get', 'state'], 'covered', 0.5, 1] } })
    // the walk from the scheduled position to a place we picked: dotted green when routed, a thin dashed line when only the direction is known
    map.addLayer({ id: 'wr-path-casing', type: 'line', source: 'wr-path', layout: round, paint: { 'line-color': C.paper, 'line-width': w(6, 9.5), 'line-opacity': 0.95 } })
    map.addLayer({ id: 'wr-path', type: 'line', source: 'wr-path', layout: round, filter: ['!=', ['get', 'straight'], true], paint: { 'line-color': M.walk, 'line-width': w(3.6, 5.6), 'line-dasharray': [0.3, 1.7] } })
    map.addLayer({ id: 'wr-path-straight', type: 'line', source: 'wr-path', layout: { 'line-join': 'round' }, filter: ['==', ['get', 'straight'], true], paint: { 'line-color': C.ink, 'line-width': w(2, 2.8), 'line-dasharray': [1.4, 2.2], 'line-opacity': 0.8 } })
    map.addLayer({ id: 'wr-tstops', type: 'circle', source: 'wr-tstops', minzoom: 6.5, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6.5, 2.6, 11, 6], 'circle-color': C.paper, 'circle-stroke-color': M.boat, 'circle-stroke-width': 2.4 } })
    // things to look for from the window: small diamonds beside the line, from a regional zoom inwards
    map.addLayer({ id: 'wr-sights', type: 'circle', source: 'wr-sights', minzoom: 7.5, paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 7.5, 3.2, 11, 6.5],
      'circle-color': ['case', ['get', 'next'], C.now, ['get', 'passed'], '#c9d2da', '#ffffff'],
      'circle-stroke-color': ['case', ['get', 'sea'], '#b06a00', '#c2255c'], 'circle-stroke-width': 2.4,
    } })
    map.addLayer({ id: 'wr-stops', type: 'circle', source: 'wr-stops', paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['match', ['get', 'role'], 'end', 0, 'port', 3.4, 1.8], 11, ['match', ['get', 'role'], 'end', 6.5, 'port', 6, 'timing', 4.5, 4.8]],
      'circle-color': ['case', ['get', 'passed'], C.ink, C.paper],
      'circle-stroke-color': C.ink, 'circle-stroke-width': ['match', ['get', 'role'], 'timing', 1.6, 2.2],
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 6.5, ['match', ['get', 'role'], 'stop', 0, 1], 8, 1],
      'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 6.5, ['match', ['get', 'role'], 'stop', 0, 1], 8, 1],
    } })
  }

  /** Change the background map. Our own layers are put back once it has loaded. */
  setBase(name, fallback = false) {
    if (!this.ok || !(name === 'map' || RASTER[name]) || name === this.base) return
    this.base = name; this.fellBack = fallback || this.fellBack
    this.loaded = false; this.styleReady = name !== 'map'
    this.tileErrors = 0
    this.map.setStyle(styleFor(name))
    if (fallback) this.h.onStatus?.({ ok: true, base: name, fallback: true })
  }
  setPadding(pad) { this.pad = { ...this.pad, ...pad } }
  setPickMode(on) { this.pickMode = !!on; if (this.ok) this.map.getCanvas().style.cursor = on ? 'crosshair' : '' }
  resize() { if (this.ok) this.map.resize() }
  resetNorth() { if (this.ok) this.map.easeTo({ bearing: 0, duration: 300 }) }
  _zoomClass() { const z = this.map.getZoom(); this.el.classList.toggle('z-far', z < 6.2); this.el.classList.toggle('z-area', z >= PIN_ZOOM); this.el.classList.toggle('z-near', z >= 10.5); this.el.classList.toggle('z-town', z >= 11.6) }
  /** Looking back at the whole trip: every day's places count alike. */
  setReview(on) { this.el.classList.toggle('review', !!on); this._declutter() }

  /** Draw the current data. `d` = { md, st, selectedId }. */
  update(d) {
    this.last = d
    if (!this.ok || !this.loaded || !this.map.getSource('wr-all')) return
    const { md, st } = d
    const map = this.map
    const allSig = md.all.map(a => a.entryId + (a.today ? 't' : 'n') + (a.part || '') + a.coords.length + '@' + a.coords[0][0].toFixed(3)).join('|')
    if (allSig !== this.sig.all) { this.sig.all = allSig; map.getSource('wr-all').setData(fc(md.all.map(a => line(a.coords, { entryId: a.entryId, mode: a.mode, today: a.today })))) }
    map.getSource('wr-day').setData(fc(md.day.filter(s => s.coords.length > 1).map(s => line(s.coords, { entryId: s.entryId, mode: s.mode, state: s.state }))))
    const stopSig = md.stops.map(s => s.entryId + s.name + (s.passed ? 1 : 0)).join('|') + '#' + (st?.now?.nextStop?.name || '')
    if (stopSig !== this.sig.stops) {
      this.sig.stops = stopSig
      map.getSource('wr-stops').setData(fc(md.stops.map(s => ({ type: 'Feature', properties: { entryId: s.entryId, role: s.role, passed: s.passed, name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } }))))
      this._labels(md, st)
    }
    const sights = d.sights || []
    const sightSig = sights.map(x => x.name + (x.passed ? 1 : 0) + (x.next ? 'n' : '')).join('|')
    if (sightSig !== this.sig.sights && map.getSource('wr-sights')) {
      this.sig.sights = sightSig
      map.getSource('wr-sights').setData(fc(sights.map(x => ({ type: 'Feature', properties: { name: x.name, text: x.text, when: x.when, passed: x.passed, next: x.next, sea: x.sea }, geometry: { type: 'Point', coordinates: [x.lon, x.lat] } }))))
    }
    this._hubs(md)
    this._legs(md)
    this._places(md, d.selectedId)
    this._suggested(d.suggest)
    this._tracks(d.tracks)
    this._path(d.path)
    this._traveller(st)
    this._zoomClass()
    this._declutter()
  }

  _marker(html, cls, anchor = 'center', onClick) {
    const el = document.createElement('div'); el.className = cls; el.innerHTML = html
    if (onClick) el.addEventListener('click', e => { e.stopPropagation(); onClick() })
    return new window.maplibregl.Marker({ element: el, anchor })
  }
  /** Named city stops: always readable, and a tap zooms into the place. */
  _hubs(md) {
    const sig = md.hubs.map(h => `${h.name}|${h.sub}|${h.minor}|${h.here}|${h.today}|${h.kind || ''}|${h.ahead ? 1 : 0}`).join('#')
    if (sig === this.sig.hubs) return
    this.sig.hubs = sig
    for (const h of this.hubs) h.marker.remove()
    this.hubs = md.hubs.map(h => {
      // a bed where we slept, a tick where we spent time: it shows at every zoom that we were there
      const mark = h.kind === 'bed' ? iconSvg('stay', 13) : h.kind === 'been' ? iconSvg('check', 12) : ''
      const m = this._marker(`<span class="pin ${h.kind || ''} ${h.kind && h.ahead ? 'ahead' : ''}">${mark}</span><span class="txt"><b>${esc(h.name)}</b><i>${esc(h.sub)}</i></span>`, `wr-hub ${h.minor ? 'minor' : ''} ${h.here ? 'here' : ''} ${h.today ? 'today' : ''} ${h.kind ? 'k-' + h.kind : ''}`, 'left', () => this.h.onHub?.(h))
      m.getElement().setAttribute('role', 'button')
      m.getElement().setAttribute('aria-label', `${h.name}, ${h.kind === 'bed' ? (h.ahead ? 'we will stay here, ' : 'we stayed here, ') : h.kind === 'been' ? 'we spent time here, ' : ''}${h.sub}. Zoom in.`)
      const dx = h.here ? 22 : h.kind ? -12 : -8
      m.setLngLat([h.lon, h.lat]).setOffset([dx, 0]).addTo(this.map)
      return { marker: m, el: m.getElement(), lon: h.lon, lat: h.lat, here: h.here, off: dx, hub: true, pin: h.here ? 44 : h.kind ? 24 : h.minor ? 11 : 17, prio: h.here ? 0 : h.today ? 1 : h.kind === 'bed' ? 1.6 : h.minor ? 6 : h.kind ? 1.9 : 2, w: Math.max(h.name.length * 8.6, h.sub.length * 6.2) + (h.kind ? 42 : 34), hgt: 38, minZoom: h.minor ? (h.today ? 6.6 : 7.4) : 0 }
    })
  }
  /** One badge per journey: what kind of transport, and which line or ship. */
  _legs(md) {
    const sig = md.legs.map(l => `${l.entryId}|${l.label}|${l.today}|${l.nights || 0}|${l.lon.toFixed(3)}`).join('#')
    if (sig === this.sig.legs) return
    this.sig.legs = sig
    for (const l of this.legs) l.marker.remove()
    this.legs = md.legs.map(l => {
      // nights slept on board are shown on the journey itself, as a bed is on a town
      const beds = l.nights ? `<i>${iconSvg('stay', 12)}${l.nights} night${l.nights === 1 ? '' : 's'}</i>` : ''
      const m = this._marker(`${iconSvg(M[l.mode] ? l.mode : 'train', 15)}<b>${esc(l.label)}</b>${beds}`, `wr-leg mode-${l.mode} ${l.today ? 'today' : ''}`, 'center', () => this.h.onEntry?.(l.entryId))
      m.setLngLat([l.lon, l.lat]).addTo(this.map)
      return { marker: m, el: m.getElement(), lon: l.lon, lat: l.lat, alts: l.alts || [[l.lon, l.lat]], a: l.a, b: l.b, prio: l.today ? 3 : 4, w: l.label.length * 7.4 + 40 + (l.nights ? 74 : 0), hgt: 28, minZoom: 0, leg: true }
    })
  }
  _labels(md, st) {
    for (const l of this.labels) l.marker.remove()
    this.labels = []
    const seen = new Set()
    const next = st?.now?.nextStop?.name
    for (const s of md.stops) {
      const key = s.name + '@' + s.lon.toFixed(3) + ',' + s.lat.toFixed(3)
      if (seen.has(key)) continue
      seen.add(key)
      const m = this._marker(`<b>${esc(s.name)}</b><i>${esc(s.time)}${s.role === 'timing' ? ' · passing' : ''}</i>`, `wr-label ${s.role} ${s.passed ? 'passed' : ''} ${s.name === next ? 'next' : ''}`, 'left', () => this.h.onEntry?.(s.entryId))
      m.setLngLat([s.lon, s.lat]).setOffset([10, 0]).addTo(this.map)
      // City names come from the hub markers; station names and times appear once zoomed in.
      this.labels.push({ marker: m, el: m.getElement(), lon: s.lon, lat: s.lat, prio: s.name === next ? 1.5 : s.role === 'timing' ? 5 : s.role === 'port' ? 5.5 : 7, w: Math.max(s.name.length, 6) * 6.8 + 16, hgt: 30, minZoom: s.name === next ? 7 : s.role === 'timing' ? 8.6 : 9.6, dx: 12 })
    }
  }
  /** A short name beside a pin; the declutter pass decides which ones there is room for. */
  _nameLabel(text, lon, lat, cls, prio, minZoom, onClick) {
    const name = String(text || '')
    const short = name.length > 26 ? name.slice(0, 25).trimEnd() + '…' : name
    const m = this._marker(`<b>${esc(short)}</b>`, `wr-plabel ${cls}`, 'left', onClick)
    m.setLngLat([lon, lat]).setOffset([19, 0]).addTo(this.map)
    return { marker: m, el: m.getElement(), lon, lat, prio, w: short.length * 6.6 + 14, hgt: 22, minZoom, dx: 19 }
  }
  _places(md, selectedId) {
    const keep = new Set()
    for (const p of md.places) {
      keep.add(p.entryId)
      const sig = `${p.other},${p.date},${p.lon},${p.lat},${p.cat},${p.status},${p.did},${p.idea},${p.time},${p.title},${p.icon},${p.rank},${selectedId === p.entryId}`
      const cur = this.places.get(p.entryId)
      if (cur && cur.sig === sig) continue
      if (cur) { cur.marker.remove(); cur.label.marker.remove() }
      const icon = p.cat === 'stay' ? 'stay' : entryIcon({ type: 'visit', cat: p.cat, title: p.title, icon: p.icon, place: { name: p.name } })
      const sel = selectedId === p.entryId, done = p.status === 'done' || p.did
      const m = this._marker(`${iconSvg(icon, 16)}`, `wr-place cat-${p.cat} ${p.idea ? 'idea' : ''} ${done ? 'done' : ''} ${p.timed ? 'timed' : ''} ${p.rank === 1 ? 'top' : ''} ${sel ? 'sel' : ''} ${p.other ? 'other' : ''}`, 'center', () => this._tapPlace(p))
      m.getElement().title = p.other && p.date ? `${p.title} · ${p.date.slice(8, 10)}.${p.date.slice(5, 7)}` : p.title
      m.getElement().setAttribute('aria-label', p.title)
      m.setLngLat([p.lon, p.lat]).addTo(this.map)
      const label = this._nameLabel(p.other && p.date ? `${p.title} · ${p.date.slice(8, 10)}.${p.date.slice(5, 7)}` : p.title, p.lon, p.lat, `${done ? 'done' : ''} ${p.idea ? 'idea' : ''} ${p.other ? 'other' : ''}`, sel ? 1.2 : p.other ? 7.4 : p.rank === 1 ? 5.6 : p.timed ? 5.8 : p.idea ? 6.9 : 6.2, p.other ? 13 : p.idea ? 12.6 : 11.4, () => this.h.onEntry?.(p.entryId))
      this.places.set(p.entryId, { marker: m, sig, label })
    }
    for (const [id, v] of this.places) if (!keep.has(id)) { v.marker.remove(); v.label.marker.remove(); this.places.delete(id) }
  }
  /** A tap on a pin from far out only brings the town closer; from close up it opens the place. */
  _tapPlace(p) {
    if (this.map.getZoom() >= OPEN_ZOOM) {
      // several pins on one spot (a museum, its café and its shop): let them be chosen from a list
      const here = this.map.project([p.lon, p.lat]), near = []
      for (const [id, v] of this.places) { if (v.marker.getElement().offsetParent === null) continue; const q = this.map.project(v.marker.getLngLat()); if (Math.hypot(q.x - here.x, q.y - here.y) < 24) near.push(id) }
      return near.length > 1 ? this.h.onSpot?.(near) : this.h.onEntry?.(p.entryId)
    }
    this.h.onUserMove?.()
    this.flyTo(p.lon, p.lat, 13.2)
  }
  /** Places worth offering today that are not in the plan: smaller, dashed, and named when zoomed in. */
  _suggested(list) {
    const keep = new Set()
    for (const p of list || []) {
      keep.add(p.id)
      const sig = `${p.lon},${p.lat},${p.icon},${p.rank},${p.tone},${p.name}`
      const cur = this.sugs.get(p.id)
      if (cur && cur.sig === sig) continue
      if (cur) { cur.marker.remove(); cur.label.marker.remove() }
      const m = this._marker(`${iconSvg(p.icon, 14)}`, `wr-sug r${p.rank} ${p.tone}`, 'center', () => this.h.onSuggest?.(p.id))
      m.getElement().title = p.name
      m.getElement().setAttribute('aria-label', `Suggestion: ${p.name}`)
      m.setLngLat([p.lon, p.lat]).addTo(this.map)
      const label = this._nameLabel(p.name, p.lon, p.lat, 'sug', 6.4 + p.rank * 0.2, p.rank === 1 ? 12.2 : 13.2, () => this.h.onSuggest?.(p.id))
      this.sugs.set(p.id, { marker: m, sig, label })
    }
    for (const [id, v] of this.sugs) if (!keep.has(id)) { v.marker.remove(); v.label.marker.remove(); this.sugs.delete(id) }
  }
  /** Routes that belong to places, with their stops named. */
  _tracks(list) {
    list = list || []
    const arms = t => [t.spur, ...(t.spurs || [])].filter(c => c && c.length > 1)
    const sig = list.map(t => `${t.id}|${t.planned}|${t.line.length}|${arms(t).length}|${t.stops.length}`).join('#')
    if (sig === this.sig.tracks || !this.map.getSource('wr-track')) return
    this.sig.tracks = sig
    const feats = []
    for (const t of list) for (const c of [t.line, ...arms(t)]) if (c && c.length > 1) feats.push(line(c, { id: t.id, entryId: t.entryId || '', mode: t.mode, planned: !!t.planned }))
    this.map.getSource('wr-track').setData(fc(feats))
    const stops = list.flatMap(t => t.stops.map(s => ({ name: s.n, note: s.note || '', tour: t.name, lon: s.lon, lat: s.lat })))
    this.map.getSource('wr-tstops').setData(fc(stops.map(s => ({ type: 'Feature', properties: { name: s.name, note: s.note, tour: s.tour }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } }))))
    for (const l of this.tlabels) l.marker.remove()
    this.tlabels = stops.map(s => {
      const l = this._nameLabel(s.name, s.lon, s.lat, 'tstop', 5.4, 7.6, () => this.h.onTrackStop?.(s))
      l.marker.setOffset([11, 0]); l.dx = 11
      return l
    })
    // one badge on each route, like the badges on the journeys: it slides along the line to a free spot
    for (const t of list) {
      const short = String(t.name || 'Tour').split(/ with | \(|: /)[0].slice(0, 24)
      const at = k => t.line[Math.min(t.line.length - 1, Math.round((t.line.length - 1) * k))]
      const m = this._marker(`${iconSvg(M[t.mode] ? t.mode : 'boat', 15)}<b>${esc(short)}</b>`, `wr-leg mode-${t.mode} ${t.planned ? 'today' : ''}`, 'center', () => this.h.onTrack?.({ id: t.id, entryId: t.entryId || '' }))
      m.setLngLat(at(0.5)).addTo(this.map)
      this.tlabels.push({ marker: m, el: m.getElement(), lon: at(0.5)[0], lat: at(0.5)[1], alts: [0.5, 0.35, 0.65, 0.22, 0.8].map(at), a: t.line[0], b: t.line[t.line.length - 1], prio: 4.4, w: short.length * 7.4 + 40, hgt: 28, minZoom: 0, leg: true })
    }
  }
  /** The walk to the place we picked, and a ring around where it ends. */
  _path(p) {
    const ok = p && Array.isArray(p.c) && p.c.length > 1
    const sig = ok ? `${p.c.length}|${p.c[0]}|${p.c[p.c.length - 1]}|${p.to}|${p.straight ? 's' : 'r'}` : ''
    if (sig === this.sig.path || !this.map.getSource('wr-path')) return
    this.sig.path = sig
    this.map.getSource('wr-path').setData(fc(ok ? [line(p.c, { straight: !!p.straight })] : []))
    const to = ok ? p.to || p.c[p.c.length - 1] : null
    if (!to) { this.goal?.remove(); this.goal = null; return }
    if (!this.goal) { this.goal = this._marker('', 'wr-goal', 'center'); this.goal.setLngLat(to).addTo(this.map) }
    this.goal.setLngLat(to)
  }
  _traveller(st) {
    const p = st?.position
    if (!p || !isFinite(p.lat)) { this.me?.remove(); this.me = null } else {
      const icon = p.mode === 'pin' ? 'pin' : p.mode
      const cls = `wr-me ${p.certain ? 'certain' : 'uncertain'} mode-${p.mode}`
      if (!this.me) { this.me = this._marker('', cls, 'center', () => this.h.onMe?.()); this.me.setLngLat([p.lon, p.lat]).addTo(this.map) }
      const el = this.me.getElement()
      if (el.dataset.k !== cls + icon) { el.className = `maplibregl-marker maplibregl-marker-anchor-center ${cls}`; el.innerHTML = `<span class="ring"></span><span class="dot">${iconSvg(icon, 20)}</span>`; el.dataset.k = cls + icon }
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
    if (!this.ok) return
    const all = [...this.hubs, ...this.legs, ...this.labels, ...this.tlabels, ...[...this.places.values()].map(v => v.label), ...[...this.sugs.values()].map(v => v.label)]
    if (!all.length) return
    const z = this.map.getZoom(), placed = []
    const c = this.map.getContainer(), W = c.clientWidth, H = c.clientHeight
    const me = this.me ? this.map.project(this.me.getLngLat()) : null
    if (me) placed.push([me.x - 24, me.y - 24, me.x + 24, me.y + 24])
    for (const v of this.places.values()) { if (v.marker.getElement().offsetParent === null) continue; const q = this.map.project(v.marker.getLngLat()); placed.push([q.x - 10, q.y - 12, q.x + 10, q.y + 12]) } // a pin that is not shown takes no room
    const hits = box => placed.some(b => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3])
    // where the routes run on the screen, thinned: labels of towns keep off them
    const route = []
    for (const a of (this.last && this.last.md && this.last.md.all) || []) { const n = a.coords.length, step = Math.max(1, Math.ceil(n / 160)); for (let i = 0; i < n; i += step) { const q = this.map.project(a.coords[i]); if (q.x > -20 && q.y > -20 && q.x < W + 20 && q.y < H + 20) route.push([q.x, q.y]) } }
    const edge = W - Math.max(12, this.pad.right - 14)
    for (const l of all.sort((a, b) => a.prio - b.prio)) {
      if (l.leg) {
        // a transport badge may slide along its line to find a free spot
        const a = this.map.project(l.a), b = this.map.project(l.b)
        let spot = null
        if (z >= l.minZoom && Math.hypot(a.x - b.x, a.y - b.y) >= 90) for (const alt of l.alts) {
          const p = this.map.project(alt)
          const box = [p.x - l.w / 2, p.y - l.hgt / 2, p.x + l.w / 2, p.y + l.hgt / 2]
          if (box[0] < 4 || box[1] < this.pad.top - 20 || box[2] > edge || box[3] > H - this.pad.bottom + 26) continue
          if (!hits(box)) { spot = { alt, box }; break }
        }
        l.el.classList.toggle('hid', !spot)
        if (spot) { l.marker.setLngLat(spot.alt); placed.push(spot.box) }
        continue
      }
      const p = this.map.project([l.lon, l.lat])
      const off = z < l.minZoom || p.x < -60 || p.y < -40 || p.x > W + 60 || p.y > H + 40
      if (l.hub) {
        // A town's name goes where it covers the least of the route: right of its dot, left,
        // below or above. Covering another label is out; running off the map costs a lot.
        const txt = l.el.querySelector('.txt')
        if (!off && txt && txt.offsetWidth) { l.tw = txt.offsetWidth; l.th = txt.offsetHeight }
        const tw = l.tw || l.w - 30, th = l.th || 34, r = l.pin / 2, g = 5
        const cands = [
          ['r', [p.x + r + g, p.y - th / 2, p.x + r + g + tw, p.y + th / 2], 0],
          ['l', [p.x - r - g - tw, p.y - th / 2, p.x - r - g, p.y + th / 2], 0.6],
        ]
        // below or above, the name may slide sideways to stay on the map
        const x0 = Math.max(6, Math.min(W - 6 - tw, p.x - tw / 2)), slide = x0 - (p.x - tw / 2)
        cands.push(['b', [x0, p.y + r + 3, x0 + tw, p.y + r + 3 + th], 1.2], ['a', [x0, p.y - r - 3 - th, x0 + tw, p.y - r - 3], 1.2])
        let best = null
        for (const [pos, box, pref] of cands) {
          let cost = pref + (hits(box) ? 1000 : 0) + (box[0] < 4 || box[2] > W - 4 || box[1] < this.pad.top - 34 || box[3] > H - this.pad.bottom + 34 ? 400 : 0) + (box[2] > edge ? 8 : 0)
          let on = 0
          for (const q of route) if (q[0] > box[0] - 3 && q[0] < box[2] + 3 && q[1] > box[1] - 3 && q[1] < box[3] + 3) on++
          cost += Math.min(60, on * 2.5) // a name half off the map is worse than a name on the line
          if (!best || cost < best.cost) best = { pos, box, cost }
        }
        const hide = off || (best.cost >= 1000 && l.prio > 0)
        l.el.classList.toggle('hid', hide)
        if (hide) continue
        const sl = best.pos === 'a' || best.pos === 'b' ? Math.round(slide) : 0
        if (l.pos !== best.pos || l.posW !== tw || l.sl !== sl) {
          l.pos = best.pos; l.posW = tw; l.sl = sl
          if (txt) txt.style.transform = sl ? `translateX(${sl}px)` : ''
          for (const k of ['r', 'l', 'a', 'b']) l.el.classList.toggle(`pos-${k}`, k === best.pos)
          const ew = l.el.offsetWidth, eh = l.el.offsetHeight, shown = l.here ? 0 : l.pin // where we are, the marker itself stands in for the dot
          l.marker.setOffset(best.pos === 'r' ? [l.here ? r + 2 : -shown / 2, 0] : best.pos === 'l' ? [l.here ? -ew - r - 2 : -(ew - shown / 2), 0] : best.pos === 'b' ? [-ew / 2, l.here ? r + eh / 2 : eh / 2 - shown / 2] : [-ew / 2, l.here ? -(r + eh / 2) : -(eh / 2 - shown / 2)])
        }
        placed.push(best.box)
        placed.push([p.x - r, p.y - r, p.x + r, p.y + r])
        continue
      }
      const box = [p.x - 8 + (l.dx || 0), p.y - l.hgt / 2, p.x + l.w + (l.dx || 0), p.y + l.hgt / 2]
      let hide = off
      if (!hide && hits(box)) hide = l.prio > 0
      l.el.classList.toggle('hid', hide)
      if (!hide) placed.push(box)
    }
  }

  _fit(bounds, maxZoom, animate = true) {
    if (!this.ok || !bounds) return
    const [[w, s], [e, n]] = bounds
    const duration = animate ? 700 : 0
    if (Math.abs(e - w) < 1e-5 && Math.abs(n - s) < 1e-5) return this.map.easeTo({ center: [w, s], zoom: Math.min(maxZoom, 15.5), padding: this.pad, duration, essential: true })
    // A glide to a point leaves its padding on the camera, and the library adds that to the
    // padding given for a fit. Counted twice, the clear area shrinks to nothing and the fit is
    // refused. So only the difference is passed here.
    const cur = this.map.getPadding() || {}, pad = {}
    for (const k of ['top', 'bottom', 'left', 'right']) pad[k] = this.pad[k] - (cur[k] || 0)
    this.map.fitBounds([[w, s], [e, n]], { padding: pad, maxZoom, duration, essential: true })
  }
  /** Frame something. `key` identifies the subject so the camera only moves when the subject changes. */
  frame(bounds, maxZoom, key, force = false, nudge = false) {
    if (!this.ok || !this.loaded || !bounds) return
    if (!force && key === this.sig.frame) return nudge ? this.keepVisible() : undefined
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
  /** Keep a moving point in the middle, at a set zoom: the camera of the film. */
  follow(lon, lat, zoom) {
    if (!this.ok || !this.loaded) return
    this.sig.frame = 'follow'; this.userMoved = false
    this.map.easeTo({ center: [lon, lat], zoom, padding: this.pad, duration: 260, easing: t => t, essential: true })
  }
  /** Bring a point to the middle of the clear area without changing what is being framed. Never zooms out. */
  centerOn(lon, lat, minZoom = 10) {
    if (!this.ok || !this.loaded) return
    this.userMoved = false
    this.map.easeTo({ center: [lon, lat], zoom: Math.max(this.map.getZoom(), minZoom), padding: this.pad, duration: 650, essential: true })
  }
  /** Glide to a place, like tapping a city in a travel app. */
  flyTo(lon, lat, zoom = 14.5) {
    if (!this.ok) return
    this.sig.frame = `point:${lon},${lat}`
    const target = Math.max(this.map.getZoom(), zoom)
    this.map.flyTo({ center: [lon, lat], zoom: target, padding: this.pad, speed: 1.3, curve: 1.3, essential: true })
  }
  destroy() { if (this.ok) this.map.remove() }
}
