// What falls: gets the model files for an hour, has the worker make a map of rain, ice and snow from them (ptypelogic.js) and keeps the
// maps for the radar, the national map and the readings. The radar itself knows how strong an echo is, and sees hail (echo.js), but it
// looks far above the ground, and cannot tell what arrives there.
import './grid.js';
import './ptypelogic.js';
import { net, file, GB } from './util.js';
import { MODELS, readIndex, pick, requests } from './models.js';
import { lut, table, TYPES, N } from './palettes.js';

const H = 36e5, MIN = 6e4, { kindOf } = PTYPE, KEPT = 21600;       // KEPT: seconds the phone may keep a file that never changes
const pad = (n, w = 2) => String(n).padStart(w, '0'), day = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, ''), hh = t => pad(new Date(t).getUTCHours());
const FLAGS = ['CRAIN', 'CSNOW', 'CFRZR', 'CICEP'].map(n => new RegExp(`^${n}:surface:(anl|\\d+ hour fcst)`)), AIR = ['TMP:2 m above ground', 'DPT:2 m above ground', ...[925, 850, 800, 750, 700].map(p => `TMP:${p} mb`)].map(n => new RegExp(`^${n}:(anl|\\d+ hour fcst)`));
const { hrrr, gfs } = MODELS;
// every: hours from run to run. step: hours between two maps of a run. lag: minutes until the first of them is out. tries: how many runs back to look. since: the first hour there is.
const FROM = {
  hrrr: { url: (t, h) => hrrr.base + hrrr.stem(t) + hrrr.file(h), every: 1, step: 1, lag: 53, tries: 6, since: hrrr.since + H, want: FLAGS },
  rap: { url: (t, h) => `https://noaa-rap-pds.s3.amazonaws.com/rap.${day(t)}/rap.t${hh(t)}z.awp130pgrbf${pad(h)}.grib2`, every: 1, step: 1, lag: 46, tries: 8, since: Date.UTC(2021, 1, 22, 2), want: AIR },
  gfs: { url: (t, h) => gfs.base + gfs.stem(t, true) + gfs.file(h), every: 6, step: 3, lag: 215, tries: 3, since: gfs.since + 6 * H, want: AIR },
};
// The first point, the spacing and the size of a map, as shares of the web map of the world. The lower 48 have one map for all radars, everywhere else each radar has its own.
const X = lon => (lon + 180) / 360, Y = lat => .5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / 2 / Math.PI;
const box = (w, s, e, n, nx) => { const d = (X(e) - X(w)) / (nx - 1); return { x0: X(w), y0: Y(n), s: d, nx, ny: Math.ceil((Y(s) - Y(n)) / d) + 1 }; };
export const US = { id: 'us', us: true, win: box(-130, 20.5, -60, 53, 1000) };
const zones = new Map([['us', US]]), within = (W, x, y) => x >= W.x0 && x <= W.x0 + (W.nx - 1) * W.s && y >= W.y0 && y <= W.y0 + (W.ny - 1) * W.s;
// The national map from far out: a square is far larger than the surroundings of a radar there, so each of the lands outside the lower 48 has one map as well. The first one that a place lies in counts
const LANDS = [US, ...[['ak', -176, 50, -126, 72, 260], ['hi', -164, 15, -151, 26, 120], ['pr', -90, 10, -60, 25, 200], ['gu', 140, 9, 150, 18, 100]].map(([id, ...b]) => ({ id, us: false, win: box(...b) }))];
export const landAt = (lat, lon) => LANDS.find(L => within(L.win, X(lon), Y(lat))) || US;
// The ones that the echoes of a square are in. v: how strong they are, n by n points, z/x/y: which square
export function landsIn(v, n, z, x, y) { const w = 2 ** z, has = new Set(); for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) if (v[k] > 1) { const L = LANDS.find(L => within(L.win, (x + (i + .5) / n) / w, (y + (j + .5) / n) / w)); if (L) has.add(L); } return LANDS.filter(L => has.has(L)); }
export function zoneOf(lat, lon) {
  if (lat > 24 && lat < 50 && lon > -125.5 && lon < -66) return US; const id = lat.toFixed(1) + ',' + lon.toFixed(1); let z = zones.get(id);
  if (!z) { const h = 4.6, w = Math.min(20, h / Math.cos((Math.abs(lat) + h) * Math.PI / 180)); zones.set(id, z = { id, us: false, win: box(lon - w, lat - h, lon + w, lat + h, 120) }); } return z;
}
export const since = zone => zone.us ? FROM.hrrr.since : FROM.gfs.since;

// The files that may have what is wanted for hour t, best first. now: the time it is.
export function files(k, t, now = Date.now()) {
  const m = FROM[k], step = m.every * H, at = Math.round(t / m.step / H) * m.step * H, L = []; if (t < m.since) return L;
  for (let run = Math.floor(Math.min(at - H, now - m.lag * MIN) / step) * step, n = 0; n < m.tries; n++, run -= step) L.push({ run, h: (at - run) / H, url: m.url(run, (at - run) / H) }); return L;
}
export const ROOM = GB > 4 ? 14 : 9, load = z => z.us ? 1 : .1;      // maps of the lower 48 in memory, about 3 MB each and almost as much again on the graphics chip. The longest loop of a past storm needs 13. load: what one counts for, for the others are small
const gone = e => /^HTTP (403|404)/.test(e && e.message);

export class Falls extends EventTarget {
  constructor() { super(); this.maps = new Map(); this.wait = new Map(); this.id = 0; }
  emit(t, d) { this.dispatchEvent(new CustomEvent(t, { detail: d })); }

  worker(msg, tr) {
    this.w = this.w || (async () => {
      const src = await Promise.all(['grid', 'j2k', 'grib', 'ptypelogic', 'ptype-worker'].map(n => file(`js/${n}.js`, 'text'))), w = new Worker(URL.createObjectURL(new Blob([src.join('\n')], { type: 'text/javascript' })));
      w.onmessage = ({ data: { id, r, err } }) => { const p = this.wait.get(id); this.wait.delete(id); if (p) err ? p[1](new Error(err)) : p[0](r); }; w.onerror = e => { for (const p of this.wait.values()) p[1](new Error(e.message || 'The worker stopped')); this.wait.clear(); this.w = null; }; return w;
    })().catch(e => { this.w = null; throw e; });
    return this.w.then(w => new Promise((ok, no) => { const id = ++this.id; this.wait.set(id, [ok, no]); w.postMessage({ id, ...msg }, tr); }));
  }

  // The messages of the best file there is for hour t, or null if none of them exists.
  async get(k, t) {
    let bad = null;
    for (const { url } of files(k, t)) try {
      const L = pick(readIndex(await net(url + '.idx', { as: 'text', cache: KEPT, timeout: 15000 })), FROM[k].want); if (!L) continue;
      return await Promise.all(requests(L).flatMap(g => g.cuts.map(([a, b]) => ({ a, b, g }))).map(({ a, b }) => net(url, { as: 'buffer', range: [a, b], cache: KEPT, timeout: 30000 })));
    } catch (e) {      // One file that does not come may be bad luck, two are a bad line. But the phone's app cannot tell a missing file from a bad line, and the archive has gaps: for a past storm look through all of them.
      if (gone(e)) continue; const two = !!bad; bad = bad || e; if (navigator.onLine === false || /abort|time/i.test(`${e.name} ${e.message}`) || two && Date.now() - t < 864e5) break;
    }
    if (bad) throw bad; return null;
  }
  async make(z, t) {
    const no = e => ({ e }), [f, a] = await Promise.all([z.us ? this.get('hrrr', t).catch(no) : null, z.us ? this.get('rap', t).catch(no) : null]); let flags = f && !f.e ? f : null, air = a && !a.e ? a : null, bad = f && f.e || a && a.e;
    if (!air) try { air = await (this.turn = (this.turn || Promise.resolve()).catch(() => 0).then(() => this.get('gfs', t))); } catch (e) { bad = bad || e; }
    if (!flags && !air) throw bad || new Error('No model file for this hour');
    const L = [...flags || [], ...air || []], r = await this.worker({ win: z.win, files: L }, L.map(b => b.buffer)); return { ...r, z, win: z.win, t, half: !!bad };      // half: something did not come that should be there
  }

  // The map of an hour, if it is there. If not, it is on its way from now on, unless that has just failed.
  hour(z, t) {
    const id = z.id + t; let m = this.maps.get(id); const now = Date.now();
    if (m) { this.maps.delete(id); this.maps.set(id, m); }          // used last
    else { this.maps.set(id, m = { t, z, after: 0, n: 0 }); this.trim(); }
    if (!m.p && (!m.map || m.map.half) && now > m.after) {
      m.p = this.make(z, t).then(r => { const old = m.map; m.map = r; m.fail = null; m.after = r.half ? now + 3e5 : 1 / 0; if (old) this.emit('free', old); }, e => { m.fail = e; m.after = Date.now() + Math.min(12e4, 8e3 * 2 ** m.n++); })
        .then(() => { m.p = null; this.emit('change'); });
    }
    return m;
  }
  trim() { let all = 0; for (const m of this.maps.values()) all += load(m.z); for (const [id, m] of this.maps) { if (all <= ROOM) break; if (m.p) continue; all -= load(m.z); this.maps.delete(id); if (m.map) this.emit('free', m.map); } }

  // What falls at time t: two maps and how far t is from the one to the other. While only one of the two is there, that one. Null: none yet.
  at(z, t) {
    const a = Math.floor(t / H) * H, f = (t - a) / H, A = this.hour(z, a).map, B = f ? this.hour(z, a + H).map : A; return A || B ? { a: A || B, b: B || A, f: A && B ? f : 0, all: !!(A && B) } : null;
  }
  // The same, but waits for it. Fails if it does not come.
  async whole(z, t) {
    for (let n = 0; ; n++) {
      const q = this.at(z, t); if (q && q.all) return q; const L = [0, 1].map(k => this.maps.get(z.id + (Math.floor(t / H) + k) * H)).filter(m => m && !m.map); if (q && !L.some(m => m.p)) return q;
      if (n > 1 || !L.some(m => m.p)) throw L[0].fail || new Error('No model file for this hour'); await Promise.all(L.map(m => m.p));
    }
  }
  // 'here', 'loading' or 'lost', for the line of text above the map.
  state(z, t) { if (this.at(z, t)) return 'here'; const a = Math.floor(t / H) * H; return [a, a + H].some(h => (this.maps.get(z.id + h) || {}).p) ? 'loading' : 'lost'; }
  again() { for (const m of this.maps.values()) if (!m.p && !m.map) { m.after = 0; m.n = 0; } this.emit('change'); }

  // What falls at a place: one of the kinds of ptypelogic.js, 0 if it is not known.
  kind(z, t, lat, lon) { const q = this.at(z, t); return q ? kindAt(q, X(lon), Y(lat)) : 0; }
}

// The kind at a point of the web map of the world, between the four points of the map around it and between the two hours.
export function kindAt({ a, b, f }, x, y) {
  const { x0, y0, s, nx, ny } = a.win, u = Math.max(0, Math.min(nx - 1.001, (x - x0) / s)), v = Math.max(0, Math.min(ny - 1.001, (y - y0) / s)), i = Math.floor(u), j = Math.floor(v), p = u - i, q = v - j, o = (j * nx + i) * 4, w = [(1 - p) * (1 - q), p * (1 - q), (1 - p) * q, p * q], O = [o, o + 4, o + nx * 4, o + nx * 4 + 4]; let R = 0, I = 0, S = 0, K = 0;
  for (const [m, g] of [[a.data, 1 - f], [b.data, f]]) if (g) for (let k = 0; k < 4; k++) { const e = w[k] * g, z = O[k]; R += m[z] * e; I += m[z + 1] * e; S += m[z + 2] * e; K += m[z + 3] * e; }
  return K < 128 ? 0 : kindOf(R, I, S);
}

// ---- the national map ----
// A tile of the national radar comes as a picture. These are its 255 colours, from -32 dBZ on in steps of a half, three bytes each: the table in the pictures of the Iowa Environmental Mesonet.
const TABLE = 'AAAAhXGPhXKPhnONh3WLh3aLiHeJiXmHiXqHinuFi32Ei36EjH+CjYGAjYKAjoN+j4R8j4V8kId7kYh5kYl5kot3k411lpFTmJRXm5dbnZpgoJ1ko6BopaNtqKZxqql2rax6sK9+srKDt7iMuruQvb6Uv8GZwsSdxMeix8qmys2qzNCv0tS0z9K0ycy0xsm0w8e0wMS0vcG0ub60tru0s7m0sLa0rbO0qrC0pKu0oKi0naW0mqK0l6C0lJ20kZq0lJu1kJi0jJWziJKygIywfImveIaudIOscICrbH2qZ3mpY3aoX3OnW3CmV22kT2eiS2ShR2GgQ16fQVueQ2GiRWimSG+qSnauTX2yT4S2UYu7VpnDWZ/HW6bLXq3PYLTUYrvYZcLcZ8ngatDkb9boaNbXWdazUtaiS9aQQ9Z+PNZtNdZbEdUYEdEXEM0XEMgWEMQWD7wVD7cUDrMUDq8TDqsTDaYSDaISDZ4RDJkRDJUQDJEQC4gPC4QOCoAOCnwNCncNCXMMCW8MCWsLCGYLCGIKCV4JMnMIRn0IW4gHb5IHhJ0GmKgGrbIFwb0F1scE6tIE/+IA/9gA/9MA/84A/8kA/8QA/8AA/7sA/7YA/7EA/6wA/6cA/6IA/5kA/5QA/48A/4oA/4UA/4AA/wAA+AAA8QAA6gAA4wAA1QAAzQAAxgAAvwAAuAAAsQAAqgAAowAAmwAAlAAAjQAAfwAAeAAAcQAA//////X//+r//9///9T//8n//77//7P//53//5L//3X//Gv9+WD69lb380v08EDx7Tbv6ivs5yDp4QvjsgD/rAD8pAD3mwD0kwDviADqgwDoeQDicgDdaQDbBezwBevwBerwBd3gBdzgBdvgBc3QBczQBL3ABLzABLvABK6wBK2wBJ6gBJ2gBJygA46QA42QA4yQA36AA32AA29wA25wA21wAl9gAl5gAk9QAk5QAk1QAj9AAj5AAj1AATAwAS8wASAgAR8gAR4gOme1Oma1OmW1OmS1OmO1OmK1';
let known = null;
export function dbzOf(c) {
  if (!known) { const s = atob(TABLE); known = new Map(); for (let i = 1; i < 256; i++) { const [r, g, b] = [0, 1, 2].map(k => s.charCodeAt(i * 3 + k)); known.set(r | g << 8 | b << 16, { r, g, b, v: i / 2 - 32.5 }); } }
  let m = known.get(c); if (m) return m.v; const r = c & 255, g = c >> 8 & 255, b = c >> 16 & 255; let best = 1e9;      // some browsers blur what a page reads from a picture a little: then the nearest colour
  for (const q of known.values()) { const e = (q.r - r) ** 2 + (q.g - g) ** 2 + (q.b - b) ** 2; if (e < best) { best = e; m = q; } } known.set(c, { ...m, r, g, b }); return m.v;
}
// Far from all precipitation of NOAA's model most echoes are birds, insects or the ground, and on some nights they fill the map. A new storm the model does not have shows as soon as it is strong. In km and dBZ. tools/ptype/README.md has the numbers.
const FAR = 50; export const STRONG = 35;
export function stray({ a, b }, x, y) {
  if (!a.near || !b.near) return false; const { x0, y0, s, nx, ny } = a.win, i = Math.round((x - x0) / s), j = Math.round((y - y0) / s); if (i < 0 || j < 0 || i >= nx || j >= ny) return false; const k = j * nx + i; return Math.min(a.near[k], b.near[k]) > FAR;
}
// Paints it again by what falls. p: the pixels (one number each), n: how many in a row, z/x/y: which tile, q: from Falls.whole(), one or several for different lands, or null if it is not known. Echoes weaker than floor are left out: most of them are no weather.
// vals: how strong the echoes are, in the numbers of nation-worker.js (v / 2 - 33 dBZ, 0 for none), if that is known already and p is still empty.
export function repaint(p, n, z, x, y, q, floor, vals) {
  const T = table('TYPE'), L = new Uint32Array(lut('TYPE').buffer), w = 2 ** z, Q = [q].flat().filter(Boolean), one = Q.length < 2 && Q[0];
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    const c = p[k], v = vals ? vals[k] > 1 ? vals[k] / 2 - 33 : -99 : c >>> 24 ? dbzOf(c & 0xffffff) : -99; if (v < floor) { p[k] = 0; continue; }
    const X = (x + (i + .5) / n) / w, Y = (y + (j + .5) / n) / w, q = one ? within(one.a.win, X, Y) && one : Q.find(q => within(q.a.win, X, Y)); if (q && v < STRONG && stray(q, X, Y)) { p[k] = 0; continue; }
    p[k] = L[(q ? kindAt(q, X, Y) : 0) * N + Math.max(0, Math.min(N - 1, Math.floor((v - T.min) / (T.max - T.min) * N)))];
  }
  return p;
}

// The same for one place: the kind, or -1 where nothing is drawn
export function fallAt(q, lat, lon, v, floor) { const x = X(lon), y = Y(lat), W = q && q.a.win; return v < floor || q && v < STRONG && stray(q, x, y) ? -1 : q && within(W, x, y) ? kindAt(q, x, y) : 0; }

// ---- the key ----
// One strip for each kind, from weak to strong. mark: a kind and a value to point at.
export const KEY = [1, 2, 3, 4, 5], span = k => [TYPES[k].at[0] - 6, TYPES[k].at[4] + 3];
export function drawFalls(g, w, kinds = KEY) {
  const q = w / kinds.length, T = table('TYPE'), L = lut('TYPE'); g.clearRect(0, 0, w, 30); g.font = '500 13px "Barlow Condensed"'; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  kinds.forEach((k, n) => {
    const [a, b] = span(k), e = q - (n < kinds.length - 1 ? 5 : 0); g.save(); g.beginPath(); g.roundRect(n * q, 0, e, 10, 5); g.clip(); g.fillStyle = '#ffffff12'; g.fillRect(n * q, 0, e, 10);
    for (let x = 0; x < e; x++) { const o = (k * N + Math.floor((a + (x + .5) / e * (b - a) - T.min) / (T.max - T.min) * N)) * 4; g.fillStyle = `rgba(${L[o]},${L[o + 1]},${L[o + 2]},${L[o + 3] / 255})`; g.fillRect(n * q + x, 0, 1.2, 10); }
    g.restore(); g.fillStyle = '#a9b8b6'; g.fillText(TYPES[k].n, n * q + 1, 26);
  });
}
// Where in that key a value is, from 0 to 1.
export const spot = (k, v, kinds = KEY) => { const [a, b] = span(k); return (Math.max(0, kinds.indexOf(k)) + Math.max(.03, Math.min(.92, (v - a) / (b - a)))) / kinds.length; };
