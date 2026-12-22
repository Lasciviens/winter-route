// Shared interface pieces: icons, labels, the bottom-sheet dialog and small controls.
import { html, useEffect, useRef, useState } from '../vendor/preact-htm.js'
export { html }

const P = {
  train: 'M7 3.5h10a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 15V6A2.5 2.5 0 0 1 7 3.5z M4.5 11h15 M8.5 14.3h.01 M15.5 14.3h.01 M8 17.5 6 21 M16 17.5l2 3.5',
  bus: 'M6 4h12a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2z M4 11h16 M7.5 17v2.5 M16.5 17v2.5 M7.5 14h.01 M16.5 14h.01',
  boat: 'M3 15h18l-2.2 4.5H5.2z M7 15V9.5h10V15 M10 9.5V6h4v3.5 M3 22c1.5 0 1.5-1 3-1s1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1',
  ship: 'M2.5 14.5h19l-2.5 5h-14z M5.5 14.5V11h13v3.5 M8 11V7.5h8V11 M11 7.5V4.5h2.5v3 M8.5 13h.01 M12 13h.01 M15.5 13h.01',
  walk: 'M13 4.6a1.4 1.4 0 1 0 .01 0 M12.5 8.5 10 12l3 3v6 M10 12l-3.2 1 M12.6 8.6l3 3.2 3 .8 M10.6 15.5 8.5 21',
  pin: 'M12 21s6.5-5.8 6.5-11A6.5 6.5 0 0 0 5.5 10C5.5 15.2 12 21 12 21z M12 12.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z',
  stay: 'M3 19V7 M3 15h18v4 M21 15v-2.5A2.5 2.5 0 0 0 18.5 10H11v5 M6.8 12.6a1.4 1.4 0 1 0 .01 0',
  meal: 'M7 3v18 M4.5 3v4.5a2.5 2.5 0 0 0 5 0V3 M17.5 21V3c-2.2 1.8-3.2 4.6-3.2 8h3.2',
  cafe: 'M5 9.5h11V14a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z M16 10.5h1.2a2.4 2.4 0 0 1 0 4.8H16 M8.5 3.5v3 M12.5 3.5v3',
  attraction: 'm12 3.8 2.5 5.1 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z',
  shopping: 'M5.5 8.5h13l-1 12h-11z M9 8.5V6.5a3 3 0 0 1 6 0v2',
  break: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z M10 9v6 M14 9v6',
  custom: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z M12 8v4l2.5 2.5',
  task: 'M5.5 4.5h13a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z m3 7.7 2.6 2.6 4.6-5.3',
  bag: 'M6.5 10.5a5.5 5.5 0 0 1 11 0V19a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2z M9.5 5.6V5a2.5 2.5 0 0 1 5 0v.6 M9.2 14h5.6v3.2H9.2z M4.5 12.5v4 M19.5 12.5v4',
  plus: 'M12 5v14 M5 12h14',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  x: 'M6 6l12 12 M18 6 6 18',
  left: 'm14.5 5.5-6.5 6.5 6.5 6.5',
  right: 'm9.5 5.5 6.5 6.5-6.5 6.5',
  up: 'm5.5 14.5 6.5-6.5 6.5 6.5',
  down: 'm5.5 9.5 6.5 6.5 6.5-6.5',
  more: 'M5.5 12h.01 M12 12h.01 M18.5 12h.01',
  map: 'm9 4.5-5.5 2v13l5.5-2 6 2 5.5-2v-13l-5.5 2z M9 4.5v13 M15 6.5v13',
  today: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z M12 7.5V12l3 2',
  plan: 'M5 4.5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-14a1 1 0 0 1 1-1z M4 9.5h16 M8.5 3v3 M15.5 3v3 M8 13.5h3 M8 17h6',
  layers: 'm12 4 8.5 4.5L12 13 3.5 8.5z m-8.5 8.5 8.5 4.5 8.5-4.5 M3.5 16.5 12 21l8.5-4.5',
  target: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M12 2.5V6 M12 18v3.5 M2.5 12H6 M18 12h3.5 M12 12h.01',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8.5 5.5v13 M15.5 5.5v13',
  undo: 'M9 7 4.5 11.5 9 16 M5 11.5h9a5.5 5.5 0 0 1 0 11h-2',
  grip: 'M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1',
  ticket: 'M4 8.5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1V11a1.8 1.8 0 0 0 0 3.5V17a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-2.5A1.8 1.8 0 0 0 4 11z M14 7.5v10.5',
  directions: 'm12 3 9 9-9 9-9-9z M9.5 14.5v-2.2a1.3 1.3 0 0 1 1.3-1.3h4.2 M13 9l2 2-2 2',
  clock: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z M12 7.5V12l3 2',
  alert: 'M12 4 2.8 19.5h18.4z M12 10v4.5 M12 17h.01',
  offline: 'M4 4l16 16 M8.5 16.5a5 5 0 0 1 7 0 M5.5 13.2a9 9 0 0 1 3.2-2 M18.5 13.2a9 9 0 0 0-4-2.3 M2.5 9.8a13.5 13.5 0 0 1 3.4-2.3 M21.5 9.8A13.5 13.5 0 0 0 10 6.2 M12 20h.01',
  edit: 'm4.5 19.5 1-4L16 5l3 3L8.5 18.5z M14 7l3 3',
  copy: 'M9 9h10a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z M5 15H4.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v.5',
  trash: 'M4.5 7h15 M9.5 7V4.5h5V7 M6.5 7l1 13h9l1-13 M10 11v5 M14 11v5',
  expand: 'M4.5 9.5v-5h5 M19.5 9.5v-5h-5 M4.5 14.5v5h5 M19.5 14.5v5h-5',
  collapse: 'M9.5 4.5v5h-5 M14.5 4.5v5h5 M9.5 19.5v-5h-5 M14.5 19.5v-5h5',
  anchor: 'M12 8a2.2 2.2 0 1 0 0-4.4A2.2 2.2 0 0 0 12 8z M12 8v12.5 M5 13a7 7 0 0 0 14 0 M8.5 11.5h7',
  move: 'M5 12h14 m-4-4 4 4-4 4 M5 5v14',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z m4.8-1.7 4.7 4.7',
  settings: 'M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  info: 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z M12 11v5.5 M12 7.8h.01',
  list: 'M9 6.5h11 M9 12h11 M9 17.5h11 M4.5 6.5h.01 M4.5 12h.01 M4.5 17.5h.01',
  weather: 'M7 17.5a4 4 0 0 1 .6-8 5.5 5.5 0 0 1 10.6 1.6 3.3 3.3 0 0 1-.7 6.4z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4.5 20.5a7.5 7.5 0 0 1 15 0',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 2.5v2.5 M12 19v2.5 M2.5 12H5 M19 12h2.5 M5.3 5.3l1.8 1.8 M16.9 16.9l1.8 1.8 M5.3 18.7l1.8-1.8 M16.9 7.1l1.8-1.8',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  wave: 'M2.5 9c2.4 0 2.4 2 4.8 2s2.4-2 4.7-2 2.4 2 4.8 2 2.3-2 4.7-2 M2.5 15c2.4 0 2.4 2 4.8 2s2.4-2 4.7-2 2.4 2 4.8 2 2.3-2 4.7-2',
  wallet: 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3 M4 7.5V17a2.5 2.5 0 0 0 2.5 2.5H20V8H6.5A2.5 2.5 0 0 1 4 7.5z M16.5 13.8h.01',
  coins: 'M9 13.5a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M14.2 10.6a5 5 0 1 1-3.6 8.9 M9 6.3v4.4 M7.4 7.2h2.4',
  share: 'M12 15V3.5 M8 7l4-4 4 4 M5 12v7a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7',
  calendar: 'M4.5 6.5h15v13h-15z M4.5 10.5h15 M8.5 4v4 M15.5 4v4',
  eye: 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  live: 'M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M8.2 15.8a5.4 5.4 0 0 1 0-7.6 M15.8 8.2a5.4 5.4 0 0 1 0 7.6 M5.3 18.7a9.5 9.5 0 0 1 0-13.4 M18.7 5.3a9.5 9.5 0 0 1 0 13.4',
  duplicate: 'M8 8h11v11H8z M5 16V5h11',
  // kinds of place
  church: 'M12 2.5v5 M10 4.5h4 M8 21V11l4-3.5 4 3.5v10 M4.5 21v-6.5L8 12.5 M19.5 21v-6.5L16 12.5 M3.5 21h17 M10.8 21v-3.2a1.2 1.2 0 0 1 2.4 0V21',
  museum: 'M3.5 9.5 12 4l8.5 5.5z M5.5 9.5v8 M9.8 9.5v8 M14.2 9.5v8 M18.5 9.5v8 M4.5 17.5h15 M3.5 20.5h17',
  art: 'M4 5h16v14H4z M4 15.5l4.5-4.5 3.5 3.5 2.5-2.5 5.5 5.5 M15.5 9h.01',
  viewpoint: 'm2.5 19.5 6.5-10 3.5 5.5 2.5-3.5 6.5 8z M17 6.5a1.8 1.8 0 1 0 .01 0',
  cablecar: 'M3 5.5 21 3 M12 4.2V8 M7 8h10a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 17 18H7a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 7 8z M5.5 13h13 M10 8v5 M14 8v5',
  fortress: 'M4 20.5V8.5h2.5V11H9V8.5h2.5V11h1V8.5H15V11h2.5V8.5H20v12z M10.5 20.5v-4a1.5 1.5 0 0 1 3 0v4',
  fish: 'M3.5 12c3-4.5 9.5-5.5 13 0-3.5 5.5-10 4.5-13 0z M16.5 12l4-3.5v7z M7.5 11.2h.01',
  park: 'M12 14.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z M12 9v12 M8.5 21h7 M12 12.5l2.5-2.5',
  lighthouse: 'M9.5 21 10.5 9h3l1 12z M8 21h8 M10 6.5h4V9h-4z M12 6.5V4 M5 7.5l3 .5 M19 7.5l-3 .5 M10.1 14h3.8',
  bridge: 'M2.5 17.5h19 M4.5 17.5v-9 M19.5 17.5v-9 M4.5 9c3 5 12 5 15 0 M8.5 12.6v4.9 M12 13.4v4.1 M15.5 12.6v4.9',
  tram: 'M7.5 6h9A2.5 2.5 0 0 1 19 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 16.5v-8A2.5 2.5 0 0 1 7.5 6z M5 12.5h14 M9 6l3-3 3 3 M8.5 15.8h.01 M15.5 15.8h.01 M8 19l-1.5 2 M16 19l1.5 2',
  tower: 'M12 3v6.5 M8.5 9.5h7l-1 3h-5z M10.5 12.5 9.8 21 M13.5 12.5l.7 8.5 M8.5 21h7',
  market: 'M4 9.5 5.5 5h13L20 9.5 M4 9.5a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 M5.5 11.5V20h13v-8.5 M10 20v-4.5h4V20',
  gift: 'M4.5 10h15v10.5h-15z M3.5 7h17v3h-17z M12 7v13.5 M12 7c-1-3.5-5-3.5-4.5-1S10 7 12 7z M12 7c1-3.5 5-3.5 4.5-1S14 7 12 7z',
  music: 'M9 18.5V6l10-2v12.5 M9 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z M19 16.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  harbour: 'M3 14.5h18l-2.2 4.5H5.2z M12 14.5V4 M12 5l6 7.5h-6 M12 7l-4.5 5.5H12',
  house: 'M4 11.5 12 4.5l8 7 M6 10v10h12V10 M10 20v-5.5h4V20',
  snow: 'M7 15.5a4 4 0 0 1 .6-8 5.5 5.5 0 0 1 10.6 1.6 3.3 3.3 0 0 1-.7 6.4z M8 19h.01 M12 20.5h.01 M16 19h.01',
  rain: 'M7 14.5a4 4 0 0 1 .6-8 5.5 5.5 0 0 1 10.6 1.6 3.3 3.3 0 0 1-.7 6.4z M8.5 17.5 7.5 20 M12.5 17.5l-1 2.5 M16.5 17.5l-1 2.5',
  phone: 'M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A15.5 15.5 0 0 1 4.5 5.5a2 2 0 0 1 2-2z',
  download: 'M12 4v11 M7.5 10.5 12 15l4.5-4.5 M5 19.5h14',
  people: 'M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2.5 20a6.5 6.5 0 0 1 13 0 M16 4.3a3.5 3.5 0 0 1 0 6.9 M18 14.2a6.5 6.5 0 0 1 3.5 5.8',
}
export const iconPath = name => P[name] || P.custom
export function Icon({ name, size = 20, fill = false, cls = '' }) {
  return html`<svg class=${`ic ${cls}`} width=${size} height=${size} viewBox="0 0 24 24" fill=${fill ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${iconPath(name)} /></svg>`
}
/** Raw SVG markup for map markers (outside the virtual DOM). */
export const iconSvg = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${iconPath(name)}"/></svg>`

export const CATS = [
  { id: 'attraction', label: 'Attraction', icon: 'attraction' },
  { id: 'restaurant', label: 'Restaurant', icon: 'meal' },
  { id: 'cafe', label: 'Café', icon: 'cafe' },
  { id: 'meal', label: 'Meal', icon: 'meal' },
  { id: 'walk', label: 'Walk', icon: 'walk' },
  { id: 'shopping', label: 'Shopping', icon: 'shopping' },
  { id: 'break', label: 'Break', icon: 'break' },
  { id: 'custom', label: 'Other', icon: 'custom' },
]
export const MODES = [
  { id: 'train', label: 'Train' }, { id: 'bus', label: 'Bus' }, { id: 'boat', label: 'Boat' }, { id: 'ship', label: 'Ship' }, { id: 'walk', label: 'Walk' },
]
export const MEALS = [{ id: 'breakfast', label: 'Breakfast' }, { id: 'lunch', label: 'Lunch' }, { id: 'dinner', label: 'Dinner' }, { id: 'coffee', label: 'Coffee break' }]
export const FOOD_CATS = new Set(['restaurant', 'cafe', 'meal'])
// A picture for what a place is, read from its name: a church looks like a church.
const KINDS = [
  [/pepperkake|gingerbread/, 'gift'],
  [/fisk|fish|akvari|aquarium|atlanterhavsparken/, 'fish'],
  [/market|marked|mathall|torget\b/, 'market'],
  [/kirk|church|cathedral|domen|chapel|kloster/, 'church'],
  [/\bbro\b|\bbru\b|brua\b|bridge|bybro/, 'bridge'],
  [/nouveau|streets|kvartal|vågsbunnen|skostredet|bakklandet|old town/, 'house'],
  [/kunst|\bart\b|gallery|galleri|kode\b|pomo|kube\b/, 'art'],
  [/museum|museet|regalia|erkebisp|palace|rockheim|ringve|jugendstil|sverresborg|vilvite|troldhaugen/, 'museum'],
  [/fløibanen|funicular|ulriken|cable|gondol/, 'cablecar'],
  [/festning|fortress|bergenhus|kristiansten|håkonshall|rosenkrantz|\bfort\b/, 'fortress'],
  [/viewpoint|aksla|fjellstua|utsikt|fløyen|byrampen|storhaugen|skomakerdiket|stoltzekleiven|bymarka|ladestien/, 'viewpoint'],
  [/\bfyr\b|lighthouse|molja/, 'lighthouse'],
  [/tram|trikk|gråkall/, 'tram'],
  [/tårn|tower/, 'tower'],
  [/\bpark|parken\b|\bhage|garden|lungegårdsvann/, 'park'],
  [/concert|konsert|music|musikk|organ/, 'music'],
  [/sauna|badstu|pirbadet|\bspa\b/, 'wave'],
  [/bryggen|brygge|harbour|havn\b|waterfront|sundet|quay|\bkai\b|wharf|solsiden/, 'harbour'],
  [/christmas|\bjul/, 'gift'],
]
/** The icon for a kind of place, guessed from its name; null when the name says nothing. */
export function guessIcon(text) {
  const t = String(text || '').toLowerCase()
  for (const [re, icon] of KINDS) if (re.test(t)) return icon
  return null
}
export function entryIcon(e) {
  if (!e) return 'custom'
  if (e.type === 'transport') return P[e.mode] ? e.mode : 'train'
  if (e.type === 'stay') return 'stay'
  if (e.type === 'task') return 'task'
  if (e.icon && P[e.icon]) return e.icon
  const cat = (CATS.find(c => c.id === e.cat) || CATS[CATS.length - 1]).icon
  if (FOOD_CATS.has(e.cat) || e.cat === 'break') return cat
  return guessIcon(`${e.title || ''} ${e.place?.name || ''}`) || cat
}
/** Done: marked so by us, or planned and its time has passed (see didIt in the engine). */
export const isDone = e => !!e && (e.status === 'done' || e.did === true)
export const modeWord = m => ({ train: 'Train', bus: 'Bus', boat: 'Boat', ship: 'Ship', walk: 'Walk' }[m] || 'Journey')
export const catLabel = e => (e.type === 'transport' ? modeWord(e.mode) : e.type === 'stay' ? 'Accommodation' : e.type === 'task' ? 'To do' : (CATS.find(c => c.id === e.cat)?.label || 'Other'))
export function planLabel(e) {
  if (e.status === 'cancelled') return { text: 'Cancelled', cls: 'bad' }
  if (e.status === 'skipped') return { text: 'Skipped', cls: 'mute' }
  if (e.status === 'done' || e.did === true) return { text: 'Done', cls: 'ok' }
  if (e.type === 'stay' || e.type === 'task') return null
  if (e.plan === 'booked') return { text: 'Booked', cls: 'booked' }
  if (!e.date && e.type !== 'transport') return { text: 'Idea', cls: 'idea' }
  if (e.optional) return { text: 'Optional', cls: 'idea' }
  return { text: 'Flexible', cls: 'flex' }
}
export const safeUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null } catch { return null } }
// Where a maps app should lead: a street address with a house number when we have one, else the pin.
const dest = p => encodeURIComponent(p.q || `${p.lat},${p.lon}`)
export const appleMaps = (p, walk = true) => `https://maps.apple.com/?daddr=${dest(p)}&dirflg=${walk ? 'w' : 'r'}`
export const googleMaps = (p, walk = true) => `https://www.google.com/maps/dir/?api=1&destination=${dest(p)}&travelmode=${walk ? 'walking' : 'transit'}`

/** A bottom sheet on phones, a side dialog on wide screens. */
export function Sheet({ title, kicker, onClose, children, footer, tall = false, cls = '' }) {
  const ref = useRef(null)
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.activeElement
    ref.current?.focus()
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.() }
  }, [])
  return html`
    <div class="scrim" onClick=${e => { if (e.target === e.currentTarget) onClose() }}>
      <section class=${`dialog ${tall ? 'tall' : ''} ${cls}`} role="dialog" aria-modal="true" aria-label=${title} tabindex="-1" ref=${ref}>
        <header class="dialog-head">
          <div>
            ${kicker && html`<p class="kicker">${kicker}</p>`}
            <h2>${title}</h2>
          </div>
          <button class="iconbtn" onClick=${onClose} aria-label="Close"><${Icon} name="x" /></button>
        </header>
        <div class="dialog-body">${children}</div>
        ${footer && html`<footer class="dialog-foot">${footer}</footer>`}
      </section>
    </div>`
}

export function Chips({ options, value, onChange, cls = '' }) {
  return html`<div class=${`chips ${cls}`} role="group">
    ${options.map(o => html`<button type="button" key=${o.id} class=${`chip ${String(value) === String(o.id) ? 'on' : ''}`} aria-pressed=${String(value) === String(o.id)} onClick=${() => onChange(o.id)}>
      ${o.icon && html`<${Icon} name=${o.icon} size=${16} />`}${o.label}</button>`)}
  </div>`
}

export function Field({ label, hint, children }) {
  return html`<label class="field"><span class="field-label">${label}</span>${children}${hint && html`<span class="field-hint">${hint}</span>`}</label>`
}

/** Two-tap confirmation without a dialog. */
export function ConfirmButton({ label, confirm, onConfirm, cls = 'btn ghost danger', icon }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t) }, [armed])
  return html`<button type="button" class=${`${cls} ${armed ? 'armed' : ''}`} onClick=${() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))}>
    ${icon && html`<${Icon} name=${icon} size=${18} />`}${armed ? confirm : label}</button>`
}

export function Progress({ pct, tone = 'accent', label }) {
  const v = Math.round(Math.max(0, Math.min(1, pct || 0)) * 100)
  return html`<div class=${`bar ${tone}`} role="progressbar" aria-valuenow=${v} aria-valuemin="0" aria-valuemax="100" aria-label=${label || 'Progress'}><i style=${`width:${v}%`}></i></div>`
}

/** A 24-hour HH:MM field. Typed digits get their colon; the device's 12-hour picker is never used. */
export function TimeInput({ value, onChange, label = 'Time (24-hour, HH:MM)', autofocus = false }) {
  const valid = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '')
  const [text, setText] = useState(value || '')
  useEffect(() => { if (valid(value) && value !== text) setText(value); else if (!value && valid(text)) setText('') }, [value])
  const onInput = e => {
    const raw = e.target.value
    const lone = /^(\d):(\d{0,2})$/.exec(raw)
    const d = (lone ? '0' + lone[1] + lone[2] : raw.replace(/[^0-9]/g, '')).slice(0, 4)
    const t = d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d
    setText(t)
    onChange(valid(t) ? t : '')
  }
  return html`<input class=${`timein ${text && !valid(text) ? 'partial' : ''}`} type="text" inputmode="numeric" autocomplete="off" placeholder="HH:MM" maxlength="5" value=${text} onInput=${onInput} aria-label=${label} autofocus=${autofocus} />`
}

export function useTick(ms) {
  const [, set] = useState(0)
  useEffect(() => { const t = setInterval(() => set(n => n + 1), ms); return () => clearInterval(t) }, [ms])
}
