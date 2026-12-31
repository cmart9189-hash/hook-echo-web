// Tools: reading values, vertical slices, soundings anywhere, storm motion, and past storms.
import { $, $$, esc, clock, dayClock, clamp, settings, saveSettings, store, toast, web, desk, say } from './util.js';
import { inverse, dest, compass, MI, KT, FT, RAD } from './geo.js';
import { lut, table, N, show, reads, product } from './palettes.js';
import * as ov from './overlays.js';
import { MODELS } from './models.js';
import { FIELDS } from './modelfields.js';
import { room, wide } from './paths.js';
import { S, ctx, sheet, closeSheet, setSite, setSource, setInspect, nearest, savePlaces, opts, paint, tab, goLive, falling, readable } from './app.js';

const act = (x, i, n, s) => `<button class="row" data-x="${x}"><svg><use href="#i-${i}"/></svg><span class="g"><b>${n}</b>${s ? `<small>${s}</small>` : ''}</span></button>`;
const town = (lat, lng) => { let b = null, d = 9e9; for (const t of ctx.towns) { const q = (t[3] - lat) ** 2 + ((t[2] - lng) * .77) ** 2; if (q < d) { d = q; b = t; } } return b && { n: b[0], s: b[1], d: Math.sqrt(d) * 111, az: inverse(b[3], b[2], lat, lng).az }; };
export const nearby = (lat, lng) => { const t = town(lat, lng); return !t ? 'This spot' : t.d < 3 ? `${t.n}, ${t.s}` : `${Math.round(t.d / 1.609)} mi ${compass(t.az)} of ${t.n}, ${t.s}`; };

export function openTools(at) {
  const c = at || ctx.map.getCenter(), t = town(c.lat, c.lng), near = t ? t.d < 3 ? `${t.n}, ${t.s}` : `${Math.round(t.d / 1.609)} mi ${compass(t.az)} of ${t.n}` : 'This spot', v = at && at.v, m = at && at.m && ctx.models.shown, dish = S.src === 'site' || S.src === 'national', then = S.src === 'site' && S.tab !== 'outlook' && ctx.engine.archive ? ctx.odds.time()[0] : null, close = at && nearest(c.lat, c.lng, 1, then || undefined).s[0];
  const id = at && at.id || ctx.engine.drawn, w = v && v.v !== null && id === 'TYPE' ? falling(v, c.lat, c.lng)[0] : '';
  const b = sheet(at ? near : 'Tools', `${v && v.v !== null ? `<p style="margin-bottom:6px"><b class="num" style="font-size:24px">${w || reads(id, v)}</b> <span class="mute">${w ? show('TYPE', v.v) : product(id).name.toLowerCase()}, ${id === 'TOP' ? '' : (Math.round(v.h / FT / 100) * 100).toLocaleString() + ' ft up, '}${Math.round(v.d / MI)} mi from ${ctx.engine.site}</span></p>` : ''}${m ? `<p style="margin-bottom:6px"><b class="num" style="font-size:24px">${at.m.text}</b> <span class="mute">${FIELDS[m.field].n} · ${MODELS[m.model].n} · ${dayClock(m.frame.t)}</span></p>` : ''}${at && at.n && at.n.v !== null ? `<p style="margin-bottom:6px"><b class="num" style="font-size:24px">${at.n.text}</b> <span class="mute">${at.n.more}</span></p>` : ''}${at ? '<div class="part" id="s-odds"></div>' : ''}
    ${at ? '' : act('inspect', 'cross', S.inspect ? 'Stop reading values' : 'Read values', 'A crosshair shows the number under it')}${at && !dish ? '' : act('slice', 'slice', 'Cross-section', at ? 'Cut the storm through this spot' : 'Cut through a storm to see how tall the core is')}${at && !dish ? '' : act('deep', 'cube', 'Storm in 3D', at ? 'Walk around the storm that is here' : 'Walk around a storm and see the air move through it')}${act('sound', 'sounding', 'Sounding', `CAPE, shear and spin over ${at ? 'this spot' : 'the middle of the map'}, from the HRRR`)}
    ${at ? act('way', 'way', 'Directions to here', 'Hook Echo shows and speaks the way') + act('place', 'star', 'Save this place', say('Adds it to the forecast and phone alerts', 'Adds it to the forecast and the alerts')) + act('radar', 'radar', 'Use the nearest radar', close) + `<div id="s-near">${act('near', 'path', 'Tornadoes near here', 'Within 25 miles since 1950')}</div>` : act('motion', 'forecast', 'Storm motion', 'What storm-relative velocity subtracts: ' + label()) + act('past', 'clock', 'Past storms', 'Replay any US radar back to 1991') + (web ? web.tools() : '')}`, { peek: !!at });
  b.onclick = e => {
    const x = e.target.closest('[data-x]'); if (!x) return; const k = x.dataset.x; if (k !== 'motion' && k !== 'past') closeSheet(); const away = S.tab !== 'radar'; if (k === 'odds') return ctx.odds.detail(ctx.odds.hit); if (k === 'near') return ctx.archive.show('real', { lat: +c.lat.toFixed(4), lon: +c.lng.toFixed(4), n: near, mi: 25, by: 'near' }); if (away && !(k === 'sound' || k === 'place' || k === 'inspect' && S.src === 'model')) tab('radar');
    if (k === 'inspect') { if (!readable()) setSource('site'); setInspect(!S.inspect); } if (k === 'way') return ctx.goHere({ n: near, lat: +c.lat.toFixed(5), lon: +c.lng.toFixed(5) }); if (k === 'slice') ctx.slice.start(c); if (k === 'deep') ctx.deep.start(at ? c : null); if (k === 'sound') ctx.forecast.openSounding({ n: near, lat: +c.lat.toFixed(3), lon: +c.lng.toFixed(3) });
    if (k === 'place') { const p = { n: t && t.d < 3 ? `${t.n}, ${t.s}` : near, lat: +c.lat.toFixed(4), lon: +c.lng.toFixed(4) }; if (!ctx.places.some(q => q.n === p.n && q.lat === p.lat && q.lon === p.lon)) ctx.places.push(p); savePlaces(); ctx.alerts.refresh(); ctx.forecast.listed(); toast('Saved ' + p.n); } if (k === 'radar') setSite(close, { fly: away, at: then }); if (k === 'motion') motion(); if (k === 'past') openHistory();
  };
  if (at) { ctx.odds.fill(ctx.odds.there(c.lat, c.lng, 4e3)); ctx.archive.row(c.lat, c.lng); }      // the storm under the finger, and how many tornadoes there were
}
const label = () => { const m = S.stormNow || { from: settings.stormDir, kt: settings.stormKt }; return `from ${Math.round(m.from)}° at ${Math.round(m.kt)} kt`; };

function motion() {
  const b = sheet('Storm motion', `<p class="mute">Storm-relative velocity takes out the storm's own movement so rotation stands out.</p><button class="row" role="switch" aria-checked="${settings.stormAuto}" data-k="1"><span class="g"><b>Set it for me</b><small>${S.motion ? 'Averaged from the storms this radar is tracking' : 'No tracked storms right now, so the setting below is used'}</small></span><i class="sw"></i></button>
    <label class="row"><span class="g"><b>Coming from <output id="m-d">${settings.stormDir}</output>°</b><input type="range" id="m-1" min="0" max="355" step="5" value="${settings.stormDir}" aria-label="Coming from, in degrees"></span></label><label class="row"><span class="g"><b>Speed <output id="m-s">${settings.stormKt}</output> kt</b><input type="range" id="m-2" min="0" max="80" step="1" value="${settings.stormKt}" aria-label="Speed, in knots"></span></label><p id="m-l" class="num" style="font-size:18px;margin-top:12px">In use: ${label()}</p>`);
  const up = () => { saveSettings(); opts(); paint(); $('#m-l').textContent = 'In use: ' + label(); };
  b.onclick = e => { const k = e.target.closest('[data-k]'); if (k) { settings.stormAuto = !settings.stormAuto; k.setAttribute('aria-checked', settings.stormAuto); up(); } };
  b.oninput = e => { if (e.target.id === 'm-1') $('#m-d').textContent = settings.stormDir = +e.target.value; if (e.target.id === 'm-2') $('#m-s').textContent = settings.stormKt = +e.target.value; settings.stormAuto = false; $('[data-k]', b).setAttribute('aria-checked', false); up(); };
}

/* ---------- past storms ---------- */
const Z = (...a) => Date.UTC(...a); export const PAST = [                       // times are when the tornado or front was doing its worst. The replay starts an hour before the first scan of the storm itself
  ['Manhattan, Kansas EF4', 'KTWX', Z(2008, 5, 12, 4, 1), 39.18, -96.57], ['Chapman, Kansas EF4', 'KTWX', Z(2016, 4, 26, 1, 17), 38.96, -97.08], ['Greensburg, Kansas EF5', 'KDDC', Z(2007, 4, 5, 2, 45), 37.6, -99.29], ['Andover, Kansas EF3', 'KICT', Z(2022, 3, 30, 1, 14), 37.71, -97.13], ['Moore, Oklahoma EF5', 'KTLX', Z(2013, 4, 20, 20, 16), 35.34, -97.49],
  ['El Reno, Oklahoma, EF5 winds, 2.6 miles wide', 'KTLX', Z(2013, 4, 31, 23, 20), 35.47, -98], ['Enid, Oklahoma EF4, by later estimates EF5', 'KVNX', Z(2026, 3, 24, 1, 29), 36.36, -97.845], ['Bridge Creek and Moore F5', 'KTLX', Z(1999, 4, 3, 23, 56), 35.3, -97.6], ['Rowlett and Rockwall, Texas EF4', 'KFWS', Z(2015, 11, 27, 0, 54), 32.9, -96.56], ['Joplin, Missouri EF5', 'KSGF', Z(2011, 4, 22, 22, 45), 37.06, -94.51], ['Enderlin, North Dakota EF5', 'KMVX', Z(2025, 5, 21, 4, 12), 46.62, -97.6],
  ['Greenfield, Iowa, EF5 winds, officially EF4', 'KDMX', Z(2024, 4, 21, 20, 36), 41.31, -94.46], ['Mayfield, Kentucky EF4', 'KPAH', Z(2021, 11, 11, 3, 27), 36.74, -88.64], ['Tuscaloosa, Alabama EF4', 'KBMX', Z(2011, 3, 27, 22, 12), 33.21, -87.55], ['Iowa derecho', 'KDVN', Z(2020, 7, 10, 17, 45)], ['Hurricane Katrina at landfall', 'KLIX', Z(2005, 7, 29, 11, 10)]];
// The rows for them, on this page and on that of the tornado tools (tornadotools.js). tornadoes: only those, which are the ones with a rating
export const pastRows = tornadoes => PAST.map(([n, s, t], i) => tornadoes && !/\bE?F\d/.test(n) ? '' : `<button class="row" data-i="${i}"><span class="g"><b>${n}</b><small>${new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}, from ${s}</small></span><svg><use href="#i-right"/></svg></button>`).join('');
const go = (s, t, to, whole) => { closeSheet(); tab('radar'); setSite(s, { at: t, to, whole }); };
export const replayPast = i => { const [, s, t, la, lo] = PAST[i]; go(s, t, la && [lo, la], true); };
export function openHistory() {
  const E = ctx.engine, t = E.archive || Date.now() - 36e5, loc = new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 16), opt = [...ctx.sites].sort((a, b) => a[2].localeCompare(b[2]) || a[1].localeCompare(b[1])).map(s => `<option value="${s[0]}"${s[0] === E.site ? ' selected' : ''}>${s[2]}, ${esc(s[1])} (${s[0]})</option>`).join('');
  const b = sheet('Past storms', `<label class="field"><svg><use href="#i-radar"/></svg><select id="p-s" aria-label="Radar">${opt}</select></label><label class="field" style="margin-top:10px"><svg><use href="#i-clock"/></svg><input type="datetime-local" id="p-t" value="${loc}" min="1991-06-01T00:00" aria-label="Date and time"></label><div class="btns"><button class="btn" data-go="1">Show that scan</button>${E.archive ? '<button class="btn alt" data-live="1">Back to live</button>' : ''}</div><p class="mute small" style="margin-top:8px">${say('Your phone\'s', 'Your own')} time zone. ${settings.play.before === null && settings.play.after === null ? 'The hour before is loaded too' : 'The loop is as long as you last chose for a past storm'}. Scans from before 2008 are coarser, and warnings show from 2002 on.</p><button class="row" data-all="1"><svg><use href="#i-path"/></svg><span class="g"><b>Find a tornado</b><small>Every one since 1950, by place, year or strength. Most of those since 1995 can be replayed</small></span><svg><use href="#i-right"/></svg></button>
    <h3 class="h">Worth another look</h3><p class="mute small" style="margin-bottom:4px">Each one starts an hour before, so press play to watch the storm form.</p>${pastRows()}`);
  b.onclick = e => { const i = e.target.closest('[data-i]'), g = e.target.closest('[data-go]'), l = e.target.closest('[data-live]'); if (e.target.closest('[data-all]')) return ctx.archive.show('real'); if (i) replayPast(+i.dataset.i); if (g) { const t = new Date($('#p-t').value).getTime(); if (!(t < Date.now())) return toast('Pick a time in the past'); go($('#p-s').value, t); } if (l) { closeSheet(); goLive(); } };
}

/* ---------- vertical slice ---------- */
// The cut runs from A to B. A finger can drag either dot, or the grip between them to move the whole cut, and the picture follows while the finger is still on its way.
export class Slice {
  constructor() { this.active = false; this.at = 0; }
  start(c) {
    if (S.deep) ctx.deep.stop(); if (S.choosing) ctx.deep.leave(); if (S.src !== 'site') setSource('site'); if (!ctx.engine.frame) return toast('Wait for a scan to load first'); this.stop(); this.active = true; this.gen = (this.gen || 0) + 1; this.busy = this.again = false; setInspect(false); ctx.split.sync();
    const half = clamp(9e6 / 2 ** ctx.map.getZoom(), 15e3, 9e4), [a, b] = [270, 90].map(az => dest(c.lat, c.lng, az, half)); this.mid = this.grip(2, a); this.m = [this.grip(0, a), this.grip(1, b)]; this.line(); ctx.map.on('move', this.near = () => this.fit());
    sheet('Cross-section', '<p class="mute" id="sl-t">Loading…</p><canvas id="sl-c" style="width:100%;height:230px;margin-top:8px"></canvas><p class="dim small" id="sl-n" style="margin-top:6px;min-height:42px"></p><div class="btns"><button class="btn alt" data-x="deep">See the storm in 3D</button></div>', { peek: true, onclose: () => this.stop() })
      .onclick = e => { if (!e.target.closest('[data-x=deep]')) return; const L = this.m.map(m => m.getLngLat().toArray()); closeSheet(); ctx.deep.start({ lng: (L[0][0] + L[1][0]) / 2, lat: (L[0][1] + L[1][1]) / 2 }, { reach: 16, line: L }); };
    const p = this.m.map(m => m.getLngLat()); ctx.map.fitBounds([[Math.min(p[0].lng, p[1].lng), Math.min(p[0].lat, p[1].lat)], [Math.max(p[0].lng, p[1].lng), Math.max(p[0].lat, p[1].lat)]], { padding: room(innerWidth - $('#side').getBoundingClientRect().left + 26), maxZoom: 9.5 }); this.pull();
  }
  // One dot. The place a finger can grab is much bigger than what is drawn. Touches stay here: the map must not slide along, nor take a slow finger for a long press, which opens another page and ends the cut.
  grip(k, at) {
    const e = document.createElement('div'), map = ctx.map, m = new window.maplibregl.Marker({ element: e }).setLngLat(at).addTo(map); e.classList.add('handle'); if (k > 1) e.classList.add('mid'); e.setAttribute('aria-label', k > 1 ? 'Drag to move the whole cut' : `Drag to move end ${'AB'[k]}`); e.innerHTML = k > 1 ? '<b><svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M9.5 5.5 12 3l2.5 2.5M9.5 18.5 12 21l2.5-2.5M5.5 9.5 3 12l2.5 2.5M18.5 9.5 21 12l-2.5 2.5"/></svg></b>' : `<b>${'AB'[k]}</b>`;
    for (const t of ['pointerdown', 'touchstart', 'mousedown', 'click', 'dblclick', 'contextmenu']) e.addEventListener(t, x => x.stopPropagation(), { passive: true });
    let on = null; const end = x => { if (!on || x.pointerId !== on.id) return; on = null; e.classList.remove('on'); if (k > 1 && this.active) { const B = this.box(); for (const q of this.m) { const p = map.project(q.getLngLat()), [a, b] = this.free([p.x, p.y], B); if (a !== p.x || b !== p.y) q.setLngLat(map.unproject([a, b])); } this.line(); } this.pull(); };
    e.addEventListener('mousemove', x => { if (on && this.at) x.stopPropagation(); });      // the mouse is over another map
    e.addEventListener('pointerdown', x => { if (on || x.button) return; map.stop(); this.at = ctx.split.where(x.clientX, x.clientY); e.setPointerCapture(x.pointerId); on = { id: x.pointerId, x: x.clientX, y: x.clientY, P: this.m.map(q => map.project(q.getLngLat())) }; e.classList.add('on'); });
    e.addEventListener('pointermove', x => { if (on && x.pointerId === on.id && this.active) this.move(k, on.P, x.clientX - on.x, x.clientY - on.y); }); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) e.addEventListener(t, end);
    return m;
  }
  // The part of the map that is in sight: above the page, or beside it when the phone is held sideways. On a split screen it is about the map where the finger came down (at).
  box() { const at = e => $(e).getBoundingClientRect(), G = 22, W = innerWidth, s = at('#sheet'), B = ctx.split.box(G, this.at); if (B) return B; if (desk()) return web.box(G); return wide.matches ? [s.right + G, G, W - G, at('#tabs').top - G] : [G, G, W - G, (s.top > 80 ? Math.max(120, s.top) : innerHeight) - G]; }
  // The closest place to this one where no sign and no button lies over a dot
  free(p, B) {
    const X = ctx.split, m = X.on ? X.panes[this.at] : null, at = m ? m.e.getBoundingClientRect() : ctx.map.getContainer().getBoundingClientRect();
    for (const e of [...$('#hud').children, $('#side'), $('#tilt'), $('#step'), $('#zoom'), m && m.t].filter(Boolean)) {
      const q = e.getBoundingClientRect(), r = { left: q.left - at.x, right: q.right - at.x, top: q.top - at.y, bottom: q.bottom - at.y, width: q.width }, [x, y] = p, g = 18; if (!r.width || getComputedStyle(e).visibility === 'hidden' || x <= r.left - g || x >= r.right + g || y <= r.top - g || y >= r.bottom + g) continue;
      const to = [[r.left - g, y], [r.right + g, y], [x, r.top - g], [x, r.bottom + g]].filter(q => q[0] >= B[0] && q[0] <= B[2] && q[1] >= B[1] && q[1] <= B[3]).sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y))[0]; if (to) p = to;
    } return p;
  }
  // How far the finger went, from where the dots were when it came down. No dot can leave the part of the map that is in sight.
  move(k, P, dx, dy) {
    const L = k > 1 ? [0, 1] : [k], B = this.box(), lim = (d, v, lo, hi) => clamp(d, Math.min(0, lo - Math.min(...v)), Math.max(0, hi - Math.max(...v))); dx = lim(dx, L.map(i => P[i].x), B[0], B[2]); dy = lim(dy, L.map(i => P[i].y), B[1], B[3]);
    const to = L.map(i => [P[i].x + dx, P[i].y + dy]); if (k < 2) { to[0] = this.free(to[0], B); const o = ctx.map.project(this.m[1 - k].getLngLat()); if (Math.hypot(to[0][0] - o.x, to[0][1] - o.y) < 26) return; }
    L.forEach((i, n) => this.m[i].setLngLat(ctx.map.unproject(to[n]))); this.line(); this.pull();
  }
  line() { const p = this.m.map(m => m.getLngLat()), M = window.maplibregl.MercatorCoordinate, [a, b] = p.map(q => M.fromLngLat(q)); this.mid.setLngLat(new M((a.x + b.x) / 2, (a.y + b.y) / 2).toLngLat()); ov.put(ctx.map, 'slice', [ov.feat({ type: 'LineString', coordinates: p.map(q => q.toArray()) })]); this.fit(); }
  fit() { const [a, b] = this.m.map(m => ctx.map.project(m.getLngLat())); this.mid.getElement().style.visibility = Math.hypot(a.x - b.x, a.y - b.y) < 104 ? 'hidden' : ''; }      // no room for a third dot
  stop() { if (!this.active) return; this.active = false; this.gen++; ctx.map.off('move', this.near); for (const m of [...this.m, this.mid]) m.remove(); ov.put(ctx.map, 'slice', []); if ($('#sheet-t').textContent === 'Cross-section') closeSheet(); ctx.split.sync(); }
  // One picture at a time. If the finger has gone on meanwhile, the next one is for where it is then.
  async pull() { if (this.busy) { this.again = true; return; } const g = this.gen; this.busy = true; await this.run(g); if (g !== this.gen) return; this.busy = false; if (this.again) { this.again = false; this.pull(); } }
  // The cut goes along with what the map shows (of several maps, the one chosen last): with another measurement at once, and on a computer, where the time line stays in sight beside this page,
  // also with another scan. Not while the loop plays: a cut needs every tilt of its scan.
  follow() {
    if (!this.active) return; const f = ctx.engine.frame; clearTimeout(this.late); if (ctx.split.id !== this.id) return this.pull();
    if (desk() && f && f.t !== this.t && !S.playing) this.late = setTimeout(() => { if (this.active && !S.playing) this.pull(); }, 500);
  }
  async run(g) {
    const E = ctx.engine, at = this.id = ctx.split.id, say = t => { const e = $('#sl-t'); if (e && g === this.gen) e.textContent = t; }, P = { ROT: 'REF', SRV: 'VEL', TYPE: 'REF', TOP: 'REF' }[at] || at, m = P === 'CC' ? 'RHO' : P === 'SW' ? 'REF' : P, id = m === 'RHO' ? 'CC' : m === 'REF' ? 'REF' : at === 'SRV' ? 'SRV' : P, how = 'Drag A or B to move the cut.'; this.t = (E.frame || {}).t;
    try {
      const f = await E.full(x => say(`Loading every tilt, ${Math.round(x * 100)}%. ${how}`)); if (g !== this.gen || !f) return;
      const [a, b] = this.m.map(m => m.getLngLat()), L = inverse(a.lat, a.lng, b.lat, b.lng), nx = 260, nz = 110, top = 65000 * FT, s = f.sweep || E.frame.sweep || E.place({}), pts = Array.from({ length: nx }, (_, i) => { const [lo, la] = dest(a.lat, a.lng, L.az, L.d * i / (nx - 1)), q = inverse(s.lat, s.lon, la, lo); return { s: q.d, az: q.az }; });
      const r = await E.pool.call(f.vol.w, 'slice', { vol: f.vol.id, m, pts, nz, top, wind: E.wind }); if (g !== this.gen) return; if (!r) throw 0; if (id === 'SRV') { const st = ctx.map.getLayer('radar').implementation?.opt?.storm || [0, 0]; for (let x = 0; x < nx; x++) { const c = st[0] * Math.sin(pts[x].az * RAD) + st[1] * Math.cos(pts[x].az * RAD); for (let z = 0; z < nz; z++) r.out[z * nx + x] -= c; } }
      const any = r.elevs.length; say(any ? `${product(id).name}, ${clock(f.t)}. ${how}` : `This scan has no ${product(id).name.toLowerCase()}`); this.paint(r, id, nx, nz, L); $('#sl-n').textContent = !any ? '' : `${Math.round(L.d / MI)} miles, looking ${compass(L.az - 90)}. Height is above the radar. ${r.elevs.length} tilts from ${r.elevs[0]?.toFixed(1)}° to ${r.elevs[r.elevs.length - 1]?.toFixed(1)}°.`;
    } catch { say('This scan could not be loaded in full. Drag a dot to try again.'); }
  }
  paint(r, id, nx, nz, L) {
    const c = $('#sl-c'), W = c.clientWidth, H = 230, q = Math.min(3, devicePixelRatio || 1); c.width = W * q; c.height = H * q; c.style.height = H + 'px'; const g = c.getContext('2d'); g.scale(q, q); const x0 = 30, y1 = H - 20, w = W - x0 - 4, h = y1 - 8;
    const T = table(id), P = lut(id), im = new ImageData(nx, nz); for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) { const v = r.out[z * nx + x], k = ((nz - 1 - z) * nx + x) * 4; if (!Number.isFinite(v) || id === 'REF' && v < settings.floor) continue; const i = clamp(Math.floor((v - T.min) / (T.max - T.min) * N), 0, N - 1) * 4; im.data.set([P[i], P[i + 1], P[i + 2], P[i + 3]], k); }
    const o = Object.assign(document.createElement('canvas'), { width: nx, height: nz }); o.getContext('2d').putImageData(im, 0, 0); g.fillStyle = '#0b1214'; g.fillRect(x0, 8, w, h); g.imageSmoothingEnabled = settings.smooth; g.drawImage(o, x0, 8, w, h);
    g.font = '500 12px "Barlow Condensed"'; g.fillStyle = '#a9b8b6'; g.strokeStyle = '#ffffff2e'; g.lineWidth = 1; g.textAlign = 'right'; g.textBaseline = 'middle'; for (let k = 10; k <= 60; k += 10) { const y = y1 - k / 65 * h; g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + w, y); g.stroke(); g.fillText(k, x0 - 5, y); } g.fillText('kft', x0 - 5, 12); g.font = '700 16px "Barlow Condensed"'; g.textAlign = 'center'; for (const [s, x] of [['A', x0 + 12], ['B', x0 + w - 12]]) { g.fillStyle = '#f2d493'; g.beginPath(); g.arc(x, 21, 9, 0, 7); g.fill(); g.fillStyle = '#14100a'; g.fillText(s, x, 22); } g.font = '500 12px "Barlow Condensed"'; g.fillStyle = '#a9b8b6'; g.textBaseline = 'alphabetic'; const mi = L.d / MI, st = [5, 10, 20, 25, 50].find(k => mi / k <= 7) || 50; for (let k = 0; k <= mi; k += st) g.fillText(k ? k : '0 mi', clamp(x0 + k / mi * w, x0 + 10, W - 14), H - 5);
  }
}
