// NOAA's odds for every storm on the map: the files are fetched for the moment on screen, each storm gets its outline and a tag with its chance, and a tap explains it (oddslogic.js knows what is in the files).
import { $, net, settings, saveSettings, clock, ago, esc, radio, desk } from './util.js';
import { inPoly, inverse, compass, MI } from './geo.js';
import * as ov from './overlays.js';
import * as O from './oddslogic.js';
import { nearby } from './tools.js';
import { LEVELS as MARKS, percent as sure, rating, bars, airSaid } from './torlogic.js';
import { S, ctx, sheet, closeSheet, overlay, setSource, setSite, nearest, chips, cells, paint, play, goTo } from './app.js';

const MIN = O.MIN, HOUR = 60 * MIN, REACH = 15 * MIN, LATE = 25 * MIN, WHOLE = 6 * MIN;      // REACH: so long a storm can be moved on along its way, about 5 miles off on average by then, and so old may the newest file be. LATE: so old if NOAA has nothing newer, because the newest picture can be 10 minutes old itself. WHOLE: older than this, hardly any file still comes in. On a bad day one in five does, up to 22 minutes late, and then the one next to it has to do
const wide = matchMedia('(min-width:760px),(min-width:560px) and (max-height:480px)');                 // the sheet stands beside the map instead of below it
const tile = (k, l) => `<i class="odd" style="--c1:${O.COLORS[l]}"><svg><use href="#i-${k === 'tor' ? 'tornado' : k}"/></svg></i>`, next = '<svg><use href="#i-right"/></svg>';
const stamp = f => f.sweep ? f.sweep.start : f.t;                                                        // when a picture was taken
const TIED = /^(Tornado|Severe Thunderstorm|Extreme Wind|Special Marine) /;                             // the warnings that are about one storm

export class Odds {
  constructor(map, engine) { Object.assign(this, { map, engine, view: null, files: [], known: [], spans: [], jobs: new Set(), busy: 0, bad: new Map(), miss: new Map(), lost: new Set(), listing: 0, hold: 0, asked: 0, heard: 0, n: 0, key: '', page: null, find: null, hit: null }); }
  show(view) { const v = settings.layers.odds && ov.fits('odds', view) ? view : null, other = v !== this.view; this.view = v; if (other) this.key = ''; this.scan(); }
  scan() { if (this.view) this.load(); this.draw(); }              // another picture is on screen, or time has gone on
  mend() { this.bad.clear(); this.miss.clear(); this.lost.clear(); this.hold = this.asked = 0; this.scan(); }      // the line is back
  moved() { if (this.view && this.box && !this.fits()) this.draw(); }

  /* ---------- which odds for which moment ---------- */
  // The time of the picture on screen, and whether it is the newest there is. A picture without a time of its own (est) is one of now.
  time() {
    const E = this.engine, R = ctx.raster, now = [Date.now(), true]; if (S.src === 'site') { const f = E.frame; return f ? [stamp(f), !E.archive && f === E.frames[E.frames.length - 1]] : E.archive ? [E.archive, false] : now; }
    const f = R && R.frames[R.i]; return f && !f.est ? [f.t, R.i === R.frames.length - 1] : now;
  }
  front() { const L = S.src === 'site' ? this.engine.frames : ctx.raster ? ctx.raster.frames : [], f = L[L.length - 1]; return f && !f.est ? stamp(f) : Date.now(); }      // the time of the newest picture
  // The file for a moment, and how far its storms have to be moved to fit: { F, t, dt }, or null.
  at(t) { const F = O.nearest(this.files, t, REACH); return F && { F, t, dt: t - F.t }; }
  last() { return this.files[this.files.length - 1]; }
  newest() { const F = this.last(); return F && Date.now() - F.t < REACH ? F : null; }
  // NOAA's list has just come in, and there is nothing newer in it than what is here.
  still() { const now = Date.now(), l = this.known[this.known.length - 1], F = this.last(); return Math.abs(now - this.heard) < 3 * MIN && !this.lost.size && navigator.onLine !== false && !(l && l.t > Math.max(F ? F.t : 0, now - LATE)); }
  // For the picture on screen: the newest picture gets the newest odds. And for this very moment, whatever is on screen.
  now() { if (!this.view) return null; const [t, last] = this.time(), F = last && this.newest(); return F && F.t - t < 10 * MIN && t - F.t <= REACH ? { F, t, dt: t - F.t } : this.at(t); }
  live() { const F = this.view && this.newest(), t = Date.now(); return F ? { F, t, dt: Math.max(0, t - F.t) } : null; }

  /* ---------- fetching ---------- */
  // Which moments need a file, the most urgent first, as [time, how far off it may be]. On mobile data fewer of them, and the storms are moved along their way in between.
  wants() {
    const slow = this.engine.metered, W = [], now = Date.now(), [t, last] = this.time(), past = this.view === 'past', p = this.page; if (!S.playing && !(last && Math.abs(now - t) < 10 * MIN)) W.push([t, 70e3]);
    if (p && p.past === past) {       // the hour before the page's file, and what has come since: as many files as it takes to follow the storm through them
      const c = p.x.F.t, G = !p.past && this.last(), [step, far] = slow ? [13 * MIN, 16 * MIN] : [10 * MIN, 14 * MIN]; for (let m = G && G.t - c <= HOUR ? G.t : c; m > c - 55 * MIN;) { const f = this.files.find(f => f.t < m && f.t >= m - far); if (f) m = f.t; else W.push([m -= step, 3 * MIN]); }
    }
    if (past) for (const f of [...this.engine.frames].sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))) W.push([f.t, slow ? 5 * MIN : 100e3]);
    else if (S.playing) for (const f of S.src === 'site' ? this.engine.frames : ctx.raster.frames) if (!f.est) W.push([f.t, slow ? 9 * MIN : 6 * MIN]);
    return W.filter(([x]) => x >= O.FIRST - 2 * MIN);
  }
  // The names of the files have to be known first. listed: they are, for all that is close enough to a moment. lacks: the lists that are missing for what is wanted, as [from, to], in half hours. For a past storm all of its time at once.
  listed(t) { const now = Date.now(); return this.spans.some(([a, b, until]) => until > now && a <= t - REACH && b >= t + REACH); }
  lacks() {
    const H = HOUR / 2, out = [], E = this.engine, past = this.view === 'past', T = this.wants().filter(([t, reach]) => !O.nearest(this.files, t, reach) && !this.listed(t)).map(w => w[0]); if (T.length && past && E.archive) T.push(E.archive - 75 * MIN, E.archive + 15 * MIN);
    for (const t of T.sort((a, b) => a - b)) { const a = Math.floor((t - REACH) / H) * H, b = Math.ceil((t + REACH) / H) * H, l = out[out.length - 1]; if (l && a - l[1] <= HOUR) l[1] = Math.max(l[1], b); else out.push([a, b]); } return out;
  }
  // A short rest after a failure. No longer than that, also when the phone's clock is set back meanwhile.
  get held() { const d = this.hold - Date.now(); return d > 0 && d <= 2e4; }
  async load() {
    if (!this.view || radio || navigator.onLine === false || !/^(radar|satellite)$/.test(S.tab)) return; const now = Date.now(), F = this.last(), J = [], [old, long] = this.engine.metered ? [6, 4.4] : [4, 2.4]; if (now - this.listing < 31e3) { this.more = true; return this.pump(); } if (this.held) return;      // a list that takes longer got lost while the phone slept
    if (this.view !== 'past' && Math.abs(now - this.asked) > 40e3 && !(F && now - F.t < old * MIN && Math.abs(now - F.here) < long * MIN)) { this.asked = now; J.push(this.list(F && now - F.t < HOUR ? F.t + 1e3 : now - LATE, Math.max(now, F ? F.t : 0) + REACH).then(() => { this.heard = Date.now(); })); }      // a new file comes every two minutes, and gets there two minutes late. The phone's clock may be wrong, so it counts as well how long the last one has been here
    J.push(...this.lacks().map(([a, b]) => this.list(a, b))); if (J.length) { this.listing = now; try { await Promise.all(J); this.lost.delete('list'); } catch { if (this.listing === now) { this.hold = Date.now() + 2e4; this.asked = 0; this.lost.add('list'); } } if (this.listing !== now) return; this.listing = 0; this.draw(); }
    this.pump(); if (this.more) { this.more = false; this.load(); }
  }
  async list(a, b) {                                               // the names of the files from a to b. After the newest one, and for the last minutes, there may be more of them soon. Half a list would leave holes for good, so it has to come to its end
    const now = Date.now(), end = () => this.view === 'past' ? now : (this.known[this.known.length - 1] || { t: 0 }).t, ask = async (u, cache) => { const x = await net(u, { as: 'text', timeout: 15000, cache }); if (/<\/ListBucketResult>/.test(x)) return O.names(x); if (cache) return ask(u, 0); throw new Error('half a list'); }, L = (await Promise.all(O.lists(a, b).map(u => ask(u, b < Math.min(now - HOUR, end()) ? 86400 : 0)))).flat().map(([t, k]) => [t, { t, k }]);
    this.known = [...new Map([...this.known.map(n => [n.t, n]), ...L]).values()].sort((x, y) => x.t - y.t); const whole = Math.min(now - WHOLE, end()); this.spans.push([a, Math.min(b, whole), Infinity]); if (b > whole) this.spans.push([a, b, now + 2 * MIN]); this.spans = this.spans.filter(s => s[2] > now && s[1] > s[0]);
  }
  next() {                                                         // the file wanted most that is neither here nor on its way
    const now = Date.now(), here = [...this.files, ...[...this.jobs].map(t => ({ t }))], has = new Set(here.map(f => f.t)), N = this.known.filter(n => !(this.bad.get(n.t) > now)), l = N[N.length - 1], F = this.last(); if (this.view !== 'past' && l && now - l.t < (this.page && !this.page.past ? HOUR : LATE) && !has.has(l.t) && !(F && F.t >= l.t - MIN)) return l;
    for (const [t, reach] of this.wants()) { if (O.nearest(here, t, reach) || !this.listed(t)) continue; const n = O.nearest(N, t, REACH); if (n && !has.has(n.t)) return n; } return null;
  }
  pump() {
    const nap = Date.now() - performance.now(); if (Math.abs(nap - this.nap) > 3e4) { this.busy = 0; this.jobs = new Set(); } this.nap = nap;      // what was on its way when the phone fell asleep is lost, and its time limit has stood still meanwhile. The clock of the day has not, and that tells
    while (this.busy < 2 && this.view && !this.held) { const n = this.next(); if (!n) return; this.get(n); }
  }
  async get({ t, k }) {
    const J = this.jobs; this.busy++; J.add(t); let there = false;
    try { const j = await net(O.address(k), { timeout: 25000, cache: Date.now() - t < HOUR ? 7200 : 86400 }); there = true; if (!this.files.some(x => x.t === t)) { const F = O.read(j, t); F.here = Date.now(); this.files = this.kept([...this.files, F].sort((a, b) => a.t - b.t)); this.n++; } this.lost.delete('file'); }      // after a short sleep the same file may come twice: the first one stays, an open page holds on to its storms
    catch (e) { if (J !== this.jobs) return; const m = (this.miss.get(t) || 0) + 1, bad = there || e instanceof SyntaxError || /^HTTP 40[34]/.test(e.message); this.miss.set(t, m); if (bad || m > 2) this.bad.set(t, Date.now() + (bad ? REACH : 5 * MIN)); else this.hold = Date.now() + 2e4; this.lost.add('file'); }      // a file that is broken: the one next to it will do. Anything else is the line, but on the phone a file that is gone looks just like that, so after three tries it is left alone for a while
    if (J === this.jobs) { this.busy--; J.delete(t); } this.draw(); this.load();      // what is wanted next may need a list first
  }
  // Files far from everything on screen are let go. What is wanted has to stay, or it would be loaded again and again.
  kept(L) { const [t] = this.time(), p = this.page, W = this.wants().map(w => w[0]); return L.filter((f, i) => i === L.length - 1 || Math.abs(f.t - t) < 5 * HOUR || p && Math.abs(f.t - p.x.F.t) < 2 * HOUR || W.some(x => Math.abs(x - f.t) <= REACH)); }

  /* ---------- on the map ---------- */
  fits() { const b = this.map.getBounds(), B = this.box; return b.getWest() >= B[0] && b.getSouth() >= B[1] && b.getEast() <= B[2] && b.getNorth() <= B[3]; }
  turn() { if (!(this.view === 'past' && S.playing)) this.put('#sheet.on #o-found', () => this.found()); this.put('#sheet.on #s-odds', () => this.row()); this.write(); }              // what is open in the sheet goes along
  put(id, h) { const e = $(id); if (!e) return; h = typeof h === 'string' ? h : h(); if (e._h !== h) { e.innerHTML = e._h = h; return e; } }
  draw() {
    this.turn(); const N = this.drawn = this.now(); if (!N) { if (this.key !== 'none') { this.key = 'none'; this.box = null; ov.setOdds(this.map, []); } return; }
    const { by, from } = settings.odds, b = this.map.getBounds(), w = b.getEast() - b.getWest(), h = b.getNorth() - b.getSouth(), key = [N.F.t, Math.round(N.dt / 2e4), by, from].join(); if (key === this.key && this.box && this.fits()) return; this.key = key; const B = this.box = [b.getWest() - w / 2, b.getSouth() - h / 2, b.getEast() + w / 2, b.getNorth() + h / 2];
    const near = s => { const [x, y] = O.drift(s, N.dt), k = s.box; return k[2] + x > B[0] && k[3] + y > B[1] && k[0] + x < B[2] && k[1] + y < B[3]; };      // its outline, not its middle: from close by, that can be far off
    ov.setOdds(this.map, N.F.S.filter(s => s[by] >= from && near(s)).sort((a, b) => b[by] - a[by]).map(s => ({ by, p: s[by], level: O.level(s[by]), c: O.COLORS[O.level(s[by])], text: O.percent(s[by]), id: s.id, ring: O.at(s, N.dt).ring })));
  }
  // The storm at a place: the one whose outline is around it, or the nearest one within so many metres. { s, F, dt, t }
  near(lat, lon, reach = 0, N = this.now(), ok = () => true, by = 'tor') {
    if (!N) return null; let b = null, d = 9e9; for (const s of N.F.S) { if (Math.abs(s.lat - lat) > 2 || Math.abs(s.lon - lon) > 2.6 || !ok(s)) continue; const q = O.at(s, N.dt), v = O.has(q.ring, lon, lat) ? -1 - s[by] : reach ? O.apart(q.ring, lat, lon).d : 9e9; if (v < d) { d = v; b = s; } } return b && d <= reach ? { s: b, ...N } : null;
  }
  tap(id, [lon, lat]) { const N = this.drawn, s = N && N.F.S.find(s => s.id === id), x = s ? { s, ...N } : this.near(lat, lon, 2e4); if (x) this.detail(x); return !!x; }      // a sign. By its place, if the loop has gone on to another file by now
  place(id) { const N = this.drawn, s = N && N.F.S.find(s => s.id === id), q = s && O.at(s, N.dt); return q && { lat: q.lat, lng: q.lon }; }      // where the storm of a sign is. The sign itself stands beside it
  // Inside an outline. It waits a moment: a second tap within half a second zooms in, and any other touch means something else.
  touch(lat, lon) {
    const z = this.map.getZoom(), { by, from } = settings.odds, x = this.near(lat, lon, 0, this.now(), s => s[by] >= from && z >= ov.OUTLINED[O.level(s[by])], by), state = () => [S.tab, S.drive, this.view, this.map.getZoom().toFixed(2), $('#sheet').className, $('#sheet-t').textContent].join(), was = state();
    this.calm(); if (x) this.soon = setTimeout(() => { if (state() === was) this.detail(x); }, 500); return !!x;
  }
  calm() { clearTimeout(this.soon); }

  /* ---------- the same storm elsewhere ---------- */
  // Does a warning belong to the storm s of the file F, which is at q now? Its area says so, or the spot where the forecaster saw the storm.
  tied(a, s, F, q) { return O.meets(q, a.geom) || this.spot(a, F) === s; }
  spot(a, F) { const v = a.move, x = v && v.one && Math.abs(v.t - F.t) <= REACH && this.near(v.lat, v.lon, 8e3, { F, t: v.t, dt: v.t - F.t }); return x ? x.s : null; }      // the storm around that spot or, as the forecaster and NOAA's computers often differ by a mile or two, the nearest one
  // The storm of a warning: the one the forecaster saw. If that is not known, then of those in its area the one with the number id, from whose page it was opened, or else the likeliest tornado. For a warning of now with the newest odds, for one of a past storm with those of the time t.
  inside(a, t, id) { const N = a.ph ? this.view && this.at(t) : this.live(), L = N ? N.F.S.filter(s => O.meets(O.at(s, N.dt), a.geom)) : [], s = N && this.spot(a, N.F) || L.find(s => s.id === id) || L[0]; return s ? { s, ...N } : null; }
  // For a row (fill): the storm that was at a place at the time t, or without t the one that is drawn there now. It is looked for once, in the file closest to that moment, and from then on followed to its newest odds. If two files in a row do not have it any more, NOAA has joined it to another one: then that one, if it is there. In a past storm the odds stay those of that time.
  there(lat, lon, reach = 8e3, t = 0) {
    const N = !t && this.view !== 'past' && this.now(), T = t || this.time()[0]; let from = null, x = null;
    return () => {
      const A = N || this.at(T), G = this.view !== 'past' && this.last(); if (A && (!from || Math.abs(A.dt) < Math.abs(from.dt))) { from = A; x = this.near(lat, lon, reach, A); }
      if (x && G && G !== x.F) { const o = O.onward(this.files, x.F, x.s, G); if (o.F !== x.F) x = { s: o.s, F: o.F, t: o.F.t, dt: 0 }; if (!o.gap && this.files.filter(f => f.t > x.F.t).length > 1) x = this.heir(x, G) || x; } return x;
    };
  }
  // A storm that is gone up to the file G has most likely been joined to another one, or split into two. In the first file without it, that is the storm whose outline touches the old one: the one nearest to its middle or, if none is near, the likeliest tornado. From there on it is followed. null: nothing is there, or files are missing.
  heir({ s, F }, G) {
    for (let i = 0; i < 9; i++) { const P = this.files.find(f => f.t > F.t), q = P && P.t - F.t <= REACH && O.at(s, P.t - F.t), n = q && this.near(q.lat, q.lon, 8e3, { F: P, t: P.t, dt: 0 }), y = q && [n && n.s, ...P.S].find(z => z && Math.abs(z.lat - q.lat) < 2 && O.meets(O.at(z, 0), { type: 'Polygon', coordinates: [q.ring] })), o = y && O.onward(this.files, P, y, G); if (!o || o.gap) return null; if (o.F === G) return { s: o.s, F: G, t: Date.now(), dt: Math.max(0, Date.now() - G.t) }; ({ s, F } = o); } return null;
  }
  // A row with a storm's odds on another page (#s-odds): find looks for the storm again with every new file, and a tap opens what the row shows (hit).
  fill(find, note = '') { this.find = find; this.note = note; this.put('#sheet.on #s-odds', () => this.row()); }
  row() { const x = this.hit = this.view && this.find ? this.find() : null; return x ? this.line('odds', 'NOAA\'s odds for this storm', x, this.view === 'past' || x.F !== this.newest() ? ' · ' + clock(x.F.t) : '') + (this.note ? `<p class="mute small" style="margin-top:6px">${this.note}</p>` : '') : ''; }
  line(d, name, { s }, more = '') { return `<button class="row" data-x="${d}">${tile('tor', O.level(s.tor))}<span class="g"><b>${name}</b><small>Tornado ${O.percent(s.tor)} · hail ${O.percent(s.hail)} · wind ${O.percent(s.wind)}${more}</small></span>${next}</button>`; }
  // The marks of the AI tornado ID in the storms of a file, by the storm's number, the surest for each. Every mark belongs to one storm only. L: the scan they were seen in
  marks(F, L) { const M = new Map(); if (L && Math.abs(L.t - F.t) <= REACH) for (const p of ctx.finder.marked(L)) { const x = this.near(p.lat, p.lon, 8e3, { F, t: L.t, dt: L.t - F.t }); if (x && !M.has(x.s.id)) M.set(x.s.id, p); } return M; }
  might(s, T) { const g = T && T.level >= 1 && ctx.finder.ef(T); return g ? { ...g, ai: true } : s.tor >= 1 ? O.strength(s) : null; }      // how strong a tornado of it would be. The AI's guess is the better one, it sees the rotation itself
  where(q) {                                                       // from the phone to the storm's outline
    if (!ctx.me) return ''; const { d, az } = O.apart(q.ring, ctx.me.lat, ctx.me.lon); return !d ? 'over you' : d > 5e5 ? '' : d < MI ? 'right next to you' : `${Math.round(d / MI)} mi ${compass(az)} of you`;
  }

  /* ---------- one storm ---------- */
  go(s) { this.map.flyTo({ center: [s.lon, s.lat], zoom: Math.max(this.map.getZoom(), S.src === 'site' ? 8 : 6.6), offset: desk() || ctx.split.on ? [0, 0] : wide.matches ? [215, 0] : [0, -innerHeight * .175], speed: 1.8 }); }
  seen() { const x = this.page.x, dt = this.time()[0] - x.F.t; return O.at(x.s, Math.min(HOUR, Math.max(-HOUR, dt))); }      // where the picture on screen has the storm of the page
  detail(x, go) {
    if (!x) return; const b = sheet('', `<div class="part" id="o-top"></div><div class="part" id="s-path"></div><div id="o-trend"></div><div class="part" id="o-might"></div><div class="part" id="o-way"></div><h3 class="h">What the odds are made of</h3><div class="part" id="o-facts"></div>
      <div class="btns"><button class="btn alt" data-x="spin">See the rotation</button><button class="btn alt" data-x="deep">See it in 3D</button><button class="btn alt" data-x="top">Most dangerous storms</button></div>`, { peek: true, onclose: () => { this.page = null; } });
    this.calm(); this.page = { x, past: this.view === 'past', W: [], T: null, on: null, gone: 0, lost: false, key: '' }; if (go) this.go(this.seen()); this.write(); this.load(); ctx.paths.fill(() => this.page && this.page.way || null);
    b.onclick = e => { const p = this.page, w = e.target.closest('[data-w]'), k = e.target.closest('[data-x]'), d = k && k.dataset.x; if (!p) return; if (w) return ctx.alerts.open(p.W[+w.dataset.w], false, p.x); if (d === 'ai') ctx.finder.detail(p.T); if (d === 'path') ctx.paths.detail(ctx.paths.hit); if (d === 'on') this.detail(p.on, true); if (d === 'top') this.open(); if (d === 'spin') { if (S.deep) ctx.deep.stop(); this.spin(); } if (d === 'deep') { const q = this.seen(); this.spin(true); closeSheet(); ctx.deep.start({ lat: q.lat, lng: q.lon }, { reach: 12 }); } if (d === 'all') { p.all = true; p.key = ''; this.write(); } };
  }
  spin(any) {                                                      // its rotation, by a radar close to it, and at the time of the page. any: whatever measurement is on the map stays there
    const { x, past } = this.page, E = this.engine, t = past ? x.t : Date.now(), q = O.at(x.s, Math.min(HOUR, t - x.F.t)), n = nearest(q.lat, q.lon, 1, t), i = E.siteInfo(), F = E.frames; if (S.src !== 'site') setSource('site');
    if (!E.archive === past || !(i && inverse(q.lat, q.lon, i[3], i[4]).d < Math.max(16e4, 1.5 * n.d))) setSite(n.s[0], { fly: false, at: past ? t : null }); else if (!S.playing && F.length) goTo(past ? F.reduce((b, f, k) => Math.abs(f.t - t) < Math.abs(F[b].t - t) ? k : b, 0) : F.length - 1);
    if (!any) ctx.split.show('SRV'); if (E.elev !== null) E.setTilt(null); chips(); cells(); paint(); if (!this.page) this.detail(x); this.go(this.seen());      // another tab or time closes the page
  }
  // The open page. While it is about now it goes along with its storm: with every new file its numbers take the place of the old ones, whatever picture is on screen. The page of a past storm stays at its time.
  write() {
    const p = this.page; if (!p) return; const past = p.past, A = ctx.alerts, G = past ? null : this.last(); if (G) { const o = O.onward(this.files, p.x.F, p.x.s, G); if (o.F !== p.x.F) { p.x = { s: o.s, F: o.F }; p.lost = false; } p.gone = !o.gap && o.F !== G ? G.t : 0; p.lost = o.gap && (p.lost || !this.busy && !this.listing && !this.next() && !this.lacks().length); }      // lost: files are missing in between, and they are not on their way
    const { s, F } = p.x, t = past ? p.x.t : Date.now(), L = ctx.finder.seen(t, past), key = [F.t, this.n, p.gone, p.lost, past ? (A.hist || []).reduce((n, a) => n + a.rank + a.tags.length, 0) : [Math.floor(t / 2e4), A.at], L && [L.vol, L.num, ctx.finder.n, settings.tornado.least]].join(); if (key === p.key) return; p.key = key;
    const age = t - F.t, old = !past && (age > HOUR || p.lost), end = p.gone || old, late = !past && age > REACH, q = O.at(s, past ? age : Math.min(Math.max(0, age), p.gone ? REACH : HOUR)), T = p.T = this.marks(F, L).get(s.id), g = this.might(s, T), w = past ? '' : this.where(q), e = $('#sheet-t'); if (e) e.textContent = nearby(q.lat, q.lon); const N = (p.gone || p.lost && age < HOUR) && this.live(), heir = N && p.gone && this.heir(p.x, N.F); p.on = N ? heir || this.near(q.lat, q.lon, 8e3, N) : null; const there = heir || p.on && O.has(O.at(p.on.s, p.on.dt).ring, q.lon, q.lat);
    // Its warnings, also the one that holds what the AI sees in this storm, those for a tornado first, and of them the one that is for the person here. A storm that NOAA has joined to another one has the warnings of that one too. A large storm can have half a dozen of them, side by side: each then names its counties
    const on = there && p.on, own = a => !past && A.dist(a) === 0, W = p.W = (past ? (A.hist || []).filter(a => a.from <= t && t < a.to) : A.now()).filter(a => a.geom && /Warning/.test(a.event) && (this.tied(a, s, F, q) || T && TIED.test(a.event) && inPoly(T.lon, T.lat, a.geom) || on && this.tied(a, on.s, on.F, O.at(on.s, on.dt)))).sort((a, b) => (b.rank > 94) - (a.rank > 94) || own(b) - own(a) || b.rank - a.rank || b.end - a.end), few = p.all || W.length < 4 ? W : W.slice(0, 2);
    // Where a tornado warning is out, or the AI sees a tornado, the number alone would mislead. Once the page no longer follows its storm, a warning may be about another one
    const tor = W.find(a => a.event === 'Tornado Warning'), way = p.way = tor && !end ? ctx.paths.of(tor) : null, of = !way || past ? '' : way.r.length ? ' A tornado has been reported from it.' : ` Of 100 storms with such warnings, about ${Math.round(ctx.paths.chance(way, ctx.paths.going(way, t), t) * 100)} had a tornado by then or within the hour.`;
    const may = W.some(a => a.hot.includes('Tornado possible') || a.tags.includes('POSSIBLE')), but = tor ? past ? 'This was NOAA\'s number alone. The Weather Service had a tornado warning out for this storm, and that counted more.' : end ? 'There is a tornado warning here now: where it warns you, take cover.' : 'This is NOAA\'s number alone. The tornado warning for this storm counts more: where it warns you, take cover.' + of : T && (T.level > 1 || s.tor < 1 && !(may && T.level < 1)) ? `This is NOAA's number alone. The AI tornado ID is ${sure(T)}% sure of a tornado in this storm.` : may ? `This is NOAA's number alone. The Weather Service ${past ? 'said that a tornado was' : 'says that a tornado is'} possible ${end ? 'here' : 'in this storm'}.` : '';
    const bar = (k, p) => `<div class="meter"><span>${O.HAZARDS[k].n}<small>${O.HAZARDS[k].small}</small></span><i style="--c1:${O.COLORS[O.level(p)]}"><u style="width:${Math.max(p, .8)}%"></u></i><b class="num">${O.percent(p)}</b></div>`;
    this.put('#o-top', `<div class="tor-top">${tile('tor', O.level(s.tor))}<b class="num">${O.percent(s.tor)}</b><span>${s.tor < 1 && !but ? 'A tornado is very unlikely' : 'Chance of a tornado'}<small>within the next hour · ${clock(F.t)}${past ? '' : `, ${ago(F.t)} ago`}${w ? (late ? ' · maybe ' : ' · ') + w : ''}</small></span></div>
      ${end ? `<p style="margin:4px 0 10px">${p.gone ? `NOAA's file of ${clock(p.gone)} no longer has this storm. These are its last numbers.` : 'These numbers are old. The app has not followed this storm since then.'}</p>` : ''}${p.on ? this.line('on', there ? 'The storm there now' : 'The nearest storm now', p.on) : ''}
      ${few.map((a, i) => `<button class="row" data-w="${i}"><span class="glyph" style="background:${a.c}">${a.g}</span><span class="g"><b>${esc(a.name)}</b><small>${few.length > 1 && a.part ? 'For ' + esc(a.part) : `The official warning ${!end && TIED.test(a.event) ? 'for this storm' : 'here'}`}, ${own(a) ? `<b>${ctx.me ? 'you are' : esc(ctx.places[0].n.split(',')[0]) + ' is'} inside it</b>, ` : ''}<span style="white-space:nowrap">until ${clock(a.end)}</span></small></span>${next}</button>`).join('')}${W.length > few.length ? `<button class="row" data-x="all"><span class="g"><b>${W.length - few.length} more warnings ${end ? 'here' : 'for this storm'}</b><small>Side by side, or one after the other along its way</small></span>${next}</button>` : ''}
      <p class="${but ? '' : 'mute '}small" style="margin:6px 0 10px">${but || O.often(s.tor, F.old) + '.'}</p><div class="meters">${bar('tor', s.tor)}${bar('hail', s.hail)}${bar('wind', s.wind)}</div>`);
    const c = this.put('#o-trend', trend(O.trace(this.files, F, s))); if (c) touchable(c);
    this.put('#o-might', `${T ? `<button class="row" data-x="ai"><i class="tor" style="--c1:${MARKS[T.level].c}"><svg><use href="#i-tornado"/></svg></i><span class="g"><b>${MARKS[T.level].n}</b><small>What the AI tornado ID sees in this storm, ${sure(T)}% sure</small></span>${next}</button>` : ''}
      ${g ? g.ai ? bars(g, 'If it is a tornado', 'the rotation the AI tornado ID sees, ' + g.from + airSaid(g.air)) : bars(g, 'If it makes a tornado', 'NOAA\'s numbers for the rotation, the winds and the fuel of the storm, for the strongest tornado within the hour') : ''}`);
    const ahead = !past && !end, h = ctx.me || ctx.places[0], who = ctx.me ? 'you' : h && esc(h.n.split(',')[0]), r = ahead && h && O.comes(s, q, h.lat, h.lon), near = r && r.min > 0 && r.min < 60 && r.d < 32e3, towns = ahead ? O.towns(s, q, ctx.towns || []) : [];
    this.put('#o-way', `<h3 class="h">${O.heading(s)}</h3>${ahead && late ? `<p class="mute" style="margin-bottom:8px">No new odds since ${clock(F.t)}. Where it is now is a guess from how it was moving then.</p>` : ''}${r && !r.d ? `<p style="margin-bottom:8px">${r.min ? `On this track it comes over ${who} around <b>${clock(t + r.min * MIN)}</b>.` : late ? `On this track it would be over ${who} by now.` : `The storm is over ${who} now.`}</p>` : near ? `<p style="margin-bottom:8px">On this track it passes ${Math.max(1, Math.round(r.d / MI))} mi ${compass(r.az)} of ${who} around <b>${clock(t + r.min * MIN)}</b>.</p>` : ''}${towns.map(a => `<div class="row" style="min-height:42px"><span class="num" style="width:76px">${a.min ? clock(t + a.min * MIN) : late ? 'By now' : 'Now'}</span><span class="g">${esc(a.n)}</span><span class="mute">${a.min ? a.min + ' min' : ''}</span></div>`).join('')}`);
    this.put('#o-facts', O.facts(s, settings.radarWind).map(([n, v]) => `<div class="row" style="min-height:42px"><span class="mute" style="width:104px">${n}</span><span class="g">${v}</span></div>`).join(''));
  }

  /* ---------- the most dangerous storms, and the switch ---------- */
  found() {
    if (!settings.layers.odds) return ''; if (!this.view) return '<p class="mute">The odds are on the radar and satellite maps.</p>'; const past = this.view === 'past', by = settings.odds.by, H = O.HAZARDS[by], N = past && this.now(), G = past ? N && N.F : this.newest(), l = !past && !G && this.still() && this.last(), late = !!l && Math.abs(this.front() - l.t) <= REACH, F = late ? l : G, t = past ? this.time()[0] : late ? this.front() : Date.now();      // late: NOAA has nothing newer, but the newest picture still shows these odds
    if (!F) return `<p class="mute">${past && this.engine.archive < O.FIRST ? 'NOAA has kept its storm odds only since October 2020. There are none for this storm.' : navigator.onLine === false ? 'You are offline.' : this.lost.size ? 'NOAA\'s odds are not loading. Still trying.' : past && this.listed(t) && !O.nearest(this.known, t, REACH) ? 'NOAA has no storm odds for this time.' : !past && this.still() ? 'NOAA has not sent any new odds for a while. Still asking.' : 'Loading NOAA\'s odds'}</p>`;
    const L = [...F.S].sort((a, b) => b[by] - a[by]).filter(s => s[by] >= 1).slice(0, 12), M = by === 'tor' ? this.marks(F, ctx.finder.seen(t, past)) : new Map(); this.top = { F, L, t }; const all = `NOAA ${past ? 'was' : 'is'} watching ${F.S.length} storm${F.S.length === 1 ? '' : 's'} in and around the country.`;
    const row = (s, i) => { const q = O.at(s, past ? t - F.t : Math.max(0, t - F.t)), w = past ? '' : this.where(q), g = by === 'tor' && this.might(s, M.get(s.id)); return `<button class="row" data-i="${i}">${tile(by, O.level(s[by]))}<span class="g"><b>${esc(nearby(q.lat, q.lon))}</b><small>${O.heading(s)}${w ? ' · ' + w : ''}</small></span><b class="num pc">${O.percent(s[by])}${g ? `<small>${rating(g)}</small>` : ''}</b>${next}</button>`; };
    return `<h3 class="h">Most dangerous ${past || late ? 'at ' + clock(F.t) : 'right now'}</h3>` + (L.length ? `<p class="mute small" style="margin-bottom:4px">By the chance of ${H.what} within the hour${past ? '' : late ? '. NOAA has not sent any newer odds yet' : `, as of ${clock(F.t)}`}. ${all}${by === 'tor' ? ' Below the chance stands how strong a tornado of the storm would be, by its highest wind, a rough guess.' : ''}</p>` + L.map(row).join('') : `<p>No storm has a chance of 1% or more of ${H.what}${past || late ? ' at that time' : `, as of ${clock(F.t)}`}.${F.S.length ? ' ' + all : ''}</p>`);
  }
  open() {
    if (this.view === 'past' && S.playing) play(false); const past = this.view === 'past', N = past && this.now(), on = () => settings.layers.odds, o = settings.odds, seg = (k, css, L) => `<div class="seg" style="${css}">${L.map(([v, n]) => `<button data-${k}="${v}" aria-pressed="${String(o[k]) === String(v)}">${n}</button>`).join('')}</div>`; this.load();      // the list is that of one moment
    const b = sheet('Storm odds', `<button class="row" role="switch" aria-checked="${on()}" data-on="1"><span class="g"><b>Show the odds on the map</b><small>NOAA's chance of a tornado, hail and damaging wind for every storm in the country, new every 2 minutes</small></span><i class="sw"></i></button>
      <div id="o-show"${on() ? '' : ' class="off"'}>${seg('by', 'margin-top:12px', Object.entries(O.HAZARDS).map(([k, h]) => [k, h.n]))}<div id="o-found" style="margin-top:18px">${this.found()}</div>
      <div class="row"><span class="g"><b>Mark on the map</b></span>${seg('from', 'width:210px', [[0, 'All'], [1, '1% up'], [10, '10% up']])}</div><p class="mute small" style="padding-top:8px">From far out, only storms with 5% or more have a sign. Come closer for the others.</p></div>${about(past && (N ? N.F.old : this.engine.archive < Date.UTC(2025, 7, 5, 20, 48)))}`, { peek: true });
    b.onclick = e => {
      const p = e.target.closest('[data-on]'), q = e.target.closest('[data-by],[data-from]'), i = e.target.closest('[data-i]');
      if (p) { settings.layers.odds = !on(); saveSettings(); overlay(); return this.open(); }
      if (q && on()) { const k = q.dataset.by ? 'by' : 'from'; o[k] = k === 'by' ? q.dataset.by : +q.dataset.from; for (const x of b.querySelectorAll(`[data-${k}]`)) x.setAttribute('aria-pressed', x === q); saveSettings(); this.draw(); }
      if (i) this.visit(this.top.L[+i.dataset.i], this.top);
    };
  }
  visit(s, { F, t }) {                                             // go there, with the radar that sees it best. In a past storm, at the time of the list
    if (!s) return; const E = this.engine, dt = E.archive ? t - F.t : Math.min(HOUR, Math.max(0, t - F.t)), q = O.at(s, dt), n = nearest(q.lat, q.lon, 1, t), i = E.siteInfo(); if (S.src === 'site' && !(i && inverse(q.lat, q.lon, i[3], i[4]).d < Math.max(12e4, 1.3 * n.d)) && n.s[0] !== E.site) setSite(n.s[0], { fly: false, at: E.archive ? t : null });
    this.detail({ s, F, t, dt }, true);
  }
}

/* ---------- the chance over the last hour ---------- */
// The last value stands at its end, the one of a quarter of an hour ago above it. A finger on the line reads the others.
function trend(T) {
  if (T.length < 2 || T[T.length - 1][0].t - T[0][0].t < 8 * MIN) return ''; const W = 320, H = 74, L = 6, R = 44, B = 16, P = T.map(([F, s]) => [F.t, s.tor]), a = P[0][0], b = P[P.length - 1][0], top = Math.max(10, ...P.map(p => p[1])) * 1.12, X = t => L + (t - a) / (b - a) * (W - L - R), Y = v => H - B - v / top * (H - B - 12), x = P.map(([t, v]) => [X(t), Y(v)]), end = x[x.length - 1], c = O.COLORS[O.level(P[P.length - 1][1])], g = O.trend(T), n = x.length - 1;
  return `<h3 class="h" style="margin-top:16px">${!g ? 'Its chance of a tornado so far' : g.up ? `Tornado: ${g.up > 0 ? 'up' : 'down'} from ${O.percent(g.was)} in ${g.min} minutes` : `Tornado: about the same as ${g.min} minutes earlier`}</h3>
    <svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chance of a tornado: ${P.map(p => `${clock(p[0])} ${O.percent(p[1])}`).join(', ')}" data-p="${esc(JSON.stringify(P.map((p, i) => [...x[i].map(v => +v.toFixed(1)), `${clock(p[0])} · ${O.percent(p[1])}`])))}">
    <path d="M${L} ${H - B}H${W - R}" class="ax"/><path d="M${x.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L')}L${end[0].toFixed(1)} ${H - B}L${L} ${H - B}Z" fill="${c}" opacity=".12"/><path d="M${x.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L')}" class="ln" stroke="${c}"/><path class="cr" d=""/><circle cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="4.5" fill="${c}"/>
    <text x="${W - R + 8}" y="${Math.min(H - B, Math.max(12, end[1] + 5)).toFixed(1)}" class="v">${O.percent(P[n][1])}</text><text x="${L}" y="${H - 2}">${clock(a)}</text><text x="${W - R}" y="${H - 2}" text-anchor="end">${clock(b)}</text><text class="tip" x="${W / 2}" y="10" text-anchor="middle"></text></svg>`;
}
export function touchable(e) {
  const g = e.querySelector('svg'); if (!g) return; const P = JSON.parse(g.dataset.p), cr = g.querySelector('.cr'), tip = g.querySelector('.tip'), at = ev => { const r = g.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * g.viewBox.baseVal.width, p = P.reduce((a, b) => Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a); cr.setAttribute('d', `M${p[0]} 14V58`); tip.textContent = p[2]; tip.setAttribute('x', Math.min(240, Math.max(56, p[0]))); };
  g.onpointerdown = at; g.onpointermove = at; g.onpointerleave = g.onpointercancel = () => { cr.setAttribute('d', ''); tip.textContent = ''; };
}

const about = old => `<h3 class="h">What the numbers mean</h3><p class="mute">NOAA's computers put radar, satellite, lightning and the air around each storm together. They say how likely the storm is to make a tornado, hail of an inch or more, or damaging wind of 58 mph or more within the next hour. The outline on the map is the storm they mean.</p>
  <div class="keys">${[['under 1%', 0], ['1 to 4', 1], ['5 to 14', 2], ['15 to 29', 3], ['30 to 49', 4], ['50 up', 5]].map(([n, l]) => `<span><i style="background:${O.COLORS[l]}"></i>${n}</span>`).join('')}</div>
  <h3 class="h">How often they come true</h3><p class="mute">${old ? 'A million storms from October 2020 to August 2025, checked against the official list of tornadoes. NOAA used an older version then, which often said too much.' : 'A million storms from August 2025 to December 2026, checked against the tornado reports.'} So many had a tornado right then or within the hour:</p>${(old ? [['1 to 4%', 'about 1 in 190'], ['10%', 'about 1 in 25'], ['30%', 'about 1 in 11'], ['50%', 'about 1 in 5'], ['80% and up', 'about half']] : [['1 to 4%', 'about 1 in 400'], ['10%', 'about 1 in 30'], ['20%', 'about 1 in 10'], ['30%', 'about 1 in 5'], ['50% and up', 'about 4 in 10']]).map(([a, b]) => `<div class="row" style="min-height:42px"><b class="num" style="width:104px;font:600 19px/1.1 var(--c)">${a}</b><span class="g mute">${b}</span></div>`).join('')}
  <p class="mute" style="margin-top:10px">So 20% is already a lot for a tornado, and hardly any storm gets to 60%. For hail such numbers are common. A low number does not mean that nothing can happen: half an hour before a tornado, half of them came from storms with less than 5% or none at all yet. When the Weather Service warns you, take cover, whatever the odds say.</p>
  <h3 class="h">How strong it would be</h3><p class="mute">This is the app's own guess, not NOAA's: the highest wind near the ground in the strongest tornado within the hour, if there is one, and the EF class of that wind. It goes by NOAA's numbers for the storm, above all the rotation and the winds around it, and has learned from 15,500 looks at storms that went on to make a rated tornado. What wind goes with that comes from tornadoes that radar trucks have measured. Official ratings go by the damage and mostly come out lower.</p>
  <p class="mute" style="margin-top:10px">It is a rough guess. From these numbers alone it can tell the storm of a strong tornado from that of a weak one 8 times out of 10. Where the AI tornado ID marks a storm with 20% or more, its guess takes the place of this one. It sees the rotation itself and is right more often.</p><p class="mute small" style="margin-top:10px">ProbSevere, by NOAA and the University of Wisconsin (CIMSS).</p>`;
