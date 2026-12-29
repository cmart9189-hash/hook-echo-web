// National Weather Service watches, warnings and advisories.
import { $, esc, net, clock, ago, settings, store, native, web, desk, say, shows, hand, toast, csv, safe } from './util.js';
import { bounds, distToPoly, inPoly, inverse, compass, outline, MI } from './geo.js';
import * as ov from './overlays.js';
import { backup, full, HAS, since, YOUNG } from './backup.js';
import { S, ctx, sheet, closeSheet, tab, arrivals, pathTo, syncNative, setSite, nearest } from './app.js';

const API = 'https://api.weather.gov/alerts/active?status=actual&message_type=alert,update', IEM = 'https://mesonet.agron.iastate.edu/';
// colour, rank, letter
const K = {
  'Tornado Warning': ['#ff4a3d', 95, 'T'], 'Extreme Wind Warning': ['#ff5ad9', 92, 'W'], 'Severe Thunderstorm Warning': ['#ffb422', 85, 'S'], 'Flash Flood Warning': ['#2fd57c', 80, 'F'],
  'Tornado Watch': ['#ff7a70', 74, 'T'], 'Severe Thunderstorm Watch': ['#6cb0ff', 70, 'S'], 'Dust Storm Warning': ['#e0a878', 68, 'D'], 'Snow Squall Warning': ['#b79bff', 68, 'Q'], 'Special Marine Warning': ['#35c9dc', 45, 'M'],
  'Hurricane Warning': ['#ff5a8c', 78, 'H'], 'Storm Surge Warning': ['#d46bff', 78, 'H'], 'Tropical Storm Warning': ['#ff8a6b', 66, 'H'], 'Blizzard Warning': ['#ff8d5c', 66, 'B'], 'Ice Storm Warning': ['#d06ad8', 65, 'I'], 'Winter Storm Warning': ['#ff9ec4', 60, 'W'],
  'Flood Warning': ['#57c878', 50, 'F'], 'High Wind Warning': ['#e0b050', 55, 'W'], 'Red Flag Warning': ['#ff6f91', 52, 'R'], 'Extreme Heat Warning': ['#e85aa0', 55, 'H'], 'Extreme Cold Warning': ['#6f8dff', 55, 'C'],
  'Special Weather Statement': ['#e2cfa4', 30, 'i'],
};
const SEVERE = ['Tornado Warning', 'Extreme Wind Warning', 'Severe Thunderstorm Warning', 'Flash Flood Warning', 'Tornado Watch', 'Severe Thunderstorm Watch', 'Dust Storm Warning', 'Snow Squall Warning', 'Special Marine Warning'];
const kind = e => K[e] || (/Warning/.test(e) ? ['#ff9a6b', 48, e[0]] : /Watch/.test(e) ? ['#9ab8ff', 40, e[0]] : /Advisory/.test(e) ? ['#d7c489', 25, e[0]] : ['#a9b8b6', 15, e[0]]);

const NAME = /^([A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4})\./;            // so begins the id of a warning that came over the second line (backup.js, Backup.java): with its key
// CAN means called off early. EXP means it will be left to run out, so it still counts until its end time.
const vtec = f => ((f.properties.parameters || {}).VTEC || [''])[0], over = f => /^\/?[A-Z]\.CAN\./.test(vtec(f)) || f.properties.messageType === 'Cancel';
function parse(f) {
  const p = f.properties, q = p.parameters || {}, one = k => q[k] && q[k][0], [c, rank, g] = kind(p.event), a = { id: p.id, event: p.event, name: p.event, c, rank, g, geom: outline(f.geometry), area: p.areaDesc || '', part: areas(p.areaDesc || '', 2), head: p.headline, desc: p.description || '', instr: p.instruction || '', sent: Date.parse(p.sent), from: Date.parse(p.onset || p.effective || p.sent), end: Date.parse(p.ends || p.expires), loose: !p.ends && !!vtec(f), wfo: p.senderName, tags: [], hot: [], raw: p.raw };      // raw: from the second source (backup.js)
  a.fips = ((p.geocode && p.geocode.SAME) || []).map(s => +s.slice(1)).filter(Boolean); a.zones = (p.geocode && p.geocode.UGC) || []; a.again = p.messageType === 'Update';
  const tt = one('tornadoDamageThreat'), td = one('tornadoDetection'), st = one('thunderstormDamageThreat'), ft = one('flashFloodDamageThreat');
  if (p.event === 'Tornado Warning') { if (tt === 'CATASTROPHIC') { a.name = 'Tornado Emergency'; a.c = '#ff4ee0'; a.rank = 100; } else if (tt === 'CONSIDERABLE') { a.name = 'Tornado Warning, PDS'; a.c = '#ff3a86'; a.rank = 98; } if (td) a.tags.push(td === 'OBSERVED' ? 'Tornado confirmed' : 'Radar indicated'); if (td === 'OBSERVED') a.hot.push('Tornado confirmed'); }
  if (p.event === 'Severe Thunderstorm Warning') { if (st === 'DESTRUCTIVE') { a.name = 'Severe Storm, destructive'; a.rank = 90; a.hot.push('Destructive'); } else if (st === 'CONSIDERABLE') { a.rank = 87; a.hot.push('Considerable'); } if (td === 'POSSIBLE') a.hot.push('Tornado possible'); }
  if (ft === 'CATASTROPHIC') { a.name = 'Flash Flood Emergency'; a.rank = 94; a.c = '#19f0a0'; }
  const hail = parseFloat(String(one('maxHailSize') || '').replace(/[^\d.]/g, '')), wind = parseInt(String(one('maxWindGust') || '').replace(/\D/g, ''));
  if (wind) a.tags.push(`${wind} mph wind`); if (hail) a.tags.push(`${hail} in hail`);
  const m = /(\d{4}-\d\d-\d\dT[\d:+-]+)\.\.\.\w+\.\.\.(\d+)DEG\.\.\.(\d+)KT\.\.\.([\d.,\s-]+)/.exec(one('eventMotionDescription') || '');
  if (m) { const P = m[4].trim().split(/\s+/), [la, lo] = P[0].split(',').map(Number); a.move = { t: Date.parse(m[1]), from: +m[2], kt: +m[3], lat: la, lon: lo, one: P.length === 1 }; if (a.move.kt > 2) a.tags.push(`moving ${compass(a.move.from + 180)} ${Math.round(a.move.kt * 1.15078)} mph`); }
  const ev = /^\/?[A-Z]\.[A-Z]{3}\.([A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4})/.exec(vtec(f)); a.key = ev ? ev[1] : a.id;                // the same warning keeps this through its updates
  if (/^\/?[A-Z]\.EXP\./.test(vtec(f))) a.tags.unshift('ending soon'); if (a.raw && a.geom) { a.area = around(a.geom); a.part = areas(a.area, 2); }
  return a;
}

// One that cannot be read must not take the others with it.
const read = L => L.flatMap(f => safe(() => over(f) ? [] : [parse(f)]) || []);

// Are both of them the same warning? One number can stand for several areas, each with a text of its own, so it has to be about the same counties too.
const same = (a, b) => a.key === b.key && (a.id === b.id || !a.zones.length || !b.zones.length || a.zones.some(z => b.zones.includes(z)));
// L: the new list of the one source, old: what was known, raw: whether the other source is the second one. The two do not get a new bulletin at the same moment, Iowa State is often a minute ahead. So when one takes over from the other, what the other has had from the last minutes stays until the new list has it too, or something later about the same warning. Otherwise a new warning would vanish for a minute, and drive mode would say that it has ended.
const join = (L, old, raw) => { const F = old.filter(a => !!a.raw === raw && HAS.has(a.event) && Date.now() - a.sent < YOUNG && !L.some(b => same(a, b) && b.sent >= a.sent)); return [...L.filter(b => !F.some(a => same(a, b))), ...F]; };
const put = (id, h) => { const e = $(id); if (e && e._h !== h) e.innerHTML = e._h = h; };
const FAR = 4e4, key = p => p.lat + ',' + p.lon;                 // FAR: so far from where it was given, in meters, an answer for a place still holds. Counties are large, so a few miles do not matter

// "Riley, KS; Geary, KS" reads better as "Riley, Geary, KS"
const areas = (s, n = 99) => { const g = new Map(); let k = 0, all = 0; for (const x of s.split(';').map(q => q.trim()).filter(Boolean)) { all++; if (k >= n) continue; k++; const m = /^(.*), ([A-Z]{2})$/.exec(x), st = m ? m[2] : ''; g.set(st, [...(g.get(st) || []), m ? m[1] : x]); } return [...g].map(([st, a]) => a.join(', ') + (st ? ', ' + st : '')).join('; ') + (all > k ? ` and ${all - k} more` : ''); };

// The second source does not name the counties. So the largest towns inside the outline tell where it is, or the one closest to its middle.
function around(geom) {
  const [[x0, y0], [x1, y1]] = bounds(geom), T = (ctx.towns || []).filter(([, , x, y]) => x > x0 - 1.5 && x < x1 + 1.5 && y > y0 - 1 && y < y1 + 1), L = T.filter(t => inPoly(t[2], t[3], geom)).sort((a, b) => b[4] - a[4]).slice(0, 3); if (L.length) return L.map(t => `${t[0]}, ${t[1]}`).join('; ');
  const la = (y0 + y1) / 2, lo = (x0 + x1) / 2, b = T.map(t => ({ t, ...inverse(t[3], t[2], la, lo) })).sort((a, b) => a.d - b.d)[0]; return b ? `${Math.round(b.d / MI)} mi ${compass(b.az)} of ${b.t[0]}, ${b.t[1]}` : '';
}

const guard = native && native.setAlerts ? native : web && web.watch;      // who looks for new warnings: Android, or in the browser version web/js/watch.js
export class Alerts {
  constructor() { this.list = []; this.all = null; this.allAt = 0; this.lack = false; this.got = new Map(); this.dark = new Set(); this.mineAt = 0; this.blind = false; this.err = false; this.mine = new Map(); this.filter = 'severe'; this.old = null; this.at = 0; this.spot = null; this.shown = null; this.nws = 0; this.spare = 0; }      // nws: when the Weather Service's own server answered last, spare: since that fails, when the second source did. lack: the list of all did not load. got: the last answers for the own places, dark: those without one the last time

  async refresh() {
    safe(() => this.write()); if (this.busy) return; this.busy = true; const asked = Date.now(); let fresh, whole = false, was;      // on a slow line the answer is older than its last byte
    try {
      if (this.spare || this.err) fresh = await this.second(asked);      // once the server has failed nothing waits for it any more: it may hang. It is asked all the same, and as soon as it answers, however slowly, its own list counts
      try {
        const j = await net(API + '&event=' + SEVERE.map(encodeURIComponent).join(','), { timeout: 20000 }); this.list = join(read(j.features), this.list, true).filter(a => a.end > Date.now()); this.at = this.nws = asked; this.spare = 0; this.err = false; fresh = true; safe(() => this.newer()); safe(() => this.draw()); safe(() => ctx.paths && ctx.paths.hear(j.features)); safe(() => ctx.finder && ctx.finder.heed());
        if (this.filter === 'all' || settings.layers.advisories || this.shown && !this.shown.a.ph && !SEVERE.includes(this.shown.a.event)) whole = await this.refreshAll().then(() => true, () => false);      // the page of a lesser one goes by the list of all
      } catch { this.err = !fresh; if (fresh === undefined) fresh = await this.second(asked); }
      was = this.whose(); await this.checkMine();
    } catch (e) { console.error(e); this.blind = true; } finally { this.busy = false; }
    if (was !== undefined && this.whose() !== was) this.refresh(); for (const f of [() => this.renew(fresh, whole), () => this.draw(), () => ctx.odds && ctx.odds.turn(), () => shows('alerts') && this.page(true)]) safe(f);
  }
  // The Weather Service's server does not answer, so its warnings come over the other line. What that one does not have, like the watches, stays as it was until its time is over.
  async second(asked) {
    const L = await backup(), now = Date.now(); if (!L) { this.spare = 0; return false; } asked = Math.min(asked, since());      // it may be the list of half a minute ago
    this.list = [...join(read(L), this.list, false), ...this.list.filter(a => !HAS.has(a.event))].filter(a => a.end > now); this.at = this.spare = asked; this.err = false; safe(() => this.sum()); safe(() => this.newer()); safe(() => this.draw()); safe(() => ctx.finder && ctx.finder.heed()); return true;
  }
  async refreshAll() {
    const old = Date.now() - 12e4; try { const j = await net(API + '&region_type=land', { timeout: 30000, cache: 120 }); this.all = read(j.features).filter(a => a.end > Date.now()); this.allAt = old; this.lack = false; } catch (e) { this.lack = true; throw e; }      // it may be the answer of two minutes ago
  }

  whose() { return this.places().map(key).join(); }
  // The last answer for the place where the phone is, if it still holds for this one.
  around(p) { const s = this.spot; return s && inverse(s.lat, s.lon, p.lat, p.lon).d < FAR ? s : null; }
  places() { return [...(ctx.me ? [{ n: 'your location', ...ctx.me }] : []), ...ctx.places]; }
  // A check that gets no answer keeps the last answer and says how old it is. It is never shown as "nothing in effect".
  async checkMine() {
    const P = this.places(), was = this.got, got = new Map(), dark = new Set(), asked = Date.now(); await Promise.all(P.map(async p => {
      const k = key(p), me = p.n === 'your location';
      try { const j = await net(`https://api.weather.gov/alerts/active?status=actual&message_type=alert,update&point=${p.lat},${p.lon}`, { timeout: 15000 }), r = { t: asked, lat: p.lat, lon: p.lon, L: read(j.features) }; got.set(k, r); if (me) this.spot = r; }
      catch {
        dark.add(k); let o = was.get(k) || me && this.around(p);
        if (this.spare) { const r = o && ('last' in o ? o.last : o), last = r && inverse(r.lat, r.lon, p.lat, p.lon).d < FAR ? r : null; o = { t: this.spare, lat: p.lat, lon: p.lon, last, L: last ? last.L.filter(a => !HAS.has(a.event)) : [] }; if (me) this.spot = o; }      // last: from the Weather Service itself. What only that one has, like a watch, holds around the place where it was said, and does not go along with the car
        if (o) got.set(k, o);
      }
    }));
    this.got = got; this.dark = dark; this.blind = dark.size > 0; this.sum();
  }
  // What is in effect at the own places. The outlines of the second source on the list count too, and where the Weather Service has not answered yet or not this time, all of them. The same warning is there once. The phone may have moved on since the last check: until there is an answer for the new spot, the last one counts if it is from nearby.
  sum() {
    const P = this.places(), now = Date.now(), M = [], of = p => this.got.get(key(p)) || p.n === 'your location' && this.around(p) || { t: 0, L: [] }; this.mineAt = Math.min(...P.map(p => of(p).t));
    for (const p of P) for (const a of [...of(p).L, ...this.list.filter(a => (a.raw || this.dark.has(key(p)) || !this.got.has(key(p))) && a.geom && distToPoly(p.lat, p.lon, a.geom) === 0)]) { if (a.end < now) continue; let e = M.find(e => e.a.id === a.id || same(e.a, a)); if (!e) M.push(e = { a, n: [] }); else if (a.sent > e.a.sent || a.sent === e.a.sent && e.a.raw) e.a = a; if (!e.n.includes(p.n)) e.n.push(p.n); }
    this.mine = new Map(M.map(e => [e.a.id, e]));
  }
  now() { const t = Date.now(); return this.list.filter(a => a.end > t); }
  // Everything: the severe ones are on two lists, and the newer one counts.
  every() { const t = Date.now(), L = (this.all || []).filter(a => a.end > t); return this.allAt > this.at ? L : [...this.now(), ...L.filter(a => !SEVERE.includes(a.event))]; }
  // The warnings of a past storm go with its radar scans, and in the practice drive with the national picture of that day too. Every other map shows what is in effect now.
  get then() { return (S.src === 'site' || S.drive) && S.tab !== 'outlook' ? this.old : null; }

  draw() {
    if (!ctx.map) return; const now = Date.now(), old = this.then, polys = (old || this.list).filter(a => a.geom && (old || a.end > now));
    ov.put(ctx.map, 'warn', polys.sort((a, b) => a.rank - b.rank).map(a => ov.feat(a.geom, { id: a.id, c: a.c, p: a.rank, w: a.rank >= 95 ? 3.4 : a.rank >= 80 ? 2.6 : 1.8 })));
    ov.setWatches(ctx.map, old ? [] : this.now().filter(a => /Watch/.test(a.event)).map(a => ({ fips: a.fips, c: a.c })));
    this.badge();
  }
  badge() {
    const w = [...this.mine.values()].filter(m => m.a.end > Date.now() && /Warning|Watch/.test(m.a.event)), b = $('#badge');      // yours, not the whole country's
    b.hidden = !w.length; b.textContent = w.length > 99 ? '99+' : w.length;
    const lost = !this.then && (this.err || this.blind || this.spare), h = $('#hud-old'), at = Math.min(this.at, this.mineAt || 0), other = lost && this.spare && this.nws < Date.now() - 15e4; h.hidden = !other && (!lost || at > Date.now() - 15e4); if (!h.hidden) h.textContent = other ? 'Weather Service server is down. Warnings come from a second source, watches may be missing' : at ? `No answer from the Weather Service. Warnings are from ${clock(at)}` : 'Warnings are not loading. Still trying';
    const top = [...this.mine.values()].filter(m => m.a.end > Date.now()).sort((a, b) => b.a.rank - a.a.rank)[0], e = $('#hud-alert'), on = top && top.a.rank >= 65 && !this.then; e.hidden = !on;
    if (on) { delete e.dataset.v; e.textContent = `${top.a.name} for ${top.n[0].split(',')[0]} until ${clock(top.a.end, top.a.end - Date.now() > 432e5 ? 'day' : 'hm')}`; e.style.background = top.a.rank >= 95 ? '#c4231a' : top.a.c; e.style.color = top.a.rank >= 95 ? '#fff' : '#17120a'; } else this.inView();
    if (ctx.tornado) ctx.tornado.turn();
  }
  moved() { if ($('#hud-alert').hidden || $('#hud-alert').dataset.v) this.inView(); }
  inView() {                                                       // no warning at home: say what is on the map
    const e = $('#hud-alert'); if (this.then || !/^(radar|satellite)$/.test(S.tab)) { e.hidden = true; return; }
    const b = ctx.map.getBounds(), n = {}; for (const a of this.now()) if (a.geom && /Tornado Warning|Severe Thunderstorm Warning/.test(a.event)) { const [[x0, y0], [x1, y1]] = bounds(a.geom); if (x1 > b.getWest() && x0 < b.getEast() && y1 > b.getSouth() && y0 < b.getNorth()) n[a.event] = (n[a.event] || 0) + 1; }
    const t = n['Tornado Warning'], s = n['Severe Thunderstorm Warning']; e.hidden = !t && !s; e.dataset.v = 1; if (e.hidden) return;
    e.textContent = [t && `${t} tornado warning${t > 1 ? 's' : ''}`, s && `${s} severe storm warning${s > 1 ? 's' : ''}`].filter(Boolean).join(', ') + ' in view'; e.style.background = t ? '#c4231a' : '#ffb422'; e.style.color = t ? '#fff' : '#17120a';
  }

  // Past storms: the warnings of the whole replay. A warning was redrawn every few minutes, and each outline here has its own minutes.
  async past(t, [a, b] = []) {      // a, b: from when to when
    const turn = this.turn = (this.turn || 0) + 1, mine = () => this.turn === turn; this.wake = null; this.hist = []; this.kinds = new Set(); this.drawn = ''; if (!t) { if (this.old) { this.old = null; this.draw(); } return; } this.old = []; this.draw();
    const N = { TO: 'Tornado Warning', SV: 'Severe Thunderstorm Warning', FF: 'Flash Flood Warning' }, day = ms => new Date(ms).toISOString().slice(0, 16) + 'Z', o = { timeout: 25000, cache: 86400 }, key = (w, p, n, s) => [w.slice(-3), p, +n, Date.parse(s.replace(' ', 'T').slice(0, 16) + 'Z')].join();
    let tags = null; const tag = async () => tags = tags || await net(`${IEM}cgi-bin/request/gis/watchwarn.py?accept=csv&sts=${day(a - 2 * 36e5)}&ets=${day(b)}&limit1=yes&addsvs=yes`, { ...o, as: 'text' }).then(x => new Map(csv(x).map(r => [key(r.wfo, r.phenomena, r.eventid, r.utc_polygon_begin), r]))).catch(() => null);      // which of them were emergencies, and their hail and wind
    const get = async ([ph, h]) => {                                // false: not all of it is there
      const [j, T] = await Promise.all([net(`${IEM}api/1/vtec/sbw_interval.geojson?begints=${day(a - h * 36e5)}&endts=${day(b)}&only_new=false&ph=${ph}`, o).catch(() => null), tag()]); if (!mine()) return true; if (!j) return false;
      const e = N[ph], [c, rank, g] = K[e], at = s => Date.parse(s.slice(0, 19) + 'Z'), yes = s => s === 'True';
      this.hist = [...this.hist.filter(w => w.ph !== ph), ...j.features.filter(f => outline(f.geometry) && f.properties.significance === 'W' && f.properties.status !== 'CAN').map(f => {
        const p = f.properties, w = p.wfo.slice(-3), q = T && T.get(key(p.wfo, ph, p.eventid, p.utc_polygon_begin)) || {}, em = yes(q.is_emergency), pds = ph === 'TO' && q.damagetag === 'CONSIDERABLE', to = at(p.utc_polygon_end), end = at(p.utc_expire), on = to - end > 6e5;      // on: a flood warning that was extended. A few minutes past the end are only the time it took to say that it was over
        return { id: 'o' + w + ph + p.eventid, ph, on, event: e, name: em ? e.replace('Warning', 'Emergency') : e + (pds ? ', PDS' : ''), c: em ? '#ff4ee0' : pds ? '#ff3a86' : c, rank: em ? { TO: 100, SV: 90, FF: 94 }[ph] : pds ? 98 : rank, g, geom: f.geometry, area: '', desc: '', instr: '', sent: at(p.utc_issue), end: on ? to : end, from: at(p.utc_polygon_begin), to: on ? to : Math.min(to, end), wfo: 'NWS ' + w, tags: [+q.hailtag && +q.hailtag + ' in hail', +q.windtag && +q.windtag + ' mph wind', q.tornadotag].filter(Boolean), hot: [], fips: [] };
      })]; for (const w of [...this.hist].sort((x, y) => y.from - x.from)) if (w.on) w.end = Math.max(w.end, ...this.hist.filter(x => x.id === w.id && Math.abs(x.from - w.to) < 6e5).map(x => x.end));      // by its next outline it had a later end
      this.kinds.add(ph); this.scan(); if (ctx.odds) ctx.odds.turn(); if (ctx.finder) ctx.finder.heed(); return !!T;
    };
    let todo = [['TO', 2], ['SV', 2], ['FF', 8]];
    for (let n = 0; todo.length && n < 20; n++) {                   // the line may be down for a while
      if (n === 1) toast('The warnings of that day are not loading. Still trying'); if (n) await new Promise(r => { this.wake = r; setTimeout(r, 15000); }); if (!mine()) return;
      const all = await Promise.all(todo.map(get)); if (!mine()) return; todo = todo.filter((x, i) => !all[i]);
    }
  }
  // The scan on screen changed: show what was out then.
  scan(t = this.scanAt) { this.scanAt = t; if (!this.old || !t) return; const L = this.hist.filter(w => w.from <= t && t < w.to), k = L.map(w => w.id + w.from).join(); if (k === this.drawn) return; this.drawn = k; this.old = L; this.draw(); }

  dist(a) { const h = ctx.me || ctx.places[0]; return a.geom && h ? distToPoly(h.lat, h.lon, a.geom) : null; }
  row(a, where) {
    const d = where ? null : this.dist(a), t = a.end - Date.now(); return `<button class="row" data-id="${esc(a.id)}"><span class="glyph" style="background:${a.c}">${a.g}</span><span class="g"><b>${esc(a.name)}</b><small>${esc(where ? 'For ' + where : areas(a.area, 3))}</small><small>${[t < 9e6 ? 'until ' + clock(a.end) : 'until ' + clock(a.end, 'day'), ...a.hot, ...a.tags.filter(x => !a.hot.includes(x)).slice(0, 2)].map(esc).join(' · ')}</small></span>${d !== null ? `<span class="mute small">${d === 0 ? 'here' : Math.round(d / MI).toLocaleString() + ' mi'}</span>` : ''}</button>`;
  }
  page(keep) {
    const p = $('#page-alerts'), top = keep ? p.scrollTop : 0, F = this.filter, mine = [...this.mine.values()].filter(m => m.a.end > Date.now()).sort((a, b) => b.a.rank - a.a.rank), names = this.places().map(x => esc(x.n.split(',')[0])).join(' or '), lost = this.err || this.blind, since = Math.min(this.at || 1 / 0, this.mineAt || 1 / 0), asof = this.err ? ' as of ' + clock(this.at) : '', known = this.spare ? 'warnings' : 'watches or warnings', own = a => mine.some(m => m.a.id === a.id || same(m.a, a)), other = this.now().some(own) ? 'other ' : '';
    let L = (F === 'all' ? this.every() : this.now()).filter(a => !own(a)); if (F === 'near') L = L.map(a => [this.dist(a), a]).filter(x => x[0] !== null && x[0] < 250 * MI).sort((a, b) => a[0] - b[0]).map(x => x[1]); else L = L.sort((a, b) => b.rank - a.rank || b.sent - a.sent);
    const push = store.get('push', { on: false }), n = L.length, st = push.on && guard ? JSON.parse(guard.alertStatus()) : null, quiet = st && (!st.notify ? say('Notifications are blocked, so nothing will show. Tap to fix it', 'Notifications are blocked. Tap to see what to do') : st.last && Date.now() - st.last > 40 * 6e4 ? `The last check that got through was ${ago(st.last)} ago. Tap to see why` : ''); if (F === 'all') L = L.slice(0, 150);
    p.innerHTML = hand(`<h1 style="font-size:30px;margin-bottom:12px">Alerts</h1>
      ${this.spare ? `<p style="background:#3a2a10;color:#ffd98a;border-radius:14px;padding:12px 14px;margin-bottom:14px"><b>The Weather Service's server is not answering.</b> Its warnings for tornadoes, severe thunderstorms and flash floods come from Iowa State University in the meantime. Watches, winter weather and all else may be missing here.</p>` : lost ? `<p style="background:#3a2a10;color:#ffd98a;border-radius:14px;padding:12px 14px;margin-bottom:14px"><b>The Weather Service is not answering.</b> ${since < 1 / 0 ? 'What you see here was in effect at ' + clock(since) + '. A newer warning would not show.' : 'A warning could be out that is not shown here.'} Still trying.</p>` : ''}
      ${guard ? `<button class="row" data-x="push" style="border:0;background:var(--s1);border-radius:16px;padding:10px 14px;margin-bottom:14px"><svg style="color:${push.on ? 'var(--ok)' : 'var(--wheat)'}"><use href="#i-bell"/></svg><span class="g"><b>${push.on ? say('Phone alerts are on', 'Alerts are on') : say('Turn on phone alerts', 'Turn on alerts')}</b><small>${quiet ? `<span style="color:#ffd98a">${quiet}</span>` : push.on ? 'Watching ' + (this.places().map(x => esc(x.n.split(',')[0])).join(', ') || 'nothing yet: save a place first') + (web ? web.watch.while_ : '') : 'Get a notification when a warning is issued for you' + (web ? web.watch.while_ : '')}</small></span><svg><use href="#i-right"/></svg></button>` : ''}
      ${mine.length ? `<h2 class="h">Your places</h2>${mine.map(m => this.row(m.a, m.n.map(x => x.split(',')[0]).join(' and '))).join('')}` : lost && !this.mineAt ? '' : `<p style="padding:4px 0 10px">${!names ? 'Allow the location or save a place, and what is in effect there will be here.' : !this.mineAt ? 'Checking the Weather Service…' : this.spare ? `No warning for a tornado, severe thunderstorm or flash flood is in effect for ${names}.` : this.blind ? `Nothing was in effect for ${names} at ${clock(this.mineAt)}.` : `Nothing is in effect for ${names}.`}</p>`}
      <div class="seg" style="margin:14px 0 6px">${[['severe', 'Severe'], ['near', 'Near me'], ['all', 'Everything']].map(([k, t]) => `<button data-f="${k}" aria-pressed="${F === k}">${t}</button>`).join('')}</div>
      ${L.length ? L.map(a => this.row(a)).join('') + (n > L.length ? `<p class="mute" style="padding:12px 0">And ${n - L.length} lesser ones.</p>` : '') : `<p class="mute" style="padding:18px 0">${F === 'all' && !this.all && !this.spare ? this.err ? '' : this.lack ? 'The full list is not loading. The app keeps trying.' : 'Loading every active alert…' : !this.at ? '' : F === 'near' ? `No ${other}severe ${known} within 250 miles${asof}.` : `No ${other}severe ${known} anywhere in the country${asof}.`}</p>`}
      ${this.at && !lost ? `<p class="dim small" style="padding-top:14px">From ${this.spare ? 'Iowa State University' : 'the National Weather Service'}, checked ${clock(this.at)}.</p>` : ''}`);
    p.scrollTop = top; p.onclick = e => {
      const r = e.target.closest('[data-id]'), f = e.target.closest('[data-f]'), x = e.target.closest('[data-x]'); if (r) this.openId(r.dataset.id); if (x) this.pushSheet();
      if (f) { this.filter = f.dataset.f; this.page(); if (this.filter === 'all') this.refreshAll().catch(() => toast('Could not load the full list')).then(() => this.page(true)); }
    };
  }

  find(id) {
    const is = a => a.id === id, k = (NAME.exec(id) || [])[1], same = a => a.key === k;
    return (this.old || []).find(is) || this.list.find(is) || (this.all || []).find(is) || (this.mine.get(id) || {}).a || (k ? [...this.mine.values()].map(m => m.a).find(same) || this.list.find(same) : undefined);
  }
  // The warnings in effect for the own places, the worst one first.
  own() { const t = Date.now(); return [...this.mine.values()].filter(m => m.a.end > t && m.a.rank >= 65).sort((x, y) => y.a.rank - x.a.rank); }
  // From a list, or from a notification. The Weather Service keeps an alert for days after its end: when one does not load, that is the line, and it may well be in effect. If one is known to be in effect here, it is opened instead.
  async openId(id) {
    let a = this.find(id); if (!a && id === 'test') return toast('That was only a test'); const turn = this.asks = (this.asks || 0) + 1, mine = () => this.asks === turn, name = NAME.test(id), t = Date.now();      // another one may be opened meanwhile
    // One from the second line: the Weather Service cannot find it by that id. But the lists have it under the same key, whoever they come from, as soon as they are there
    for (let k = 0; !a && name && k < 75; k++) { if (!this.busy && this.at >= t) return toast('That warning is no longer in effect', 6000); if (k % 20 === 0) this.refresh(); await new Promise(r => setTimeout(r, 400)); if (!mine()) return; a = this.find(id); }
    for (let n = name ? 3 : 1; !a; n++) {
      try { a = parse(await net('https://api.weather.gov/alerts/' + encodeURIComponent(id), { timeout: 12000 })); } catch { if (!mine()) return; const m = (n > 2 || this.spare) && this.own()[0]; toast(n < 3 && !m ? 'That alert is not loading. Trying again' : 'That alert did not load. ' + (m ? `This one is in effect for ${m.n.map(x => x.split(',')[0]).join(' and ')}` : 'It may still be in effect'), 6000); if (m) { a = m.a; break; } if (n > 2) return; await new Promise(r => setTimeout(r, 3000)); a = this.find(id); }
      if (!mine()) return;
    }
    this.open(a, true);
  }
  tap(fs) {
    const w = fs.find(f => f.layer.id === 'warn-fill'); if (w) { const L = fs.filter(f => f.layer.id === 'warn-fill').map(f => this.find(f.properties.id)).filter(Boolean).sort((a, b) => b.rank - a.rank); if (L[0]) { this.open(L[0]); return true; } }
    const c = fs.find(f => f.layer.id === 'watch-fill'); if (c) { const a = this.list.filter(x => /Watch/.test(x.event) && x.fips.includes(c.properties.f)).sort((x, y) => y.rank - x.rank)[0]; if (a) { this.open(a); return true; } } return false;
  }
  // The page of a warning. While it is about now it goes along with the warning: the Weather Service sends an update every few minutes, says when a tornado is confirmed, or calls it off early.
  open(a, fly, x) {                                                // x: the storm from whose page it is opened (odds.js)
    const past = !!a.ph; this.asks = (this.asks || 0) + 1; if (!past) a = this.newest(a);
    if (fly && a.geom) { tab('radar'); const b = bounds(a.geom), c = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2], n = nearest(c[1], c[0]).s[0]; if (this.old ? !past : n !== ctx.engine.site) setSite(n, { fly: false }); ctx.map.fitBounds(b, { padding: ctx.split.free() || (desk() ? web.free() : { top: 120, bottom: innerHeight * .5, left: 50, right: 50 }), maxZoom: 9.6 }); }                  // a warning of today is not laid over a storm of years ago. The radar comes first: a change of the map would end a flight that is under way
    else if (fly) tab('alerts');
    const seen = x && x.t || ctx.odds.time()[0], p = { a, had: false, miss: 0, off: false, geom: null }; if (!past) this.check(p, true);
    sheet(a.name, '<div id="w-top"></div><div id="s-odds"></div><div id="s-path"></div><div class="part" id="w-text"></div>', { peek: !!a.geom, onclose: () => { this.shown = null; ov.put(ctx.map, 'focus', []); } }).onclick = e => { const r = e.target.closest('[data-id]'); if (r) this.openId(r.dataset.id); else if (e.target.closest('[data-x=odds]')) ctx.odds.detail(ctx.odds.hit); else if (e.target.closest('[data-x=path]')) ctx.paths.detail(ctx.paths.hit); };
    this.shown = p; this.write(); ctx.odds.fill(() => (past || !this.over(p)) && p.a.geom && /^(Tornado|Severe Thunderstorm|Extreme Wind|Special Marine) Warning$/.test(p.a.event) ? ctx.odds.inside(p.a, seen, x && x.s.id) : null, a.event === 'Tornado Warning' && !past ? 'The warning counts more than this number.' : ''); ctx.paths.fill(() => p.a.event === 'Tornado Warning' ? ctx.paths.of(p.a) : null);
  }
  newest(a) { const n = q => q.zones.filter(z => a.zones.includes(z)).length; return [a, ...this.list, ...[...this.mine.values()].map(m => m.a), ...(this.all || [])].filter(q => q.sent >= a.sent && same(a, q)).sort((x, y) => y.sent - x.sent || n(y) - n(x))[0]; }
  newer() { const p = this.shown; if (p && !p.a.ph) { p.a = this.newest(p.a); this.write(); } }
  // Is it still in effect? It is as long as it is in its list, or in the answer for a place of the person. If it is in neither, it is over. But now and then an answer is older than the one before it, or empty: so it has to be missing for a while, and from two of them.
  // fresh: the list of the severe ones is new, whole: that of all of them is. Some of the lesser ones, like those for the water, are never in it. One that was not cannot be missing.
  check(p, fresh, whole) {
    const { a } = p, severe = SEVERE.includes(a.event), now = Date.now();
    if ([...(severe ? this.list : this.all || []), ...(this.blind ? [] : [...this.mine.values()].map(m => m.a))].some(q => same(a, q))) { p.had = true; p.miss = 0; p.off = false; }
    else if (severe ? fresh && this.at > a.sent + 6e4 : whole && p.had) { p.miss = p.miss || now; p.off = now - p.miss > (severe ? 45e3 : 15e4); }
  }
  renew(fresh, whole) { const p = this.shown; if (p && !p.a.ph) { this.check(p, fresh, whole); this.newer(); } }
  // One from the second source comes without its text at first
  async words(a) { const f = await full(a.raw); if (!f || a.desc || !f.properties.description) return; Object.assign(a, parse(f)); if (this.shown && this.shown.a === a) this.write(); }
  over(p) { return !p.a.ph && (p.off || p.a.end <= Date.now()); }
  write() {
    const p = this.shown; if (!p) return; const { a } = p; if (a.raw && !a.desc) safe(() => this.words(a)); const past = !!a.ph, now = Date.now(), over = this.over(p), next = over ? this.own().filter(m => !same(a, m.a)).slice(0, 3) : [], left = Math.max(1, Math.round((a.end - now) / 6e4)), h = ctx.me || ctx.places[0], who = h && (ctx.me ? 'you' : esc(h.n.split(',')[0])), v = !over && a.move, d = over || past ? null : this.dist(a), eta = v && a.geom ? arrivals(v.lat, v.lon, v.from, v.kt, 100).map(x => ({ ...x, t: v.t + x.min * 6e4 })).filter(x => x.t > now - 6e4 && x.t < a.end + 9e5) : [], way = v && h && d !== 0 && pathTo(v.lat, v.lon, v.from, v.kt, h.lat, h.lon), me = way && v.t + way.min * 6e4 > now - 6e4 && way, g = over ? null : a.geom || null; if (g !== p.geom) { p.geom = g; ov.put(ctx.map, 'focus', g ? [ov.feat(g)] : []); }
    const what = /HAZARD\.\.\.([\s\S]*?)(?:\n\n|\n\s*\n|SOURCE)/.exec(a.desc), src = /SOURCE\.\.\.([\s\S]*?)(?:\n\s*\n|IMPACT)/.exec(a.desc), imp = /IMPACT\.\.\.([\s\S]*?)(?:\n\s*\n|\* |$)/.exec(a.desc), cl = s => esc(s.replace(/\s+/g, ' ').trim()), e = $('#sheet-t'); if (e && e.textContent !== a.name) e.textContent = a.name;
    put('#w-top', `<p><b id="s-when" style="color:${over ? 'var(--mute)' : a.c}">${past ? `${clock(a.sent, 'date')}, ${clock(a.sent)} to ${clock(a.end)}` : a.end <= now ? 'Ended ' + clock(a.end) : over ? 'No longer in effect' : a.end - now < 72e5 ? left + ' min left, until ' + clock(a.end) : 'Until ' + clock(a.end, 'day')}</b>${d !== null ? ` · ${d === 0 ? `<b>${ctx.me ? 'you are' : who + ' is'} inside it</b>` : Math.round(d / MI) + ' mi from ' + who}` : ''}</p>
      ${over ? (a.end > now ? '<p style="margin-top:6px">It was called off early, or another warning has taken its place. The map and the list of alerts show what is in effect now.</p>' : '') + (next.length ? `<h3 class="h">In effect now</h3>${next.map(m => this.row(m.a, m.n.map(x => x.split(',')[0]).join(' and '))).join('')}` : '') : `<div>${a.hot.map(t => `<span class="tag hot">${esc(t)}</span>`).join('')}${a.tags.filter(t => !a.hot.includes(t)).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>`}
      ${!past && !over && p.miss ? '<p class="small" style="margin-top:8px;color:#ffd98a">The newest list of the Weather Service does not have it. Checking again.</p>' : ''}${!past && !over && this.err && now - this.at > 15e4 ? `<p class="small" style="margin-top:8px;color:#ffd98a">No answer from the Weather Service${this.at ? ' since ' + clock(this.at) : ''}. An update would not show here.</p>` : ''}`);
    put('#w-text', (over ? '' : `${what ? `<h3 class="h">Hazard</h3><p>${cl(what[1])}</p>` : ''}${src ? `<p class="mute" style="margin-top:4px">${cl(src[1])}</p>` : ''}${imp ? `<h3 class="h">Impact</h3><p>${cl(imp[1])}</p>` : ''}
      ${eta.length || me ? `<h3 class="h">In its path</h3>${me ? `<p style="margin-bottom:6px">Closest to ${who} around <b>${clock(v.t + me.min * 6e4)}</b>, ${me.off < 5000 ? 'close to overhead' : Math.round(me.off / MI) + ' mi to the ' + me.side}.</p>` : ''}${eta.map(x => `<div class="row" style="min-height:42px"><span class="num" style="width:80px">${clock(x.t)}</span><span class="g">${esc(x.n)}</span></div>`).join('')}<p class="dim small" style="padding-top:6px">Straight-line estimate from the warning's stated motion.</p>` : ''}
      ${a.instr ? `<h3 class="h">What to do</h3><p>${cl(a.instr)}</p>` : ''}`) + `${a.area ? `<h3 class="h">${over ? 'Where it was' : 'Where'}</h3><p>${esc(areas(a.area))}</p>` : ''}${a.desc ? `<h3 class="h">${over ? 'What it said' : 'Full text'}</h3><pre>${esc(a.desc.trim())}</pre>` : ''}<p class="dim small" style="margin-top:12px">${esc(a.wfo || '')}, ${a.again ? 'updated' : 'issued'} ${clock(a.sent)}</p>`);
  }

  pushSheet() {
    const st = JSON.parse(guard.alertStatus()), c = { on: false, tor: true, svr: true, ffw: true, watch: true, other: false, loud: true, me: true, ...store.get('push', {}) }, sw = (k, n, s) => `<button class="row" role="switch" aria-checked="${!!c[k]}" data-k="${k}"><span class="g"><b>${n}</b>${s ? `<small>${s}</small>` : ''}</span><i class="sw"></i></button>`;
    const of = this.places().map(x => esc(x.n.split(',')[0])).join(', '), b = sheet(say('Phone alerts', 'Warnings for you'), `${sw('on', 'Send me alerts', web ? web.watch.says.on(of) : 'Checks the Weather Service in the background for ' + of)}${c.on ? `
      ${web ? web.watch.words(st) : !st.notify ? '<button class="row" data-x="askNotify"><span class="g"><b style="color:var(--tor)">Notifications are blocked</b><small>Tap to allow them</small></span><svg><use href="#i-right"/></svg></button>' : ''}
      ${web ? '' : !st.battery ? '<button class="row" data-x="askBattery"><span class="g"><b style="color:var(--wheat)">Let it run while the phone sleeps</b><small>Without this, Android can hold a check back 10 minutes or longer. With it, checks run every 4 minutes, and every minute once a severe watch or warning is up</small></span><svg><use href="#i-right"/></svg></button>' : `<p class="mute small" style="padding:8px 0">Checking every 4 minutes, and every minute once a severe watch or warning is up.${st.last ? ' Last check ' + ago(st.last) + ' ago.' : ''}</p>`}
      <h3 class="h">Tell me about</h3>${sw('tor', 'Tornado warnings')}${sw('svr', 'Severe thunderstorm warnings')}${sw('ffw', 'Flash flood warnings')}${sw('watch', 'Tornado and severe thunderstorm watches')}${sw('other', 'Winter storm, wind, heat and other warnings')}${sw('loud', 'Tornado warnings sound like an alarm', web ? web.watch.says.loud : 'Even when the ringer is off')}${ctx.me ? sw('me', 'Include my last known location') : ''}
      <div class="btns"><button class="btn alt" data-x="testAlert">Send a test</button></div>` : ''}<p class="mute small" style="margin-top:16px">Treat this as an extra pair of eyes. ${web ? web.watch.says.end : 'It needs a data connection and can miss or delay a warning'}, so keep your phone's built-in emergency alerts on and a weather radio handy.</p>`);
    b.onclick = e => {
      const k = e.target.closest('[data-k]'), x = e.target.closest('[data-x]');
      if (k) { const on = !c[k.dataset.k], now = { ...c, ...store.get('push', {}) }, other = Object.keys(c).some(x => now[x] !== c[x]); Object.assign(c, now, { [k.dataset.k]: on }); store.set('push', c); syncNative(); if (other) this.pushSheet(); if (k.dataset.k === 'on') { if (c.on && (web || !st.notify)) guard.askNotify(); this.pushSheet(); this.page(true); } else k.setAttribute('aria-checked', c[k.dataset.k]); }
      if (x) { guard[x.dataset.x](); if (x.dataset.x === 'testAlert') toast(web && !web.watch.shown() ? 'Test sent. Without notifications there is only the sound' : 'Test sent'); }
    };
    window.onNative = () => { if ($('#sheet').classList.contains('on') && $('#sheet-t').textContent === say('Phone alerts', 'Warnings for you')) this.pushSheet(); };
  }
}
