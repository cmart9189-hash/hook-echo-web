// The airport weather reports on the map (METAR): which ones to ask for, which of them fit on the screen, and the sheet a tap opens.
import { net, csv, clock, ago, esc, settings, saveSettings, isoUTC } from './util.js';
import { inverse, compass } from './geo.js';
import * as ov from './overlays.js';
import * as M from './metar.js';

const MIN = 6e4, GONE = 120 * MIN, LATE = 80 * MIN, ALL = 6, HOME = /^(K|P|TJ|TI)[A-Z0-9]+$/, isReport = s => /^[A-Z][A-Z0-9]{3} \d{6}Z /.test(s);      // LATE: the next hourly report should have come. ALL: the zoom from which every station is on the map
const IEM = 'https://mesonet.agron.iastate.edu/', NWS = 'https://mapservices.weather.noaa.gov/vector/rest/services/obs/surface_obs/MapServer/60/query?outFields=stationname,timeobs,rawdata&outSR=4326&geometryPrecision=4&f=json&where=';
const US = "tblname='METAR' AND (stationname LIKE 'K%' OR stationname LIKE 'P%' OR stationname LIKE 'TJ%' OR stationname LIKE 'TI%')";

// What each service answers, as [{ id, t, raw, lat, lon }]
export const fromIem = text => csv(text).map(r => { const raw = M.tidy(r.raw || ''); return { id: raw.slice(0, 4), t: Date.parse(r.utc_valid), raw, lat: +r.lat, lon: +r.lon }; }).filter(x => x.t && HOME.test(x.id) && isReport(x.raw));      // a list of stations also brings namesakes that send something else
export const fromNws = j => (j.features || []).filter(f => f.attributes && f.geometry).map(({ attributes: a, geometry: g }) => ({ id: a.stationname, t: a.timeobs, raw: M.tidy(a.rawdata || ''), lat: g.y, lon: g.x })).filter(x => x.t && HOME.test(x.id) && isReport(x.raw));
export function fromPast(text) {                                  // Map: station -> its reports of that day, in order
  const all = new Map(); for (const l of text.trim().split(/\r?\n/).slice(1)) { const [s, at, ...rest] = l.split(','), raw = M.tidy(rest.join(',')), id = s.length === 3 ? 'K' + s : s, t = Date.parse(at.replace(' ', 'T') + 'Z'); if (!t || raw.length < 12) continue; if (!all.has(id)) all.set(id, []); all.get(id).push({ id, t, raw }); }
  for (const L of all.values()) L.sort((a, b) => a.t - b.t); return all;
}
// The report that was the newest at that time, unless it was an old one by then.
export const newest = (L, t) => { let x = null; for (const r of L) if (r.t <= t + MIN) x = r; return x && t - x.t <= LATE ? x : null; };

// From which zoom each station shows as a whole, and from which as a mere dot, so that those on the screen keep clear of each other. The important ones come first. L: [{ id, lat, lon, rank, box }], box: the room it takes to the left, up, right and down. Map: id -> [whole, dot]
export function spread(L, dot = 13) {
  const Z = new Map(), most = [1, 1, 1, 1], S = [...L].sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1)).map(s => { const q = Math.sin(s.lat * Math.PI / 180), z = [10, 10]; Z.set(s.id, z); s.box.forEach((v, i) => { most[i] = Math.max(most[i], v); }); return { z, b: s.box, x: (s.lon + 540) % 360 / 360, y: .5 - Math.log((1 + q) / (1 - q)) / (4 * Math.PI) }; });
  const field = (k, dx, dy, meet) => {
    const grid = new Map(), at = (s, i, j) => (Math.floor(s.x * k / dx) + i) * 1e6 + Math.floor(s.y * k / dy) + j, set = s => { const c = at(s, 0, 0), g = grid.get(c); if (g) g.push(s); else grid.set(c, [s]); };
    const free = s => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const o of grid.get(at(s, i, j)) || []) if (meet((o.x - s.x) * k, (o.y - s.y) * k, s.b, o.b)) return false; return true; }; return { set, free };
  };
  for (let z = 2; z < 10; z++) {
    const k = 512 * 2 ** z / Math.min(1, .8 + .04 * Math.max(0, z - 3)), f = field(k, most[0] + most[2], most[1] + most[3], (x, y, a, b) => x < a[2] + b[0] && -x < a[0] + b[2] && y < a[3] + b[1] && -y < a[1] + b[3]);      // everything is drawn a little smaller from far away
    for (const s of S) if (s.z[0] < z) f.set(s); for (const s of S) if (s.z[0] === 10 && f.free(s)) { s.z[0] = z; f.set(s); }
    if (z >= ALL) { const d = field(k, dot, dot, (x, y) => Math.abs(x) < dot && Math.abs(y) < dot); for (const s of S) if (s.z[0] <= z || s.z[1] < z) d.set(s); for (const s of S) if (s.z[0] > z && s.z[1] === 10 && d.free(s)) { s.z[1] = z; d.set(s); } }
  }
  return Z;
}

const R = Math.round, deg = c => c === null ? '' : String(R(M.fahrenheit(c)) || 0), DULL = /^(-|\+|VC)?(MI|PR|BC|DR)?(BR|HZ|FU|FG|DU|SA|VA|PY)+$/;
// What the map shows of a report: only what has been chosen.
export function plot(r, id, show = settings.metars) {
  const c = M.ceiling(r), h = M.humidity(r), feel = M.felt(r), felt = feel === null ? '' : String(R(feel) || 0), all = {
    id, t: deg(r.t), feel: felt && !(show.t && felt === deg(r.t)) ? `(${felt})` : '', wx: r.wx.find(x => /FC|GR|TS/.test(x)) || r.wx.find(x => !DULL.test(x)) || r.wx[0] || '', td: deg(r.td), rh: h === null ? '' : R(h) + '%',
    gust: r.gust ? 'G' + R(settings.radarWind === 'mph' ? r.gust * 1.15078 : r.gust) : '', vis: r.vis === null ? '' : (r.visIs === '<' ? '<' : '') + M.miles(r.vis) + ' mi', ceil: c === null || c === Infinity ? '' : (c || 100) + ' ft', p: r.alt === null ? '' : r.alt.toFixed(2) };
  const text = {}; for (const k in ov.TINT) if (show[k] && all[k]) text[k] = all[k]; const dir = show.wind ? r.dir : null; return { cover: M.cover(r), cat: show.cat ? M.category(r) : null, kt: show.wind ? r.kt : null, dir, side: (dir === null || dir > 195 && dir < 345 ? 'e' : 'w') + (dir !== null && (dir < 90 || dir > 270) ? 'n' : 's'), text };      // side: east or west of the circle, away from the barb, and whether that goes up or down
}
export function room({ text, side, dir }) {
  const T = Object.values(text), w = T.length ? 14 + 6.6 * Math.max(...T.map(t => t.length)) : 11, h = Math.max(11, 6.9 * T.length + 3), b = side[0] === 'e' ? [11, h, w, h] : [w, h, 11, h]; if (dir === null) return b;
  const x = 27 * Math.sin(dir * Math.PI / 180), y = -27 * Math.cos(dir * Math.PI / 180); return [Math.max(b[0], 6 - x), Math.max(b[1], 6 - y), Math.max(b[2], 6 + x), Math.max(b[3], 6 + y)];
}
const usual = show => { const b = room(plot({ ...M.decode('KXXX 010000Z 09010KT 10SM CLR 20/10 A3000') }, 'KXXX', show)); return [(b[0] + b[2]) / 2, b[1], (b[0] + b[2]) / 2, b[3]]; };      // before there is a report

const NAMES = [['t', 'Temperature', '72'], ['td', 'Dew point', '61'], ['wind', 'Wind'], ['gust', 'Gusts', 'G35'], ['wx', 'Weather', '-RA'], ['vis', 'Visibility', '¾ mi'], ['ceil', 'Cloud ceiling', '800 ft'], ['p', 'Pressure', '29.92'], ['rh', 'Humidity', '68%'], ['feel', 'Feels like', '(78)'], ['id', 'Station code', 'KMHK'], ['cat', 'Flight colors']];
const CATS = { VFR: ['#48dd93', 'VFR: good flying weather'], MVFR: ['#5db4ff', 'MVFR: clouds or visibility a little low'], IFR: ['#ff5f52', 'IFR: low clouds or poor visibility'], LIFR: ['#ff6df2', 'LIFR: very low clouds or hardly any visibility'] };
export function page(x, station, past) {                          // [title, html]
  const r = M.decode(x.raw), mph = k => R(k * 1.15078), f = M.fahrenheit(r.t), h = M.humidity(r), cat = M.category(r), sky = M.sky(r), wx = r.wx.map((w, i) => { const s = M.weather(w); return i ? s[0].toLowerCase() + s.slice(1) : s; }).join(', ');
  const at = (hh, mm) => { const d = new Date(x.t); if (hh !== null) d.setUTCHours(hh); d.setUTCMinutes(mm, 0, 0); if (+d > x.t + 5 * MIN) d.setTime(+d - (hh === null ? 60 : 1440) * MIN); return clock(+d); };
  const stat = (k, v, s) => `<div style="flex:1 0 96px"><span class="mute small">${k}</span><b class="num" style="display:block;font-size:20px;line-height:1.2">${v}</b>${s ? `<span class="mute small">${s}</span>` : ''}</div>`, T = v => v === null ? '–' : (R(v) || 0) + '°';
  const vis = r.vis === null ? '–' : r.visIs === '<' ? `Under ${M.miles(r.vis)} mi` : M.miles(r.vis) + (r.visIs === '>' || r.vis >= 10 ? '+' : '') + ' mi', more = M.remarks(r, at, k => `${k} kt (${mph(k)} mph)`);
  return [station.n || 'Weather station', `<p class="mute">${esc(x.id)}${station.st ? ', ' + station.st : ''} · ${past ? clock(x.t, 'date') + ', ' + clock(x.t) : `${clock(x.t)}, ${ago(x.t)} ago`}</p>
    <div style="display:flex;align-items:center;gap:16px;margin:12px 0 2px"><span class="num" style="font-size:60px;line-height:.9">${T(f)}</span><div style="flex:1">${wx ? `<b style="font-weight:600;display:block;line-height:1.25">${esc(wx)}</b>` : ''}<span${wx ? ' class="mute small"' : ''}>${sky || 'The sky is not reported'}</span></div></div>${cat ? `<span class="tag" style="background:${CATS[cat][0]};color:#0a1011">${CATS[cat][1]}</span>` : ''}
    <div style="display:flex;flex-wrap:wrap;gap:12px 10px;margin-top:14px">${stat('Dew point', T(M.fahrenheit(r.td)))}${stat('Humidity', h === null ? '–' : R(h) + '%')}${stat('Feels like', T(M.felt(r)))}${stat('Wind', r.kt === null ? '–' : r.kt < 1 ? 'Calm' : `${r.dir === null ? 'Variable' : compass(r.dir)} ${r.kt} kt`, r.kt ? `${mph(r.kt)} mph${r.turns ? `, ${r.turns[0]}° to ${r.turns[1]}°` : ''}` : '')}${r.gust ? stat('Gusts', r.gust + ' kt', mph(r.gust) + ' mph') : ''}${stat('Visibility', vis)}${stat('Pressure', r.alt === null ? '–' : r.alt.toFixed(2) + '"', r.slp ? r.slp.toFixed(1) + ' mb' : '')}</div>
    ${more.length ? `<p style="margin-top:14px">${more.map(esc).join('<br>')}</p>` : ''}<h3 class="h">The METAR as sent</h3><pre>${esc(x.raw)}</pre><div class="btns"><button class="btn alt" data-x="metars">Choose what the map shows</button></div>`];
}

export class Obs {
  constructor(map, sheet, overlay) { Object.assign(this, { map, sheet, overlay, live: new Map(), asked: new Map(), jobs: {}, known: null, view: null, old: null, t: 0, box: null }); }
  list() { return this.wait || (this.wait = fetch('stations.json').then(r => r.json()).then(J => { this.known = new Map(); for (const st in J) for (const [id, n, lat, lon, rank] of J[st]) this.known.set(id, { id, n, st, lat, lon, rank }); this.tune(); }).catch(() => { this.wait = null; })); }
  show(view) { this.view = settings.layers.metars && ov.fits('metars', view) ? view : null; if (this.view) { this.draw(); this.load(); } }
  tune() { this.key = ''; if (!this.known) return; const box = usual(settings.metars); this.room = spread([...this.known.values()].map(s => ({ ...s, box }))); this.draw(); }      // something else is to be shown
  moved() { clearTimeout(this.soon); this.soon = setTimeout(() => this.load(), 250); }
  past(at, s, span) { this.old = at ? { at, span, lat: s[3], lon: s[4], day: null } : null; this.t = at || 0; }      // the replay of a past storm: the reports of that day
  scan(t) { this.t = t; if (this.view === 'past') this.draw(); }

  // Iowa State has every report within a minute or two and answers for a list of stations: up close for all of them, from further out for those there is room for. Those around the screen come along.
  // The Weather Service's own map is renewed every ten minutes and slow for a large area. It adds stations that are not in the list yet, and stands in when the other does not answer.
  async load() {
    if (!this.view) return; if (this.view !== 'past' && Date.now() - this.drawn > 3 * MIN) this.draw();      // they grow old by themselves, above all without a connection
    if (navigator.onLine === false) return; await this.list(); if (!this.known || !this.view) return; if (this.view === 'past') return this.then();
    const now = Date.now(), b = this.map.getBounds(), [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], z = Math.floor(this.map.getZoom()), pad = f => [w - (e - w) * f, s - (n - s) * f, e + (e - w) * f, n + (n - s) * f].map(x => +x.toFixed(2)), near = pad(.05), wide = pad(.5);
    const has = (o, c) => o.lon > c[0] && o.lat > c[1] && o.lon < c[2] && o.lat < c[3], due = o => (z >= ALL || this.room.get(o.id)[0] <= z) && !(now - this.asked.get(o.id) < 4.5 * MIN), L = [...this.known.values()].filter(o => due(o) && has(o, wide)), here = o => has(o, near) ? 0 : 9;
    if (L.some(o => !here(o))) { const ask = L.sort((a, b) => here(a) - here(b) || a.rank - b.rank).slice(0, 300); this.ask('iem', `${IEM}api/1/currents.txt?${ask.map(o => 'station=' + o.id.replace(/^K/, '')).join('&')}`, 'text', x => { for (const o of ask) this.asked.set(o.id, Date.now()); this.take(fromIem(x)); }); }
    const B = this.box, down = this.jobs.iem && this.jobs.iem.bad, few = z >= ALL ? '' : ` AND priority<=${z < 5 ? 2 : 4}`;
    if ((z >= ALL || down) && !(B && now - B.t < 10 * MIN && B.few === few && near[0] >= B.b[0] && near[1] >= B.b[1] && near[2] <= B.b[2] && near[3] <= B.b[3]))
      this.ask('nws', `${NWS}${encodeURIComponent(US + few)}&geometry=${wide}&geometryType=esriGeometryEnvelope&inSR=4326`, 'json', j => { const R = fromNws(j), all = [...this.known.values()].filter(o => o.rank < (few ? 3 : 7) && has(o, wide)).length; this.take(R); if (R.length < all / 3) throw new Error('Too few'); this.box = { b: wide, few, t: Date.now() }; });      // it empties its table for a moment when it renews it
  }
  then() {
    const old = this.old; if (!old || old.day) return; const ids = [...this.known.values()].filter(s => inverse(old.lat, old.lon, s.lat, s.lon).d < 28e4).map(s => s.id.replace(/^K/, '')), day = ms => isoUTC(ms).slice(0, 16) + 'Z'; if (!ids.length) return;
    this.ask('past' + old.span, `${IEM}cgi-bin/request/asos.py?station=${ids.join(',')}&data=metar&sts=${day(old.span[0] - 80 * MIN)}&ets=${day(old.span[1] + 5 * MIN)}&report_type=3,4&format=onlycomma&missing=empty`, 'text', x => { old.day = fromPast(x); if (this.old === old) this.draw(); }, 86400);
  }
  async ask(k, url, as, read, cache) {                             // one of a kind at a time, and a pause after a failure
    const j = this.jobs[k] || (this.jobs[k] = { bad: 0 }); j.more = !!j.busy; if (j.busy || Date.now() - j.bad < 25e3) return; j.busy = true;
    try { read(await net(url, { as, timeout: 25000, cache })); j.bad = 0; } catch { j.bad = Date.now(); if (k === 'iem') j.more = true; } finally { j.busy = false; if (j.more) this.load(); }
  }
  take(L) {                                                        // a newer report replaces an older one, and nothing goes just because it is missing in an answer
    let n = 0; const now = Date.now(); for (const x of L) { const o = this.live.get(x.id); if (x.t > now + 15 * MIN || now - x.t > GONE || o && (o.t > x.t || o.raw === x.raw)) continue; this.live.set(x.id, x); n++; }
    if (n && this.view && this.view !== 'past') this.draw();
  }
  draw() {
    if (!this.view) return; if (!this.known) { this.list().then(() => this.known && this.draw()); return; } const past = this.view === 'past', now = past ? this.t : Date.now(), day = this.old && this.old.day;
    const L = past ? day ? [...day.values()].map(D => newest(D, now)).filter(Boolean) : [] : [...this.live.values()].filter(x => now - x.t < GONE), key = past + L.map(x => x.id + x.t).join(); this.drawn = Date.now(); if (past && key === this.key) return; this.key = key;
    const P = L.map(x => { const s = this.known.get(x.id) || x, p = plot(x.r || (x.r = M.decode(x.raw)), x.id); return { id: x.id, lat: s.lat, lon: s.lon, rank: s.rank || 7, late: now - x.t > LATE, ...p, box: room(p) }; }), Z = spread(P); for (const p of P) p.z = Z.get(p.id); ov.setObs(this.map, P);
  }
  open(id) { const past = this.view === 'past', x = past ? this.old.day && newest(this.old.day.get(id) || [], this.t) : this.live.get(id); if (!x) return false; const [title, html] = page(x, this.known.get(id) || {}, past); this.sheet(title, html, { peek: true }).onclick = e => { if (e.target.closest('[data-x=metars]')) this.options(); }; return true; }
  options() {                                                      // on or off, and what stands next to each airport
    const on = () => settings.layers.metars, look = (k, s) => k === 'wind' ? '<i class="as"><svg viewBox="0 0 24 24" style="stroke-width:2"><circle cx="7" cy="17" r="3"/><path d="M9.2 14.8 19 5l2.5 3.5M15.5 8.500l2 2.800"/></svg></i>' : k === 'cat' ? `<i class="as">${['#5db4ff', '#ff5f52', '#ff6df2'].map(c => `<u style="background:${c}"></u>`).join('')}</i>` : `<i class="as" style="color:${ov.TINT[k]}">${s}</i>`;
    const b = this.sheet('METARs', `<button class="row" role="switch" aria-checked="${on()}" data-on="1"><span class="g"><b>Show METARs</b><small>The weather at every airport that reports to the Weather Service. Tap an airport for the whole report</small></span><i class="sw"></i></button>
      <div id="m-show"${on() ? '' : ' class="off"'}><h3 class="h">What to show at each airport</h3><div class="picks">${NAMES.map(([k, n, s]) => `<button class="chip" data-v="${k}" aria-pressed="${!!settings.metars[k]}">${look(k, s)}${n}</button>`).join('')}</div>
      <p class="mute small" style="margin-top:14px">The circle fills up with clouds. The wind line points to where the wind comes from: a long stroke on it is 10 kt, a short one 5, a triangle 50. A second ring means calm. Flight colors: blue is MVFR, red IFR and pink LIFR, for low clouds or poor visibility. The more you show, the more room each airport needs, so zoom in to see them all in full.</p></div>`, { peek: true });
    b.onclick = e => {
      const o = e.target.closest('[data-on]'), v = e.target.closest('[data-v]'); if (o) { settings.layers.metars = !on(); o.setAttribute('aria-checked', on()); b.querySelector('#m-show').classList.toggle('off', !on()); this.overlay(); }
      if (v && on()) { const k = v.dataset.v; settings.metars[k] = !settings.metars[k]; v.setAttribute('aria-pressed', settings.metars[k]); this.tune(); this.load(); } saveSettings();
    };
  }
}
