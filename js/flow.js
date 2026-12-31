// Wind particles on the map: works out which wind belongs on this screen, gets it for the part in view,
// and hands it to particles.js. On the radar tab that is what the radar measured, with a forecast model around it.
import { $, $$, settings, saveSettings, store, toast, desk, foot } from './util.js';
import { S, ctx, sheet } from './app.js';
import { Particles, SPEED } from './particles.js';
import { MODELS } from './models.js';
import { KT, MI } from './geo.js';
import { gaps } from './overlays.js';

const TABS = { radar: 1, satellite: 1, models: 1 };
const LEVELS = [['10m', '33 ft'], ['80m', '260 ft'], [925, '2,500 ft'], [850, '5,000 ft'], [700, '10,000 ft'], [500, '18,000 ft'], [250, '34,000 ft']], high = l => ({ '100m': '330 ft' })[l] || (LEVELS.find(x => String(x[0]) === String(l)) || LEVELS[0])[1];
const FIELD = { w850: 850, w500: 500, w250: 250 };
// What the streak colors mean, in the unit chosen for wind.
const speedKey = () => {
  const u = settings.radarWind, one = u === 'mph' ? MI / 3600 : KT, end = 62, x = v => (v / end * 100).toFixed(1) + '%', S = SPEED.filter(q => q[0] <= end);
  return `<i style="background:linear-gradient(90deg,${S.map(([v, ...c]) => `rgb(${c}) ${x(v)}`).join()})"></i>${[10, 25, 50, 75, 100].map(n => `<b style="left:${x(n * one)}">${n}</b>`).join('')}<b>${u}</b>`;
};
const NODE = 4, MOST = 42000, EDGE = .12;                         // screen px between nodes, nodes at most, how far past the screen to look

export class Flow {
  constructor(map, engine, models) {
    this.map = map; this.E = engine; this.M = models; this.kept = new Map(); this.jobs = new Map(); this.p = new Particles(map, $('#wind')); this.p.gaps = () => gaps(map); this.q = null; this.two = false; this.said = null;
    map.on('moveend', () => this.later(90)); addEventListener('resize', () => this.later(200));
  }
  // The national map of the velocity or of the speed of the wind: there the wind comes from several radars at once (nation.js), at 5,000 feet.
  get many() { const R = ctx.raster; return S.src === 'national' && !!R && !!R.it && /^(VEL|WIND)$/.test(R.it.id); }
  get on() { return !S.drive && !S.deep && !!TABS[S.tab] && !!settings.wind[S.tab]; }
  toggle(on = !settings.wind[S.tab]) { if (!TABS[S.tab]) return; settings.wind[S.tab] = on; saveSettings(); this.sync(); }

  // Which wind goes with a measurement: the one over the ground, or (true) the one a storm on the move feels.
  moves(id) { const { rel } = settings.wind; return S.src === 'site' && !!S.stormNow && (rel === 'on' || rel === 'auto' && /^(SRV|ROT)$/.test(id)); }
  // On a split screen maps of both kinds may stand side by side. Then a second set of particles (q) draws the other wind, out of sight, and split.js copies it onto the maps that it is for. of: the set for the map of a measurement.
  of(id) { return this.two && this.moves(id) !== this.rel ? this.q : this.p; }
  field(f) { this.p.setField(f); if (this.two) this.q.setField(f); }
  hold(on) { this.p.hold(on); if (this.q) this.q.hold(on); }

  // Something that decides the wind may have changed: the tab, the product, a setting.
  sync() {
    const W = settings.wind, on = this.on, site = S.src === 'site'; $('#b-wind').setAttribute('aria-pressed', on);
    if (!on || this.src !== S.src) { this.field(null); this.say(null); this.src = S.src; }
    if (!on) { clearTimeout(this.t); this.p.stop(); if (this.q) this.q.stop(); this.two = false; this.halt(); this.kept.clear(); return; }
    const rel = this.rel = this.moves(this.E.product), two = this.two = !!ctx.split && ctx.split.on && ctx.split.ids.some(id => this.moves(id) !== rel), storm = ctx.layer.opt.storm;
    if (two && !this.q) { this.q = new Particles(this.map, document.createElement('canvas')); this.q.gaps = this.p.gaps; ctx.split.spread(this.q); }
    const o = { density: W.amount, colour: W.colour, faint: (site || this.many) && W.from !== 'model' ? .5 : 1, only: (site || this.many) && W.from === 'radar', foot: ctx.split && ctx.split.on ? 0 : foot(), still: matchMedia('(prefers-reduced-motion:reduce)').matches };
    this.p.set({ ...o, rel: rel ? storm : null }); this.p.start(); if (two) { this.q.set({ ...o, rel: rel ? null : storm }); if (!this.q.running) { this.q.setField(this.p.f); this.q.start(); } } else if (this.q) this.q.stop(); this.later(0);
  }
  later(ms) { if (!this.on) return; clearTimeout(this.t); this.t = setTimeout(() => this.run(), ms); }

  window() {                                                      // the view as a grid of nodes, a little larger than the screen
    const m = this.map, part = ctx.split && ctx.split.on, [w, h] = part ? ctx.split.size : [innerWidth, innerHeight], c = desk() && !part ? m.unproject([w / 2, h / 2]) : m.getCenter(), px = 1 / (512 * 2 ** m.getZoom()), W = w * (1 + 2 * EDGE) * px, H = h * (1 + 2 * EDGE) * px, y = c.lat * Math.PI / 180;
    const s = Math.max(NODE * px, 250 / (4.0075e7 * Math.cos(y)), Math.sqrt(W * H / MOST)), at = (v, size) => Math.floor((v - size / 2) / s) * s;
    return { x0: at((c.lng + 180) / 360, W), y0: at(.5 - Math.asinh(Math.tan(y)) / (2 * Math.PI), H), s, nx: Math.ceil(W / s) + 2, ny: Math.ceil(H / s) + 2 };
  }

  // Which wind this screen wants: { radar: a scan or null, models: tried in this order, level, t, run: the one the map is from }.
  plan() {
    const W = settings.wind, E = this.E;
    if (S.src === 'model') {
      const s = this.M.shown, f = this.M.frames[this.M.i]; if (!s || f && f.t !== s.frame.t) return null;                  // the hour asked for is not in yet: the old map is dimmed, its wind rests
      const level = W.over === 'auto' ? FIELD[s.field] || '10m' : W.over, own = (s.field === 'wind' ? '10m' : FIELD[s.field]) === level;
      // From afar the wind of a 3 km model is five times as many bytes as the map. On a metered line the GFS will do there, unless the map itself is that wind.
      const thin = this.M.metered && !own && /^(hrrr|rrfs)$/.test(s.model) && this.map.getZoom() < 6.5;
      return { radar: null, models: thin ? ['gfs', s.model] : [s.model], level, t: s.frame.t, run: s.frame.run, thin };
    }
    const many = this.many, F = S.src === 'site' ? E.frames : ctx.raster.frames, f = S.src === 'site' ? E.frame : many ? F[S.playing ? F.length - 1 : ctx.raster.i] : null; if (!F.length || S.src === 'site' && !(f && f.sweep)) return null;      // a loop of the national map goes by too fast, so there the newest wind stays
    const c = this.map.getCenter(), near = c.lat > 21 && c.lat < 53 && c.lng > -135 && c.lng < -60;                   // roughly where the HRRR reaches
    return { radar: W.from !== 'model' && f || null, models: (S.src === 'site' || many) && W.from === 'radar' ? [] : near && !this.M.metered ? ['hrrr', 'gfs'] : ['gfs'], level: S.src === 'satellite' ? W.sky : many ? 850 : W.level, t: F[F.length - 1].t };      // one hour of model wind does for a whole loop
  }

  // One at a time, newest wish last: a playing loop asks more often than a phone can answer.
  async run() {
    if (this.busy) { this.again = true; return; } this.busy = true;
    do { this.again = false; if (this.on) try { await this.once(); } catch (e) { if (window.TEST) console.log('wind:', e && e.message); } } while (this.again);
    this.busy = false;
  }
  async once() {
    if (S.src === 'model' && !this.M.ready(this.M.i)) this.halt();                                                   // the map asked for has the line to itself, its wind comes after it
    const P = this.plan(), E = this.E, src = S.src; if (!P) { this.field(null); this.say(src === 'site' && E.frames.some(f => f.sweep || f.stale) ? 'waiting for a scan' : null); return; }
    const win = this.window(), at = [win.x0, win.y0, win.s, win.nx, win.ny].join(), f = P.radar; if (at !== this.at) { this.at = at; this.kept.clear(); }
    if (src === 'model' && S.playing) { this.halt(); this.field(null); this.say('paused while the loop plays'); return; }                  // forecast hours go by faster than their wind can be fetched
    const m = this.model(P, win), k = f && this.key(f);      // the model part comes when it comes, and calls again
    if (f && !this.kept.has(k)) {
      if (this.then && Math.abs(this.then - f.t) > 72e4) { this.field(null); this.then = 0; }                             // a loop back at its start: better no wind than one from an hour later
      const j = this.radar(f, win, at); this.ahead(win, at); await j;
    } else if (f) this.ahead(win, at);
    if (!this.on || src !== S.src || at !== this.at) return; this.show(f ? this.kept.get(k) || null : null, m, P);
  }
  keep(k, v) { this.kept.set(k, v); if (this.kept.size > Math.max(32, this.E.frames.length + 6)) this.kept.delete(this.kept.keys().next().value); }
  key(f) { return f.mos ? ['n', f.t, ctx.nation.have(f.t)].join() : ['r', f.vol.id, f.t, f.count, (f.sweep.elev || 0).toFixed(1), this.E.wind && this.E.wind.from].join(); }
  // What the radar measured in scan f, worked out once.
  radar(f, win, at) {
    const k = this.key(f), id = k + at; if (this.jobs.has(id)) return this.jobs.get(id);
    const j = (f.mos ? ctx.nation.flow(win, f.t) : this.E.flow(win, f)).catch(() => null).then(r => { this.jobs.delete(id); if (at === this.at) this.keep(k, r); }); this.jobs.set(id, j); return j;
  }
  // While a loop plays, the scans to come are worked out beforehand, one in each worker, so that each has its own wind when its turn comes.
  // Pictures go first: right after a tap on another product or tilt this waits until all of the loop has it.
  ahead(win, at) {
    const E = this.E, F = E.frames, n = F.length; if (!S.playing || S.src !== 'site' || !this.on || at !== this.at || F.some(f => f.stale || f.m !== E.m || f.e !== E.elev)) return;
    for (let q = 1; q < n && this.jobs.size < E.pool.ws.length; q++) { const f = F[(E.i + q) % n]; if (f.sweep && !this.kept.has(this.key(f)) && !this.jobs.has(this.key(f) + at)) this.radar(f, win, at).then(() => this.ahead(win, at)); }
  }
  halt() { if (this.ctl) this.ctl.abort(); this.ctl = this.job = null; }

  // The model's wind for this window if it is in, otherwise undefined while it loads and null when there is none.
  model(P, win) {
    if (!P.models.length) return null; const hour = P.hour = [P.models, P.level, P.run ? [P.run, P.t] : Math.round(P.t / 36e5)].join(), k = 'm,' + hour; if (this.kept.has(k)) return this.kept.get(k); if (this.job === k + this.at) return undefined;
    if (this.hour !== hour) { this.halt(); this.hour = hour; } if (!this.ctl) this.ctl = new AbortController(); const job = this.job = k + this.at, { signal } = this.ctl;
    (async () => {
      let best = null; for (const level of P.level === '10m' ? ['10m'] : [P.level, '10m']) {
        for (const id of P.models) { const w = await this.M.wind(win, { model: id, level, t: P.t, run: P.run, signal }).catch(() => null); if (signal.aborted) return; if (!w) continue; let n = 0; for (let i = 0; i < w.u.length; i += 7) if (w.u[i] === w.u[i]) n++; if (n && (!best || n > best.n * 1.3)) best = { w, n }; if (n * 7 > w.u.length * .5) break; }
        if (best) break;
      }
      if (job !== this.job) return; this.job = null; this.keep(k, best && best.w); if (!best) setTimeout(() => { if (this.kept.get(k) === null) { this.kept.delete(k); if (!document.hidden) this.later(0); } }, 3e4); this.later(0);      // ask again in half a minute, or when the app is looked at again
    })();
    return undefined;
  }

  show(r, m, P) {
    this.then = r ? P.radar.t : 0; let f = r || m || null; const wait = m === undefined;
    if (r && m) {                                                 // the radar where it measured, easing into the model where it did not
      const n = r.u.length, u = new Float32Array(n), v = new Float32Array(n);
      for (let k = 0; k < n; k++) { const q = r.q[k], a = m.u[k], b = m.v[k], ok = r.u[k] === r.u[k]; if (a !== a || ok && q >= 1) { u[k] = r.u[k]; v[k] = r.v[k]; } else if (!ok) { u[k] = a; v[k] = b; } else { u[k] = a + (r.u[k] - a) * q; v[k] = b + (r.v[k] - b) * q; } }
      f = { ...r, u, v };
    }
    if (m) this.from = P.hour; if (f || !wait || this.from !== P.hour) this.field(f);                           // while the right wind loads: none, rather than that of another hour or height
    const from = [r && (P.radar.mos ? 'the radars' : 'radar'), m && `${MODELS[m.model].n} at ${high(m.level === '80m' && /^(ecmwf|aifs)$/.test(m.model) ? '100m' : m.level)}`].filter(Boolean).join(' + ');
    const c = this.map.getCenter(), off = S.src === 'model' && this.M.shown && !this.M.value(c.lng, c.lat);           // off the edge of this model, which another line says
    this.say(off ? null : !from ? wait ? 'loading' : P.radar && !P.models.length ? P.radar.mos ? 'none seen here' : 'no velocity in this scan' : 'not available right now' : from + (wait ? ', model loading' : '') + (this.rel && !this.two ? ', storm-relative' : '') + (P.thin && m && m.model === 'gfs' ? ', to save data' : '')); if (f && P.radar) this.hint();
  }
  say(t) {
    if (t === this.said) return; this.said = t; const e = $('#hud-wind'); e.hidden = !t; if (!t) return; e.innerHTML = '<svg><use href="#i-wind"/></svg><span></span>'; for (const x of (t === 'loading' ? 'Loading the wind' : 'Wind: ' + t).split(/(?<=,) /)) { const b = document.createElement('i'); b.textContent = x; e.lastElementChild.append(b, ' '); }
  }
  hint() { if (store.get('windHint', false)) return; store.set('windHint', true); toast('The streaks show the wind. Tap the line at the top for its height and color', 5200); }

  options() {
    const W = settings.wind, on = () => !!settings.wind[S.tab], seg = (k, L) => `<div class="seg" data-g="${k}">${L.map(([v, n]) => `<button data-v="${v}" aria-pressed="${v === String(W[k])}">${n}</button>`).join('')}</div>`, site = S.src === 'site', many = this.many, key = S.src === 'model' ? 'over' : S.src === 'satellite' ? 'sky' : 'level', still = matchMedia('(prefers-reduced-motion:reduce)').matches;
    const b = sheet('Wind particles', `<button class="row" role="switch" aria-checked="${on()}" data-on="1"><span class="g"><b>Show on ${S.src === 'model' ? 'the forecast maps' : S.src === 'satellite' ? 'satellite pictures' : 'the radar'}</b><small>${still ? 'Streaks along the wind. The bright end points where it is going. Longer means stronger' : 'Moving streaks that follow the wind. Longer and faster means stronger'}</small></span><i class="sw"></i></button>
      ${site || many ? `<h3 class="h">Wind from</h3>${seg('from', [['both', 'Both'], ['radar', 'Radar only'], ['model', 'Model only']])}<p class="mute small" style="margin-top:8px">${many ? 'Bright streaks are the wind that the radars see, put together from all that reach a place. Faint streaks come from a forecast model. Both are about 5,000 feet up.' : 'Bright streaks are where the radar measured the wind. It only sees movement toward or away from itself, so the part across the beam is an estimate from the pattern around it. Faint streaks come from a forecast model.'}</p>` : ''}${site ? `
      <h3 class="h">Relative to the storm</h3>${seg('rel', [['auto', 'Automatic'], ['on', 'Always'], ['off', 'Never']])}<p class="mute small" style="margin-top:8px">Takes out the storm's own movement, so rotation closes into a circle. Automatic does this with Storm-relative and Rotation, on each map of a split screen for itself.</p>` : ''}
      ${many ? '' : `<h3 class="h">Height of the model wind</h3><div class="scroll" data-g="${key}" style="display:flex;gap:8px;margin:0 -18px;padding:0 18px">${[...(key === 'over' ? [['auto', 'Matches the map']] : []), ...LEVELS].map(([v, n]) => `<button class="chip" data-v="${v}" aria-pressed="${String(v) === String(W[key])}">${n}</button>`).join('')}</div><p class="mute small" style="margin-top:8px">33 and 260 feet are above the ground, the others above sea level.</p>`}
      <h3 class="h">Look</h3>${seg('colour', [['white', 'White'], ['speed', 'Colored by speed']])}<div class="key" ${W.colour === 'speed' ? '' : 'hidden'}>${speedKey()}</div><label class="row"><span class="g"><b>How many</b><input type="range" min=".5" max="2" step=".25" value="${W.amount}" data-amount="1"></span></label>`, { peek: true });
    b.onclick = e => {
      const o = e.target.closest('[data-on]'), v = e.target.closest('[data-v]'); if (o) { this.toggle(!on()); o.setAttribute('aria-checked', on()); }
      if (v) { const g = v.closest('[data-g]'); W[g.dataset.g] = /^\d+$/.test(v.dataset.v) ? +v.dataset.v : v.dataset.v; $$('[data-v]', g).forEach(x => x.setAttribute('aria-pressed', x === v)); $('.key', b).hidden = W.colour !== 'speed'; saveSettings(); this.sync(); }
    };
    b.oninput = e => { if (e.target.dataset.amount) { W.amount = +e.target.value; saveSettings(); this.sync(); } };
  }
}
