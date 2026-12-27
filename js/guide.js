// Directions in drive mode: gets the route, draws it over the radar, shows the next turn in big letters, says it in time and finds a new way after a wrong turn.
// The phone's page and the page of the storm radio both follow the same route, which lies in the store: whoever is awake looks after it, and the car goes on when the phone is locked.
import { $, store, clock, toast, esc, net } from './util.js';
import { MI, RAD, inverse } from './geo.js';
import { S, ctx, sheet, closeSheet, eyes } from './app.js';
import { addStreets } from './mapstyle.js';
import * as ov from './overlays.js';
import { look, card } from './drivelogic.js';
import { URLS, fromValhalla, fromOsrm, Guide, ahead, led, short as falls, brisk, brief, far, span, spoken, FAST } from './route.js';

const READ = { valhalla: fromValhalla, osrm: fromOsrm }, WAIT = [4, 8, 15, 30, 60], NONE = [60, 120, 300], PART = 80, LATE = 12e3, LIMIT = 4e4, VIEWS = ['street', 0, 1, 'all'];      // seconds between tries; points in a piece of the line; how much of the map
const short = n => String(n || '').replace(/, [A-Z]{2}$/, '');      // "Topeka, KS" out loud
const low = s => s[0].toLowerCase() + s.slice(1), NOW = 4, SOON = 5;      // two kinds of lines: a turn, and one that is coming up. The second is worth nothing once something else had to be said first
const icon = k => { const [a, side] = k.split('-'); return `<svg${side === 'l' ? ' class="l"' : ''}><use href="#t-${a}"/></svg>`; };

// For the car, where picture and title are only renewed now and then: coarse steps, or they would never stand still.
const miles = d => { const x = d / MI; return x >= .95 ? Math.round(x) + ' mi to ' : x > .15 ? x.toFixed(1) + ' mi to ' : ''; };
const coarse = d => { const x = d / MI; return x >= 9.5 ? Math.round(x) + ' mi' : x >= 1 ? Math.round(x * 2) / 2 + ' mi' : x > .15 ? Math.ceil(x * 10 - .5) / 10 + ' mi' : 'Now'; };

export class Way {
  constructor(drive) { this.drive = drive; this.view = 'street'; this.rough = 0; this.forget(); for (const [k, ms] of [['touchstart', 1e4], ['mousedown', 1e4], ['touchend', 300], ['touchcancel', 300], ['mouseup', 300], ['wheel', 300]]) ctx.map.on(k, () => { this.held = Date.now() + ms; }); addEventListener('online', () => { if (this.to && (!this.g || this.look && this.look.lost)) this.after = 0; }); }
  // other: from now on it goes somewhere else, or nowhere. A search for a spoken place that is still running is then over.
  forget(other = true) { if (other) { this.choice = (this.choice || 0) + 1; if (this.open) closeSheet(); } if (this.cut) this.cut.abort(); this.id = this.to = this.g = this.look = this.greet = this.seen = null; this.ways = []; this.n = 0; this.busy = this.fail = this.over = this.none = this.alone = this.moan = false; this.after = this.fails = this.made = this.redone = this.seenAt = this.went = this.idle = this.other = 0; this.halt(); this.wake = (this.wake || 0) + 1; }
  get on() { return !!this.to; }

  /* ---------- the route itself ---------- */
  start(to) { this.forget(); this.to = { n: to.n, lat: to.lat, lon: to.lon }; this.view = 'street'; this.id = Date.now(); this.greet = 'start'; this.save(); this.clear(); this.beat(); if (S.drive !== 'phone') this.after = Date.now() + 1500; this.tick(); this.drive.changed(); }      // chosen in the car: drive mode on the phone, if it is awake, asks first, or both would
  end(quiet) { const on = this.on; this.forget(); if (!on) return; store.set('route', null); store.set('route-id', null); this.clear(); this.drive.changed(); if (!quiet) toast('Directions ended'); }
  leave() { this.forget(); this.clear(); }                         // the route goes on elsewhere, in the car
  // alone: the store is full, so only this page knows the route.
  save() { this.id = Math.max(Date.now(), (this.id || 0) + 1); this.alone = !(store.set('route', { id: this.id, to: this.to, ways: this.ways, n: this.n }) && store.set('route-id', this.id)); if (this.alone) { store.set('route', null); store.set('route-id', null); } }
  beat() { const b = store.get('route-beat', 0); if (b !== this.beaten) this.other = b; this.beaten = Date.now(); store.set('route-beat', this.beaten); }
  // The route in the store: from the other page, or from before this page had to start again.
  load() {
    const id = store.get('route-id', null); if (id === null) { if (this.to) { this.forget(!this.over); this.clear(); this.drive.changed(); } return; }
    const r = store.get('route', null), idle = Date.now() - Math.max(id, store.get('route-beat', 0)); if (!r || r.id !== id || idle > 30 * 6e4 || !this.to && store.get('route-over', null) === id) return;      // over: the car has been there, and was switched off before the route was taken out of the store
    const same = this.to && r.to.lat === this.to.lat && r.to.lon === this.to.lon, had = !!this.g, hello = !same ? 'start' : this.greet || (had ? 'new' : null), view = this.view; this.forget(!same); this.view = same ? view : 'street'; this.to = r.to; this.id = id; this.greet = hello; this.ways = r.ways || []; this.n = r.n || 0; this.idle = same ? 0 : idle;
    if (this.ways[this.n]) try { this.g = new Guide(this.ways[this.n], this.to); this.made = Date.now(); } catch { this.ways = []; }
    const p = this.drive.pos; if (!this.g) this.clear(); else if (p && !p.old) this.fix(p); this.drive.changed();
  }
  leads() { const b = store.get('route-beat', 0); return S.drive === 'phone' || b === this.beaten || Date.now() - b > 8000; }      // the phone's page, as long as it is awake
  tick() {
    if (!this.alone && store.get('route-id', null) !== this.id) this.load(); if (!this.to) return; if (this.leads() && Date.now() - (this.beaten || 0) > 3000) this.beat();
    if (this.over) { if (Date.now() > this.over) { const c = this.choice; this.end(true); this.choice = c; } return; } if (!this.g || this.look && this.look.lost && !this.look.park) this.ask(); this.show();
    if (this.open && S.drive === 'phone' && this.drive.v > 3 && Date.now() - this.open > 2e4) closeSheet();      // the list hides the map and the next turn
  }
  // Also when the car may only be on the road next to the right one. As long as the services say it is still the same, nobody hears of it.
  async ask() {
    const D = this.drive, p = D.pos, now = Date.now(); if (this.busy || now < this.after || !this.leads() || !p || p.old || now - p.t > 6e4 || !(p.acc < 400)) return;
    this.busy = true; const mine = this.wake, g = this.g, lost = !!g, check = lost && !this.look.lost, last = this.second > now; if (!lost) this.show();
    const { k, got } = await this.either(last ? ['osrm', 'valhalla'] : ['valhalla', 'osrm'], async (k, o) => {
      if (this.wake !== mine) throw 0; const q = D.pos.old || !(D.pos.acc < 400) ? p : D.pos, v = D.v || 0, az = v > 3 ? q.az ?? D.course ?? null : null, on = check ? null : ahead(q, v, az, D.trail);      // from where the car is by now
      const L = READ[k](await net(URLS[k](on || { lat: q.lat, lon: q.lon, az }, this.to, lost ? 0 : 2), o)); return (on ? L.map(r => led(r, q, v, az)) : L).map(r => falls(r, this.to, short(this.to.n)));
    });
    if (this.wake !== mine) return; this.busy = false; const t = Date.now(); if (k === 'valhalla') this.second = 0; else if (k && !last) this.second = t + 6e5; if (!this.alone && store.get('route-id', null) !== this.id) return;      // ended or changed in the car while this page slept: the next tick reads it
    if (this.g !== g) return; if (check && !this.look.lost) { this.after = t + 2e4; if (!got || !this.look.beside) return; if (this.same(got[0])) { g.loose = true; g.beside = false; g.took = 1; return; } }
    if (!got) {                                                    // no signal, or no road goes there: the services say both in the same way, by not answering
      if (!this.fails) this.since = now; this.none = !lost && this.fails > 2 && ctx.alerts.at > this.since; this.after = t + (this.none ? NONE[Math.min(this.fails - 3, NONE.length - 1)] : WAIT[Math.min(this.fails, WAIT.length - 1)]) * 1000; this.fail = true; if (++this.fails === 2) D.say(lost ? 'I cannot get a new route right now. I keep trying.' : 'I cannot get the route right now. I keep trying.', 1);
      if (this.none && !this.moan) { this.moan = true; D.say(`I find no route to ${short(this.to.n)}.`, 1); } return this.show();
    }
    if (lost && !check && !this.look.lost) return;                 // back on the old way in the meantime
    this.redone = t - this.made < 9e4 && lost ? this.redone + 1 : 0; this.fails = 0; this.fail = this.none = false; this.after = t + 8000 + 6000 * Math.min(4, this.redone); this.take(got, 0, lost ? 'new' : this.greet);
  }
  // Two services, by different people: one is hardly ever down with the other. The second is asked when the first fails or takes long, and then the faster one counts. With a weak signal an answer can need half a minute, and who starts anew every few seconds never gets it.
  async either(L, get) {
    const end = performance.now() + LIMIT, stop = this.cut = new AbortController(), one = k => get(k, { timeout: end - performance.now(), signal: stop.signal }).then(got => ({ k, got })); let t;
    const a = one(L[0]), late = new Promise(r => { t = setTimeout(r, LATE); }), b = Promise.race([a.catch(() => null), late]).then(r => r || one(L[1]));
    try { return await Promise.any([a, b]); } catch { return {}; } finally { clearTimeout(t); stop.abort(); }
  }
  // A tap on the card while there is no route: it does not wait for the next try.
  retry() { const t = Date.now(); if (!this.fail || this.busy || t - (this.pushed || 0) < 4000) return; this.pushed = t; this.after = 0; this.tick(); }
  // Does this answer begin on the road the car is taken to be on?
  same(r) { const g = this.g, q = new Guide(r); for (let s = 50; s < Math.min(1500, q.all); s += 50) { const p = q.point(s), z = g.near(p, g.s - 100, g.s + 3000, p.az); if (!z || z.d > 12) return false; } return true; }
  take(ways, n, hello) { this.ways = ways; this.n = n; this.g = new Guide(ways[n], this.to); this.made = Date.now(); this.look = this.g.look(); this.greet = hello; this.save(); const p = this.drive.pos; if (p && !p.old) this.fix(p); this.drive.changed(); }

  /* ---------- on the road ---------- */
  fix(p) {
    if (!this.to || this.over || p.old || p.demo) return; if (this.parked(p)) return this.end(true);
    if (!(p.acc < 400)) { this.rough = this.rough || Date.now(); return; } this.rough = 0; if (!this.g) return this.ask(); const D = this.drive, az = p.az !== null && p.az >= 0 ? p.az : D.course ?? null, L = this.look = this.g.fix(p, D.v || 0, az); this.seenAt = p.t; this.went = D.v || 0;
    if (this.fails && !L.lost && !L.away) { this.fails = 0; this.fail = this.none = false; this.after = Math.min(this.after, Date.now() + 4000); }      // back on it by itself: the next wrong turn does not wait for the tries of this one
    if (this.greet) { const s = this.g.r.steps[0]; if (this.greet === 'start') { const gap = this.g.r.gap; D.say(`To ${short(this.to.n)}: ${far(L.left)}, about ${spoken(L.secs)}.${gap ? ` No road goes all the way. It ends ${far(gap)} from there.` : ''}`, 1); if (!L.met || L.s < 60) D.say(s.now, SOON); } else D.say(this.greet === 'new' ? 'New route.' : 'Other route.', 1); this.greet = null; }
    if (L.done) return this.arrive(); if (L.lost ? !L.park : L.beside) this.ask(); const w = this.g.say(D.until > Date.now()); if (w) { if (w.end) this.said = this.id; D.say(w.text, w.now ? NOW : SOON); }
    this.draw(); this.show();
  }
  // It has stood close to the place for a while and nobody followed it, not even the other page: that was the place.
  parked(p) { const b = store.get('route-beat', 0), gap = this.seenAt ? this.went < 4 ? p.t - Math.max(this.seenAt, this.other, b === this.beaten ? 0 : b) : 0 : this.idle; return gap > 18e4 && !!this.g && this.g.all > 700 && p.acc < 400 && inverse(p.lat, p.lon, this.to.lat, this.to.lon).d < 350; }
  // The car was moving, and no position good enough for the turns has come for so many seconds. The phone may well go on guessing by its network.
  blind(s) { return !!this.g && !this.over && !this.drive.demo && this.went > 3 && Date.now() - this.seenAt > s * 1000; }
  arrive() { store.set('route-over', this.id); if (this.said !== this.id) this.drive.say(this.g.r.steps[this.g.r.steps.length - 1].now, NOW); this.over = Date.now() + 15e3; this.clear(); this.drive.changed(); }
  path() { const L = this.look; if (!this.g || this.over || L && (L.lost || L.park)) return null; const t = Date.now(); if (this.seen && t - this.seen.t < 2500 && this.seen.g === this.g) return this.seen.p; const p = this.g.path(); this.seen = { t, g: this.g, p }; return p; }
  // What comes next, on request.
  words() { const L = this.look; return this.over ? this.g && this.g.r.gap ? this.g.r.steps[this.g.r.steps.length - 1].now : 'You have arrived.' : !this.g || !L ? `${this.none ? 'I find no route' : 'I am looking for the way'} to ${short(this.to.n)}.` : L.park ? `You are almost there. ${short(this.to.n)} is ${far(L.far)} away.` : L.lost ? 'You are off the route. I am looking for a new one.' : !L.met ? this.g.r.steps[0].now : this.blind(12) ? `I have no GPS signal right now. Next, ${low(L.next.soon)}` : `In ${far(L.d)}, ${low(L.next.soon)}`; }
  // For the card: { k: arrow, head, road, then }. plain: there is no turn to speak of.
  turn() {
    const L = this.look, D = this.drive, left = Math.max(1, Math.ceil((this.after - Date.now()) / 1000)), again = this.busy || S.drive !== 'phone' ? 'Trying again' : `Trying again in ${left > 90 ? Math.ceil(left / 60) + ' min' : left + ' s'}`, wait = D.deny ? 'Location is off' : 'Waiting for your position', plain = true, rough = this.rough && D.pos && !D.pos.old && (D.barred() || Date.now() - this.rough > 15e3) && 'Position too rough', cure = rough && D.barred() ? 'Allow the precise location' : 'Waiting for a better one';      // in the car nothing counts seconds
    if (this.over) { const gap = this.g && this.g.r.gap; return { plain, k: 'end', head: gap ? 'The road ends here' : 'You are there', road: gap ? `${brief(gap)} to ${this.to.n}` : this.to.n }; } if (!this.g && rough) return { plain, k: 'way', head: rough, road: cure }; if (!this.g) return { plain, k: 'way', head: this.none ? 'No route found' : this.fail ? 'No route yet' : D.lost() || !D.pos || D.pos.old ? wait : 'Finding the way', road: this.fail ? again : 'to ' + this.to.n };
    if (!L) return { plain, k: 'way', head: rough || wait, road: rough ? cure : 'to ' + this.to.n }; if (L.park) return { plain, k: 'end', head: 'Almost there', road: this.to.n }; if (L.lost) return { plain, k: 'way', head: this.fail ? 'No new route yet' : 'Off the route', road: this.fail ? again : 'Finding a new one' }; if (!L.met) return { plain, k: 'start', head: 'Go to the route', road: this.g.r.steps[0].line };
    const q = L.next; if (rough || this.blind(12)) return { plain, k: q.k, n: q.n, head: D.deny ? wait : rough || 'No GPS signal', road: 'Next: ' + (q.k === 'end' ? this.to.n : eyes() ? q.road || low(q.line) : low(brisk(q.line))) };      // the distance is not true any more
    return { k: q.k, n: q.n, head: eyes() ? brief(L.d) : coarse(L.d), road: q.k === 'end' ? this.to.n : q.road || q.line, to: q.to && q.to !== q.road ? q.to : '', then: L.then ? L.then.k : '' };
  }
  trip() { const L = this.look; return this.g && L && !this.over ? { at: clock(Date.now() + L.secs * 1000), more: `${span(L.secs)} · ${brief(L.left)}` } : { at: this.over ? 'Arrived' : 'Directions', more: this.over ? short(this.to.n) : 'to ' + short(this.to.n) }; }
  // Two lines for the car's own screen.
  lines() {
    const t = this.turn(), T = this.trip(), L = this.look; if (t.plain) return [t.head, t.road]; const far = coarse(L.d);
    const m = L.next.k === 'end' ? this.g.r.gap ? 'the road ends' : 'arrive' : low(brisk(L.next.line)); return [far === 'Now' ? brisk(L.next.line) : `${far}: ${m}`, `${T.at} · ${miles(L.left)}${short(this.to.n)}`];
  }

  /* ---------- on the screen ---------- */
  show() {
    const e = $('#d-turn'), b = $('#d-trip'), on = this.on; document.body.classList.toggle('drive-way', on); if (e.hidden !== !on) { e.hidden = !on; b.hidden = !on; } if (!on) return;
    const t = this.turn(), html = `${icon(t.k)}<span><b>${esc(t.head)}</b><i>${t.n ? `${t.n}. exit: ` : ''}${esc(t.road)}</i>${t.to ? `<small>${esc(t.to)}</small>` : ''}</span>${t.then ? `<em>Then${icon(t.then)}</em>` : ''}`, T = this.trip(), foot = `<b>${esc(T.at)}</b><span>${esc(T.more)}</span>`;
    if (html !== this.html) { this.html = html; e.innerHTML = html; e.setAttribute('aria-label', `${t.head}${t.plain ? '. ' + t.road : ': ' + this.look.next.line}. Say it`); } const q = b.querySelector('[data-d=trip]'); if (foot !== this.foot) { this.foot = foot; q.innerHTML = foot; q.setAttribute('aria-label', `${T.at}, ${T.more}. Show the turns`); }
  }
  install() {
    const m = ctx.map; if (m.getSource('way')) return; for (const id of ['way', 'way-now', 'way-turn', 'way-end']) m.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: .3 }); const Z = (...a) => ['interpolate', ['linear'], ['zoom'], ...a], round = { 'line-join': 'round', 'line-cap': 'round' };
    const add = (id, source, color, width, o = {}) => m.addLayer({ id, type: 'line', source, layout: round, paint: { 'line-color': color, 'line-width': width }, ...o }, 'under-labels'), out = Z(6, 6, 11, 9, 16, 19), inn = Z(6, 3.4, 11, 5.6, 16, 13);
    add('way-x', 'way', '#fff', out); add('way-now-x', 'way-now', '#fff', out); add('way-l', 'way', '#1767ff', inn); add('way-now-l', 'way-now', '#1767ff', inn); add('way-turn-x', 'way-turn', '#0a1011', Z(13, 7, 16, 13), { minzoom: 13 }); add('way-turn-l', 'way-turn', '#fff', Z(13, 4, 16, 8), { minzoom: 13 });
    const c = Object.assign(document.createElement('canvas'), { width: 60, height: 60 }), g = c.getContext('2d'); g.lineJoin = 'round'; g.beginPath(); g.moveTo(30, 6); g.lineTo(54, 46); g.lineTo(6, 46); g.closePath(); g.lineWidth = 9; g.strokeStyle = '#0a1011'; g.stroke(); g.fillStyle = '#fff'; g.fill(); m.addImage('way-tip', g.getImageData(0, 0, 60, 60), { pixelRatio: 2 });
    g.clearRect(0, 0, 60, 60); g.beginPath(); g.arc(30, 30, 25, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#0a1011'; g.stroke(); g.beginPath(); g.arc(30, 30, 14, 0, 7); g.fillStyle = '#c4231a'; g.fill(); m.addImage('way-flag', g.getImageData(0, 0, 60, 60), { pixelRatio: 2 });
    m.addLayer({ id: 'way-tip', type: 'symbol', source: 'way-turn', minzoom: 13, filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': 'way-tip', 'icon-rotate': ['get', 'r'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-size': Z(13, .5, 16, .85) } }, 'under-labels'); m.addLayer({ id: 'way-flag', type: 'symbol', source: 'way-end', layout: { 'icon-image': 'way-flag', 'icon-allow-overlap': true, 'icon-size': .8 } }, 'top');
  }
  // The whole line is given to the map once, in pieces. Behind the car it disappears.
  draw() {
    const m = ctx.map, g = this.g, L = this.look; if (!g || !S.drive) return; this.install(); const line = c => ov.feat({ type: 'LineString', coordinates: c });
    if (this.drawn !== g) { this.drawn = g; this.part = this.at = null; const F = []; for (let i = 0, c = 0; i < g.P.length - 1; i += PART, c++) F.push({ ...line(g.P.slice(i, i + PART + 1)), properties: { c } }); ov.put(m, 'way', F); const e = g.P[g.P.length - 1]; ov.put(m, 'way-end', [ov.pt(e[0], e[1], {})]); }
    const s = L ? L.s : 0, i = g.seg(s), c = Math.floor(i / PART), p = g.point(s); if (this.part !== c) { this.part = c; for (const id of ['way-x', 'way-l']) m.setFilter(id, ['>', ['get', 'c'], c]); } ov.put(m, 'way-now', [line([[p.lon, p.lat], ...g.P.slice(i + 1, (c + 1) * PART + 1)])]);
    if (L && L.next !== this.at) { this.at = L.next; const q = L.next, a = q.at - 45, b = Math.min(g.all, q.at + 45), T = []; if (!/^(on|start|end)$/.test(q.k)) { for (let x = a; x < b; x += 6) { const w = g.point(x); T.push([w.lon, w.lat]); } const e = g.point(b), r = g.point(b - 8, 8).az; T.push([e.lon, e.lat]); ov.put(m, 'way-turn', [line(T), ov.pt(e.lon, e.lat, { r })]); } else ov.put(m, 'way-turn', []); }
  }
  clear() { this.drawn = this.html = this.foot = null; if (ctx.map.getSource('way')) for (const id of ['way', 'way-now', 'way-turn', 'way-end']) ov.put(ctx.map, id, []); this.glue(null); this.show(); }

  /* ---------- the map ---------- */
  get close() { return this.on && !this.over && eyes() && typeof this.view === 'string'; }
  next() { this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]; }
  label() { return { street: 'Street', all: 'Overview' }[this.view]; }
  glue(at) { const e = $('#d-me'); if (e.hidden !== !at) e.hidden = !at; if (at) e.style.transform = `translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px)`; }      // the car's own mark stands still on the screen while the map moves under it
  // Looks along the road, a little ahead of time: the map takes a second to get there, and so does the car.
  follow(now) {
    const D = this.drive, m = ctx.map, p = D.pos, L = this.look, g = this.g, all = this.view === 'all' && g, me = () => D.mark(); if (now) D.free = 0; ov.setRings(m, 0, 0, []); if (Date.now() < D.free) { this.glue(null); return me(); }
    const r = D.room(), k = D.k, W = innerWidth / k, H = innerHeight / k, h = Math.max(60, H - r.top - r.bottom), x = (r.left + W - r.right) / 2;
    if (all) {
      this.glue(null); me(); if (!now && Date.now() - (this.wide || 0) < 1e4) return; this.wide = Date.now(); let a = p.lon, b = p.lat, c = a, d = b; for (let i = g.seg(L ? L.s : 0); i < g.P.length; i++) { const q = g.P[i]; a = Math.min(a, q[0]); c = Math.max(c, q[0]); b = Math.min(b, q[1]); d = Math.max(d, q[1]); }
      m.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); const q = Math.min(26, h / 8), cam = m.cameraForBounds([[a, b], [c, d]], { padding: { top: r.top + q, right: r.right + q, bottom: r.bottom + q, left: r.left + q }, bearing: 0, maxZoom: 13 }); if (cam) m.jumpTo({ ...cam, bearing: 0 }); return;
    }
    if (navigator.onLine !== false) addStreets(m); const v = D.v || 0, on = L && L.met && !L.away, q = on ? g.point(L.s + (now ? 0 : Math.min(45, v)), Math.max(12, Math.min(40, v * 1.5))) : { lon: p.lon, lat: p.lat, az: D.course ?? D.head ?? m.getBearing() }, y = r.top + h * .74;
    const base = Math.max(300, Math.min(3500, v * 50)), sight = on && L.d < base * 1.4 ? Math.max(210, Math.min(base, L.d * 1.25)) : base, z = Math.min(15.5, Math.log2(78271.517 * Math.cos(q.lat * RAD) * (h * .66) / sight)); if (now || !(Math.abs(z - this.z) < .3)) this.z = z;
    this.glue({ x: x * k, y: y * k }); ov.put(m, 'me', []); const to = { center: [q.lon, q.lat], zoom: this.z, bearing: q.az, padding: { top: Math.max(0, 2 * y - H), bottom: Math.max(0, H - 2 * y), left: Math.max(0, 2 * x - W), right: Math.max(0, W - 2 * x) } }; if (now) { this.halt(); m.jumpTo(to); } else this.glide(to);
  }
  // Within a second to where the car will be by then: thirty pictures a second, half of that in the small window, and none while it stands. Left to itself, the map would draw as often as the screen can, and use twice the battery or more.
  glide(to) {
    const m = ctx.map, c = m.getCenter(), z = m.getZoom(), b = m.getBearing(), dx = to.center[0] - c.lng, dy = to.center[1] - c.lat, dz = to.zoom - z, db = ((to.bearing - b) % 360 + 540) % 360 - 180; this.halt(); if (Math.hypot(dx, dy) < 1.2e-5 && Math.abs(dz) < .01 && Math.abs(db) < .8) return;
    const t0 = performance.now(), gap = this.drive.mini ? 62 : 29; let last = 0; m._fadeDuration = 0;      // names that fade in and out would have it draw all the time in between
    const step = t => {
      if (!this.close || Date.now() < this.drive.free) return; this.frame = requestAnimationFrame(step); if (t - last < gap || Date.now() < this.held) return; last = t; const f = Math.max(0, Math.min(1, (t - t0) / 1000));      // held: a finger is on the map, perhaps to move it
      if (f === 1) this.halt(); m.jumpTo({ center: [c.lng + dx * f, c.lat + dy * f], zoom: z + dz * f, bearing: b + db * f, padding: to.padding });
    };
    this.frame = requestAnimationFrame(step);
  }
  halt() { cancelAnimationFrame(this.frame); ctx.map._fadeDuration = 120; }

  /* ---------- the whole route as a list ---------- */
  sheet() {
    const L = this.look, g = this.g, T = this.trip(), D = this.drive, first = g && L ? L.i : 0, can = !!(window.HookDrive && HookDrive.way), danger = r => { const f = look({ now: Date.now(), pos: D.pos, way: r.path(7200), warnings: ctx.alerts.now() }).find(f => f.kind === 'ahead' && f.level); return f ? card(f, clock) : null; };
    const row = (s, d) => `<div class="row step">${icon(s.k)}<span class="g"><b>${esc(s.k === 'end' ? this.to.n : s.line)}</b><small>${d}</small></span></div>`, other = !g || !D.pos ? '' : this.ways.map((w, i) => { if (i === this.n) return ''; const q = new Guide(w, this.to), l = q.fix(D.pos, D.v || 0, D.pos.az ?? D.course ?? null), bad = danger(q); if (L && L.met && !l.met) return ''; return `<button class="row" data-r="${i}"><svg><use href="#i-way"/></svg><span class="g"><b>${esc(w.via ? 'By ' + w.via : 'Another way')}</b><small>${span(l.met ? l.secs : w.t)} · ${brief(l.met ? l.left : w.d)}${w.toll ? ' · toll road' : ''}${bad ? ' · ' + esc(bad.head) : ''}</small></span></button>`; }).join('');
    const b = sheet('To ' + this.to.n, `${g && L ? `<p class="trip"><b>${esc(T.at)}</b> ${esc(T.more)}${g.r.via ? `, by ${esc(g.r.via)}` : ''}${g.r.toll ? ', toll road' : ''}</p>` : `<p>${esc(this.turn().head)}</p>`}<button class="btn" data-r="end" style="margin:12px 8px 6px 0">End directions</button>${can ? '<button class="btn alt" data-r="maps" style="margin:12px 0 6px">Google Maps instead</button>' : ''}
      ${other && this.made > Date.now() - 6e5 ? `<h3 class="h">Other ways</h3>${other}` : ''}${g ? `<h3 class="h">Turns</h3>${g.r.steps.slice(first, first + 60).map(s => row(s, s.k === 'end' ? g.r.gap ? `The road ends ${brief(g.r.gap)} before it` : 'Destination' : 'in ' + brief(Math.max(0, s.at - (L ? L.s : 0))))).join('')}` : ''}
      <p class="mute small" style="padding-top:12px">The times are without traffic, and closed roads may be missing. Route by ${g && g.r.by === 'osrm' ? 'OSRM' : 'Valhalla (FOSSGIS)'}, map data © OpenStreetMap contributors.</p>`, { onclose: () => { this.open = 0; } });
    this.open = Date.now(); b.onpointerdown = b.onscroll = () => { if (this.open) this.open = Date.now(); };
    b.onclick = e => { const q = e.target.closest('[data-r]'); if (!q) return; const k = q.dataset.r, to = this.to; closeSheet(); if (k === 'end') return this.end(); if (k === 'maps') { this.end(true); return ctx.toMaps(to); } if (this.ways[+k]) this.take(this.ways, +k, 'other'); };
  }
}
