// A storm in three dimensions, over the map: a square piece of the land as a floor with the lowest scan on it, a cut standing through the storm, the storm itself as a cloud to look into, and the air
// that goes through it as moving comets, like the wind particles. All of it comes from the scan on screen and goes along with the storm from scan to scan, live and in a past storm.
// The radar workers do the sums (storm3.js), scene3.js draws, dye.js colors the see-through storm, ground.js gives the roads, and parts.js has what somebody sets. Here is what holds them together: which scan, the eye, fingers, names and switches.
import { $, $$, clamp, sleep, web, desk, hand, settings, saveSettings, toast, metered, GB, store } from './util.js';
import { inverse, MI, KT, FT, RAD } from './geo.js';
import { lut, table, N, product } from './palettes.js';
import { LEVELS } from './torlogic.js';
import { Scene } from './scene3.js';
import { ground, towns, spot, place } from './ground.js';
import { KIND, SIZE, step, ECHO, gate, before, dye, survey, room, fast, words, side } from './dye.js';
import { Parts, hint } from './parts.js';
import { S, ctx, sheet, closeSheet, setSource, setSite, setInspect, nearest, paint, chips, cells, tab, play } from './app.js';

const HALF = 24, TOP = 19, NX = 240, NZ = 120, LAND = 36;         // km from the middle to the edge, how high the cut goes (km), its columns and rows, and how far the picture of the land goes: the storm moves on over it
const POINTS = 160, RATE = 10, TAIL = 26, EVERY = 60;             // of the paths of air: points in each, points that a comet goes in a second (there are 15 seconds between two of them), points in a tail, points of path to a comet
const NEAR = 20e3, FAR = 13e4, SEES = 2.2e5;                      // m from the radar. Closer it does not see the upper part of the storm, further away it misses the lowest mile: no streaks then. And as far as it sees at all
const CALM = 6e4;                                                 // after so long without a touch 30 pictures a second will do
const MOST = GB > 4 ? 24 : GB > 2 ? 14 : 8, PIECE = 8e3;          // scans of a loop: each takes some 3 MB more here. How often at most a scan that is still coming in is worked out again
const AIR = {                                                     // the streams: name, color, what they are, and what the label adds to the name. The three colors stay apart for eyes that do not tell red from green too
  up: ['Updraft', [1, .8, .36], 'Air that rises into the storm. Worked out, not measured'],
  down: ['Rear-flank downdraft', [.18, .525, 1], 'Air that sinks behind the rotation. Drawn where it usually is, for a radar cannot see it', ' (typical)'],
  feed: ['Inflow', [1, 1, 1], 'Air that the storm draws in near the ground'],
};
const HEIGHTS = [15, 30, 45].map(k => [k * FT, `${k},000 ft`]), PARTS = ['floor', 'cut', 'air', 'body'], NAMED = ['floor', 'cut', 'body'], FONT = '"Barlow Condensed"', START = () => [[-21, 0], [21, 0]];      // the cut stands from west to east through the middle to begin with
const WAYS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'], way = d => WAYS[Math.round(((d % 360) + 360) % 360 / 45) % 8];
const css = c => `rgb(${c.map(v => Math.round(v * 255)).join()})`, P = settings.deep, still = matchMedia('(prefers-reduced-motion:reduce)');

// The cut with its gates softened a little, as the map does. Where the value jumps from one to the next, at the edge of a rotation for one, it stays sharp.
function soft(v, most) { for (let k = 0; k < 2; k++) { const o = v.slice(); for (let i = 1; i < v.length - 1; i++) if (i % NX % (NX - 1) && Math.abs(v[i] - v[i - 1]) < most && Math.abs(v[i] - v[i + 1]) < most) o[i] = (v[i - 1] + 2 * v[i] + v[i + 1]) / 4; v = o; } return v; }
// Values as colors, the way the map shows them. low: how high the lowest beam is in each column of the cut. Below it nothing was measured, so it is paler there.
function colors(v, id, low) {
  const p = table(id); if (low && settings.smooth) v = soft(v, (p.max - p.min) * .1); const L = lut(id), o = new Uint8Array(v.length * 4), least = id === 'REF' ? settings.floor : -1 / 0, k = N / (p.max - p.min);
  for (let i = 0; i < v.length; i++) {
    const x = v[i], q = i * 4; if (!(x >= least)) continue; if (x > 1e8) { o.set([79, 51, 97, 170], q); continue; } const c = clamp(Math.floor((x - p.min) * k), 0, N - 1) * 4; o[q] = L[c]; o[q + 1] = L[c + 1]; o[q + 2] = L[c + 2]; o[q + 3] = L[c + 3];      // as on the map: violet where the radar cannot tell
  }
  if (low) for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) if ((z + .5) / NZ * TOP < low[x]) { const q = (z * NX + x) * 4; o[q] = o[q] * .5 + 9; o[q + 1] = o[q + 1] * .5 + 13; o[q + 2] = o[q + 2] * .5 + 15; }
  return o;
}

export class Storm3D {
  constructor() { Object.assign(this, { on: false, gen: 0, tick: 0, kept: new Map(), making: new Set(), lanes: 0, fix: [], line: START(), cam: null, rec: null, tags: new Map(), fingers: new Map(), pins: [], eyes: [] }); }
  // What each part shows: the cut and the see-through storm the same as the floor, until something else was chosen for them. part: which of them the buttons in the bar change. chip: which button is lit, none while the three differ
  of(k) { const id = k === 'cut' && P.cutId || k === 'body' && P.bodyId || P.id; return KIND[id] ? id : 'REF'; }
  get part() { return NAMED.includes(P.part) ? P.part : 'all'; }
  get same() { return NAMED.every(k => this.of(k) === this.of('floor')); }
  get id() { return this.of(this.part === 'all' ? 'floor' : this.part); }
  get chip() { return this.part !== 'all' || this.same ? this.id : ''; }
  get flows() { return P.air && (P.up || P.down || P.feed); }
  // The see-through storm hides the streaks. As long as nobody has chosen (null), only a storm without streaks shows it.
  get body() { return P.body ?? (!this.flows || !!this.rec && (!this.blows(this.rec) || !!this.rec.air && !this.rec.air.len.length)); }

  lit(k) { return k === 'cut' ? P.cut : k === 'body' ? this.body : true; }      // is this part switched on?

  // c: { lat, lng }, a place in the storm; without one it looks for a storm on the map. reach: how far around the place the storm may be, in km. line: a cut to begin with, [[lng, lat], [lng, lat]]
  async start(c = null, { reach = 14, line = null } = {}) {
    if (S.drive) return; if (line) P.cut = true; if (this.on) { const q = this.rec && this.rec.Q; if (!c || q && inverse(c.lat, c.lng, q.lat, q.lon).d < 8e3) return; this.stop(); }      // open already: only another storm is a reason to begin again
    const E = ctx.engine; if (S.tab !== 'radar') tab('radar'); ctx.slice.stop(); setInspect(false); if (!c) { const wait = setTimeout(toast, 400, 'Looking for the storm'), q = await this.seek(); clearTimeout(wait); if (this.on || S.tab !== 'radar' || S.drive || ctx.slice.active) return; [c, reach] = q; }      // something else was opened meanwhile
    // From the national map, or with a radar that is too far away: the radar that sees this place best
    const at = E.archive; let s = E.siteInfo(); const far = () => !s || inverse(c.lat, c.lng, s[3], s[4]).d > SEES; if (S.src !== 'site' || far()) { const b = S.src !== 'site' || far() ? this.best(c) : null; if (!b) return toast('No radar sees this place'); if (S.src !== 'site') setSource('site'); s = E.siteInfo(); if (!s || b[0] !== s[0]) setSite(b[0], { fly: false, at }); }
    Object.assign(this, { from: { lat: c.lat, lon: c.lng }, reach, keen: {}, fix: [], line: START(), want: line, again: null }); if (!this.open()) return; if (S.playing && metered()) play(false); this.follow();      // on mobile data a loop that plays already does not go on in 3D by itself, for that takes many times as much
  }
  // The closest radar that is not too close. only: none if there is none like that
  best(c, only) { const L = nearest(c.lat, c.lng, 6, ctx.engine.archive || undefined).filter(q => q.d < SEES); return (L.find(q => q.d > NEAR * 1.3 && q.d < FAR * .95) || !only && L[0] || {}).s; }
  // Which storm is meant when no place was given: the surest mark of the AI on the part of the map in sight, else the tracked storm with the strongest rotation or echo there, else what is in the middle
  async seek() {
    this.box = null; const m = ctx.map, [x, y, X, Y] = this.area, best = (L, f) => L.filter(q => { const p = m.project([q.lon, q.lat]); return p.x > x && p.x < X && p.y > y && p.y < Y; }).sort((a, b) => f(b) - f(a))[0], one = S.src === 'site'; this.box = null; if (one && !ctx.cells().length) await Promise.race([cells(true), sleep(2500)]);
    const q = one && (best(ctx.finder.list(), s => s.q) || best(ctx.cells(), c => c.tvs * 100 + c.meso * 40 + (c.dbz || 0))); if (q) return [{ lat: q.lat, lng: q.lon }, 10]; return [m.unproject([(x + X) / 2, (y + Y) / 2]), 22];
  }

  open() {
    this.leave(); const box = document.createElement('div'); box.id = 'deep'; box.innerHTML = `<canvas id="deep-c"></canvas><canvas id="deep-o" tabindex="0" role="img" aria-label="${hand('The storm in 3D. Drag to turn it')}"></canvas><nav id="deep-side" aria-label="Storm in 3D"></nav>`; $('#shade').after(box);
    try { this.scene = new Scene($('#deep-c')); } catch (e) { console.error(e); box.remove(); toast('This device cannot show storms in 3D'); return false; }
    this.scene.onback = () => this.fits(); this.o = $('#deep-o'); this.g = this.o.getContext('2d'); if (this.many = ctx.split.on) ctx.split.toggle(); Object.assign(this, { cam: null, own: false, share: 1, coarse: 1, fine: 1, slow: 0, ms: 0, t0: 0, drawn: 0, said: null, asked: false, told: false, goal: null, held: null }); this.hot = new Set(); this.on = S.deep = true; this.gen++; this.touched = performance.now(); document.body.classList.add('deep'); ctx.engine.inside(true);
    $('#hud-status').insertAdjacentHTML('beforebegin', `<div id="hud-eye"><button id="hud-view" aria-label="Back to the first view" hidden><svg><use href="#i-way"/></svg><span></span></button><button id="hud-other" aria-label="Choose another storm on the map"><svg><use href="#i-locate"/></svg><span>Another storm</span></button></div><div id="hud-deep" role="status" hidden><span></span><button hidden></button><i></i></div>`); $('#hud-view').onclick = () => this.home(); $('#hud-other').onclick = () => this.another(); $('#hud-deep button').onclick = e => { const id = e.currentTarget.dataset.site; if (id) { const f = this.rec && this.rec.f; this.goal = f && f.t; setSite(id, { fly: false, at: ctx.engine.archive }); } };
    this.wire(); this.buttons(); this.parts = new Parts(this); this.parts.open(); this.fits = () => { this.box = null; if (this.cam && !this.own && !this.swing) this.cam.far = this.fit(this.cam.up); this.dirty = true; this.kick(); }; addEventListener('resize', this.fits); document.addEventListener('visibilitychange', this.fits); const R = new ResizeObserver(this.fits), M = new MutationObserver(this.fits); this.eyes = [R, M]; for (const s of ['#deck', '#sheet']) R.observe($(s)); M.observe($('#sheet'), { attributes: true, attributeFilter: ['class'] }); M.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-beside'] });
    this.tracks = Promise.race([cells(true), sleep(6e3)]); ctx.flow.sync(); chips(); paint(); if (web) web.room();
    const n = store.get('deep', 0); if (n < 2) { store.set('deep', n + 1); this.hint = desk() ? 'Drag to turn the storm, scroll to zoom. Drag A or B to move the cut' : 'Drag to turn the storm, pinch to zoom. Drag A or B to move the cut'; } else if (!store.get('parts', false)) { store.set('parts', true); this.hint = hint(); } return true;
  }
  stop() {
    if (!this.on) return; this.on = S.deep = false; this.gen++; cancelAnimationFrame(this.raf); this.raf = 0; clearTimeout(this.due); this.due = 0; removeEventListener('resize', this.fits); document.removeEventListener('visibilitychange', this.fits); for (const e of this.eyes) e.disconnect(); this.parts.close(); document.body.classList.remove('deep'); this.scene.destroy(); for (const s of ['#deep', '#hud-eye', '#hud-deep']) $(s).remove(); this.kept.clear(); this.fingers.clear(); this.scene = this.rec = this.earth = this.o = this.g = this.swing = this.glide = null;
    for (const w of ctx.engine.pool.ws.keys()) ctx.engine.pool.call(w, 'calm', {}).catch(() => {}); if ($('#sheet-t').textContent === 'Storm in 3D') closeSheet(); ctx.engine.inside(false); if (this.many) ctx.split.toggle(); ctx.flow.sync(); chips(); paint(); if (web) web.room();
  }
  /* ---------- another storm ---------- */
  // The map comes back with the scan that is shown, and the next tap on it says where the view goes. The old view is remembered for Cancel.
  another() {
    const E = ctx.engine, R = this.rec, c = R && R.Q || this.last || this.from; if (!this.on) return; if (S.playing) play(false); const was = { site: E.site, at: E.archive, view: { from: this.from, reach: this.reach, fix: this.fix, line: this.line, keen: this.keen, want: this.want, again: this.cam && !this.swing ? { cam: { ...this.cam }, own: this.own } : null } };
    this.stop(); this.was = was; S.choosing = true; document.body.classList.add('choosing'); if (!ctx.map.getBounds().contains([c.lon, c.lat])) ctx.map.jumpTo({ center: [c.lon, c.lat] });      // the storm may have moved on, or the view was opened from a page while the map was somewhere else
    $('#hud-main').insertAdjacentHTML('afterend', `<div id="hud-pick" role="status"><span>${hand('Tap the storm that you want to see in\u00a03D')}</span><button>Cancel</button></div>`); $('#hud-pick button').onclick = () => this.back();
  }
  // The tap. A mark knows better than the finger where its storm is, and none of them opens its page now: that of a tornado, a percent sign or a tracked storm, as with any other tap what is right under the finger before what is
  // close to it. From far away a finger covers a lot of land, so the storm may be further from it. A second tap right after the first one is meant to zoom in, so it waits for a moment. now: a finger that was held needs no waiting
  pick(e, now) {
    const w = this.was, m = ctx.map, t = e.originalEvent.timeStamp, r = 14, { x, y } = e.point; clearTimeout(w.due); if (t - w.t < 330) { w.t = 0; return; } w.t = t;
    const look = p => m.queryRenderedFeatures(p, { layers: ['tor-i', 'odds-i', 'cells-i'].filter(l => m.getLayer(l)) }), under = look([x, y]), near = under.length ? under : look([[x - r, y - r], [x + r, y + r]]), of = l => near.filter(f => f.layer.id === l), off = f => { const p = m.project(f.geometry.coordinates); return Math.hypot(p.x - x, p.y - y); };
    const mark = l => { const f = of(l).sort((a, b) => off(a) - off(b))[0]; return f && { c: { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }, reach: 10 }; }, sign = of('odds-i').sort((a, b) => b.properties.p - a.properties.p).map(f => ctx.odds.place(f.properties.id)).find(Boolean), c = e.lngLat, q = m.unproject([x + 24, y]);
    const { c: to, reach } = mark('tor-i') || sign && { c: sign, reach: 12 } || mark('cells-i') || { c: { lat: c.lat, lng: c.lng }, reach: clamp(inverse(c.lat, c.lng, q.lat, q.lng).d / 1000, 14, 22) }, go = () => this.start(to, { reach }); if (now) go(); else { w.due = setTimeout(go, 330); m.once('zoomstart', () => clearTimeout(w.due)); }      // with fingers the map keeps the second tap for itself
  }
  // Cancel: the view as it was, as long as the map still shows this radar and this time. Otherwise it is only the end of choosing.
  back() { const w = this.was, E = ctx.engine; this.leave(); if (S.src !== 'site' || E.site !== w.site || E.archive !== w.at) return; Object.assign(this, w.view); if (this.open()) this.follow(); }
  leave() { if (!S.choosing) return; clearTimeout(this.was.due); this.was = null; S.choosing = false; document.body.classList.remove('choosing'); $('#hud-pick').remove(); }

  // Another radar was chosen, at the same time. The storm stays, seen from there. If that radar is too far away the view closes.
  moved() {
    if (!this.on) return; const E = ctx.engine, s = E.siteInfo(), c = this.last || this.from; if (!s || inverse(c.lat, c.lon, s[3], s[4]).d > SEES * 1.05) return this.stop();
    this.gen++; this.kept.clear(); this.rec = null; this.keen = {}; this.asked = false; this.tracks = Promise.race([cells(true), sleep(6e3)]); this.say('Loading ' + s[0]);
  }

  /* ---------- which scan, and what of it ---------- */
  get last() { return this.fix[this.fix.length - 1]; }
  // Is the see-through storm on the screen? Only that of the measurement that is chosen, never the one from before.
  get shown() { const b = this.rec && this.rec.body; return this.body && !!b && !b.none && b.id === this.of('body'); }
  get storm() { return ctx.layer.opt.storm || [0, 0]; }           // what storm-relative velocity takes off, m/s east and north
  runs(f) { return !!f.vol.liveVol && !f.vol.ended; }             // its scan is still coming in
  sees(R) { return !(R.d < NEAR || R.d > FAR); }
  blows(R) { return R.by !== '' && this.sees(R); }               // streaks only in a strong storm that it sees well
  // How the storm goes, m/s east and north: like the tracked storm next to it, or like all of them together. true: it was the storm itself
  move(c) { let b = null, d = 3e4; for (const q of ctx.cells()) if (q.kt > 0) { const x = inverse(c.lat, c.lon, q.lat, q.lon).d; if (x < d) { d = x; b = q; } } const to = b && (b.from + 180) * RAD, m = b ? [Math.sin(to) * b.kt * KT, Math.cos(to) * b.kt * KT] : this.storm; return [m.map(v => Math.round(v * 10) / 10), !!b]; }
  follow() {
    if (!this.on) return; const E = ctx.engine, F = E.frames; for (const k of this.kept.keys()) if (!F.includes(k)) this.kept.delete(k);
    if (this.goal) { const k = F.findIndex(f => Math.abs(f.t - this.goal) < 16e4); if (k >= 0) { this.goal = null; if (k !== E.i) return E.go(k); } }      // seen from another radar now: back to the time that was on screen
    const R = this.kept.get(E.frame); if (!E.frame) this.say('Loading ' + E.site); else if (R && R.floor && R !== this.rec) { this.show(R); this.note(); } else if (!this.rec && !this.said) { const v = E.frame.vol; this.say('Loading every tilt', v.size ? (v.got || 0) / v.size : 0); } this.run();
  }
  // The tilt of the floor and its time, for the title of the page
  heading(f) { const R = f && this.kept.get(f), p = R && R.floor; return p && p.start ? { elev: p.elev, start: p.start, end: p.start } : null; }
  // Another piece of a live scan has come in
  piece() { if (this.on && !this.due) this.due = setTimeout(() => { this.due = 0; this.fresh = Date.now(); this.tick++; this.run(); }, clamp(PIECE - (Date.now() - (this.fresh || 0)), 0, PIECE)); }
  // The tracks of the storms have come in. What was worked out before without them, and with quite another movement, is done again.
  moves() { if (!this.on) return; for (const R of this.kept.values()) if (R.Q0 && !R.sure) { const [m, sure] = this.move(R.Q0); if (Math.hypot(m[0] - R.Q0.move[0], m[1] - R.Q0.move[1]) > 3) R.redo = true; else R.sure = sure; } this.run(); }

  // The part of the loop that plays here, from and to which scan: there is not room for all of a long one
  get ring() { const E = ctx.engine, n = E.frames.length, r = this.held; if (n <= MOST) return [0, n - 1]; if (S.playing && r && r[1] < n && E.i >= r[0] && E.i <= r[1]) return r; const a = clamp(E.i - (MOST >> 1), 0, n - MOST); return this.held = [a, a + MOST - 1]; }
  // What a scan has to have, and what it lacks. key: what a part was made with
  key(k) { const w = (ctx.engine.wind || {}).from || '', id = this.of(k), m = [id, settings.floor, id === 'SRV' ? this.storm : '', w, k === 'body' ? '' : settings.smooth]; return (k === 'air' ? [w, ''] : k === 'cut' ? [...m, ...this.line.flat().map(v => v.toFixed(2))] : m).join(); }
  wants(R) { const body = P.body ?? (!this.flows || !this.blows(R) || R.air && !R.air.len.length); return PARTS.filter(k => k === 'floor' || k === 'cut' && P.cut || k === 'air' && this.flows && this.blows(R) || k === 'body' && body); }
  stale(R, k) { const p = R[k]; return !p || p.k !== this.key(k) || p.v !== R.v; }
  lacks(f) { const R = this.kept.get(f), run = this.runs(f); if (!R) return true; if (R.lost) return false; if (!R.Q0) return R.tick !== this.tick; return R.redo || R.live !== run || run && R.tick !== this.tick || this.wants(R).some(k => this.stale(R, k)); }
  // The scan on screen first. While the loop plays the ones that come next, in their order.
  next() { const E = ctx.engine, F = E.frames, f = E.frame, free = x => x && !this.making.has(x) && this.lacks(x); if (free(f)) return f; if (!f || !S.playing) return null; const [a, b] = this.ring, n = b - a + 1; for (let k = 1; k < n; k++) { const x = F[a + (E.i - a + k) % n]; if (free(x)) return x; } return null; }
  ready(i) { const f = ctx.engine.frames[i], R = f && this.kept.get(f); return !!R && (R.lost || !this.lacks(f) || this.runs(f) && !!R.floor); }
  after(i) { const [a, b] = this.ring, k = i < b ? i + 1 : a; return this.ready(k) ? k : null; }      // the scan that comes after number i in the loop, null while that one is still being worked out
  get done() { const [a, b] = this.ring; let n = 0; for (let k = a; k <= b; k++) if (this.ready(k)) n++; return n / (b - a + 1); }

  // On mobile data: what the loop would take, in bytes. True when that is a lot and it has not said so yet since it was opened
  dear() {
    const E = ctx.engine, [a, b] = this.ring, L = [...E.frames.slice(a, b + 1).map(f => f.vol), ...(E.older || []).slice(0, Math.max(0, MOST - E.frames.length))], n = L.reduce((s, v) => s + (v.liveVol ? 0 : Math.max(0, (v.size || 0) - (v.got || 0))), 0); if (this.told || n < 2e7) return false;
    this.told = true; toast(`In 3D this loop takes about ${Math.round(n / 1e7) * 10} MB of your mobile data. Press play again to load it`, 8000); return true;
  }
  // One after the other, and two at a time while the loop plays: they lie with different workers. What did not come because the line dropped is tried again.
  run() { while (this.on && this.lanes < (S.playing && GB > 2 ? 2 : 1) && this.next()) this.lane(); }
  async lane() {
    this.lanes++; try {
      for (let f; this.on && this.lanes <= (S.playing ? 2 : 1) && (f = this.next());) {
        const g = this.gen; this.making.add(f); try { await this.make(f, g); } catch (e) { if (!this.on || g !== this.gen) continue; if (navigator.onLine !== false) console.error(e); if (f === ctx.engine.frame) this.say(navigator.onLine === false ? 'You are offline' : 'This scan did not load in full. Trying again soon'); await sleep(4e3); } finally { this.making.delete(f); }
      }
    } finally { this.lanes--; } if (this.on) { this.note(); if (!this.lanes) this.run(); }
  }
  async make(f, g) {
    const E = ctx.engine, front = () => f === E.frame, ok = () => this.on && g === this.gen && E.frames.includes(f) && (front() || S.playing); let R = this.kept.get(f); if (!R) this.keep(R = { f, v: 0 });
    // The whole scan. One that is still coming in borrows its upper tilts from the one before, which may have to be fetched for that
    const tick = this.tick, run = this.runs(f) ? f.vol : null, i = E.frames.indexOf(f), b = run ? E.frames.slice(0, i).reverse().find(x => x.vol !== run && !this.runs(x) && f.t - x.t < 9e5) : f, base = b ? b.vol : null; if (run && !base && E.older && !this.asked) { this.asked = true; E.history(f.t - 9e5); }
    for (let step = 0; base && !base.liveVol && (base.got || 0) < base.size;) { if (front() && this.rec !== R) navigator.onLine === false ? this.say('You are offline') : this.say('Loading every tilt', base.got / base.size); const t = performance.now(), had = base.got || 0; await E.more(base, null, null, step); step = performance.now() - t < 1200 ? (base.got - had) * 2.5 : 0; if (!ok()) return; }      // on a fast line in bigger pieces
    await this.tracks; if (!ok()) return; if (front() && this.rec !== R && !(run && this.rec)) this.say('Building the storm');
    const near = run && i === E.frames.length - 1 ? 9e15 : f.t, call = (v, o) => E.pool.call(v.w, 'storm', { vol: v.id, wind: E.wind, near, ...o }), both = async o => call(run || base, { ...o, more: run && base ? await call(base, { ...o, only: true, was: '' }) || [] : [] });
    // Where the storm is in it: from the nearest scan in which it was found, on along its way
    const src = base || run; if (!R.Q0 || R.src !== src || R.redo || run && !base && !R.by && R.tick !== tick) {
      const near = this.fix.reduce((a, x) => !a || Math.abs(x.t - f.t) < Math.abs(a.t - f.t) ? x : a, null), c = near || { ...this.from, t: f.t }, s = E.siteInfo(), [move, sure] = this.move(c), Q = { lat: c.lat, lon: c.lon, t: c.t, move, half: HALF, place: { lat: s[3], lon: s[4], alt: s[5] } };
      const r = await call(src, { what: 'find', Q, reach: near ? clamp(6 + Math.abs(f.t - near.t) / 6e4 * .4, 7, 16) : this.reach }); if (!ok()) return; R.tick = tick; if (!r) { R.lost = !run; return; }
      Object.assign(R, { src, sure, redo: false, v: R.v + 1, Q0: r.Q, by: r.by }); if (r.by) this.fix = [...this.fix.filter(x => x.v !== src.id), { v: src.id, t: r.Q.t, lat: r.Q.lat, lon: r.Q.lon }].sort((a, b) => a.t - b.t); if (this.want) this.aim(r.Q);
    } else if (run && R.tick !== tick) R.v++;
    for (const what of PARTS) {
      if (!this.wants(R).includes(what) || !this.stale(R, what)) continue; const id = this.of(what), Q = R.Q0, k = this.key(what), v = R.v, old = R[what];      // all of it from the moment of asking: a button may change it while the answer is on its way
      const q = { Q, what, m: product(id).m, rel: id === 'SRV' ? this.storm : null, floor: settings.floor <= -20 ? -99 : settings.floor, line: this.line, nx: NX, nz: NZ, top: TOP, ...(what === 'body' && { kind: KIND[id] }), was: old && old.k === k ? old.sign : '' }, r = what === 'floor' ? run && await call(run, q) || base && await call(base, q) : await both(q); if (!ok()) return;
      if (r && r.same) old.v = v; else R[what] = { id, k, v, sign: r ? r.sign : '', ...(!r ? { none: true, len: [] } : what === 'floor' ? { n: r.n, elev: r.elev, start: r.start, rgba: colors(r.v, id) } : what === 'cut' ? { rgba: colors(r.v, id, r.low) } : r) };
      if (what === 'floor') { const t = (R.floor.start || Q.t), s = (t - Q.t) / 1e6, e = E.siteInfo(); R.Q = { ...Q, ...place(Q, Q.move[0] * s, Q.move[1] * s), t }; const p = inverse(e[3], e[4], R.Q.lat, R.Q.lon); R.d = p.d; R.az = p.az; }      // the box goes along with the storm: this is the land below it at the time of the floor
      if (front()) { this.show(R); if (what === 'floor') paint(); }
    }
    R.live = !!run; R.tick = tick; if (front()) { this.show(R); this.note(); }
    // Unpacked, a scan takes up to 200 MB. Only the one on screen stays like that, for another cut or another product, and none of them while the loop plays.
    const own = [run, base].filter(Boolean), stay = !S.playing && front() ? own : []; for (const v of new Set([...this.hot, ...own])) if (stay.includes(v)) this.hot.add(v); else { this.hot.delete(v); E.pool.call(v.w, 'calm', { vol: v.id }).catch(() => {}); }
  }
  keep(R) { const K = this.kept, t = ctx.engine.frame.t; K.set(R.f, R); if (K.size > MOST + 3) for (const f of [...K.keys()].sort((a, b) => Math.abs(b.t - t) - Math.abs(a.t - t)).slice(0, K.size - MOST - 3)) if (f !== R.f) K.delete(f); }
  // The cut of the page it was opened from, as much of it as lies in the box
  aim(Q) {
    const [A, B] = this.want.map(([lng, lat]) => spot(Q, lat, lng)), M = HALF - 1; let a = 0, b = 1; this.want = null; for (const k of [0, 1]) { const d = B[k] - A[k]; if (Math.abs(d) < 1e-6) { if (Math.abs(A[k]) > M) return; continue; } const p = (-M - A[k]) / d, q = (M - A[k]) / d; a = Math.max(a, Math.min(p, q)); b = Math.min(b, Math.max(p, q)); }
    if ((b - a) * Math.hypot(B[0] - A[0], B[1] - A[1]) > 6) this.line = [a, b].map(f => [0, 1].map(k => A[k] + (B[k] - A[k]) * f));
  }

  /* ---------- on the screen ---------- */
  show(R) {
    const C = this.scene, other = this.rec !== R; if (!C || !R.floor) return; this.rec = R; const has = this.has = other ? {} : this.has, put = (k, f, none) => { if (R[k] ? has[k] !== R[k] : other && none) { has[k] = R[k]; if (R[k]) f(R[k]); else none(); } };
    put('floor', x => { C.floor(x.rgba || new Uint8Array(4), x.n || 1, HALF, settings.smooth); this.land(R); }); const cut = x => { C.cut(x && x.rgba || null, NX, NZ, ...this.line, TOP, settings.smooth); this.strokes(); }; put('cut', cut, cut);
    put('air', x => { C.air(x.P || new Float32Array(0), x.len, x.kind || [], POINTS, EVERY); this.born = performance.now(); }, () => C.air(null, [], [], POINTS, EVERY)); put('body', x => { C.block(x.data || null, x.n, x.nz, x.cell, x.rise); this.redye(); if (this.parts) this.parts.fill(); }, () => C.block(null));
    if (!this.cam) this.enter(); this.marks(); this.dirty = true; this.kick();
  }
  // The colors of the see-through storm: again for another block, another gate or another strength. What was looked up in a block stays with it.
  redye() {
    const b = this.rec && this.rec.body, C = this.scene; if (!C || !b || b.none) return; const id = b.id, G = gate(id, P.gates[id]), k = JSON.stringify(G); if (KIND[id].self && this.keen[id] === undefined) { const v = fast(b, id); if (v) this.keen[id] = v; }      // from the first scan with echo enough to tell, and then for all of them: so nothing jumps from scan to scan
    if (!b.known || b.known.least !== G.least) b.known = { least: G.least, ...survey(b, G.least) }; if (b.k1 !== k) Object.assign(b, { k1: k, G, box: room(b, b.known, id, G) }); const t = [id, G.from, G.to, G.way, P.fog, this.keen[id]].join(); if (this.dyed !== t || !this.table) { this.dyed = t; this.table = dye(id, G, P.fog, this.keen[id]); } if (b.box) C.dye(this.table, SIZE, step(id), G.least < -1e8 ? 0 : (G.least + ECHO[0]) / ECHO[1], ...b.box); this.dirty = true; this.kick();
  }
  // What the label says about it: which values it shows
  get label() { const b = this.rec && this.rec.body; if (!this.body || !b || b.id !== this.of('body')) return []; const n = product(b.id), w = b.G ? (words(b.id, b.G) && ' ' + words(b.id, b.G)) + side(b.id, b.G) : '', e = b.G && b.G.least > -1e8 ? `, echo over ${b.G.least} dBZ` : ''; return b.none ? [`This scan has no ${n.name.toLowerCase()}`].filter(t => !(this.said || '').startsWith(t)) : b.box ? [`See-through: ${n.short}${w}${e}`, `See-through: ${n.short}${w}`, `${n.short}${w}`] : [`See-through: nothing${w}${e}`, `Nothing${w}`]; }
  // The land below the box: roads, borders and towns. The picture reaches further than the box, so that a storm can move on over it for a while.
  async land(R) {
    const Q = R.Q, C = this.scene, at = M => spot(Q, M.lat, M.lon), fits = M => M && spot(this.rec.Q, M.lat, M.lon).every(v => Math.abs(v) < LAND - HALF); this.towns = towns(Q); if (fits(this.earth)) return C.land(...at(this.earth));
    const M = { lat: Q.lat, lon: Q.lon }; if (this.drawing) return; this.drawing = true; try { M.c = await ground(Q, LAND, desk() ? 2048 : 1536, this.earth && this.earth.c); } catch (e) { if (navigator.onLine !== false) console.error(e); return; } finally { this.drawing = false; }
    if (this.scene !== C || !this.rec) return; this.earth = M; C.map(M.c, LAND); C.land(...spot(this.rec.Q, M.lat, M.lon)); this.kick(); if (!fits(M)) this.land(this.rec);
  }
  // The lines around the cut: where it stands and how high it is
  strokes() {
    const [A, B] = this.line, W = [1, 1, 1], L = [], d = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, e = [(B[0] - A[0]) / d * .9, (B[1] - A[1]) / d * .9], r = Math.min(2, devicePixelRatio || 1);
    if (P.cut) { for (const [z] of HEIGHTS) L.push([[...A, z], [...B, z], [...W, .17], 1.2], [[...A, z], [A[0] - e[0], A[1] - e[1], z], [...W, .8], 2], [[...B, z], [B[0] + e[0], B[1] + e[1], z], [...W, .8], 2]); for (const p of [A, B]) L.push([[...p, 0], [...p, TOP], [...W, .22], 1.4]); L.push([[...A, .03], [...B, .03], [0, 0, 0, .6], 6], [[...A, .03], [...B, .03], [...W, .95], 2.6]); }
    this.scene.strokes(L.map(([a, b, c, w]) => [a, b, c, w * r]));
  }

  // What it says about the scan. frac: how much of it has come in
  say(text, frac) { const e = $('#hud-deep'), k = [text, frac].join(); if (!e || k === this.said) return; this.said = k; e.hidden = !text; e.children[0].textContent = hand(text || ''); const b = e.children[1]; b.hidden = true; delete b.dataset.site; e.lastElementChild.style.width = frac && frac < 1 ? Math.round(frac * 100) + '%' : 0; this.dirty = true; this.kick(); }
  note() {
    const E = ctx.engine, f = E.frame, R = f && this.kept.get(f); if (!R || this.lacks(f) && !R.floor) return; if (!R.floor) return this.say(this.runs(f) ? 'Waiting for more of this scan' : 'This scan has nothing here'); const s = E.siteInfo(), mi = Math.round(R.d / MI), low = R.d * Math.sin((R.floor.elev || .5) * RAD) + R.d * R.d / 17e6, o = this.sees(R) ? null : this.best({ lat: R.Q.lat, lng: R.Q.lon }, true), no = this.flows ? ', so there are no streaks' : '';
    const none = R.floor.none ? 'floor' : P.cut && R.cut && R.cut.none && R.cut.id === this.of('cut') ? 'cut' : ''; this.said = null; this.say(none ? `This scan has no ${product(this.of(none)).name.toLowerCase()}` : R.d < NEAR ? `Only ${mi} mi from ${s[0]}. That is too close to see the upper part of the storm${no}` : R.d > FAR ? `${mi} mi from ${s[0]}. Its lowest beam is ${(Math.round(low / FT / 500) * 500).toLocaleString()} ft up here${no}` : !R.by ? 'No strong storm here right now' + no : this.flows && R.air && !R.air.len.length ? 'No strong updraft found, so there are no streaks' : '');
    if (o && o[0] !== s[0]) { const b = $('#hud-deep button'); b.hidden = false; b.dataset.site = o[0]; b.textContent = `Use ${o[0]}, ${o[1]}`; } this.dirty = true;
  }
  touch() { if (this.on) { this.dirty = true; this.kick(); } }     // the finder has looked at another scan

  /* ---------- the eye ---------- */
  // The part of the window that is free: above the bar and an open page, or beside them on a phone held sideways, whichever shows the storm bigger
  get area() {
    if (this.box) return this.box; const W = innerWidth, H = innerHeight, top = parseFloat(document.documentElement.style.getPropertyValue('--top')) || 0; if (desk()) { const a = web.area(); return this.box = [a.left, a.top, a.right, a.bottom]; }
    const d = $('#deck').getBoundingClientRect(), s = $('#sheet'), up = s.classList.contains('on') ? s.offsetHeight : 0, side = Math.max(d.right, up ? s.offsetLeft + s.offsetWidth : 0), a = [0, top, W, Math.min(d.top, H - up)], b = [side, top, ($('#deep-side') || $('#side')).getBoundingClientRect().left || W, $('#tabs').getBoundingClientRect().top], size = ([x, y, X, Y]) => Math.min((X - x) / 48, (Y - y - 60) / 42); return this.box = side < W * .75 && size(b) > size(a) ? b : a;
  }
  get up0() { const [x, y, X, Y] = this.area; return Y - y > (X - x) * 1.15 ? 30 : 23; }
  fit(up) { const [x, y, X, Y] = this.area, H = innerHeight, w = Math.max(120, desk() ? X - x - 110 : (X - x) * 1.16), h = Math.max(120, Y - y - (desk() ? 60 : 96)), a = up * RAD; return clamp(Math.max(H * 47 / .84 / w + 21, H * (48 * Math.sin(a) + 34 * Math.cos(a)) / .84 / h + 6), 40, 260); }
  // The first look swings down from right above, from where the map was seen. After Cancel it is the one from before (again)
  enter() { const up = this.up0, old = this.again, s = still.matches || !!old; this.again = null; this.cam = old ? old.cam : { az: 0, up: s ? up : 88, far: this.fit(up), x: 0, y: 0, z: 5.5 }; if (old && !(this.own = old.own)) this.cam.far = this.fit(this.cam.up); $('#deep').classList.add('on'); $('#hud-view').hidden = false; if (!s) this.turn({ up }, true, 1400); if (this.hint) { const t = this.hint; this.hint = ''; setTimeout(() => this.on && toast(t, 6000), s ? 300 : 1500); } }
  home() { this.own = false; this.turn({ az: 0, up: this.up0, far: this.fit(this.up0), x: 0, y: 0 }, true); }
  turn(to, soft, ms = 500) { if (!this.cam) return; const from = { ...this.cam }, t0 = performance.now(); if ('az' in to) to = { ...to, az: from.az + ((to.az - from.az + 540) % 360 + 360) % 360 - 180 }; this.touched = t0; this.glide = null; if (!soft || still.matches) { Object.assign(this.cam, to); this.swing = null; } else this.swing = now => { const f = clamp((now - t0) / ms, 0, 1), e = f * f * (3 - 2 * f); for (const k in to) this.cam[k] = from[k] + (to[k] - from[k]) * e; if (f >= 1) this.swing = null; }; this.dirty = true; this.kick(); }
  zoom(k) { if (!this.cam) return; this.swing = null; this.own = this.dirty = true; this.touched = performance.now(); this.cam.far = clamp(this.cam.far * k, 22, 320); this.kick(); }
  nudge(dx, dy) { if (this.cam) this.turn({ az: this.cam.az + dx * 15, up: clamp(this.cam.up + dy * 8, 3, 89) }, true, 220); }

  kick() { if (!this.raf && this.on) this.raf = requestAnimationFrame(t => this.frame(t)); }
  // One picture. While the air is shown there is always a next one, otherwise only when something has changed.
  frame(now) {
    this.raf = 0; const R = this.rec, c = this.cam, C = this.scene; if (!this.on || document.hidden || !c || !R) return; const live = this.flows && !!R.air && R.air.len.length > 0 && this.blows(R), runs = live && !still.matches; if (runs && now - this.touched > CALM && !this.swing && !this.glide && !this.dirty && now - this.drawn < 28) return this.kick();
    const dt = this.drawn ? clamp(now - this.drawn, 0, 100) : 16; if (runs && this.drawn) this.pace(now - this.drawn); this.drawn = now; if (this.swing) { this.swing(now); this.dirty = true; } else if (this.glide) { const v = this.glide, k = .994 ** dt; c.az += v[0] * dt; c.up = clamp(c.up + v[1] * dt, 3, 89); v[0] *= k; v[1] *= k; if (Math.hypot(...v) < .004) this.glide = null; this.dirty = true; }
    this.t0 += dt / 1000 * RATE; const W = innerWidth, H = innerHeight, [x, y, X, Y] = this.area, born = clamp((now - (this.born || 0)) / 300, 0, 1), a = k => [...AIR[k][1], P[k] ? born : 0]; C.size(W, H, Math.min(devicePixelRatio || 1, this.share < .5 ? 1.25 : 2)); const fog = this.shown && !!R.body.box, twin = fog && this.of('body') === this.of('floor'), moves = this.turns(now, dt, fog); C.look(c, [(x + X) / 2 - W / 2, (y + Y) / 2 - H / 2 + (desk() ? 14 : clamp((Y - y) * .08, 10, 48))]);
    C.draw({ cut: P.cut, body: fog, solid: P.wall, front: before(this.of('body'), P.gates[this.of('body')]), fine: moves ? this.coarse : Math.min(1, this.coarse * 1.7), air: live, time: still.matches ? 40 : this.t0, tail: TAIL, colors: [a('feed'), a('up'), a('down')], share: this.share, back: [.04, .063, .067], ground: [.082, .125, .135], faint: clamp(settings.opacity + .04, 0, 1) * (twin ? P.cut ? .85 : .6 : 1) }); if (this.dirty) { this.dirty = false; this.names(); } if (runs || this.swing || this.glide) this.kick();      // twin: below a cloud of the same colors the floor stays darker
  }
  // Drawing the see-through storm takes a slow phone long, but only when the eye moves, for then it is drawn anew. So it is drawn coarser then if need be, and finer as soon as the eye rests. Says whether it moves
  turns(now, dt, fog) {
    const k = this.scene.M.join(), was = this.eye1 !== k; this.eye1 = k; if (was) this.moved1 = now; const moves = !!this.moved1 && now - this.moved1 < 160; if (!fog) return moves; if (was && this.ran && dt < 400) { this.lag = this.lag ? this.lag * .8 + dt * .2 : dt; if (++this.many1 > 6 && this.lag > 42 && this.coarse > .36) { this.coarse *= .8; this.many1 = 0; } } else { this.lag = 0; this.many1 = 0; } this.ran = was;
    if (moves) { clearTimeout(this.rest); this.rest = setTimeout(() => this.kick(), 180); } return moves;
  }
  pace(ms) { if (ms > 250) return; this.ms = this.ms ? this.ms * .95 + ms * .05 : ms; if (++this.slow > 50 && this.ms > 29 && this.share > .4) { this.share *= .75; this.slow = 0; } }      // a slow phone gets fewer streaks, and in the end a coarser picture

  /* ---------- names ---------- */
  // What the tornado finder has marked in the box
  spins(R) { const F = ctx.finder, L = F.on && F.of(R.f), T = L ? F.marked(L).map(s => ({ n: LEVELS[s.level].n || 'Rotation', at: [...spot(R.Q, s.lat, s.lon), 0] })).filter(t => Math.max(Math.abs(t.at[0]), Math.abs(t.at[1])) < HALF).slice(0, 3) : [], e = R.air && R.air.eye; return T.length || !e || e.v < 18 ? T : [{ n: 'Rotation', at: [e.x, e.y, 0] }]; }
  // Does the cut stand between the eye and this place? Where it has nothing to show one can see through it.
  hides(p, far = 0) {                                            // far: only what is at least so many km behind it
    const c = P.cut && P.wall > .55 && this.rec.cut, [A, B] = this.line; if (!c || !c.rgba) return false; const e = this.scene.eye, dx = B[0] - A[0], dy = B[1] - A[1], side = q => dy * (q[0] - A[0]) - dx * (q[1] - A[1]), a = side(e), b = side(p); if (a * b >= 0 || Math.abs(b) < far * Math.hypot(dx, dy)) return false;
    const t = a / (a - b), h = [0, 1, 2].map(k => e[k] + (p[k] - e[k]) * t), u = ((h[0] - A[0]) * dx + (h[1] - A[1]) * dy) / (dx * dx + dy * dy); return u > 0 && u < 1 && h[2] > 0 && h[2] < TOP && c.rgba[(Math.floor(h[2] / TOP * NZ) * NX + Math.floor(u * NX)) * 4 + 3] > 127;
  }
  names() {
    const o = this.o, g = this.g, C = this.scene, W = innerWidth, H = innerHeight, r = Math.min(3, devicePixelRatio || 1), R = this.rec, big = desk(), [x0, y0, X, Y] = this.area, px = big ? 17 : 15, font = (w, s) => { g.font = `${w} ${s}px ${FONT}`; }; if (o.width !== Math.round(W * r)) o.width = Math.round(W * r); if (o.height !== Math.round(H * r)) o.height = Math.round(H * r); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); g.textBaseline = 'middle'; g.lineJoin = 'round';
    const taken = [...$('#hud').children, $('#deep-side'), $('#step'), $('#zoom')].filter(Boolean).map(e => e.getBoundingClientRect()).filter(b => b.width).map(b => [b.left, b.top, b.right, b.bottom]), hit = (a, b, m = 5) => a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m, halo = (t, x, y, c = '#f1f4f2') => { g.lineWidth = 3.5; g.strokeStyle = '#0a1011d9'; g.strokeText(t, x, y); g.fillStyle = c; g.fillText(t, x, y); };
    const wind = [['floor', true], ['cut', P.cut], ['body', this.shown]].some(([k, on]) => on && /^(VEL|SRV)$/.test(this.of(k)) && R[k] && !R[k].none), base = Y - (wind ? 30 : 8), [A, B] = this.line, L = [], tags = []; this.pins = []; if (P.cut) { [A, B, [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]].forEach((p, i) => { const q = C.spot([...p, .03]); if (q) this.pins.push([i, q[0], q[1]]); }); const [a, b] = this.pins; if (this.pins.length === 3 && Math.hypot(a[1] - b[1], a[2] - b[2]) < 100) this.pins.pop(); for (const [i, x, y] of this.pins) { const m = i > 1 ? 11 : 15; taken.push([x - m, y - m, x + m, y + m]); } }
    font(500, big ? 16 : 14); const bar = $('#deep-side').getBoundingClientRect(), X1 = bar.bottom > Y - 42 ? Math.min(X, bar.left) : X, told = this.label.find((t, i, L) => i === L.length - 1 || g.measureText(t).width < X1 - x0 - 24) || '', long = g.measureText(told).width, toldAt = [big ? (x0 + X - long) / 2 : x0 + 12, Y - (!wind ? 14 : big ? 36 : 33)]; if (told) taken.push([toldAt[0], toldAt[1] - 6, toldAt[0] + long, toldAt[1] + 6]);
    // The names with a line to what they are about. Each looks for a free place around it, and stays where it was as long as it can.
    const F = R.air; if (P.names) { for (const t of this.spins(R)) L.push({ ...t, k: t.n + L.length, want: 90 }); if (F && this.flows && this.blows(R)) for (const [k, want] of [['up', -45], ['down', 180], ['feed', 20]]) if (P[k] && F[k] && (k === 'up' || !this.hides(F[k], 2.5))) L.push({ k, n: AIR[k][0] + (AIR[k][3] || ''), c: AIR[k][1], at: F[k], want }); } font(600, px);
    const through = ([ax, ay], [bx, by], q) => { let u = 0, v = 1; for (const [a, d, lo, hi] of [[ax, bx - ax, q[0], q[2]], [ay, by - ay, q[1], q[3]]]) { if (Math.abs(d) < 1e-6) { if (a < lo || a > hi) return false; continue; } const m = (lo - a) / d, n = (hi - a) / d; u = Math.max(u, Math.min(m, n)); v = Math.min(v, Math.max(m, n)); } return u < v; }, ends = (p, b) => [clamp(p[0], b[0] + 6, b[2] - 6), clamp(p[1], b[1], b[3])];      // does the line from a to b run through a box?
    for (const t of L) {
      const p = C.spot(t.at); if (!p || p[0] < x0 || p[0] > X || p[1] < y0 || p[1] > Y) continue; const w = g.measureText(t.n).width + (t.c ? 32 : 18), h = px + 13, was = this.tags.get(t.k), far = big ? 74 : 46; let best = null, least = 1e9;
      for (const f of [1, 1.5, 2.1, 2.8]) for (let i = 0; i < 16; i++) { const a = i * 22.5 * RAD, cx = p[0] + Math.cos(a) * (far * f + w / 2), cy = p[1] + Math.sin(a) * (far * f * .9 + h / 2), b = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], c = Math.abs((i * 22.5 - t.want + 540) % 360 - 180) + (f - 1) * 70 - (was === i + f * 100 ? 65 : 0) + tags.reduce((s, [, q, o]) => s + (through(ends(p, b), p, o) || through(ends(q, o), q, b) ? 150 : 0), 0); if (c >= least || b[0] < x0 + 6 || b[2] > X - 6 || b[1] < y0 + 6 || b[3] > base || taken.some(q => hit(b, q))) continue; least = c; best = [b, i + f * 100]; }
      if (best) { this.tags.set(t.k, best[1]); taken.push(best[0]); tags.push([t, p, best[0]]); }
    }
    // The letters of the compass, the heights and the towns, only where there is room
    const put = (x, y, w, h) => { const b = [x - w / 2, y - h / 2, x + w / 2, y + h / 2]; if (b[3] > base || b[0] < x0 + 2 || b[2] > X - 2 || taken.some(q => hit(b, q, 1))) return false; taken.push(b); return true; };
    g.textAlign = 'center'; font(700, big ? 21 : 18); for (const [n, x, y] of [['N', 0, 1], ['E', 1, 0], ['S', 0, -1], ['W', -1, 0]]) { const p = [x * (HALF + 1.8), y * (HALF + 1.8), -.4], q = C.spot(p); if (q && !this.hides(p) && put(q[0], q[1], 16, 18)) halo(n, q[0], q[1], '#dfe8e6'); }
    if (P.cut) { font(600, big ? 15 : 13); const a = C.spot([...A, 8]), b = C.spot([...B, 8]); if (a && b && Math.abs(a[0] - b[0]) > 40) { const [p, q] = a[0] <= b[0] ? [A, B] : [B, A], d = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1; for (const [z, t] of HEIGHTS) { const e = C.spot([p[0] + (p[0] - q[0]) / d * 1.2, p[1] + (p[1] - q[1]) / d * 1.2, z]), w = g.measureText(t).width; if (!e) continue; const x = Math.max(x0 + 4 + w, e[0]); g.textAlign = 'right'; if (put(x - w / 2, e[1], w, 14)) halo(t, x, e[1], '#c9d6d3'); } } }
    if (P.names) { font(500, big ? 15 : 13); g.textAlign = 'center'; for (const t of this.towns || []) { const p = [t.x, t.y, 0], q = C.spot(p), w = g.measureText(t.n).width; if (!q || this.hides(p) || !put(q[0], q[1] - 9, w, 14)) continue; g.fillStyle = '#f1f4f2'; g.beginPath(); g.arc(q[0], q[1], 1.8, 0, 7); g.fill(); halo(t.n, q[0], q[1] - 9, '#f1f4f2e0'); } }
    for (const [i, x, y] of this.pins) {
      g.beginPath(); g.arc(x, y, i > 1 ? 10 : 13, 0, 7); g.lineWidth = i > 1 ? 2 : 3; g.fillStyle = i > 1 ? '#101819d9' : '#f2d493'; g.strokeStyle = i > 1 ? '#f2d493' : '#14100a'; g.fill(); g.stroke(); if (i < 2) { g.fillStyle = '#14100a'; font(700, 17); g.textAlign = 'center'; g.fillText('AB'[i], x, y + 1); continue; }
      g.beginPath(); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x, y); g.lineTo(x + a * 5.5, y + b * 5.5); } g.lineWidth = 1.6; g.stroke();
    }
    font(600, px); g.textAlign = 'left'; for (const [t, p, b] of tags) {
      const [cx, cy] = ends(p, b); g.strokeStyle = '#0a1011b0'; g.lineWidth = 3.4; g.beginPath(); g.moveTo(cx, cy); g.lineTo(p[0], p[1]); g.stroke(); g.strokeStyle = '#ffffffe0'; g.lineWidth = 1.4; g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(p[0], p[1], 2.6, 0, 7); g.fill();
      g.beginPath(); g.roundRect(b[0], b[1], b[2] - b[0], b[3] - b[1], 7); g.fillStyle = '#101819f0'; g.fill(); g.strokeStyle = '#ffffffb8'; g.lineWidth = 1.3; g.stroke(); let x = b[0] + 9; if (t.c) { g.fillStyle = css(t.c); g.beginPath(); g.arc(x + 4, (b[1] + b[3]) / 2, 4.6, 0, 7); g.fill(); x += 14; } g.fillStyle = '#fff'; g.fillText(t.n, x, (b[1] + b[3]) / 2 + 1);
    }
    // What the see-through storm shows, and what the two colors of the wind mean here: which way it is to the radar
    font(500, big ? 16 : 14); if (told) halo(told, ...toldAt); if (wind) { const a = way(R.az + 180), z = way(R.az), fits = X1 - x0 - 34, len = t => t.map(s => g.measureText(s).width + 16), m = [[`Toward the radar (moving ${a})`, `Away from the radar (moving ${z})`], [`Toward radar (moving ${a})`, `Away from radar (moving ${z})`], [`To radar (${a})`, `Away from it (${z})`], ['To radar', 'Away']].slice(big ? 0 : 1).find((t, i, L) => i === L.length - 1 || len(t)[0] + len(t)[1] < fits), w = len(m), l = big ? (x0 + X - w[0] - w[1] - 26) / 2 : x0 + 12, x = [l, big ? l + w[0] + 26 : X1 - 12 - w[1]]; m.forEach((t, i) => { g.fillStyle = ['#14c95e', '#f0443a'][i]; g.beginPath(); g.arc(x[i] + 5, Y - 15, 5, 0, 7); g.fill(); halo(t, x[i] + 16, Y - 14); }); }
    const v = $('#hud-view'), t = this.cam.up > 72 ? 'From above' : 'From the ' + way(this.cam.az + 180); if (v.lastElementChild.textContent !== t) v.lastElementChild.textContent = t; v.firstElementChild.style.transform = `rotate(${Math.round(-this.cam.az)}deg)`;
  }

  /* ---------- fingers and the mouse ---------- */
  hit(x, y) { let b = null, d = 30; for (const [i, a, c] of this.pins) { const e = Math.hypot(a - x, c - y) + (i > 1 ? 6 : 0); if (e < d) { d = e; b = i; } } return b; }
  wire() {
    const o = this.o, at = e => [e.clientX, e.clientY], T = this.fingers; let last = 0, grip = null, two = null; T.clear();
    const pair = () => { const [a, b] = [...T.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), a: Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD }; }, seen = () => { this.touched = performance.now(); this.dirty = true; this.kick(); };
    const pan = (dx, dy) => { const c = this.cam, k = c.far * .84 / innerHeight, a = c.az * RAD, f = dy * k / Math.max(.35, Math.sin(c.up * RAD)), s = -dx * k; c.x = clamp(c.x + s * Math.cos(a) + f * Math.sin(a), -HALF, HALF); c.y = clamp(c.y - s * Math.sin(a) + f * Math.cos(a), -HALF, HALF); this.own = true; };
    o.addEventListener('contextmenu', e => e.preventDefault()); for (const k of ['touchstart', 'touchmove']) o.addEventListener(k, e => e.preventDefault(), { passive: false });
    o.addEventListener('pointerdown', e => {
      if (!this.cam) return; this.swing = this.glide = null; seen(); const p = at(e); T.set(e.pointerId, p); try { o.setPointerCapture(e.pointerId); } catch { /* it has gone already */ } if (T.size > 2) return; if (T.size === 2) { grip = null; two = pair(); return; }
      const k = e.button ? null : this.hit(...p), way = e.button > 0 || e.shiftKey; if (k === null && !way && e.timeStamp - last < 320) { last = 0; return this.home(); } last = k === null && !way ? e.timeStamp : 0; grip = { id: e.pointerId, k, pan: way, v: [0, 0], t: e.timeStamp, p, from: p, line: this.line.map(q => [...q]), at: k === null ? null : this.scene.under(p[0], p[1], .03) }; o.classList.add('on');
    });
    o.addEventListener('pointermove', e => {
      const p = at(e); if (!T.has(e.pointerId)) { if (e.pointerType === 'mouse') o.classList.toggle('grab', this.hit(...p) !== null); return; } T.set(e.pointerId, p); if (!this.cam) return; const c = this.cam;
      if (T.size === 2 && two) { const n = pair(), a = ((n.a - two.a + 540) % 360 + 360) % 360 - 180; c.far = clamp(c.far * two.d / n.d, 22, 320); if (Math.abs(a) < 40) c.az -= a; pan(n.x - two.x, n.y - two.y); two = n; return seen(); } if (!grip || grip.id !== e.pointerId) return;
      const dx = p[0] - grip.p[0], dy = p[1] - grip.p[1], dt = Math.max(1, e.timeStamp - grip.t), k = clamp(170 / Math.min(innerWidth, 900), .19, .46); grip.p = p; grip.t = e.timeStamp; if (Math.hypot(p[0] - grip.from[0], p[1] - grip.from[1]) > 8) last = 0; if (grip.k !== null) return this.drag(grip, p);
      if (grip.pan) pan(dx, dy); else { c.az += dx * k; c.up = clamp(c.up + dy * k * .75, 3, 89); grip.v = [dx * k / dt * .5 + grip.v[0] * .5, dy * k * .75 / dt * .5 + grip.v[1] * .5]; } seen();
    });
    const end = e => {
      if (!T.delete(e.pointerId)) return; if (T.size < 2) two = null; if (!T.size) o.classList.remove('on'); if (grip && grip.id === e.pointerId) { if (grip.k === null && !grip.pan && e.timeStamp - grip.t < 60 && Math.hypot(...grip.v) > .03 && !still.matches) this.glide = grip.v.map(v => clamp(v, -.5, .5)); grip = null; }
      else if (T.size === 1) { const [id, p] = [...T][0]; grip = { id, k: null, v: [0, 0], t: e.timeStamp, p, from: p }; } seen();
    };
    for (const k of ['pointerup', 'pointercancel', 'lostpointercapture']) o.addEventListener(k, end); o.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(clamp(e.deltaY * (e.deltaMode ? 24 : 1), -240, 240) * (e.ctrlKey ? .008 : .0016))); }, { passive: false });
  }
  // A or B goes with the finger along the floor, the grip between them takes both. The cut follows as fast as the worker can.
  drag(G, p) {
    const q = this.scene.under(p[0], p[1], .03); if (!q || !G.at) return; const L = G.line, M = HALF - .4, dx = q[0] - G.at[0], dy = q[1] - G.at[1], lim = (d, v) => clamp(d, -M - Math.min(...v), M - Math.max(...v)); let to;
    if (G.k > 1) { const a = lim(dx, L.map(l => l[0])), b = lim(dy, L.map(l => l[1])); to = L.map(l => [l[0] + a, l[1] + b]); } else { to = L.map(l => [...l]); to[G.k] = [clamp(L[G.k][0] + dx, -M, M), clamp(L[G.k][1] + dy, -M, M)]; if (Math.hypot(to[0][0] - to[1][0], to[0][1] - to[1][1]) < 6) return; }
    this.line = to.map(l => l.map(v => Math.round(v * 20) / 20)); const c = this.rec && this.rec.cut; this.scene.cut(c && c.rgba || null, NX, NZ, ...this.line, TOP, settings.smooth); this.strokes(); this.touched = performance.now(); this.dirty = true; this.kick(); this.run();
  }

  /* ---------- buttons ---------- */
  buttons() {
    const b = (k, icon, name, n, on) => `<button data-deep="${k}" aria-label="${name}" data-n="${n}"${on ? ' aria-pressed="false"' : ''}><svg><use href="#i-${icon}"/></svg></button>`, e = $('#deep-side'); e.innerHTML = b('x', 'x', 'Back to the map', 'Close') + b('air', 'wind', 'Moving air', 'Air', 1) + b('body', 'cloud', 'See-through storm', 'Storm', 1) + b('cut', 'slice', 'Cut', 'Cut', 1) + b('spin', 'spin', 'Turn it by a quarter', 'Turn') + b('more', 'tools', 'What to show', 'Options');
    e.onclick = x => { const q = x.target.closest('[data-deep]'), k = q && q.dataset.deep; if (k === 'x') this.stop(); else if (k === 'more') this.options(); else if (k === 'spin') this.turn({ az: Math.round((this.cam || { az: 0 }).az / 90) * 90 + 90 }, true, 700); else if (k) this.flip(k); }; this.marks();
  }
  // One of the switches. air is the main one of the three streams
  flip(k) {
    if (AIR[k] && !P.air) { P.air = P[k] = true; } else P[k] = k === 'body' ? !this.body : !P[k]; if (k === 'air' && P.air && !this.flows) P.up = P.down = P.feed = true; if (AIR[k] && !this.flows) P.air = false;
    saveSettings(); this.marks(); if (this.scene) { this.strokes(); this.touched = performance.now(); this.dirty = true; this.kick(); this.run(); this.note(); }
  }
  marks() { const on = k => !!(k === 'body' ? this.body : P[k]); for (const b of $$('#deep-side [aria-pressed]')) b.setAttribute('aria-pressed', on(b.dataset.deep)); for (const b of $$('#sheet [data-show]')) b.setAttribute('aria-checked', on(b.dataset.show)); if (this.parts) { this.parts.mark(); this.parts.fill(); } }
  // A measurement for one of the parts, or for all three. The others keep what they have, also those that went along with the floor so far
  choose(id) { const k = this.part; if (!this.lit(k)) this.flip(k); this.give(k, id); }
  give(k, id) {
    const was = NAMED.map(p => this.of(p)), to = NAMED.map((p, i) => k === 'all' || k === p ? id : was[i]); if (!KIND[id] || to.join() === was.join()) return;
    [P.id, P.cutId, P.bodyId] = to; saveSettings(); chips(); paint(); this.marks(); this.dirty = true; this.kick(); this.run(); this.note();
  }
  // Something was set on the page with the layers, which on a computer can be open beside the view: the units of the wind, the least echo, smooth pictures
  tuned() { if (this.on) { this.marks(); this.redye(); this.touch(); this.run(); } }
  row(k, n, s, c) { return `<button class="row" role="switch" aria-checked="false" data-show="${k}"${c ? ' style="padding-left:18px"' : ''}>${c ? `<i style="flex:none;width:14px;height:14px;border-radius:50%;background:${css(c)}"></i>` : ''}<span class="g"><b>${n}</b>${s ? `<small>${s}</small>` : ''}</span><i class="sw"></i></button>`; }
  // to: the part that somebody wants to set
  options(to) {
    const b = sheet('Storm in 3D', this.parts.html() + this.row('air', 'Moving air', 'Streaks along the way that the air takes through the storm, about 150 times as fast as it really goes') + ['up', 'down', 'feed'].map(k => this.row(k, AIR[k][0], AIR[k][2], AIR[k][1])).join('') + this.row('names', 'Names', 'The labels: what is what, and the towns')
      + `<h3 class="h">What is measured, and what is not</h3><p class="small">In every scan the radar goes around at up to 15 heights. Put on top of each other, they make this picture. It is drawn 1.7 times as tall as the storm is.</p><p class="small" style="padding-top:10px">A radar only measures how fast the air comes closer or moves away. The wind sideways is worked out from that at every height. Up and down it cannot see at all. But air does not vanish: where it flows together near the ground and apart higher up, it must rise in between. That is what the streaks show.</p>
      <p class="small" style="padding-top:10px">This was tested on 28 scans of storms with tornadoes. Four of them were too close to the radar. In 23 of the other 24 it found an updraft. In 18 there was a second sign of where the air really rises: raindrops carried far above the freezing level. Of two spots equally far from the rotation, the one with such drops had the stronger calculated lift in 66 of 100 comparisons, where 50 would be chance. So take the updraft as a reasonable guess of where the air rises. How fast it does is a rough one, and all strong updrafts look about the same here.</p><p class="small" style="padding-top:10px">Where air sinks, the same sums could not tell: in 22 of those storms they let it sink in heavy rain no more often than anywhere else. So the rear-flank downdraft is drawn where it usually is, behind the rotation and to the right of it, seen the way the storm goes. Nearly every storm that turns this strongly has one. Its way sideways is that of the measured wind.</p><p class="mute small" style="padding-top:10px">It shows the storm at the time of the scan, not what comes next. It works best 15 to 80 miles from a radar. Closer than 12 miles the radar cannot see the top of the storm, and further away it misses the lowest mile.</p>`, { peek: true, onclose: () => document.body.classList.remove('tuning') }); document.body.classList.toggle('tuning', !desk());
    b.onclick = e => { const x = e.target.closest('[data-show]'); if (x) this.flip(x.dataset.show); }; this.parts.wire(b, to); this.marks();
  }
}
