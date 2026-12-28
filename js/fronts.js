// The weather boundaries on the map: fronts, troughs and drylines, highs and lows, from the surface analysis that forecasters of the Weather Prediction Center draw every three hours.
// frontlogic.js reads the bulletins and works out the lines. Live it is the newest analysis, in a past storm the one nearest to its time.
import { $, net, csv, sleep, clock, settings, saveSettings, desk, radio } from './util.js';
import { inverse } from './geo.js';
import { BOLD } from './mapstyle.js';
import * as ov from './overlays.js';
import * as F from './frontlogic.js';
import { ctx, sheet, overlay } from './app.js';

const MIN = 6e4, HOUR = 60 * MIN, IEM = 'https://mesonet.agron.iastate.edu/cgi-bin/', GONE = 9.8;      // GONE: the zoom from which nothing of it is left on the map
export const TAP = ['front-h', 'front-x'];
const TINT = { cold: '#3f8cff', warm: '#ff4338', mixed: '#c767ff', dry: '#ff9a3c', trough: '#e6b98a' }, EDGE = '#0a1011';
const AROUND = ['center', [0, 0], 'bottom', [0, -.75], 'top', [0, .75], 'right', [-1, 0], 'left', [1, 0], 'bottom-left', [.7, -.5], 'bottom-right', [-.7, -.5], 'top-left', [.7, .5], 'top-right', [-.7, .5]];      // the middle of a high or low is no exact spot, so its letter goes where it covers nothing
const z = t => new Date(t).toISOString().slice(0, 16) + 'Z', Z = (...a) => ['interpolate', ['linear'], ['zoom'], ...a];

// What the page says of each: its name, what it is, and what it means for storms.
const ABOUT = {
  cold: ['Cold front', 'Cooler, drier air pushes in under warm air. It moves toward the side with the triangles.', 'It lifts the warm air ahead of it. Storms along it often grow into a long line, with strong wind as the main danger. Single storms ahead of it are the ones to watch for rotation.', 'Cooler air moves in, toward the triangles'],
  warm: ['Warm front', 'Warm air moves in and slides up over cooler air. It moves toward the side with the half circles.', 'On its cool side there is mostly steady rain or snow. In spring, a storm on the warm front itself finds more spin near the ground, so a tornado is more likely there.', 'Warm air moves in, toward the half circles'],
  still: ['Stationary front', 'Warm and cool air meet here, and neither side wins, so it hardly moves. The triangles point into the warm air, the half circles into the cool air.', 'Storms can follow one another along it over the same places, which can bring flooding.', 'Warm and cool air meet, and it hardly moves'],
  mixed: ['Occluded front', 'A cold front has caught up with a warm front here, and the warm air between them was lifted off the ground. That is common near the center of an older low. It moves toward the side with the symbols.', 'It brings mostly rain or snow. Strong storms are more likely farther along, where the warm air still reaches the ground.', 'A cold front has caught up with a warm front'],
  trough: ['Trough', 'A line of low pressure where the wind turns, without the clear change of air that makes a front.', 'The winds run together along it. On a warm, humid day that can be enough to set off storms. Often nothing happens.', 'Lower pressure, where the wind turns'],
  dry: ['Dryline', 'Humid air from the Gulf ends here, and dry air from the high plains begins. The half circles are on the humid side.', 'On spring afternoons the first storms of the Plains often form along it. They tend to stand apart from each other, and such storms can become supercells. It usually moves east by day and back west at night.', 'Humid air on the side with the half circles, dry air behind'],
  high: ['High pressure', 'The air sinks here, which brings mostly dry and quiet weather with light wind.', '', 'High and low pressure, in millibars, as it would be at sea level'],
  low: ['Low pressure', 'The air rises here, and the wind blows around it counterclockwise. Fronts often start at a low.', 'Storms and wind are most likely near it and along the fronts that start from it.', ''],
};
// A piece of such a line for the page, drawn by the same rules as on the map
function sample(k) {
  if (k === 'high') return `<svg class="pic" viewBox="0 0 58 30"><text x="18" y="23" text-anchor="middle" font-size="23" fill="${HIGH}" stroke="none" style="font-family:var(--c);font-weight:600">H</text><text x="41" y="23" text-anchor="middle" font-size="23" fill="${LOW}" stroke="none" style="font-family:var(--c);font-weight:600">L</text></svg>`;
  const u = 1 / (512 * 2 ** 7), C = Array.from({ length: 21 }, (_, i) => [(3 + i * 2.6) * u, ((k === 'still' ? 15 : 19) + 3 * Math.cos(i / 20 * Math.PI)) * u, i]), d = F.dress(k, C, 7, 1, ([x, y]) => [x, y].map(v => +(v / u).toFixed(1))), way = L => 'M' + L.map(p => p.join(' ')).join('L');
  return `<svg class="pic" viewBox="0 0 58 30">${d.line.map(([c, L]) => `<path d="${way(L)}" stroke="${TINT[c]}" stroke-width="2.4"${k === 'trough' ? ' stroke-dasharray="6 5"' : ''}/>`).join('')}${d.pips.map(([c, L]) => `<path d="${way(L)}" fill="${TINT[c]}" stroke="none"/>`).join('')}${d.arcs.map(L => `<path d="${way(L)}" stroke="${TINT[k]}" stroke-width="2"/>`).join('')}</svg>`;
}
const HIGH = '#6aaeff', LOW = '#ff6a5e';

export class Fronts {
  constructor(map, engine) {
    Object.assign(this, { map, engine, view: null, now: { a: null, at: 0, bad: 0, busy: 0 }, then: null, shown: null, key: '', band: null, box: null });      // now: the newest analysis (a), when it was last asked for, how often that failed in a row. then: the same for the past storm on screen
    map.addSource('front', { type: 'geojson', data: ov.fc([]), tolerance: .1, buffer: 32 });
    const fade = v => Z(8.4, v, GONE - .2, 0), wide = (more = 0) => ['interpolate', ['linear'], ['zoom'], 3, ['+', ['*', ['get', 'w'], .8], more], 7, ['+', ['*', ['get', 'w'], 1.15], more]], is = (...k) => ['in', ['get', 's'], ['literal', k]], layout = { 'line-join': 'round', 'line-cap': 'round' }, add = l => map.addLayer({ source: 'front', maxzoom: GONE, ...l }, 'md-x');
    add({ id: 'front-x', type: 'line', filter: is('line', 'dash', 'arc', 'pip'), layout, paint: { 'line-color': EDGE, 'line-width': wide(2.6), 'line-opacity': fade(.62) } });
    add({ id: 'front-d', type: 'line', filter: is('dash'), paint: { 'line-color': ['get', 'c'], 'line-width': wide(), 'line-opacity': fade(.9), 'line-dasharray': [4, 2.6] } });
    add({ id: 'front-l', type: 'line', filter: is('line', 'arc', 'pip'), layout, paint: { 'line-color': ['get', 'c'], 'line-width': wide(), 'line-opacity': fade(1) } });
    add({ id: 'front-f', type: 'fill', filter: is('pip'), paint: { 'fill-color': ['get', 'c'], 'fill-opacity': fade(1) } });
    map.addLayer({ id: 'front-h', type: 'symbol', source: 'front', maxzoom: GONE, filter: is('mb'), layout: { 'text-field': ['format', ['get', 'n'], {}, '\n', {}, ['get', 'mb'], { 'font-scale': .55 }], 'text-font': BOLD, 'text-size': Z(3, 23, 7, 34), 'text-line-height': .95, 'text-variable-anchor-offset': ['literal', AROUND], 'text-allow-overlap': true, 'text-padding': 0 }, paint: { 'text-color': ['get', 'c'], 'text-halo-color': EDGE, 'text-halo-width': 1.8, 'text-opacity': fade(1) } }, 'town');
    map.on('zoom', () => { if (this.view && (this.band === null || Math.abs(map.getZoom() - this.band) > .3)) this.draw(); });
  }
  show(view) { this.view = !radio && settings.layers.fronts && ov.fits('fronts', view) ? view : null; this.scan(); this.say(); }
  scan() { if (this.view) { this.load(); this.draw(); } }
  moved() { if (this.view) this.draw(); }
  mend() { for (const j of [this.now, this.then]) if (j) { if (j.bad) j.at = 0; j.bad = j.wet = 0; } this.load(); }      // the line is back

  /* ---------- fetching ---------- */
  get job() { if (this.view !== 'past') return this.now; const t = this.engine.archive; if (!this.then || this.then.t !== t) this.then = { t, a: null, at: 0, bad: 0, busy: 0 }; return this.then; }
  // A new analysis is looked for from an hour and a quarter after the time of the next one, every 20 minutes, on mobile data every 40. The one of a past storm does not change any more.
  async load() {
    if (!this.view || navigator.onLine === false) return; const j = this.job, now = Date.now(), old = j === this.then, slow = this.engine.metered, rest = j.bad ? Math.min(20, .4 * 2 ** j.bad) : slow ? 40 : 20;
    if (old && j.done || !old && !F.due(j.a, now) || j.busy && now - j.busy < 2 * MIN || j.at && Math.abs(now - j.at) < rest * MIN) { if (j.a && !j.dry) this.dry(j); return; }
    j.busy = now; try {
      const t = old ? j.t : now, a = t - 1.6 * HOUR, b = t + 5.2 * HOUR, text = await net(`${IEM}afos/retrieve.py?pil=CODSUS&fmt=text&${old ? `limit=99&sdate=${z(a)}&edate=${z(b)}` : 'limit=3'}`, { as: 'text', timeout: 30000, cache: j.bad ? 0 : old && b < now ? 86400 : 300 }), L = F.read(text, t), n = old ? F.pick(L, t) : F.last(L, now);
      if (!n && !(old && F.heard(text))) throw new Error('no analysis'); if (n && !(old && Math.abs(n.t - t) > F.EVERY) && !(j.a && (j.a.t > n.t || j.a.t === n.t && j.a.fine >= n.fine))) { j.a = n; j.dry = j.wet = j.lost = 0; } if (old && b < now) j.done = true; j.bad = 0;
    } catch (e) { j.bad++; if (window.TEST) console.log('fronts:', e.message); } j.at = Date.now(); j.busy = 0; this.draw(); this.say(); if (j.a && !j.dry) this.dry(j);
  }
  // Which of the troughs are drylines, by the airports around them at that hour. There is nothing to ask for where no dryline can be.
  async dry(j) {
    const a = j.a, now = Date.now(); if (j.wet && now - j.wet < Math.min(20, .3 * 2 ** (j.lost || 0)) * MIN) return; j.wet = now; await ctx.obs.list(); const K = ctx.obs.known; if (!K) return; const L = F.around(a.lines, [...K.values()]); if (!L.length) { j.dry = 1; return; }
    for (let i = 0; i < 24 && Object.values(ctx.obs.jobs).some(o => o.busy); i++) await sleep(500); if (this.view === null || j !== this.job) { j.wet = 0; return; }      // the same service has the reports for the map. It answers one question at a time, and turns away the second
    try {
      const T = csv(await net(`${IEM}request/asos.py?station=${L.map(s => s.id.replace(/^K/, '')).join(',')}&data=tmpf,dwpf,drct,sknt&sts=${z(a.t - 40 * MIN)}&ets=${z(a.t + 11 * MIN)}&tz=UTC&report_type=3,4&format=onlycomma&missing=empty&trace=empty`, { as: 'text', timeout: 30000, cache: now - a.t > 6 * HOUR ? 86400 : 600 })), W = F.weather(T, a.t, K), O = a.lines.filter(l => l.k !== 'trough').map(l => l.p);
      if (W.length < Math.min(20, L.length / 4)) throw new Error('too few airports'); let some = false; for (const l of a.lines) if (l.k === 'trough' && (l.D = F.pieces(l.p, W, O))) some = true; j.dry = 1; j.lost = 0; if (some && this.shown === a) { this.key = ''; this.draw(); }
    } catch (e) { j.lost = (j.lost || 0) + 1; if (window.TEST) console.log('fronts:', e.message); if (j.lost > 5) j.dry = 1; }      // without the reports they stay troughs
  }

  /* ---------- drawing ---------- */
  get late() { return this.view !== 'past' && this.now.a && Date.now() - this.now.a.t > F.LATEST; }      // too old to say anything about now
  draw() {
    if (!this.view) return; const m = this.map, zoom = m.getZoom(), a = this.late ? null : this.job.a, b = m.getBounds(), [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], x = this.box, out = !x || w < x[0] || s < x[1] || e > x[2] || n > x[3];
    if (a !== this.shown) { this.shown = a; this.key = ''; this.say(); if (a && !a.lines[0].q) F.join(a.lines, a.fine); } else if (!a) return; if (a && zoom > GONE + .3) return; if (this.band === null || Math.abs(zoom - this.band) > .3) { this.band = Math.round(zoom * 2) / 2; this.key = ''; }      // the symbols keep their size on the screen, so they are set anew every half step of the zoom
    if (this.key && !out) return; this.key = 'drawn'; const pw = e - w, ph = n - s; this.box = [w - pw, s - ph, e + pw, n + ph].map((v, i) => zoom < 4.5 ? [-999, -99, 999, 99][i] : v); ov.put(m, 'front', a ? this.parts(a) : []);
  }
  parts(a) {
    const [w, s, e, n] = this.box, out = [], line = (q, p) => ov.feat({ type: 'LineString', coordinates: q }, p), near = P => { let x0 = 999, y0 = 99, x1 = -999, y1 = -99; for (const [la, lo] of P) { x0 = Math.min(x0, lo); x1 = Math.max(x1, lo); y0 = Math.min(y0, la); y1 = Math.max(y1, la); } return x1 > w - 3 && x0 < e + 3 && y1 > s - 3 && y0 < n + 3; };
    a.lines.forEach((l, i) => {
      if (!near(l.p)) return; const C = l.C || (l.C = F.curve(l.q, a.fine));
      (l.D || [{ dry: false, a: 0, b: l.p.length - 1 }]).forEach((d, q) => {
        const k = d.dry ? 'dry' : l.k, D = F.dress(k, l.D ? F.cut(C, d.a, d.b) : C, this.band, d.dry && d.moist === 'right' ? -1 : 1), p = { i, q, k };
        for (const [c, L] of D.line) out.push(line(L, { ...p, s: k === 'trough' ? 'dash' : 'line', c: TINT[c], w: k === 'trough' ? 1.7 : 2.3 })); if (D.arcs.length) out.push(ov.feat({ type: 'MultiLineString', coordinates: D.arcs }, { ...p, s: 'arc', c: TINT.dry, w: 1.6 }));
        for (const c of new Set(D.pips.map(x => x[0]))) out.push(ov.feat({ type: 'MultiPolygon', coordinates: D.pips.filter(x => x[0] === c).map(x => [x[1]]) }, { ...p, s: 'pip', c: TINT[c], w: .8 }));
      });
    });
    for (const [L, n, c] of [[a.highs, 'H', HIGH], [a.lows, 'L', LOW]]) L.forEach((h, i) => out.push(ov.pt(h.lon, h.lat, { s: 'mb', k: n === 'H' ? 'high' : 'low', n, c, mb: String(h.mb), i }))); return out;
  }

  /* ---------- words ---------- */
  hour(t) { return this.view === 'past' ? `${clock(t, 'date')}, ${clock(t)}` : clock(t, Date.now() - t > 12 * HOUR ? 'day' : 'hm'); }
  // The second line of the switch in Layers
  note() {
    const all = 'Cold fronts, warm fronts, drylines, highs and lows', view = this.view; if (!view) return all; const j = this.job, a = j.a; if (this.late) return `The newest analysis is from ${this.hour(a.t)}, too old to show`; if (a) return `Fronts, drylines, highs and lows as of ${this.hour(a.t)}`;
    if (j.done) return 'The archive has none from the time of this storm'; if (navigator.onLine === false) return 'You are offline, so they did not load'; return j.bad ? 'They did not load. The app keeps trying' : j.at ? 'There is no analysis for this time yet. The app keeps looking' : `${all}. Loading`;
  }
  say() { const e = $('#fr-note'), f = $('#fr-from'); if (e) e.textContent = this.note(); if (f) f.innerHTML = this.from(); }
  from() { const a = this.view && this.shown; return !this.view ? '' : a ? `This one is of <b>${this.hour(a.t)}</b>${this.view === 'past' ? ', the nearest one to this storm' : ''}.` : this.note() + '.'; }      // of which hour the lines on the map are. There are none while the switch is off
  tap(L, at) { const f = L.find(f => f.properties.s === 'mb') || L[0]; if (!f || !this.shown || this.map.getZoom() > GONE - .5) return false; this.open(f.properties, at); return true; }
  open(p, at) {                                                     // p: what was tapped, at: where. Without it, the switch and the key to all symbols
    const a = this.view && this.shown, l = p && a && a.lines[p.i], k = p && p.k, A = p && ABOUT[k], d = k === 'dry' && l && l.D && l.D[p.q], on = () => settings.layers.fronts, near = p && p.mb;
    // A dryline can be 1,000 miles long, and the air is not the same all along it. So the dew points are those at the place of the tap
    const spot = d && at && (d.spots || []).map(s => [inverse(s[0], s[1], at.lat, at.lng).d, s]).sort((a, b) => a[0] - b[0])[0], here = spot && spot[0] < 12e4 ? spot[1].slice(2) : null, td = here || d && d.td;
    const key = `<h3 class="h">What the symbols mean</h3>${['cold', 'warm', 'still', 'mixed', 'dry', 'trough', 'high'].map(q => `<div class="row">${sample(q)}<span class="g"><b>${q === 'high' ? 'High and low' : ABOUT[q][0]}</b><small>${ABOUT[q][3]}</small></span></div>`).join('')}`;
    const from = `<h3 class="h">Where they come from</h3><p>Forecasters of the Weather Prediction Center, a part of the National Weather Service, draw them every three hours. An analysis comes out about an hour and a half after its time. <span${p ? '' : ' id="fr-from"'}>${this.from()}</span></p><p class="mute small" style="margin-top:8px">A line can be 20 to 50 miles off, and between two analyses it moves on. So the lines fade away when you zoom in close.${a && !a.fine ? ' In this analysis the places are rounded to whole degrees, which can add 35 miles.' : ''}</p>`;
    const split = `<p class="mute small" style="margin-top:12px">The analysis does not name drylines. It lists them with the troughs. This app tells them apart by the airport reports on both sides. So it can miss one, above all a short or weak one, or see one where there is none, more so just ahead of a cold front or outside of spring. The real edge can be 30 miles to the side of the line. A dryline that the forecasters did not draw is not on the map either.${d ? ` The dew points come from the airports ${here ? 'around the place you tapped' : 'all along the line'}.` : ''}</p>`;
    const b = p ? sheet(A[0], `<p class="mute">Analysis of ${this.hour(a.t)}</p>${near ? `<p class="num" style="font-size:34px;line-height:1.1;margin:6px 0">${p.mb} mb</p>` : ''}<p style="margin-top:8px">${A[1]}</p>${td ? `<div style="display:flex;gap:10px;margin-top:14px"><div style="flex:1"><span class="mute small">Dew point, humid side</span><b class="num" style="display:block;font-size:28px;line-height:1.2">${td[0]}°</b></div><div style="flex:1"><span class="mute small">Dew point, dry side</span><b class="num" style="display:block;font-size:28px;line-height:1.2">${td[1]}°</b></div></div>` : ''}${A[2] ? `<h3 class="h">What it means for storms</h3><p>${A[2]}</p>` : ''}${d ? split : ''}${from}${key}`, { peek: true })
      : sheet('Weather boundaries', `<button class="row" role="switch" aria-checked="${on()}" data-on="1"><span class="g"><b>Show weather boundaries</b><small>On the radar and satellite maps. Tap a line to read about it</small></span><i class="sw"></i></button>${key}${split}${from}`, { peek: !desk() });
    b.onclick = e => { const o = e.target.closest('[data-on]'); if (!o) return; settings.layers.fronts = !on(); o.setAttribute('aria-checked', on()); overlay(); saveSettings(); };
  }
}
