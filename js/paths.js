// The paths tornadoes may have taken: the way of every storm with a tornado warning, while it goes on and for 48 hours after, and where it is heading. What passed while the app was closed is made up for at the next start.
// pathlogic.js does the thinking. archive.js shows what is older, and the official tornadoes.
import { $, net, file, settings, saveSettings, store, clock, esc, clamp, radio, asleep, web, desk } from './util.js';
import { inverse, dest, compass, inPoly, MI, KT } from './geo.js';
import * as ov from './overlays.js';
import * as P from './pathlogic.js';
import { UPTO, EF, SINCE, studied } from './archivelogic.js';
import { nearby } from './tools.js';
import { percent as sure } from './torlogic.js';
import { touchable } from './odds.js';
import { S, ctx, sheet, closeSheet, overlay, setSite, goLive, nearest, tab, arrivals, pathTo } from './app.js';

const { MIN, HOUR, DAY, STAY } = P, KEEP = 60 * HOUR, REDO = 66 * HOUR, TEN = 9.5 * DAY;      // KEEP: of so many hours nothing is missing once the messages of the last three days are in. REDO: storms that began within so many hours are worked out anew with everything that comes in, older ones stay as they are. It is a little longer, so that one that was going on when the app was closed gets the rest of its warnings. TEN: for so long reports are still looked for
const API = 'https://api.weather.gov/alerts?event=Tornado%20Warning&status=actual&limit=500&start=', IEM = 'https://mesonet.agron.iastate.edu/cgi-bin/', z = t => new Date(t).toISOString().slice(0, 16) + 'Z';
const texts = (pil, a, b) => `${IEM}afos/retrieve.py?fmt=text&limit=9999&sdate=${z(a)}&edate=${z(b)}&pil=${pil}`, spotted = when => `${IEM}request/gis/lsr.py?wfo=ALL&type=TORNADO&fmt=csv&${when}`;
export const LIKELY = '#ff3b30', MAYBE = '#ffc233', next = '<svg><use href="#i-right"/></svg>', AI = q => /^AI/.test(q.id), month = t => new Date(t).toISOString().slice(0, 7), pc = p => Math.min(99, Math.round(p * 100)) + '%';
export const rated = q => { const n = Math.max(-1, ...q.r.map(r => r.ef ?? -1)); return n < 0 ? 'Reported' : 'EF' + n; };      // the reports of a survey often name the rating days before its own text comes
export const badge = (c, icon = 'path') => `<i class="tor" style="--c1:${c}"><svg><use href="#i-${icon}"/></svg></i>`;
export const wide = matchMedia('(min-width:760px),(min-width:560px) and (max-height:480px)');                 // the sheet stands beside the map instead of below it
// How much of the map has to stay free around what it is to show: beside or above the page that is open, and below the signs at the top.
export const room = (right = 60) => {
  const e = $('#sheet'), W = innerWidth, H = innerHeight, part = ctx.split.free(); if (part) return part; if (desk()) return web.free(); if (wide.matches) { const left = e.offsetLeft + e.offsetWidth + 14, free = W - left, low = Math.max(0, ...[...$('#hud').children].map(c => c.getBoundingClientRect()).filter(r => r.width && r.right > left).map(r => r.bottom)); return { top: Math.min(low + 14, H * .3), bottom: H - $('#tabs').getBoundingClientRect().top + 14, left: left + Math.min(26, free * .1), right: Math.min(W - $('#side').getBoundingClientRect().left + 26, free * .3) }; }
  const bottom = H * .58, top = $('#hud').getBoundingClientRect().bottom + 12; return { top: Math.max(56, Math.min(top, H - bottom - 130)), bottom, left: 40, right };
};
const state = (lat, lon) => (/, ([A-Z]{2})$/.exec(nearby(lat, lon)) || [])[1] || '';
const line = (coordinates, p) => ov.feat({ type: 'LineString', coordinates: coordinates.map(c => [c[0], c[1]]) }, p), area = (ring, p) => ov.feat({ type: 'Polygon', coordinates: [ring] }, p);
export const span = (a, b) => `${Math.abs(Date.now() - a) < 5 * DAY ? clock(a, 'day') : `${clock(a, 'date')}, ${clock(a)}`} to ${clock(a, 'date') === clock(b, 'date') ? '' : clock(b, 'wd') + ' '}${clock(b)}`;      // of the last days the weekday will do
const since = t => Date.now() - t < 5 * DAY ? clock(t, 'day') : clock(t, 'date');
export const miles = m => { const x = m / MI, n = x < 10 ? Math.max(.1, +x.toFixed(1)) : Math.round(x); return `${n} mile${n === 1 ? '' : 's'}`; };

// What the app keeps of it: the paths in a list for each month, by the name of their first warning.
class Shelf {
  constructor() { this.M = new Map(); this.news = new Set(); }
  month(k) { let m = this.M.get(k); if (!m) { this.M.set(k, m = new Map()); for (const l of store.get('paths.' + k, [])) try { const q = P.unpack(l); m.set(q.id, q); } catch { /* one that is broken is left out */ } } return m; }
  between(a, b) { const out = []; for (let d = new Date(a - 2 * DAY), e = month(b); ; d.setUTCDate(1), d.setUTCMonth(d.getUTCMonth() + 1)) { const k = month(d); if (k > e) break; for (const q of this.month(k).values()) if (q.b >= a && q.a <= b) out.push(q); } return out; }
  get(id, t) { return this.month(month(t)).get(id); }
  put(q) { const k = month(q.a); this.month(k).set(q.id, q); this.news.add(k); }
  drop(q) { const k = month(q.a); this.month(k).delete(q.id); this.news.add(k); }
  later() { this.wait = this.wait || setTimeout(() => this.save(), 1500); }      // much of it comes at once
  save() { clearTimeout(this.wait); this.wait = 0; for (const k of [...this.news]) if (this.write('paths.' + k, () => [...this.month(k).values()].map(P.pack), k)) this.news.delete(k); return !this.news.size; }      // whether all of it is kept now
  write(name, make, k = month(Date.now())) { do if (store.set(name, make())) return true; while (this.room(k)); return false; }
  months() { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const m = /^he\.paths\.(\d{4}-\d\d)$/.exec(localStorage.key(i)); if (m) out.push(m[1]); } } catch { /* none then */ } return out.sort(); }
  room(now) {                                                       // the phone gives an app only so much space. The unlikely ones of the oldest month go first, but none of the last two months, and when there are none left, that whole month. false: nothing older is left
    const late = month(Date.parse(now + '-01') - 40 * DAY); for (const k of this.months()) { if (k >= late) break; const m = this.month(k), n = m.size; for (const q of [...m.values()]) if (!q.r.length && P.chance(q) < .5) m.delete(q.id); if (m.size < n && store.set('paths.' + k, [...m.values()].map(P.pack))) return true; }
    const k = this.months()[0]; if (!k || k >= now) return false; this.M.delete(k); try { localStorage.removeItem('he.paths.' + k); return true; } catch { return false; }
  }
}
export class Paths {
  constructor(map, engine) {
    const now = Date.now(), past = t => t > now + HOUR ? now - 30 * DAY : t, G = store.get('paths.got', []), end = past(Math.max(0, ...G.map(g => g[1] * MIN)));      // later than now: the clock of the phone was ahead when it was written, so nothing it says about the last weeks can be trusted
    Object.assign(this, { map, engine, view: null, shelf: new Shelf(), msgs: new Map(), chain: new Map(), got: new Map(), maps: new Map(), base: new WeakMap(), jobs: {}, rep: null, seed: null, page: null, list: null, n: 0, rev: 0, key: '', key2: '', seen: -1, heard: 0, born: Date.now(), real_: new Map(), own_: new Map(), told: 0, drawn: new Map(), parts: new WeakMap(), names: new Map() });      // n: goes up with every change, rev: when a report or a survey has come in
    this.marks = store.get('paths.ai', []); this.loose = store.get('paths.loose', []).map(P.unpackReport); this.svy = store.get('paths.svy', []).map(P.unpackSurvey); this.svyat = past(store.get('paths.svyat', 0)); this.repat = past(store.get('paths.repat', 0)) || UPTO;      // the reports known when the app was made came with it
    this.spans = G.map(g => [g[0], Math.min(g[1], Math.round(end / MIN))]).filter(g => g[1] > g[0]);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.shelf.save(); });
  }
  show(view) { const v = settings.layers.paths && ov.fits('paths', view) ? view : null; if (v !== this.view) { this.view = v; this.fresh(); } this.scan(); }
  fresh() { this.key = this.key2 = ''; }
  changed() { this.n++; this.fresh(); this.real_.clear(); this.own_.clear(); this.shelf.later(); if (ctx.archive) ctx.archive.again(); const F = ctx.finder; if (F && F.on) { F.key = ''; F.draw(); } this.draw(); }
  scan() { if (radio) return; this.note(); this.load(); this.draw(); }      // another picture is on screen, or time has gone on
  mend() { for (const j of Object.values(this.jobs)) { j.at = j.bad = 0; } this.maps.clear(); this.load(); }      // the line is back
  moved() { if (this.view) { this.now('rot'); this.load(); } }
  now(k) { const j = this.jobs[k]; if (j && !j.bad) j.at = 0; }      // that errand need not rest any longer
  get awake() { return !radio && !S.drive && navigator.onLine !== false && (this.view || this.page || this.list || ctx.archive && ctx.archive.open); }

  /* ---------- fetching ---------- */
  // One errand of a kind at a time. every: how long it rests after it went well. After a failure it is tried again in 20 seconds, then less and less often. One that takes longer than two minutes got lost while the phone slept. f: false, if there was nothing to do
  async run(k, every, f) {
    const J = this.jobs[k] = this.jobs[k] || { at: 0, bad: 0, busy: 0 }, now = Date.now(); if (J.busy && Math.abs(now - J.busy) < 12e4 || J.at && Math.abs(now - J.at) < (J.bad ? Math.min(6e5, 1e4 * 2 ** J.bad) : J.rest || every)) return; J.busy = now;
    let bad = 0; try { J.rest = await f() === false ? 3e4 : 0; } catch (e) { bad = 1; if (window.TEST) console.log('paths:', k, e.message); } if (J.busy !== now) return; J.bad = bad ? J.bad + 1 : 0; J.at = Date.now(); J.busy = 0; this.turn();
  }
  load() {
    if (!this.awake || asleep()) return; const now = Date.now(), slow = this.engine.metered, up = Math.abs(now - this.born), Q = this.shelf.between(now - 6 * HOUR, now + HOUR), on = Q.some(q => q.b > now);
    this.run('msg', on ? 5 * MIN : 10 * MIN, () => this.messages()); if (up < 5e3) return; this.run('rep', Q.length ? 15 * MIN : HOUR, () => this.reports()); if (up < 15e3 && !this.page) return;      // the radar comes first
    if (Math.abs(now - this.svyat) > (slow ? 12 : 3) * HOUR) this.run('svy', 1e4, () => this.surveys()); this.run('gap', 6e3, () => this.catchUp()); if (!S.playing) this.run('rot', 2500, () => this.trace());
  }
  // The messages of the last three days about tornado warnings, and from then on what is new. The Weather Service keeps them for a week.
  async messages() {
    const now = Date.now(), all = Math.abs(now - this.heard) > 12 * HOUR, L = await this.ask(all ? now - 72 * HOUR : this.heard - 15 * MIN); this.heard = now; this.take(L); this.build(); this.covered(now - KEEP, now);
  }
  async ask(since) { const out = []; let u = API + new Date(since).toISOString().slice(0, 19) + 'Z'; for (let n = 0; n < 6 && u; n++) { const j = await net(u, { timeout: 25000 }), L = j.features; if (!Array.isArray(L)) throw new Error('no list'); out.push(...L.map(P.fromApi).filter(Boolean)); u = L.length >= 500 && j.pagination && /^https:\/\/api\.weather\.gov\//.test(j.pagination.next) ? j.pagination.next : ''; } return out; }
  covered(a, b) { const kept = this.shelf.save(), M = []; for (const g of [...this.spans, [Math.round(a / MIN), Math.round(b / MIN)]].sort((p, q) => p[0] - q[0])) { const l = M[M.length - 1]; if (l && g[0] <= l[1] + 1) l[1] = Math.max(l[1], g[1]); else M.push([...g]); } this.spans = M; if (kept) store.set('paths.got', M); }      // from when to when there is nothing left to ask for
  take(L) { let n = 0; for (const m of L) { const k = [m.k, m.act, m.at, m.end, m.p ? m.p.t : 0].join(); if (!this.msgs.has(k)) { this.msgs.set(k, m); n++; } } return n; }
  hear(features) {                                                  // the alerts are asked for every minute anyway (alerts.js), so a storm that is going on is always up to date
    if (!this.heard || radio) return; this.told = Date.now(); const L = features.filter(f => f.properties.event === 'Tornado Warning').map(P.fromApi).filter(Boolean), K = new Set(L.map(m => m.k)); if (this.take(L)) this.build();
    if ([...this.chain.values()].some(c => c.T.length && c.end > this.told + MIN && !c.K.some(k => K.has(k.split('.').slice(0, 3).join('.'))))) { this.now('msg'); this.load(); }      // a warning that should still be there is not: it was called off
  }
  async table(when, cache) { const t = await net(spotted(when), { as: 'text', timeout: 40000, cache }); if (!/^VALID,/.test(t)) throw new Error('no table'); return P.reports(t); }
  async reports() {
    const now = Date.now(), a = Math.max(this.repat, now - 90 * DAY) - TEN, b = now - TEN; this.rep = await this.table('recent=864000', 600); this.share();
    if (b - a > HOUR) { const R = await this.table(`sts=${z(a - 2 * DAY)}&ets=${z(b + 2 * DAY)}`, 86400), Q = this.shelf.between(a - 2 * DAY - HOUR, b + 2 * DAY + HOUR), was = Q.map(q => q.r.length); P.share(Q, R, a - 2 * DAY, b + 2 * DAY); Q.forEach((q, i) => { if (q.r.length || was[i]) this.shelf.put(q); }); this.loosen(R, a, b + DAY / 2); this.rev++; this.changed(); }      // after a longer pause: what came in meanwhile about the storms before it
    const kept = this.shelf.save(); this.repat = now; if (kept) store.set('paths.repat', now);
  }
  async surveys() {                                                 // the texts about damage surveys since the last look, a month at a time. The app comes with those up to the day it was made
    const now = Date.now(), at = Math.min(now, Math.max(this.svyat - 2 * HOUR, UPTO - 5 * DAY, now - 400 * DAY)), to = Math.min(now, at + 30 * DAY), t = await net(texts('PNS&matches=Path', at, to), { as: 'text', timeout: 60000 }), L = P.surveys(t, (at + to) / 2, state).filter(s => s.t >= SINCE); if (L.length || this.unkept) this.unkept = !this.keep(L); this.svyat = to; if (!this.unkept) store.set('paths.svyat', to);
  }
  keep(L) { this.svy = P.merge(L.map(P.keyed).sort((a, b) => a.id.localeCompare(b.id)), this.svy).sort((a, b) => a.t - b.t); const kept = this.shelf.write('paths.svy', () => this.svy.map(P.packSurvey)); this.rev++; this.changed(); return kept; }

  // Longer ago than the last days: what has passed since the app was made, or was not open. As [from, to]. The ten days before it was made are gone through once more, because reports about them were still coming in.
  holes() {
    const end = Date.now() - KEEP, out = []; let a = Math.max(UPTO - 10 * DAY, end - 400 * DAY); for (const [x, y] of this.spans.map(g => g.map(m => m * MIN))) { if (x > a + 10 * MIN) out.push([a, Math.min(x, end)]); a = Math.max(a, y); } if (a < end - 10 * MIN) out.push([a, end]); return out.filter(h => h[1] - h[0] > 10 * MIN);
  }
  async catchUp() {                                                 // the newest hole first, a week at a time
    const h = this.holes().pop(); if (!h) return false; const b = h[1], a = Math.max(h[0], b - 7 * DAY), x = a - 12 * HOUR, y = b + 12 * HOUR, now = Date.now(), text = u => net(u, { as: 'text', timeout: 60000, cache: 86400 });
    if (a < UPTO) await this.sow(); const L = x > now - 6.8 * DAY ? await this.ask(x) : (await Promise.all([text(texts('TOR', x, y)), text(texts('SVS&matches=TO.W', x, y))])).flatMap(P.fromText), R = x > now - 9.8 * DAY ? null : await this.table(`sts=${z(x)}&ets=${z(y)}`, 3600);
    for (const c of P.chains(P.events(L))) {
      if (c.end < a - 10 * MIN || c.from >= b + 10 * MIN) continue; const old = this.shelf.get(c.K[0], c.from), s = this.seed && this.seed.P.get(c.K[0]); if (old) c.ai = old.x.map(([t, lat, lon, q, l]) => ({ t, lat, lon, q, l })); if (old && old.h === P.state(c)) continue;      // a storm that was going on when the app was closed has to be carried on
      const q = s && s.h === P.state(c) ? s : P.begin(c); if (old) q.r = old.r; this.shelf.put(q);
    }
    if (R) { P.share(this.shelf.between(x, y), R, x, y); this.loosen(R, a, b); }
    this.covered(a, b); this.rev++; this.changed(); if (!R) this.share();
  }

  /* ---------- from the messages to paths ---------- */
  build() {
    const now = Date.now(), from = now - REDO; for (const [k, m] of this.msgs) if (m.at < now - 75 * HOUR) this.msgs.delete(k); const near = this.shelf.between(from - DAY, now + HOUR), known = near.filter(AI), w = S.stormNow || { from: settings.stormDir, kt: settings.stormKt };
    const C = P.chains(P.events([...this.msgs.values()])), rest = P.give(C, this.marks.map(([t, lat, lon, q, l, site]) => ({ t, lat, lon, q, l, site }))), L = [...C, ...P.alone(rest, known.map(q => [q.id, q.x]), { to: (w.from + 180) % 360, ms: Math.max(5, w.kt * KT) })], home = new Map(), live = new Map(), had = new Map(near.map(q => [q.id, q])); let news = false;
    for (const c of L) { const id = c.K[0]; for (const k of c.K) home.set(k, id); const old = had.get(id); if (c.from < from || old && old.a < from) continue; live.set(id, c); if (old && old.h === P.state(c)) continue; const q = P.begin(c, this.got.get(id)); if (old) { q.r = old.r; if (month(old.a) !== month(q.a)) this.shelf.drop(old); } this.shelf.put(q); news = true; }
    for (const q of near) if (q.a >= from && (AI(q) ? !live.has(q.id) && this.marks.length : home.has(q.id) && home.get(q.id) !== q.id)) { this.shelf.drop(q); news = true; }      // with what came later, its storm turned out to be part of another one
    this.chain = live; const here = new Set(this.shelf.between(from - DAY, now + HOUR).map(q => q.id)); if (this.page) here.add(this.page.q.id); for (const id of this.got.keys()) if (!here.has(id)) this.got.delete(id); if (news) { this.now('rot'); this.share(); this.changed(); }
  }
  // Which reports lie on which path.
  share() {
    if (!this.rep) return; const now = Date.now(), Q = this.shelf.between(now - 10 * DAY - HOUR, now + HOUR), was = q => q.r.map(r => [r.t, r.at, r.who, r.ef, P.short(r.txt)].join()).join(), old = new Map(Q.map(q => [q, was(q)])); P.share(Q, this.rep, now - 10 * DAY); let news = false; for (const q of Q) if (old.get(q) !== was(q)) { this.shelf.put(q); news = true; }
    if (this.loosen(this.rep, now - TEN + DAY / 2, now + HOUR) || news) { this.rev++; this.changed(); }
  }
  loosen(R, a, b) { const L = [...this.loose.filter(r => r.t < a || r.t > b), ...R.filter(r => !r.on && r.t >= a && r.t <= b)].sort((p, q) => p.t - q.t), s = JSON.stringify(L.map(P.packReport)); if (s === JSON.stringify(this.loose.map(P.packReport))) return false; this.loose = L; store.set('paths.loose', L.map(P.packReport)); return true; }      // those that lie on none
  // What the AI tornado ID saw in the scans of the last days, also in those that were looked at again later.
  note() {
    const F = ctx.finder; if (!F || F.n === this.seen) return; this.seen = F.n; const from = Date.now() - REDO, site = this.engine.site; let L = this.marks.filter(m => m[0] > from), news = false;
    for (const k of F.looks) { if (k.t < from) continue; const M = k.spots.filter(s => s.level > 0).map(s => [Math.round(k.t), +s.lat.toFixed(4), +s.lon.toFixed(4), sure(s), s.level, site]), old = L.filter(m => m[5] === site && Math.abs(m[0] - k.t) < 2e4); if (JSON.stringify(old) === JSON.stringify(M)) continue; L = [...L.filter(m => !old.includes(m)), ...M]; news = true; }
    if (news) { this.marks = L.sort((a, b) => a[0] - b[0]); store.set('paths.ai', this.marks); this.build(); }
  }
  // Along the ridge of the strongest rotation. NOAA has a map of it for every hour, the size of a photo, and it is worth one only when it is over. On Wi-Fi all paths get theirs, on mobile data only the one whose page is open. After three failures an hour is left alone for ten minutes.
  async trace() {
    const now = Date.now(), slow = this.engine.metered, b = this.map.getBounds(), z = this.map.getZoom(), seen = q => q.p.some(p => p[0] > b.getWest() && p[0] < b.getEast() && p[1] > b.getSouth() && p[1] < b.getNorth()), pg = this.page && this.page.q, H = new Map(), Q = this.shelf.between(now - REDO, now + HOUR), tries = h => { const m = this.maps.get(h); return m && Math.abs(now - m[1]) < 10 * MIN ? m[0] : 0; }, rank = q => (q === pg ? 4 : 0) + (this.view && z > 6 && seen(q) ? 2 : 0) + (q.b > now ? 1 : 0); if (pg && !Q.includes(pg)) Q.push(pg);
    for (const q of Q.map(q => [rank(q), q]).sort((a, b) => b[0] - a[0] || b[1].b - a[1].b)) {
      const [r, p] = q; if (p.z > .97 || slow && p !== pg || AI(p) && p.x.length < 2) continue; const c = this.chain.get(p.id); if (!c && p.a > now - KEEP) continue; if (!c && !this.base.has(p)) this.base.set(p, P.along(p.p));      // the messages about it are still to come. One that is older is always laid from the line it had at first, or it would creep away with every map
      const ax = c ? P.axis(c) : this.base.get(p), have = this.got.get(p.id); for (const [h, box] of P.pieces(ax)) { const o = have && have.get(h), [s, w, n, e] = box; if (h * HOUR > now - 3 * MIN || tries(h) > 2 || s < 20 || n > 55 || w < -130 || e > -60 || o && o.box[0] <= s && o.box[1] <= w && o.box[2] >= n && o.box[3] >= e) continue; const l = H.get(h) || []; l.push({ q: p, ax, box, r }); H.set(h, l); }
    }
    const [h, W] = [...H].sort((a, b) => b[1][0].r - a[1][0].r || b[0] - a[0])[0] || []; if (!W) { if (this.worker) { this.worker.terminate(); this.worker = null; } return false; }
    this.maps.set(h, [tries(h) + 1, now]); const file = await net(P.rotationFile(h), { as: 'buffer', timeout: 40000, cache: 172800 }), R = await this.cut(file, W.map(w => w.box)); this.maps.delete(h);
    W.forEach(({ q, ax, box }, i) => { const g = this.got.get(q.id) || new Map(); g.set(h, { ...R[i], box }); this.got.set(q.id, g); const k = this.shelf.get(q.id, q.a), c = k && k !== q && this.chain.get(q.id); if (k && k !== q && !c) return; P.lay(c ? k : q, c ? P.axis(c) : ax, g); if (k) this.shelf.put(k); });      // it may have been made anew meanwhile, or have gone over into another one, which stays gone
    this.changed(); setTimeout(() => this.load(), 2600);
  }
  async cut(file, boxes) {                                          // in a worker of its own: a map has 98 million points
    if (!this.worker) { const url = URL.createObjectURL(new Blob([await file('js/rot-worker.js', 'text')], { type: 'text/javascript' })); this.worker = new Worker(url); URL.revokeObjectURL(url); }
    const w = this.worker, id = this.nr = (this.nr || 0) + 1; return new Promise((ok, no) => { const t = setTimeout(() => done(no, new Error('too slow')), 9e4), done = (f, x) => { clearTimeout(t); w.onmessage = w.onerror = null; if (f === no) { w.terminate(); if (this.worker === w) this.worker = null; } f(x); }; w.onmessage = e => { if (e.data.id === id) e.data.err ? done(no, new Error(e.data.err)) : done(ok, e.data.r); }; w.onerror = e => done(no, new Error(e.message || 'the worker stopped')); w.postMessage({ id, file, boxes }, [file.buffer]); });
  }

  /* ---------- which ones there are ---------- */
  // What came with the app: this year up to the day it was made.
  async sow() { if (this.seed) return this.seed; const j = await (this.sowing = this.sowing || file('recent.json').catch(e => { this.sowing = null; throw e; })), p = {}; for (const [k, L] of Object.entries(j)) p[k] = L; this.seed = { P: new Map(p.paths.map(l => { const q = P.unpack(l); return [q.id, q]; })), S: p.surveys.map(P.unpackSurvey), R: p.reports.map(P.unpackReport) }; this.rev++; this.n++; this.fresh(); this.real_.clear(); this.own_.clear(); return this.seed; }
  between(a, b) { const L = this.shelf.between(a, b); if (this.seed && a < UPTO) { const has = new Set(L.map(q => q.id)); for (const q of this.seed.P.values()) if (q.b >= a && q.a <= b && !has.has(q.id)) L.push(q); } return L; }
  all() { const L = []; for (const k of this.shelf.months()) L.push(...this.shelf.month(k).values()); const has = new Set(L.map(q => q.id)); if (this.seed) for (const q of this.seed.P.values()) if (!has.has(q.id)) L.push(q); return L; }
  surveyed() { if (!this.seed) return this.svy; if (this.both && this.both.n === this.svy) return this.both.L; const L = P.merge(this.svy, this.seed.S, true).map(P.keyed).sort((a, b) => a.t - b.t); this.both = { n: this.svy, L }; return L; }
  // The surveyed tornadoes on a path. Each belongs to one path only, the one closest to it.
  real(q) { let L = this.real_.get(q.id); if (!L) { const a = q.p[0][2], b = q.p[q.p.length - 1][2]; L = this.surveyed().filter(s => s.t > a - 20 * MIN && s.t < b + 20 * MIN && Math.abs(s.lat - q.p[0][1]) < 9 && this.owner(s) === q.id); this.real_.set(q.id, L); } return L; }
  owner(s) { let k = this.own_.get(s.key); if (k === undefined) { const q = this.at(s.lat, s.lon, s.t); this.own_.set(s.key, k = q ? q.id : ''); } return k; }
  chance(q, on, t) { return P.chance(q, on ? { t, live: true, now: t } : { now: Math.min(Date.now(), this.repat) }); }      // that nobody has reported one says something only as long as the reports come in
  going(q, t) { return q.a <= t + (AI(q) ? 0 : 5 * MIN) && q.b > t; }
  // How its storm moves at the time t: as the forecaster said, or else as it did.
  moves(q, t) {
    const c = this.chain.get(q.id), at = P.place(q.p, t), p = c ? c.P.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a) : { ...at, half: q.w }, late = (t - q.p[q.p.length - 1][2]) / 1e3; let { lat, lon } = at; if (late > 0) [lon, lat] = dest(lat, lon, p.to, late * p.ms); return { lat, lon, to: p.to, ms: p.ms, half: p.half || 0 };      // late: its line ends half an hour after the last word about it
  }
  way(q, t) { const L = P.cut(q.p, 0, t), m = this.moves(q, t); return t > q.p[q.p.length - 1][2] + MIN ? [...L, [m.lon, m.lat, t]] : L; }      // its way up to the time t
  of(a) { const m = /^[A-Z]([A-Z]{3})\.TO\.W\.(\d+)$/.exec(a.key || '') || /^o([A-Z]{3})TO(\d+)$/.exec(a.id), k = m && `${m[1]}.${+m[2]}.${new Date(a.end).getUTCFullYear()}`; return k ? this.between(a.end - DAY, a.end + DAY).filter(q => q.k.some(x => x === k || x.startsWith(k + '.'))).sort((p, q) => Math.abs(p.b - a.end) - Math.abs(q.b - a.end))[0] || null : null; }      // the path of a warning, also of one in a past storm
  at(lat, lon, t) { let b = null, d = 1e4; for (const q of this.between(t - HOUR, t + HOUR)) { const c = P.closest(q.p, lat, lon, t, 20 * MIN).d; if (c < d) { d = c; b = q; } } return b; }

  /* ---------- on the map ---------- */
  // Whether a tornado warning was in effect at a place at the time t: true, false, or null if nobody knows, because the warnings of that time are not here.
  warned(lat, lon, t) { for (const c of this.chain.values()) if (t <= c.end && c.G.some(g => g[0] <= t + MIN && g[0] > t - HOUR && inPoly(lon, lat, { type: 'Polygon', coordinates: [g[1]] }))) return true; return this.heard && t > Date.now() - KEEP ? false : null; }
  drawn_(q, t) { return this.chance(q, this.going(q, t), t) >= settings.paths.from || this.real(q).length > 0; }      // not hidden by “Only likely”
  // Those that were over before the loop on screen began are drawn once and stay (paths). The others go along with its pictures (ways).
  draw() {
    this.turn(); const pg = this.page && this.page.q; if (!this.view && !pg) { if (this.key !== 'none') { this.key = this.key2 = 'none'; ov.put(this.map, 'paths', []); ov.put(this.map, 'ways', []); } return; }
    const past = this.view === 'past', now = Date.now(), [T0, last] = ctx.odds.time(), T = Math.min(T0, now), t = last ? now : T, F = S.src === 'site' ? this.engine.frames : ctx.raster && ctx.raster.frames[0] && !ctx.raster.frames[0].est ? ctx.raster.frames : [], first = Math.min(t, F.length ? F[0].t : t), from = settings.paths.from; if (past && T > SINCE && T < UPTO && !this.seed) this.sow().then(() => this.draw(), () => {});
    const Q = this.view ? this.between(past ? T - 3 * HOUR : t - STAY, t).filter(q => q.a <= t + (AI(q) ? 0 : 5 * MIN)) : [], still = q => q.b <= first && q !== pg, old = Q.filter(still), R = past ? ctx.archive.around(T) : []; if (pg && !Q.includes(pg)) Q.push(pg);
    const key = [this.n, this.view, from, Math.floor(now / HOUR), past && Math.floor(T / 6e5), ctx.odds.view, settings.utc, old.length, R.length, pg && pg.id].join(); if (key !== this.key) {
      this.key = key; this.key2 = ''; this.drawn.clear(); const out = [], real = new Set(); for (const [p, q] of old.map(q => [this.chance(q), q]).sort((a, b) => a[0] - b[0])) if (p >= from || this.real(q).length) out.push(...this.shape(q, p));
      if (!past && this.view) { for (const q of old) for (const s of this.real(q)) real.add(s); for (const s of this.surveyed()) if (s.t > now - STAY) real.add(s); for (const r of this.away(now - STAY)) out.push(ov.pt(r.lon, r.lat, { k: 'dot', c: LIKELY, p: 50, o: this.age(r.t), at: r.t + r.at })); } for (const s of real) out.push(...this.solid(s)); ov.put(this.map, 'paths', out); this.fixed = real;
    }
    const at = last ? Math.max(T, now - 12 * MIN) : T, key2 = [Math.floor(at / 3e4), last, ctx.odds.view].join(); if (key2 === this.key2) return; this.key2 = key2; const out = [], real = new Set(R);      // the newest picture is some minutes old, and a storm is drawn where that shows it
    for (const [p, q, on] of Q.filter(q => !still(q)).map(q => { const on = this.going(q, t); return [this.chance(q, on, t), q, on]; }).sort((a, b) => a[0] - b[0])) { if (!past) for (const s of this.real(q)) real.add(s); if (!(p >= from || q === pg || this.real(q).length)) continue; const k = `${q.id} ${on && at} ${ctx.odds.view}`; let D = this.drawn.get(k); if (!D) this.drawn.set(k, D = this.shape(q, p, on ? at : 0, past)); out.push(...D); } if (this.drawn.size > 900) this.drawn.clear();
    for (const s of real) if (!this.fixed || !this.fixed.has(s)) out.push(...this.solid(s, past && T)); ov.put(this.map, 'ways', out);
  }
  // The reports that lie on no path and are not about a surveyed tornado.
  away(since) { const S = this.surveyed().filter(s => s.t > since - 2 * DAY); return this.loose.filter(r => r.t > since && !S.some(s => P.about(r, s))); }
  // Up to when a storm that is going on is drawn: the newest picture is some minutes old.
  till(now = Date.now()) { const L = S.src === 'site' ? this.engine.archive ? [] : this.engine.frames : ctx.raster ? ctx.raster.frames : [], f = L[L.length - 1]; return f && !f.est ? clamp(f.t, now - 12 * MIN, now) : now; }
  age(t) { return +(1 - .45 * clamp((Date.now() - t) / STAY, 0, 1)).toFixed(2); }      // the older, the fainter
  // A possible path: the part a tornado most likely ran on as a broken line in a strip, the rest of the way thin. t: while its storm is going on, the time up to which it is drawn, and from there where it is heading. Where there are surveyed tornadoes on it, they are the thing to see, and it is only a thin line.
  shape(q, p, t = 0, past = false) {
    const id = q.id, R = this.real(q), w = { id, c: q.r.length || p >= .5 ? LIKELY : MAYBE, o: t || past ? 1 : this.age(q.b), p: Math.round(p * 100) }, F = [], L = t ? this.way(q, t) : q.p, end = t || 1e15; let a = 0, C = !t && this.parts.get(q); const k = [q.r.length, q.x.length, q.z, R.length].join();
    if (!C || C.k !== k) { const parts = R.length ? [] : P.likely(q, t || undefined).map(([x, y]) => P.cut(L, x, Math.min(y, end))).filter(l => l.length > 1); C = { k, parts, strips: parts.map(l => P.strip(l)) }; if (!t) this.parts.set(q, C); }      // this takes the longest, and it stays the same
    for (const l of [...C.parts, [[0, 0, 1e15]]]) { const r = P.cut(L, a, l[0][2]); if (r.length > 1) F.push(line(r, { ...w, k: 'rest' })); a = l[l.length - 1][2]; } if (past && t) { const r = P.cut(q.p, t, 1e15); if (r.length > 1) F.push(line(r, { ...w, o: .4, k: 'rest' })); }
    C.parts.forEach((l, i) => { if (C.strips[i]) F.push(area(C.strips[i], { ...w, k: 'band' })); F.push(line(l, { ...w, k: 'core' })); }); for (const r of q.r) if (r.t <= end + 10 * MIN) F.push(ov.pt(r.lon, r.lat, { ...w, k: 'dot' }));
    const long = C.parts.reduce((a, l) => !a || l[l.length - 1][2] - l[0][2] > a[a.length - 1][2] - a[0][2] ? l : a, null) || L, m = t ? this.moves(q, t) : P.place(long, (long[0][2] + long[long.length - 1][2]) / 2);
    const text = q.r.length ? rated(q) : t && ctx.odds.view ? '' : pc(p); if (!R.length && text) F.push(ov.pt(m.lon, m.lat, { ...w, k: 'lab', text, d: ov.lean(m.to), z: p >= .5 || t ? 5 : 7 }));      // while its storm goes on, NOAA's odds have a sign there. A second number beside it would only confuse, so this one is on the page
    if (t && !past) { const f = P.fan(m), v = { ...w, c: '#fff' }; F.push(area(f.ring, { ...v, k: 'cone' })); for (const [min, l, e] of f.marks) F.push(line(l, { ...v, k: 'tick' }), ov.pt(e[0], e[1], { ...v, k: 'hour', text: clock(t + min * MIN), z: 7 })); } return F;      // white, because in red or yellow it would look like a warning
  }
  // A real one, from the official list or a survey: a straight line from its start to its end, as they give it. now: the moment on screen, in a past storm. Before it began it is only faint
  solid(s, now) {
    const e = EF[s.ef], w = { c: e.c, o: !now ? Math.max(.7, this.age(s.t)) : s.t > now ? .4 : 1, p: 100 + s.ef, tor: s.key }, far = Math.abs(s.lat2 - s.lat) + Math.abs(s.lon2 - s.lon) > .004; return [line(far ? [[s.lon, s.lat], [s.lon2, s.lat2]] : [[s.lon - .002, s.lat], [s.lon + .002, s.lat]], { ...w, k: 'real' }), ov.pt((s.lon + s.lon2) / 2, (s.lat + s.lat2) / 2, { ...w, k: 'lab', text: ((s.study || s).say || e.n) + (s.wind ? ` · ${s.wind.mph}${s.wind.least ? '+' : ''} mph` : ''), ...(far ? { d: ov.lean(inverse(s.lat, s.lon, s.lat2, s.lon2).az) } : {}), z: s.ef > 1 ? 5 : 7 })];
  }
  // A finger on a path, a surveyed tornado or a report. L: what the map has there
  tap(L) {
    L = L.filter(f => f.properties.k !== 'hour'); const by = k => L.filter(f => f.properties[k] !== undefined).sort((a, b) => b.properties.p - a.properties.p)[0], s = by('tor'), i = by('id'), a = by('at'), q = i && this.find(i.properties.id), r = a && this.loose.find(r => r.t + r.at === a.properties.at);
    if (s) return ctx.archive.page(s.properties.tor); if (q) this.detail(q); else if (r) this.report(r); return !!(q || r);
  }
  find(id, t) { if (t && this.shelf.get(id, t)) return this.shelf.get(id, t); for (const m of this.shelf.M.values()) if (m.has(id)) return m.get(id); return this.seed && this.seed.P.get(id) || this.all().find(q => q.id === id) || null; }
  report(r) { sheet('Tornado report', `<p><b>${esc(r.at)}${r.st ? ', ' + r.st : ''}</b> · ${clock(r.t, 'day')}</p><p style="margin-top:10px">${esc(r.txt || 'No details.')}</p><p class="mute small" style="margin-top:8px">Reported by ${esc(r.who || 'unknown')}.${{ true: ' It lay inside a tornado warning, but away from the path of its storm.', false: ' No path of a storm with a tornado warning came within 6 miles of there at that time.' }[this.warned(r.lat, r.lon, r.t)] || ''}</p>`, { peek: true }); }

  // A town close to a place. Looking for it takes a while, and a list has many of them.
  near(m) { const k = m.lat.toFixed(2) + m.lon.toFixed(2); let n = this.names.get(k); if (!n) { if (this.names.size > 3000) this.names.clear(); this.names.set(k, n = nearby(m.lat, m.lon)); } return n; }

  /* ---------- the page of a path ---------- */
  put(id, h) { const e = $(id); if (!e) return; h = typeof h === 'string' ? h : h(); if (e._h !== h) { e.innerHTML = e._h = h; return e; } }
  turn() { const l = this.list, k = this.n + '' + Math.floor(Date.now() / 3e4) + (this.jobs.msg ? this.jobs.msg.bad : ''); if (l && l.k !== k) { l.k = k; this.put('#sheet.on #p-list', () => this.rows()); } this.put('#sheet.on #s-path', () => this.row()); this.write(); }
  go(q) { const t = Date.now(), on = this.going(q, t), L = on ? [...this.way(q, t), ...P.fan(this.moves(q, t)).ring] : q.p, X = L.map(p => p[0]), Y = L.map(p => p[1]); this.map.fitBounds([[Math.min(...X), Math.min(...Y)], [Math.max(...X), Math.max(...Y)]], { padding: room(on ? 100 : 76), maxZoom: 9.6, speed: 2 }); }
  // back: how to get back to the list it was opened from, and to where one was in it
  detail(q, go, back) {
    if (!q) return; const b = sheet('', `<div class="part" id="p-top"></div><div class="part" id="s-odds"></div><div class="part" id="p-way"></div><div class="part" id="p-why"></div><div id="p-rot"></div><div class="part" id="p-took"></div><div class="btns" id="p-do"></div><p class="mute small" id="p-note" style="margin-top:12px"></p>`, { peek: true, onclose: () => { this.page = null; ov.put(this.map, 'focus', []); this.fresh(); this.draw(); } });
    this.page = { q, W: [], back }; if (go) this.go(q); this.now('rot'); this.draw(); this.load(); ctx.odds.fill(() => { const w = this.page && this.page.W.find(a => a.move); return w ? ctx.odds.inside(w, Date.now()) : null; }, 'NOAA\'s computers know nothing of the tornado warning or of what people report.');
    b.onclick = e => { const p = this.page, k = e.target.closest('[data-x]'), w = e.target.closest('[data-w]'), s = e.target.closest('[data-s]'); if (!p) return; if (w) return ctx.alerts.open(p.W[+w.dataset.w]); if (s) return ctx.archive.page(s.dataset.s, true); const x = k && k.dataset.x; if (x === 'odds') ctx.odds.detail(ctx.odds.hit); if (x === 'replay') this.replay(p.q); if (x === 'radar') { const m = P.place(p.q.p, Date.now()), n = nearest(m.lat, m.lon).s[0]; closeSheet(); tab('radar'); if (this.engine.archive || S.src !== 'site' || n !== this.engine.site) setSite(n, { fly: false }); this.detail(p.q, true, p.back); } if (x === 'all') p.back ? p.back() : this.open(); };
  }
  best(q, up = 1e15) { return P.likely(q, up).map(([a, b]) => [a, Math.min(b, up)]).filter(s => up > q.b || s[1] - s[0] >= 2 * MIN).reduce((a, b) => !a || b[1] - b[0] > a[1] - a[0] ? b : a, null) || [q.a, Math.min(q.b, Math.max(up, q.a))]; }      // its most likely part, not beyond the picture on screen
  replay(q) { const [a, b] = this.best(q), t = Math.min(b + 4 * MIN, a + 58 * MIN, Date.now() - 6 * MIN), m = P.place(q.p, (Math.max(a, t - HOUR) + t) / 2), n = nearest(m.lat, m.lon, 1, t).s[0]; closeSheet(); tab('radar'); setSite(n, { at: t, to: [m.lon, m.lat], whole: true }); }      // the replay holds the hour before
  // A path that is no longer there has become part of another one: a warning came for a storm that only the AI had seen, or an older one turned out to be about the same storm.
  heir(q) { const t = Math.min(Date.now(), q.b), m = P.place(q.p, t); return this.at(m.lat, m.lon, t); }
  write() {
    const p = this.page; if (!p) return; const q = p.q = this.find(p.q.id, p.q.a) || this.heir(p.q) || p.q, now = Date.now(), on = this.going(q, now), to = on ? this.till(now) : 0, c = this.chance(q, on, now), R = this.real(q), key = [this.n, Math.floor(now / 3e4), to, settings.utc].join(); if (key === p.key) return; p.key = key; ov.put(this.map, 'focus', [line(on ? this.way(q, to) : q.p, { w: 7 })]); const [a, b] = this.best(q, to || undefined), m = P.place(q.p, on ? now : (a + b) / 2), e = $('#sheet-t'), h = ctx.me || ctx.places[0], who = ctx.me ? 'you' : h && esc(h.n.split(',')[0]), ai = AI(q); if (e) e.textContent = this.near(m); const n = R.reduce((x, s) => Math.max(x, s.ef), -1), col = q.r.length || c >= .5 ? LIKELY : MAYBE, W = p.W = on ? ctx.alerts.now().filter(a => a.event === 'Tornado Warning' && (this.of(a) === q || ai && a.geom && inPoly(m.lon, m.lat, a.geom))) : [], out = !ai ? null : W.length ? true : on ? this.warned(m.lat, m.lon, now) : q.x.length ? q.x.some(x => this.warned(x[1], x[2], x[0])) || this.warned(q.x[0][1], q.x[0][2], q.x[0][0]) : null, o = h && P.closest(q.p, h.lat, h.lon), past = o && Math.max(0, o.d - q.w * 1e3), near = o && past < 48e3 && !on, side = near && P.place(q.p, o.t), times = Math.round(c * 100);
    const head = R.length ? [EF[n].n, R.length > 1 ? `${R.length} tornadoes on this path` : 'A tornado, confirmed by a survey', EF[n].c] : q.r.length ? [rated(q).replace('Reported', ''), on ? 'A tornado has been reported' : 'A tornado was reported here', LIKELY] : [pc(c), on ? 'Chance of a tornado so far or within the hour' : 'Chance that this storm made a tornado', col];
    this.put('#p-top', `<div class="tor-top">${badge(head[2])}${head[0] ? `<b class="num">${head[0]}</b>` : ''}<span>${head[1]}<small>${on ? `${AI(q) ? 'Seen by the AI' : 'Under a tornado warning'} since ${clock(q.a)}` : span(q.a, q.b)}</small></span></div>
      ${W.map((a, i) => `<button class="row" data-w="${i}"><span class="glyph" style="background:${a.c}">${a.g}</span><span class="g"><b>${esc(a.name)}</b><small>The official warning ${ai ? 'here' : 'for this storm'}, ${ctx.alerts.dist(a) === 0 ? `<b>${ctx.me ? 'you are' : who + ' is'} inside it</b>, ` : ''}<span style="white-space:nowrap">until ${clock(a.end)}</span></small></span>${next}</button>`).join('')}${on && (!ai || W.length) ? '<p style="margin:8px 0 4px"><b>Where the warning includes you, take cover' + (R.length || q.r.length ? '' : ', whatever this number says') + '.</b></p>' : ''}${R.map(s => `<button class="row" data-s="${s.key}"><i class="ef-tile" style="--c1:${EF[s.ef].c}">${EF[s.ef].n}</i><span class="g"><b>${esc(P.called(s))}${studied(s) ? ', ' + studied(s).say : ''}</b><small>${clock(s.t)} · ${miles(s.mi * MI)} long${s.yd ? `, ${s.yd} yards wide` : ''}</small></span>${next}</button>`).join('')}
      <p class="mute small" style="margin:6px 0 8px">${R.length ? 'The solid lines on the map are from the survey of the damage, straight from start to end.' : q.r.length ? `Of 100 warned storms with a report on their path, about ${times} had a tornado in the official list.` : ai ? `${out ? `The place the forecasters marked in ${on ? 'this' : 'their'} tornado warning is another one. ` : out === false ? `There ${on ? 'is' : 'was'} no tornado warning for this storm. ` : ''}Only the AI tornado ID of this app saw a likely tornado right here, and it can be wrong.` : `Of 100 storms with the same signs since 2021, about ${times} ${on ? 'had one by then or within the hour' : 'had a tornado'}.${on ? '' : this.mute(q) ? ` The reports since ${since(this.repat)} could not be loaded yet.` : q.b < now - 10 * DAY ? ' Nobody reported one.' : ' Nobody has reported one so far.'}`}</p>${near ? `<p style="margin-bottom:8px">${past < 1600 ? `This path runs right over ${who}` : `It came within ${Math.round(past / MI)} mi of ${who}, to the ${compass(inverse(h.lat, h.lon, side.lat, side.lon).az)}`}, around <b>${clock(o.t)}</b>.</p>` : ''}`);
    const v = this.moves(q, now), kt = v.ms / KT, E = on ? arrivals(v.lat, v.lon, v.to + 180, kt, 60) : [], y = on && h && pathTo(v.lat, v.lon, v.to + 180, kt, h.lat, h.lon), off = y && Math.max(0, y.off - v.half * 1e3);
    this.put('#p-way', on ? `<h3 class="h">${v.ms < 1.5 ? 'Hardly moving' : `Heading ${compass(v.to)} at ${Math.round(v.ms * 3600 / MI)} mph`}</h3>${y ? `<p style="margin-bottom:8px">On this track it passes ${off < 2500 ? `over ${who}` : `${Math.round(off / MI)} mi ${y.side} of ${who}`} around <b>${clock(now + y.min * MIN)}</b>, give or take 5 miles.</p>` : ''}${E.map(x => `<div class="row" style="min-height:42px"><span class="num" style="width:80px">${clock(now + x.min * MIN)}</span><span class="g">${esc(x.n)}</span><span class="mute">${Math.round(x.min)} min</span></div>`).join('')}<p class="mute small" style="padding-top:8px">Of the tornadoes that such storms made within 45 minutes, about 3 of 4 came down inside the fan on the map. The storm can still turn, or make a tornado off to the side.</p>` : '');
    this.put('#p-why', `<h3 class="h">What is known</h3>${this.facts(q, on).map(([n, x]) => `<div class="row"><span class="mute" style="width:92px">${n}</span><span class="g">${x}</span></div>`).join('')}`);
    const g = this.put('#p-rot', on && q.z < .9 ? '' : rotation(q)); if (g) touchable(g); this.put('#p-took', () => this.took(q, on, [a, b])); this.put('#p-do', `<button class="btn" data-x="${on ? 'radar' : 'replay'}">${on ? 'Watch' : 'Replay'} on radar</button><button class="btn alt" data-x="all">${p.back ? 'Back to the list' : 'All paths'}</button>`);
    this.put('#p-note', R.length ? '' : `Where the line is thick, a tornado was most likely, if there was one. The strip is 1.5 miles to each side of it: 3 of 5 real tornadoes on such paths ran inside.${q.w > 4 ? ' The line is the middle of a row of storms.' : q.z > .5 ? ' The line follows the strongest rotation NOAA\'s radars saw.' : ai ? '' : ' The line goes by where the forecasters saw the storm.'}`);
  }
  mute(q) { return !q.r.length && q.b > Date.now() - TEN && Date.now() - this.repat > 2 * HOUR; }      // whether there are any reports is not known
  facts(q, on) {
    const O = q.o, sure = O.filter(m => m[1] < 10), L = [], X = q.x.filter(m => m[4] > 1), top = Math.max(0, ...q.x.map(m => m[3])), big = O.find(m => m[1] % 10 === 2), worst = O.find(m => m[1] % 10 === 3);
    if (!AI(q)) L.push(['Warnings', `${q.k.length > 1 ? `${q.k.length} tornado warnings in a row` : 'A tornado warning'}, ${length(Math.max(MIN, (on ? Date.now() : q.b) - q.a))}${on ? ' so far' : ''}`], ['Confirmed', sure.length ? `The Weather Service said at ${clock(sure[0][0])} that a tornado was confirmed, by people or by debris on radar${sure.length > 1 ? `, and in ${sure.length - 1} more message${sure.length > 2 ? 's' : ''}` : ''}` : `Rotation on radar only. No warning ${on ? 'has said so far' : 'said'} that a tornado was confirmed`]); if (q.w > 4) L.push(['Width', `The warnings were for a row of storms about ${Math.round(q.w * 2e3 / MI)} miles wide. The line is its middle, and a tornado can be anywhere along the row`]);
    if (worst) L.push(['Threat', `<b style="color:#ff6ee6">Tornado emergency</b> at ${clock(worst[0])}`]); else if (big) L.push(['Threat', `“Particularly dangerous situation” at ${clock(big[0])}`]); if (q.x.length) L.push(['AI', `The AI tornado ID saw ${X.length ? `a likely tornado in ${X.length} scan${X.length > 1 ? 's' : ''}` : 'strong rotation'}, up to ${top}% sure`]);
    for (const r of q.r.slice(0, 6)) L.push([clock(r.t), `<b>Reported ${esc(r.at)}${r.st ? ', ' + r.st : ''}</b><small>${esc(r.who)}${r.txt ? ': ' + esc(P.short(r.txt)) : ''}</small>`]); if (q.r.length > 6) L.push(['', `and ${q.r.length - 6} more reports`]); if (!q.r.length && !this.real(q).length && !on) L.push(['Reports', this.mute(q) ? `Not loaded since ${since(this.repat)}` : q.b < Date.now() - 10 * DAY ? 'None' : 'None so far. Half of the first reports take longer than a day, and surveys of the damage a few days, some more than a week']); return L;
  }
  took(q, on, [a, b]) {
    const L = on ? this.way(q, this.till()) : q.p; if (L.length < 2) return ''; const len = P.length(L), h = (L[L.length - 1][2] - L[0][2]) / HOUR, X = L.map(p => p[0]), Y = L.map(p => p[1]), x0 = Math.min(...X) - .12, x1 = Math.max(...X) + .12, y0 = Math.min(...Y) - .09, y1 = Math.max(...Y) + .09;
    const T = (ctx.towns || []).filter(t => t[2] > x0 && t[2] < x1 && t[3] > y0 && t[3] < y1).map(t => { const c = P.closest(L, t[3], t[2]); return { t, d: c.d, when: c.t }; }).filter(x => x.d < 6500).map(({ t: [n, s, , , pop], d, when }) => ({ n: `${n}, ${s}`, pop, d, when })).sort((p, q) => q.pop - p.pop).slice(0, 9).sort((p, q) => p.when - q.when);
    return `<h3 class="h">${on ? 'The track so far' : 'The track it took'}</h3><p class="mute small" style="margin-bottom:4px">${miles(len)} in ${length(h * HOUR)}, ${Math.round(len / MI / Math.max(h, .05))} mph on average.${b - a < (L[L.length - 1][2] - L[0][2]) * .9 ? ` Most likely part: ${clock(a)} to ${clock(b)}, ${miles(P.length(P.cut(q.p, a, b)))}.` : ''}</p>${T.map(x => `<div class="row" style="min-height:42px"><span class="num" style="width:80px">${clock(x.when)}</span><span class="g">${esc(x.n)}</span><span class="mute">${x.d < 1600 ? 'right over it' : `${Math.round(x.d / MI)} mi off`}</span></div>`).join('')}`;
  }
  // A row on another page: the path of what it is about. find looks for it again with every change.
  fill(find) { this.look = find; this.put('#sheet.on #s-path', () => this.row()); }
  row() { const q = this.hit = this.view && this.look ? this.look() : null; if (!q) return ''; const now = Date.now(), on = this.going(q, now), c = this.chance(q, on, now); return `<button class="row" data-x="path">${badge(q.r.length || c >= .5 ? LIKELY : MAYBE)}<span class="g"><b>Possible tornado path</b><small>${on ? AI(q) ? 'The track so far and where it is heading' : 'The track so far and where it is heading. The warning counts more than this number' : span(q.a, q.b)}</small></span><b class="num pc">${q.r.length ? rated(q) : pc(c)}</b>${next}</button>`; }

  /* ---------- the list ---------- */
  rows() {
    const now = Date.now(), Q = this.between(now - STAY, now + HOUR), J = this.jobs.msg || {}, from = settings.paths.from, asof = Math.max(this.heard, this.told) || Math.max(UPTO, ...this.spans.map(g => g[1] * MIN)), stale = (navigator.onLine === false || now - asof > 20 * MIN) ? `<b>${clock(asof, now - asof > 12 * HOUR ? 'day' : undefined)}</b>` : '', L = Q.map(q => { const on = this.going(q, now); return { q, on, c: this.chance(q, on, now), R: this.real(q) }; }).sort((a, b) => b.on - a.on || b.q.b - a.q.b), F = L.filter(x => x.on || x.c >= from || x.R.length); this.top = F;
    const B = P.bunches(this.away(now - STAY)), loose = this.surveyed().filter(s => s.t > now - STAY && !L.some(x => x.R.includes(s))); if (!this.heard && !Q.length) return `<p class="mute">${navigator.onLine === false ? 'You are offline.' : J.bad ? 'The Weather Service does not answer. Still trying.' : 'Loading the tornado warnings of the last days'}</p>`;
    const row = ({ q, on, c, R }, i) => { const s = this.best(q), m = P.place(q.p, on ? now : (s[0] + s[1]) / 2), n = R.reduce((x, s) => Math.max(x, s.ef), -1), k = R.length ? EF[n].c : q.r.length || c >= .5 ? LIKELY : MAYBE; return `<button class="row" data-i="${i}">${badge(k)}<span class="g"><b>${esc(this.near(m))}</b><small>${on ? `Going on now, since ${clock(q.a)}` : span(q.a, q.b)}${q.r.length ? ` · ${q.r.length} report${q.r.length > 1 ? 's' : ''}` : ''}</small></span><b class="num pc">${R.length ? EF[n].n : q.r.length && !on ? rated(q) : pc(c)}</b>${next}</button>`; }, live = F.filter(x => x.on), old = F.filter(x => !x.on), only = old.filter(x => AI(x.q)).length, n = old.length - only, all = L.filter(x => !x.on && !AI(x.q)).length, storms = (n, x) => `${n} storm${n > 1 ? 's' : ''} ${x}`;
    return `${stale ? `<p style="margin-bottom:10px">${navigator.onLine === false ? 'You are offline.' : J.bad ? 'The Weather Service does not answer.' : 'Asking the Weather Service what is new.'} This is as of ${stale}. A newer warning would not show here.</p>` : ''}${live.length ? `<h3 class="h">Going on now</h3>${live.map((x, i) => row(x, i)).join('')}` : ''}<h3 class="h">The last 48 hours</h3>${old.length ? `<p class="mute small" style="margin-bottom:4px">${[n ? storms(n, from ? 'with a likely tornado' : 'with a tornado warning') : '', only ? storms(only, 'in which only the AI saw a tornado') : ''].filter(Boolean).join(', and ')}. The number is the chance that there was a tornado.</p>${old.map((x, i) => row(x, live.length + i)).join('')}` : `<p class="mute">${from && all ? `No ${live.length ? 'other ' : ''}likely tornado. ${storms(all, 'had a warning.')}` : `No ${live.length ? 'other ' : ''}storm in the country had a tornado warning${stale ? ` up to ${stale}` : ''}.`}</p>`}
      ${loose.map(s => `<button class="row" data-s="${s.key}"><i class="ef-tile" style="--c1:${EF[s.ef].c}">${EF[s.ef].n}</i><span class="g"><b>${esc(P.called(s))}</b><small>${clock(s.t, 'day')} · surveyed, not on one of these paths</small></span>${next}</button>`).join('')}${B.length ? `<h3 class="h">Reported away from the paths</h3>${B.map(b => `<button class="row" data-r="${this.loose.indexOf(b[0])}">${badge(LIKELY, 'tornado')}<span class="g"><b>${esc(b[0].at)}${b[0].st ? ', ' + b[0].st : ''}</b><small>${clock(b[0].t, 'day')} · ${esc(b[0].who)}</small></span>${next}</button>`).join('')}` : ''}`;
  }
  open(y = 0) {
    const on = () => settings.layers.paths, seg = `<div class="seg" style="width:210px">${[[0, 'All warned'], [.5, 'Only likely']].map(([v, n]) => `<button data-f="${v}" aria-pressed="${settings.paths.from === v}">${n}</button>`).join('')}</div>`;
    const b = sheet('Tornado paths', `${ctx.archive.tabs('now')}<div id="p-list" style="margin-top:16px"></div><h3 class="h">On the map</h3><button class="row" role="switch" aria-checked="${on()}" data-on="1"><span class="g"><b>Show the paths on the map</b><small>For 48 hours after each storm, also when the app was closed</small></span><i class="sw"></i></button><div class="row${on() ? '' : ' off'}"><span class="g"><b>Which storms</b></span>${seg}</div>${ABOUT}`, { onclose: () => { this.list = null; } }); this.list = { k: '' }; this.turn(); this.load(); if (y) b.scrollTop = y;      // opening it closes what was open before
    const live = () => { tab(S.tab === 'satellite' ? 'satellite' : 'radar'); if (this.engine.archive && S.src === 'site') goLive(); };      // what is of today is not shown on top of a past storm
    b.onclick = e => {
      const i = e.target.closest('[data-i]'), r = e.target.closest('[data-r]'), s = e.target.closest('[data-s]'), f = e.target.closest('[data-f]'), t = e.target.closest('[data-t]'); if (t) return ctx.archive.turn(t.dataset.t);
      if (i) { const x = this.top[+i.dataset.i]; if (x) { const y = b.scrollTop; live(); this.detail(x.q, true, () => this.open(y)); } return; } if (s) return ctx.archive.page(s.dataset.s, true); if (r) { const x = this.loose[+r.dataset.r]; if (x) { live(); this.map.flyTo({ center: [x.lon, x.lat], zoom: 9 }); this.report(x); } return; }
      if (e.target.closest('[data-on]')) { settings.layers.paths = !on(); saveSettings(); overlay(); return this.open(b.scrollTop); } if (f) { settings.paths.from = +f.dataset.f; saveSettings(); this.changed(); return this.open(b.scrollTop); }
    };
  }
}
export const length = ms => { const m = Math.max(1, Math.round(ms / MIN)); return m < 60 ? `${m} minute${m > 1 ? 's' : ''}` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };

// How strong the rotation was along the way. The numbers behind it mean little to anybody, so it is set against that of all storms with a tornado warning since 2021.
function rotation(q) {
  if (!q.v) return ''; const [step, ...V] = q.v; while (V.length && !V[V.length - 1]) V.pop(); if (V.length < 4) return ''; const W = 320, H = 82, L = 6, R = 44, B = 16, t0 = q.p[0][2], T = V.map((v, i) => [t0 + (i + .5) * step * MIN, v]), a = T[0][0], b = T[T.length - 1][0], top = Math.max(22, ...V) * 1.1, X = t => L + (t - a) / (b - a) * (W - L - R), Y = v => H - B - v / top * (H - B - 12), x = T.map(([t, v]) => [X(t), Y(v)]), k = V.indexOf(Math.max(...V)), r = P.rank(V[k]), c = r >= 80 ? LIKELY : MAYBE, w = x.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L');
  const parts = P.likely(q).map(([p, s]) => [X(clamp(p, a, b)), X(clamp(s, a, b))]).filter(p => p[1] > p[0]);
  return `<h3 class="h" style="margin-top:16px">Rotation along the track</h3><p class="mute small" style="margin-bottom:8px">At its strongest at ${clock(T[k][0])}, stronger than in ${r} of 100 storms with a tornado warning.</p><svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rotation along the track, strongest at ${clock(T[k][0])}" data-p="${esc(JSON.stringify(T.map(([t, v], i) => [...x[i].map(v => +v.toFixed(1)), `${clock(t)} · stronger than ${P.rank(v)} of 100`])))}">
    ${parts.map(([p, s]) => `<rect x="${p.toFixed(1)}" y="12" width="${(s - p).toFixed(1)}" height="${H - B - 12}" fill="${c}" opacity=".13"/>`).join('')}<path d="M${L} ${H - B}H${W - R}" class="ax"/><path d="M${w}" class="ln" stroke="${c}"/><path class="cr" d=""/><circle cx="${x[k][0].toFixed(1)}" cy="${x[k][1].toFixed(1)}" r="4.5" fill="${c}"/>
    <text x="${L}" y="${H - 2}">${clock(a)}</text><text x="${W - R}" y="${H - 2}" text-anchor="end">${clock(b)}</text><text class="tip" x="${W / 2}" y="10" text-anchor="middle"></text></svg>${parts.length ? '<p class="mute small" style="margin-top:4px">Shaded: where a tornado was most likely.</p>' : ''}`;
}

const key = (k, c) => ({
  live: `<svg viewBox="0 0 58 30" class="pic"><path d="M22 9 53 2.500Q58 15 53 27.500L22 21Q13 15 22 9Z" fill="#fff" fill-opacity=".09" stroke="#fff" stroke-width="1.300" stroke-dasharray="3 2.500"/><path d="M37 6v18M47 4v22" stroke="#fff" stroke-width="1.500"/><path d="M2 15H22" stroke="${c}" stroke-width="3.400" stroke-dasharray="6 3" stroke-linecap="butt"/></svg>`,
  old: `<svg viewBox="0 0 58 30" class="pic"><rect x="16" y="6" width="28" height="18" rx="9" fill="${c}" fill-opacity=".22" stroke="${c}" stroke-opacity=".6"/><path d="M1 15H14M46 15H57" stroke="${c}" stroke-width="1.800" stroke-dasharray="3 3.500" stroke-linecap="butt"/><path d="M18 15H43" stroke="${c}" stroke-width="3.400" stroke-dasharray="6 3" stroke-linecap="butt"/></svg>`,
  real: `<svg viewBox="0 0 58 30" class="pic"><path d="M4 20 54 9" stroke="${c}" stroke-width="4"/></svg>`,
})[k];
const ABOUT = `<h3 class="h">What the lines mean</h3>${[['live', MAYBE, 'A storm going on now', 'The track so far, and in white a fan where it is heading, with the times. About 3 of 4 tornadoes that such storms made within 45 minutes came down inside it'], ['old', LIKELY, 'A possible path', 'Thick where a tornado was most likely, if there was one. 3 of 5 real ones ran inside the strip, 1.5 miles to each side'], ['real', EF[2].c, 'A real tornado', 'From the official list or a survey of the damage, straight from its start to its end, in the color of its strength']].map(([k, c, n, x]) => `<div class="row">${key(k, c)}<span class="g"><b>${n}</b><small>${x}</small></span></div>`).join('')}<p class="mute small" style="margin-top:8px">Red: a likely or a reported tornado. Yellow: under 50%.</p>
  <h3 class="h">How it works</h3><p class="mute">Every tornado warning says where the storm is and how it moves. From one warning to the next that makes its way, and the line then follows the strongest rotation NOAA's radars saw beside it. The chance comes from how long the storm was under a warning, how often its messages spoke of a confirmed tornado, what the AI tornado ID saw, and the reports that come in later. It goes down the longer nobody reports one.</p>
  <h3 class="h">How good it is</h3><p class="mute">Checked against the official list, with 8,551 warned storms from 2021 to 2025. The numbers were tested on days they had not been made from:</p>${[['3 of 4', 'tornadoes began within 7 miles of such a path. Of the strong ones, EF2 and up, 9 of 10. The others came without a warning, or farther off to the side'], ['1 in 3', 'of these storms had a tornado. So most paths are not those of a real one'], ['85%', 'came true in 85 of 100 storms, 24% in 23, before anybody had reported anything']].map(([n, x]) => `<div class="row"><b class="num" style="width:82px;font:600 20px/1.1 var(--c)">${n}</b><span class="g mute">${x}</span></div>`).join('')}
  <p class="mute" style="margin-top:10px">Use the fan next to the official warnings, never instead of them. A warning for where you are always comes first.</p>`;
