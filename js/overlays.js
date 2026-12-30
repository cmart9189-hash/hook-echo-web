// Everything drawn on the map apart from the base map and the radar itself.
import { FONT, BOLD } from './mapstyle.js';
import { circle, dest, MI, KT } from './geo.js';
import { settings } from './util.js';

const EMPTY = { type: 'FeatureCollection', features: [] };
export const fc = features => ({ type: 'FeatureCollection', features });
export const feat = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties });
export const pt = (lon, lat, p) => feat({ type: 'Point', coordinates: [lon, lat] }, p);
const Z = (...a) => ['interpolate', ['linear'], ['zoom'], ...a];

const picture = (map, id, w, h, draw, o) => { if (map.hasImage(id)) return; const r = 3, c = Object.assign(document.createElement('canvas'), { width: w * r, height: h * r }), g = c.getContext('2d'); g.scale(r, r); g.lineJoin = 'round'; draw(g); map.addImage(id, g.getImageData(0, 0, w * r, h * r), { pixelRatio: r, ...(o ? o(r) : {}) }); };
const stroke = (g, c, w) => { g.strokeStyle = c; g.lineWidth = w; g.stroke(); }, fill = (g, c) => { g.fillStyle = c; g.fill(); };
export const TINT = { id: '#cfd9d7', t: '#ff9d5c', feel: '#ffcbaa', wx: '#fff', td: '#48dd93', rh: '#aeeccd', gust: '#ffd98a', vis: '#d6c5ff', ceil: '#9fd2ff', p: '#ebe4c6' };      // what can stand next to an airport, from the top down
// A finding of the tornado finder: a pin with a funnel in it. Its tip stands on the spot, so the radar picture there stays in sight.
const PIN = { .25: '#bdb6a6', .5: '#e6d3a3', 1: '#ffc233', 2: '#ff3b30', 3: '#ff2fd0' }, FUNNEL = [[-8, 8, -6.2], [-6.2, 6.4, -2.9], [-3.6, 4.6, .4], [-1.6, 2.9, 3.6], [-.9, 1, 6.6]];
function pin(g, c) {
  const shape = () => { g.beginPath(); g.moveTo(17, 42); g.bezierCurveTo(14, 34, 3, 28, 3, 17); g.arc(17, 17, 14, Math.PI, 0); g.bezierCurveTo(31, 28, 20, 34, 17, 42); g.closePath(); }, weak = c === PIN[.5] || c === PIN[.25]; shape(); stroke(g, '#0a1011', weak ? 5 : 4); fill(g, weak ? '#1a2221' : c); stroke(g, weak ? c : '#fff', weak ? 2.4 : 1.6);      // weak signs: a dark pin with a pale rim, so that they stay behind the others
  g.lineCap = 'round'; const ink = weak ? c : c === PIN[1] ? '#221a05' : '#fff'; for (const [a, b, y] of FUNNEL) { g.beginPath(); g.moveTo(17 + a, 17.5 + y); g.lineTo(17 + b, 17.5 + y); stroke(g, ink, 2.1); }
}
// NOAA's odds for a storm: a small dark sign with a number, and in front of it what the number is about. The dark ground keeps it readable on every color of the radar picture.
const ABOUT = {
  tor: g => { for (const [a, b, y] of FUNNEL) { g.beginPath(); g.moveTo(11.5 + a * .72, 12 + y * .72); g.lineTo(11.5 + b * .72, 12 + y * .72); g.stroke(); } },
  hail: g => { for (const [x, y, r] of [[8, 9, 2.4], [14.4, 11.4, 2.4], [9.4, 15.6, 2.4]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); } },
  wind: g => { g.beginPath(); g.moveTo(5.5, 9.6); g.lineTo(13, 9.6); g.arc(13, 7.8, 1.8, Math.PI / 2, -Math.PI * .9, true); g.moveTo(5.5, 12.8); g.lineTo(15.4, 12.8); g.arc(15.4, 14.7, 1.9, -Math.PI / 2, Math.PI * .9); g.moveTo(5.5, 16); g.lineTo(11, 16); g.stroke(); },
};
const sign = (c, by, loud, h) => g => { g.beginPath(); g.roundRect(2, 2, 44, h - 4, 6); stroke(g, '#0a1011', 3.4); fill(g, loud ? c : '#101819'); stroke(g, c, 1.6); g.lineCap = 'round'; g.lineWidth = 1.7; g.strokeStyle = g.fillStyle = loud ? '#14100a' : c; g.translate(0, h / 2 - 12); ABOUT[by](g); };
const smooth = r => { const n = r.length - 1; if (n < 8) return r; const p = r.slice(0, n).map((q, i) => { const a = r[(i + n - 1) % n], b = r[(i + 1) % n]; return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4]; }); return [...p, p[0]]; };      // the outlines come in steps of half a mile
export const OUTLINED = [6, 4, 0, 0, 0, 0], TAGGED = [8, 6, 0, 0, 0, 0];      // from which zoom on a storm gets its outline and its sign, by the level of its odds
// Where the signs stand is decided here, not by the map: the storm with the highest number chooses first, beside the pins of the tornado finder and the signs already there. So it never loses its number to another one, and the wind particles know which places to leave free. With the next picture a sign stays on its side of the storm as long as there is room, or it would hop about.
const SIDES = { bottom: [.45, -.4], 'bottom-left': [1.5, -.4], 'bottom-right': [-.6, -.4], left: [1.9, .2], right: [-1, .2], top: [.45, .5] }, TEXT = [13, 13, 14.5, 14.5, 17, 17];      // which part of the number is at the top of the storm, how far off (in heights of the letters), and how high they are
let signs = [], seats = [], pins = [], at = 0, ruler = null, mine = null;      // mine: where the blue dot is
const long = (t, px) => { ruler = ruler || document.createElement('canvas').getContext('2d'); ruler.font = `${px}px "${BOLD[0]}"`; return ruler.measureText(t).width; };
const signBox = (s, side) => { const T = TEXT[s.level], [x, y] = SIDES[side], w = long(s.text, T), h = 1.2 * T, l = x * T - (/^(bottom|top)$/.test(side) ? w / 2 : /right$/.test(side) ? w : 0), t = y * T - (/^bottom/.test(side) ? h : side === 'top' ? 0 : h / 2); return [l - 20, t - 4, l + w + 6, t + h + 5]; };
const PINS = [[.4, .66, 12], [.5, .8, 13], [.72, 1.05, 16]], pinned = level => PINS[level < 1 ? 0 : level < 2 ? 1 : 2], bySign = (a, b, c) => ['step', ['get', 'level'], a, 1, b, 2, c];      // the pins of faint and weak signs, of rotation, and of a likely tornado: how large they are when the map is far away and when it is close, and how high their numbers are
const pinSize = (level, z) => { const [a, b] = pinned(level); return a + (b - a) * Math.min(1, Math.max(0, (z - 4) / 5)); }, pinBoxes = (p, z) => { const k = pinSize(p.level, z), T = pinned(p.level)[2], a = 1.1 * T - 2, b = a + 4 + Math.max(long(p.p + '%', T), p.ef ? long(p.ef, .82 * T) : 0, p.wide ? long(p.wide, .82 * T) : 0), n = p.ef ? p.wide ? 2 : 1 : 0; return [[-15 * k, -42 * k, 15 * k, -8 * k], ...(p.level > 1 || z >= 7.5 ? [[p.left ? -b : a, [-2.2, -2.7, -3.1][n] * T, p.left ? -a : b, [-1, -.5, -.1][n] * T]] : [])]; };
const shift = (b, q) => [b[0] + q.x, b[1] + q.y, b[2] + q.x, b[3] + q.y], cover = (b, L) => L.reduce((n, o) => n + Math.max(0, Math.min(b[2], o[2]) - Math.max(b[0], o[0])) * Math.max(0, Math.min(b[3], o[3]) - Math.max(b[1], o[1])), 0) / ((b[2] - b[0]) * (b[3] - b[1]));
// The number of a pin stands to its right, or to its left where another pin, the number of a surer one or the blue dot of your own place is in the way. No pin goes without: the map itself would let the number of a weaker one push out that of the surest. Says whether one has changed sides.
function aside(map) {
  const z = map.getZoom(), on = p => { const q = map.project([p.lon, p.lat]); return pinBoxes(p, z).map(b => shift(b, q)); }, B = pins.map(p => on(p)[0]); let turned = false; if (mine) B.push(shift([-12, -12, 12, 12], map.project(mine)));
  pins.forEach((p, i) => {
    const L = B.filter((b, k) => k !== i), hit = left => { const b = on({ ...p, left })[1]; return b ? cover(b, L) : 0; }, [r, l] = [hit(false), hit(true)], left = p.left ? r > .02 && r > l - .05 : r > .05 && r > l + .05;      // not back and forth with every little step
    if (left !== !!p.left) { p.left = left; turned = true; } B.push(...on(p).slice(1));
  }); return turned;
}
function drawPins(map) { put(map, 'tornado', [...pins.filter(s => s.trail.length > 1).map(s => feat({ type: 'LineString', coordinates: s.trail }, { c: PIN[s.level] })), ...pins.map(s => pt(s.lon, s.lat, { i: s.i, level: s.level, p: s.p, ef: s.ef || '', wide: s.wide || '', left: !!s.left }))]); }
function seat(map) {
  const z = map.getZoom(), had = new Map(z === at ? seats.map(q => [q.s.id, q.side]) : []), P = pins.flatMap(p => pinBoxes(p, z).map(b => shift(b, map.project([p.lon, p.lat])))), T = [], out = []; at = z;
  for (const s of signs) {
    if (z < TAGGED[s.level]) continue; const q = map.project(s.top); let best = null; Object.keys(SIDES).forEach((side, i) => { const box = signBox(s, side), b = shift(box, q), t = cover(b, T), p = cover(b, P), c = 3 * t + 3 * p + i * .02 - (had.get(s.id) === side ? .15 : 0); if (!best || c < best.c) best = { s, side, box, b, t, p, c }; });
    if (best.t > .25 || s.level < 2 && best.p > .4) continue; T.push(best.b); out.push(best);                  // no room: it comes when the map is closer
  } return out;
}
// The signs have a source of their own: when the map comes closer, only they are set anew. Each picture is as high as its letters need it, and only its width is stretched, or the drawing in it would be bent.
function drawSigns(map) {
  seats = seat(map); put(map, 'signs', seats.map(({ s, side }) => {
    const pic = `odd-${s.by}-${s.level}`, h = Math.round(3.6 * TEXT[s.level] + 27) / 3; picture(map, pic, 48, h, sign(s.c, s.by, s.level > 3, h), r => ({ stretchX: [[27 * r, 38 * r]], content: [20 * r, 4 * r, 43 * r, (h - 4) * r] })); return pt(s.top[0], s.top[1], { id: s.id, pic, side, l: s.level, p: s.p, text: s.text });
  }));
}
export function setOdds(map, list) {                               // [{ id, by, p: 23.4, level: 0-5, c, text: '23%', ring: [[lon, lat], …] }], the highest number first
  signs = list.map(s => { const ring = smooth(smooth(s.ring)); return { ...s, ring, top: ring.reduce((a, b) => b[1] > a[1] ? b : a) }; }); put(map, 'odds', signs.map(s => feat({ type: 'LineString', coordinates: s.ring }, { c: s.c, l: s.level, p: s.p }))); drawSigns(map);
}
// The places on screen, [x0, y0, x1, y1], where a sign or a pin has to stay readable.
export const gaps = map => { const z = map.getZoom(); return [...seats.map(({ s, box }) => shift(box, map.project(s.top))), ...pins.flatMap(p => { const q = map.project([p.lon, p.lat]); return pinBoxes(p, z).map(b => shift(b, q)); })]; };
function icons(map) {
  const mk = (id, w, h, draw) => picture(map, id, w, h, draw);
  mk('cell', 16, 16, g => { g.beginPath(); g.arc(8, 8, 4, 0, 7); fill(g, '#fff'); stroke(g, '#0a1011', 2); });
  mk('meso', 26, 26, g => { g.beginPath(); g.arc(13, 13, 8.5, 0, 7); stroke(g, '#0a1011', 5.5); stroke(g, '#ffe24a', 2.8); });
  mk('tvs', 26, 26, g => { g.beginPath(); g.moveTo(3, 4); g.lineTo(23, 4); g.lineTo(13, 23); g.closePath(); stroke(g, '#0a1011', 4); fill(g, '#ff2e2e'); stroke(g, '#fff', 1.6); });
  mk('hail', 22, 22, g => { g.beginPath(); g.moveTo(11, 3); g.lineTo(20, 19); g.lineTo(2, 19); g.closePath(); stroke(g, '#0a1011', 4.500); fill(g, '#2fe07c'); });
  mk('site', 18, 18, g => { g.beginPath(); g.arc(9, 9, 5, 0, 7); fill(g, '#101819'); stroke(g, '#f2d493', 2); });
  mk('site-on', 22, 22, g => { g.beginPath(); g.arc(11, 11, 7, 0, 7); fill(g, '#f2d493'); stroke(g, '#101819', 2.500); });
  mk('home', 22, 22, g => { g.beginPath(); g.arc(11, 11, 6.500, 0, 7); fill(g, '#fff'); stroke(g, '#101819', 2.500); g.beginPath(); g.arc(11, 11, 2.600, 0, 7); fill(g, '#101819'); });
  mk('me', 26, 26, g => { g.beginPath(); g.arc(13, 13, 8, 0, 7); fill(g, '#fff'); g.beginPath(); g.arc(13, 13, 6, 0, 7); fill(g, '#2f8cff'); });
  mk('car', 40, 40, g => { g.beginPath(); g.moveTo(20, 4); g.lineTo(33, 34); g.lineTo(20, 27.500); g.lineTo(7, 34); g.closePath(); stroke(g, '#0a1011', 7); stroke(g, '#fff', 4); fill(g, '#2f8cff'); });
  for (const [k, c] of Object.entries(PIN)) mk('tor-' + k, 34, 44, g => pin(g, c));
  const lsr = (id, bg, t, fg = '#0a1011') => mk('lsr-' + id, 22, 22, g => { g.beginPath(); g.roundRect(2, 2, 18, 18, 5); fill(g, bg); stroke(g, '#0a1011', 1.8); g.fillStyle = fg; g.font = '600 14px "Barlow Condensed SemiBold"'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 11, 11.800); });
  lsr('T', '#ff4a3d', 'T', '#fff'); lsr('H', '#2fd57c', 'H'); lsr('W', '#ffb422', 'W'); lsr('F', '#4fb8ff', 'F'); lsr('S', '#e6eefc', 'S'); lsr('O', '#a9b8b6', '•');
}

export function install(map) {
  icons(map); let was = 0; const look = far => { const z = map.getZoom(), t = pins.length > (mine ? 0 : 1) && (!far || Math.abs(z - was) > far) && (was = z, aside(map)); if (t) drawPins(map); if (signs.length && (t || (far ? Math.abs(z - at) > far : z !== at))) drawSigns(map); }; map.on('zoom', () => look(.3)); map.on('moveend', () => look(0));
  const src = id => map.addSource(id, { type: 'geojson', data: EMPTY, tolerance: 0.2 });
  ['spc', 'md', 'warn', 'cells', 'tracks', 'lsr', 'obs', 'sites', 'rings', 'places', 'me', 'slice', 'focus', 'torsize', 'tornado', 'odds', 'signs', 'paths', 'ways', 'past'].forEach(src);
  const add = (id, type, source, paint, o = {}) => map.addLayer({ id, type, source, paint, ...o }, o.before || 'under-labels');
  const line = { 'line-join': 'round', 'line-cap': 'round' };

  add('spc-fill', 'fill', 'spc', { 'fill-color': ['get', 'fill'], 'fill-opacity': ['get', 'o'] }, { before: 'over-radar' });
  add('spc-line', 'line', 'spc', { 'line-color': ['get', 'stroke'], 'line-width': 2.2 }, { layout: line, filter: ['!', ['has', 'cig']] });
  add('spc-cig', 'line', 'spc', { 'line-color': '#fff', 'line-width': 2, 'line-dasharray': [2, 1.6] }, { filter: ['has', 'cig'] });
  // Watches are lists of counties, so they are drawn by colouring the base map's counties.
  map.addLayer({ id: 'watch-fill', type: 'fill', source: 'base', 'source-layer': 'cty', minzoom: 3, filter: ['==', ['get', 'f'], -1], paint: { 'fill-color': '#f00', 'fill-opacity': .11 } }, 'over-radar');
  map.addLayer({ id: 'watch-line', type: 'line', source: 'base', 'source-layer': 'cty', minzoom: 3, filter: ['==', ['get', 'f'], -1], paint: { 'line-color': '#f00', 'line-opacity': .38, 'line-width': Z(4, .5, 9, 1.3) } }, 'under-labels');
  add('rings-l', 'line', 'rings', { 'line-color': '#dfe8e6', 'line-opacity': .4, 'line-width': 1, 'line-dasharray': [3, 3] });
  add('md-x', 'line', 'md', { 'line-color': '#0a1011', 'line-width': 5, 'line-opacity': .6 }, { layout: line });
  add('md-l', 'line', 'md', { 'line-color': '#7ec8ff', 'line-width': 2.2, 'line-dasharray': [3, 1.5] });
  add('warn-fill', 'fill', 'warn', { 'fill-color': ['get', 'c'], 'fill-opacity': .1 }, { layout: { 'fill-sort-key': ['get', 'p'] } });
  add('focus-l', 'line', 'focus', { 'line-color': '#fff', 'line-width': ['coalesce', ['get', 'w'], 9], 'line-opacity': .95 }, { layout: line });
  add('warn-x', 'line', 'warn', { 'line-color': '#0a1011', 'line-width': ['+', ['get', 'w'], 3], 'line-opacity': .75 }, { layout: { ...line, 'line-sort-key': ['get', 'p'] } });
  add('warn-l', 'line', 'warn', { 'line-color': ['get', 'c'], 'line-width': ['get', 'w'] }, { layout: { ...line, 'line-sort-key': ['get', 'p'] } });
  // The paths of tornadoes: possible ones broken, with the strip a real one most likely ran in, surveyed ones as solid lines. 'ways' holds those of the storms going on now, which are drawn anew with every picture, 'paths' the others, and 'past' what was looked up in the archive.
  const is = (...k) => ['in', ['get', 'k'], ['literal', k]], shade = m => ['*', ['get', 'o'], m], thick = (a, b, c = 0) => ['interpolate', ['linear'], ['zoom'], 4, ['match', ['get', 'k'], 'rest', a * .6 + c, 'tick', a * .8 + c, 'cone', 1.2 + c, a + c], 9, ['match', ['get', 'k'], 'rest', b * .55 + c, 'tick', b * .6 + c, 'cone', 2 + c, b + c]];
  for (const s of ['paths', 'ways']) {
    add(s + '-f', 'fill', s, { 'fill-color': ['get', 'c'], 'fill-opacity': shade(['match', ['get', 'k'], 'cone', .07, .2]) }, { filter: is('band', 'cone') });
    add(s + '-x', 'line', s, { 'line-color': '#0a1011', 'line-width': thick(1.7, 3.4, 2.2), 'line-opacity': shade(.6) }, { filter: is('core', 'rest', 'real', 'tick', 'cone'), layout: line });
    add(s + '-e', 'line', s, { 'line-color': ['get', 'c'], 'line-width': 1, 'line-opacity': shade(.55) }, { filter: is('band'), layout: line }); add(s + '-o', 'line', s, { 'line-color': ['get', 'c'], 'line-width': Z(4, 1.2, 9, 1.8), 'line-opacity': .9, 'line-dasharray': [2.6, 2] }, { filter: is('cone') });
    add(s + '-r', 'line', s, { 'line-color': ['get', 'c'], 'line-width': thick(1.7, 3.4), 'line-opacity': shade(.9), 'line-dasharray': [1.5, 2.2] }, { filter: is('rest') }); add(s + '-c', 'line', s, { 'line-color': ['get', 'c'], 'line-width': thick(1.7, 3.4), 'line-opacity': shade(1), 'line-dasharray': [2.4, 1.2] }, { filter: is('core') });
    add(s + '-l', 'line', s, { 'line-color': ['get', 'c'], 'line-width': thick(2.2, 4.4), 'line-opacity': shade(1) }, { filter: is('real', 'tick'), layout: line });
  }
  add('past-x', 'line', 'past', { 'line-color': '#0a1011', 'line-width': Z(4, 2.4, 9, 6), 'line-opacity': .55 }, { filter: is('real'), layout: line }); add('past-l', 'line', 'past', { 'line-color': ['get', 'c'], 'line-width': Z(4, 1.2, 9, 3.6) }, { filter: is('real'), layout: { ...line, 'line-sort-key': ['get', 'p'] } });
  add('past-d', 'circle', 'past', { 'circle-color': ['get', 'c'], 'circle-radius': Z(4, 1.7, 9, 5), 'circle-stroke-color': '#0a1011', 'circle-stroke-width': Z(4, .5, 9, 1.4) }, { filter: is('dot'), layout: { 'circle-sort-key': ['get', 'p'] } });
  const from = L => ['>=', ['zoom'], ['at', ['get', 'l'], ['literal', L]]], shape = k => ['==', ['geometry-type'], k], width = m => ['+', ['at', ['get', 'l'], ['literal', [1, 1.5, 1.9, 2.3, 2.7, 3.1]]], m];
  add('odds-x', 'line', 'odds', { 'line-color': '#0a1011', 'line-width': width(2.4), 'line-opacity': ['case', ['>', ['get', 'l'], 0], .7, .4] }, { filter: from(OUTLINED), layout: { ...line, 'line-sort-key': ['get', 'p'] } });
  add('odds-l', 'line', 'odds', { 'line-color': ['get', 'c'], 'line-width': width(0) }, { filter: from(OUTLINED), layout: { ...line, 'line-sort-key': ['get', 'p'] } });
  add('tracks-x', 'line', 'tracks', { 'line-color': '#0a1011', 'line-width': 3.6, 'line-opacity': .6 }, { minzoom: 5.5, layout: line });
  add('tracks-l', 'line', 'tracks', { 'line-color': '#fff', 'line-width': 1.500 }, { minzoom: 5.5, layout: line });
  // How wide a likely tornado would be, to scale: broken lines around the range that holds 2 of 3, and the best guess in between. From further out the mark itself would cover it
  add('size-f', 'fill', 'torsize', { 'fill-color': ['get', 'c'], 'fill-opacity': Z(10, 0, 11, .16) }, { minzoom: 10 }); add('size-x', 'line', 'torsize', { 'line-color': '#0a1011', 'line-width': 3.8, 'line-opacity': Z(10, 0, 11, .55) }, { minzoom: 10 }); add('size-l', 'line', 'torsize', { 'line-color': ['get', 'c'], 'line-width': 1.4, 'line-opacity': Z(10, 0, 11, 1) }, { minzoom: 10, filter: is('mid') }); add('size-r', 'line', 'torsize', { 'line-color': ['get', 'c'], 'line-width': 2, 'line-opacity': Z(10, 0, 11, 1), 'line-dasharray': [3, 2] }, { minzoom: 10, filter: is('hi', 'lo') });
  add('tor-x', 'line', 'tornado', { 'line-color': '#0a1011', 'line-width': 5.4, 'line-opacity': .6 }, { filter: ['==', ['geometry-type'], 'LineString'], layout: line }); add('tor-l', 'line', 'tornado', { 'line-color': ['get', 'c'], 'line-width': 2.6, 'line-dasharray': [1.6, 1.4] }, { filter: ['==', ['geometry-type'], 'LineString'] });
  add('slice-x', 'line', 'slice', { 'line-color': '#0a1011', 'line-width': 6 }, { layout: line }); add('slice-l', 'line', 'slice', { 'line-color': '#f2d493', 'line-width': 3 }, { layout: line });

  const sym = (id, source, layout, paint = {}, o = {}) => map.addLayer({ id, type: 'symbol', source, layout, paint, ...o }, 'top');
  const halo = { 'text-color': '#fff', 'text-halo-color': '#0a1011', 'text-halo-width': 1.6 };
  // Airport weather, under everything else that can be tapped. From further away some of them are only dots, or not there at all. Where something is in the way of the numbers, they go above or below, away from the barb, or to the other side.
  const seen = ['<=', ['get', 'z'], ['zoom']], size = Z(3, .8, 8, 1), beside = (...L) => ['literal', L.flatMap(a => [a, { left: [.72, 0], right: [-.72, 0], top: [0, .6], bottom: [0, -.6] }[a]])], grey = ['case', ['get', 'late'], .5, 1];
  sym('obs-d', 'obs', { 'icon-image': ['get', 'c'], 'icon-size': .6, 'icon-allow-overlap': true }, { 'icon-opacity': grey }, { filter: ['all', ['!', seen], ['<=', ['get', 'dot'], ['zoom']]] });
  sym('obs-b', 'obs', { 'icon-image': ['get', 'b'], 'icon-rotate': ['get', 'dir'], 'icon-rotation-alignment': 'map', 'icon-anchor': 'bottom', 'icon-size': size, 'icon-allow-overlap': true, 'icon-ignore-placement': true }, { 'icon-opacity': grey }, { filter: ['all', ['has', 'b'], seen] });
  sym('obs-c', 'obs', { 'icon-image': ['get', 'c'], 'icon-size': size, 'icon-allow-overlap': true, 'text-field': ['format', ...Object.entries(TINT).flatMap(([k, c]) => [['get', k], { 'text-color': c }])], 'text-font': BOLD, 'text-size': Z(3, 11, 8, 14), 'text-line-height': 1,
    'text-variable-anchor-offset': ['match', ['get', 'side'], 'en', beside('left', 'top', 'right', 'bottom'), 'es', beside('left', 'bottom', 'right', 'top'), 'wn', beside('right', 'top', 'left', 'bottom'), beside('right', 'bottom', 'left', 'top')], 'text-justify': 'auto', 'text-optional': true, 'text-padding': 0, 'symbol-sort-key': ['get', 'rank'] }, { ...halo, 'icon-opacity': grey, 'text-opacity': grey }, { filter: seen });
  sym('md-t', 'md', { 'text-field': ['get', 'n'], 'text-font': BOLD, 'text-size': 14 }, { ...halo, 'text-color': '#bfe4ff' });
  sym('sites-i', 'sites', { 'icon-image': ['case', ['get', 'on'], 'site-on', 'site'], 'icon-allow-overlap': true, 'text-field': ['step', ['zoom'], '', 5, ['get', 'id']], 'text-font': BOLD, 'text-size': 12.5, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true, 'symbol-sort-key': ['case', ['get', 'on'], 0, 1] }, { ...halo, 'text-color': '#f2d493', 'icon-opacity': Z(8.5, 1, 10, .55) });
  sym('cells-i', 'cells', { 'icon-image': ['get', 'i'], 'icon-allow-overlap': true, 'icon-size': Z(5, .75, 9, 1.1), 'text-field': ['step', ['zoom'], '', 7.500, ['get', 'n']], 'text-font': BOLD, 'text-size': 12.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true, 'symbol-sort-key': ['get', 's'] }, halo, { minzoom: 5 });
  sym('lsr-i', 'lsr', { 'icon-image': ['concat', 'lsr-', ['get', 'k']], 'icon-allow-overlap': true, 'icon-size': Z(3, .6, 8, 1), 'symbol-sort-key': ['get', 's'] });
  for (const s of ['paths', 'ways']) sym(s + '-d', s, { 'icon-image': 'lsr-T', 'icon-allow-overlap': true, 'icon-size': Z(5, .5, 9, .85) }, { 'icon-opacity': ['get', 'o'] }, { filter: is('dot'), minzoom: 5.5 });
  const off = (...L) => ['literal', [1, 7].flatMap(k => L.flatMap(a => [a, [(/left/.test(a) ? .6 : /right/.test(a) ? -.6 : 0) * k, (/top/.test(a) ? .5 : /bottom/.test(a) ? -.5 : 0) * k]]))];      // d, how the line runs (lean): the name goes to the side of it, not on top. Where a mark of the AI with its numbers is in the way, it goes farther out
  for (const s of ['past', 'paths', 'ways']) sym(s + '-i', s, { 'text-field': ['get', 'text'], 'text-font': BOLD, 'text-size': ['match', ['get', 'k'], 'hour', 13, 15], 'text-variable-anchor-offset': ['match', ['get', 'd'], 0, off('bottom', 'top', 'left', 'right'), 1, off('top-left', 'bottom-right', 'right', 'left'), 3, off('bottom-left', 'top-right', 'left', 'right'), off('left', 'right', 'bottom', 'top')], 'text-justify': 'auto', 'symbol-sort-key': ['-', ['get', 'p']], 'text-padding': 1 }, { ...halo, 'text-color': ['get', 'c'], 'text-opacity': ['max', .75, ['get', 'o']], 'text-halo-width': 1.9 }, { filter: ['all', is('lab', 'hour'), ['>=', ['zoom'], ['get', 'z']]] });
  sym('places-i', 'places', { 'icon-image': 'home', 'icon-allow-overlap': true, 'text-field': ['step', ['zoom'], '', 6, ['get', 'n']], 'text-font': BOLD, 'text-size': 14, 'text-offset': [0, .9], 'text-anchor': 'top', 'text-optional': true }, halo);
  sym('odds-i', 'signs', { 'icon-image': ['get', 'pic'], 'icon-text-fit': 'both', 'icon-text-fit-padding': [0, 1, 1, 0], 'text-field': ['get', 'text'], 'text-font': BOLD, 'text-size': ['at', ['get', 'l'], ['literal', TEXT]], 'text-anchor': ['get', 'side'], 'text-offset': ['match', ['get', 'side'], ...Object.entries(SIDES).slice(1).flatMap(([k, o]) => [k, ['literal', o]]), ['literal', SIDES.bottom]], 'text-allow-overlap': true, 'icon-allow-overlap': true, 'symbol-sort-key': ['get', 'p'] }, { 'text-color': ['case', ['>', ['get', 'l'], 3], '#14100a', '#fff'] }, { filter: from(TAGGED) });
  const said = ['case', ['==', ['get', 'ef'], ''], ['format', ['concat', ['get', 'p'], '%']], ['format', ['concat', ['get', 'p'], '%\n'], {}, ['concat', ['get', 'ef'], ['case', ['==', ['get', 'wide'], ''], '', '\n'], ['get', 'wide']], { 'font-scale': .82 }]];      // how sure, and below it how strong and how wide
  sym('tor-i', 'tornado', { 'icon-image': ['concat', 'tor-', ['get', 'level']], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 4, bySign(...PINS.map(p => p[0])), 9, bySign(...PINS.map(p => p[1]))],
    'text-field': ['step', ['zoom'], ['case', ['>', ['get', 'level'], 1], said, ''], 7.500, said], 'text-font': BOLD, 'text-size': bySign(...PINS.map(p => p[2])), 'text-anchor': ['case', ['get', 'left'], 'right', 'left'], 'text-justify': ['case', ['get', 'left'], 'right', 'left'], 'text-line-height': 1.05, 'text-offset': ['case', ['<', ['get', 'level'], 2], ['case', ['get', 'left'], ['literal', [-1, -1.5]], ['literal', [1, -1.5]]], ['case', ['get', 'left'], ['literal', [-1.1, -1.6]], ['literal', [1.1, -1.6]]]], 'text-allow-overlap': true, 'symbol-sort-key': ['get', 'p'] }, halo, { filter: ['==', ['geometry-type'], 'Point'] });
  sym('me-i', 'me', { 'icon-image': ['coalesce', ['get', 'i'], 'me'], 'icon-rotate': ['coalesce', ['get', 'r'], 0], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true });
}

export const lean = az => ((Math.round((90 - az) / 45) % 4) + 4) % 4;      // how a line runs: 0 west to east, 1 southwest to northeast, 2 south to north, 3 northwest to southeast
export const put = (map, id, features) => { if (id === 'me') mine = features.length ? features[0].geometry.coordinates : null; const s = map.getSource(id); if (s) s.setData(fc(features)); };
export const vis = (map, ids, on) => ids.forEach(i => map.getLayer(i) && map.setLayoutProperty(i, 'visibility', on ? 'visible' : 'none'));

// Which layers a map can carry. view: 'site', 'past' (the scans of a past storm), 'drive' (drive mode, whatever the switches say), 'national', 'satellite', 'model' or 'outlook'.
// Nothing live is drawn over a forecast map or a past storm, and nothing of a past storm over a live map.
const LIVE = ['site', 'national', 'satellite', 'outlook'], SKY = ['site', 'national', 'satellite'], DISH = ['site', 'past', 'national'];
const ON = { warnings: [...LIVE, 'past', 'drive'], watches: SKY, cells: [...SKY, 'past', 'drive'], mds: LIVE, reports: LIVE, lightning: LIVE, sites: DISH, rings: [...DISH, 'drive'], metars: [...SKY, 'past'], tornado: ['site', 'past'], size: ['site', 'past'], odds: [...SKY, 'past'], paths: [...SKY, 'past'], fronts: [...SKY, 'past'] };
export const fits = (key, view) => !ON[key] || ON[key].includes(view);
export function applyLayers(map, view, old = false) {              // old: the storm markers in hand are those of a past storm
  const V = (ids, key, also = true) => vis(map, ids, (view === 'drive' || settings.layers[key]) && fits(key, view) && also);
  V(['warn-fill', 'warn-x', 'warn-l'], 'warnings'); V(['watch-fill', 'watch-line'], 'watches'); V(['cells-i', 'tracks-x', 'tracks-l'], 'cells', !old || view === 'past' || view === 'drive'); V(['md-x', 'md-l', 'md-t'], 'mds');
  V(['lsr-i'], 'reports'); vis(map, ['ltg'], fits('lightning', view)); V(['obs-d', 'obs-b', 'obs-c'], 'metars'); V(['tor-i', 'tor-x', 'tor-l'], 'tornado'); V(['size-f', 'size-x', 'size-l', 'size-r'], 'size', settings.layers.tornado); V(['odds-x', 'odds-l', 'odds-i'], 'odds'); V(['front-x', 'front-d', 'front-l', 'front-f', 'front-h'], 'fronts'); vis(map, [...['paths', 'ways'].flatMap(s => ['f', 'e', 'o', 'x', 'r', 'c', 'l', 'd', 'i'].map(k => `${s}-${k}`)), 'past-x', 'past-l', 'past-d', 'past-i'], fits('paths', view));      // one path can be looked at while the switch is off, so that is up to paths.js
  V(['sites-i'], 'sites'); V(['rings-l'], 'rings'); V(['county', 'cname'], 'counties'); V(['road1', 'road1x', 'road2', 'road3', 'shield'], 'roads');
}

// An airport's weather the way weather maps draw it: a circle that fills up with clouds, and a barb that points to where the wind comes from. Its color is white, or tells pilots of low clouds or poor visibility.
const CLOUDS = { MVFR: '#5db4ff', IFR: '#ff5f52', LIFR: '#ff6df2' };
const circled = (color, cover, wind) => g => {
  if (wind) { g.beginPath(); g.arc(12, 12, 9, 0, 7); stroke(g, '#0a1011', 4); if (wind === 'v') g.setLineDash([3, 3.28]); stroke(g, '#fff', 1.5); g.setLineDash([]); }      // a second ring for calm, a broken one for light and variable
  g.beginPath(); g.arc(12, 12, 5, 0, 7); stroke(g, '#0a1011', 5); fill(g, '#101819');
  if (cover > 0) { g.beginPath(); g.moveTo(12, 12); g.arc(12, 12, 5, -Math.PI / 2, (cover / 4 - .5) * Math.PI); fill(g, color); } if (cover === -1) { g.beginPath(); g.moveTo(8.5, 8.5); g.lineTo(15.5, 15.5); g.moveTo(15.5, 8.5); g.lineTo(8.5, 15.5); stroke(g, color, 1.8); }
  g.beginPath(); g.arc(12, 12, 5, 0, 7); stroke(g, cover === null ? '#9aa9a7' : color, 1.8);
};
const barb = five => g => {                                        // five: the wind in steps of 5 kt. A triangle is 50, a long line 10, a short one 5
  const x = 15, tip = 4, P = [[[x, 28], [x, tip]]], T = []; let y = tip, n = Math.min(five, 24); for (; n >= 10; n -= 10) { T.push([[x, y], [x + 9, y + 1], [x, y + 6]]); y += 7; } if (T.length) y += 1; for (; n >= 2; n -= 2) { P.push([[x, y], [x + 9, y - 3]]); y += 4.2; } if (n) { if (y === tip) y += 4.2; P.push([[x, y], [x + 4.8, y - 1.6]]); }
  const draw = (c, w) => { g.lineCap = 'round'; for (const L of [...P, ...T.map(t => [...t, t[0]])]) { g.beginPath(); L.forEach(([a, b], i) => i ? g.lineTo(a, b) : g.moveTo(a, b)); if (L.length > 2) fill(g, c); stroke(g, c, w); } }; draw('#0a1011', 4.4); draw('#fff', 1.7);
};
export function setObs(map, list) {                                // [{ id, lat, lon, z, rank, late, cover, cat, kt, dir, side, text: { t: '72', … } }]
  put(map, 'obs', list.map(o => {
    const five = o.dir === null ? 0 : Math.round(o.kt / 5), wind = o.kt === null ? '' : o.kt < 1 ? '0' : o.dir === null ? 'v' : '', c = `ob${o.cat || ''} ${o.cover}${wind}`, b = o.dir !== null && o.kt ? 'barb' + five : null; picture(map, c, 24, 24, circled(CLOUDS[o.cat] || '#fff', o.cover, wind)); if (b) picture(map, b, 30, 34, barb(five));
    const p = { at: o.id, z: o.z[0], dot: o.z[1], rank: o.rank, late: o.late, side: o.side, c, ...(b ? { b, dir: o.dir } : {}) }, K = Object.keys(TINT).filter(k => o.text[k]); for (const k in TINT) p[k] = o.text[k] ? o.text[k] + (k === K[K.length - 1] ? '' : '\n') : ''; return pt(o.lon, o.lat, p);
  }));
}

export function setTornado(map, list) {                            // [{ i: its rank, lat, lon, level, p, ef: '~EF3 · 150 mph' or '', wide: '100–900 yd wide' or '', size: { yards, lo, hi } or null, trail: [[lon, lat], …] }], the surest first
  put(map, 'torsize', list.flatMap(s => s.size ? [['hi', s.size.hi], ['mid', s.size.yards], ['lo', s.size.lo]].map(([k, y]) => feat({ type: 'Polygon', coordinates: [circle(s.lat, s.lon, y * .9144 / 2, 48)] }, { k, c: PIN[s.level] })) : []));
  if (pins.length && !list.length) at = 0; pins = list; aside(map); drawPins(map); if (signs.length) drawSigns(map);      // without the pins every sign goes back to its best place
}
export function setSites(map, sites, on) { put(map, 'sites', sites.map(s => pt(s[4], s[3], { id: s[0], on: s[0] === on }))); }
export function setRings(map, lat, lon, miles = [50, 100, 150]) { put(map, 'rings', miles.map(m => feat({ type: 'LineString', coordinates: circle(lat, lon, m * MI) }))); }

export function setWatches(map, list) {                            // [{ fips: [], c }]
  const pairs = [], all = [];
  for (const w of list) { const f = w.fips.filter(x => !all.includes(x)); if (f.length) { all.push(...f); pairs.push(f, w.c); } }
  for (const [id, prop] of [['watch-fill', 'fill-color'], ['watch-line', 'line-color']]) {
    map.setFilter(id, all.length ? ['in', ['get', 'f'], ['literal', all]] : ['==', ['get', 'f'], -1]);
    map.setPaintProperty(id, prop, pairs.length ? ['match', ['get', 'f'], ...pairs, '#000'] : '#000');
  }
}

export function setCells(map, cells) {
  put(map, 'cells', cells.map(c => pt(c.lon, c.lat, { ...c, i: c.tvs ? 'tvs' : c.meso ? 'meso' : c.size >= 1 ? 'hail' : 'cell', n: c.id, s: -(c.tvs ? 900 : c.meso ? 800 : c.size >= 1 ? 700 : 0) - c.vil })));
  const T = [];
  for (const c of cells) if (c.kt > 4) {
    const to = (c.from + 180) % 360, v = c.kt * KT, line = [[c.lon, c.lat]];
    for (const m of [15, 30, 45, 60]) {
      const p = dest(c.lat, c.lon, to, v * m * 60); line.push(p);
      const a = dest(p[1], p[0], to + 90, 1700), b = dest(p[1], p[0], to - 90, 1700); T.push(feat({ type: 'LineString', coordinates: [a, b] }));
    }
    T.push(feat({ type: 'LineString', coordinates: line }));
  }
  put(map, 'tracks', T);
}
