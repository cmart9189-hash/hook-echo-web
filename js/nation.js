// The national radar: finds out which pictures of which radars there are, gets them and has them drawn by workers (nation-worker.js has the how and why).
// What the map shows are squares with addresses of their own, mos://kind/time/z/x/y. Kinds: ref the reflectivity, type the same as plain values for the precipitation type, vel the velocity, wind the speed of the wind,
// top the echo tops, from another of NOAA's maps, map NOAA's own map of the echoes alone, which drive mode takes: one file for all of the country, so nothing can be missing in a part of it.
import { net, file, settings, web, metered, GB } from './util.js';
import { lut, table } from './palettes.js';

const MIN = 6e4, MRMS = 'https://noaa-mrms-pds.s3.amazonaws.com/', LAG = 13 * MIN;      // LAG: a scan older than this does not stand for a moment any more. In quiet weather a radar takes ten minutes for one
const L3 = ['', '.us-east-1', '.dualstack.us-east-1'].slice(0, web ? 3 : 1).map(k => `https://unidata-nexrad-level3.s3${k}.amazonaws.com/`), AT_ONCE = web ? 18 : 10;      // one archive under three names: a browser asks no name for more than six things at a time
const ZONES = { CONUS: [-130, 20, -60, 55], ALASKA: [-176, 50, -126, 72], HAWAII: [-164, 15, -151, 26], CARIB: [-90, 10, -60, 25], GUAM: [140, 9, 150, 18] };      // NOAA's maps: west, south, east, north
const PRODUCT = { ref: 'N0B', type: 'N0B', vel: 'N0G', wind: 'N0G' }, FOLD = (158 << 24 | 97 << 16 | 51 << 8 | 79) >>> 0;      // FOLD: the purple of range folded echoes, as on a single radar
const stamp = t => new Date(t).toISOString().slice(0, 19).split(/\D/), mosaic = q => ({ start: z => `${z}/${q}/`, at: (z, t) => { const [y, m, d, h, i, s] = stamp(t); return `${z}/${q}/${y}${m}${d}/MRMS_${q}_${y}${m}${d}-${h}${i}${s}`; }, time: /_(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.grib2\.gz$/ }), NAME = {
  zone: mosaic('SeamlessHSR_00.00'), tops: mosaic('EchoTop_18_00.50'),      // NOAA's maps of all radars: the echoes, and how high they reach (18 dBZ, in kilometers above sea level)
  radar: { start: k => k + '_', at: (k, t) => `${k}_${stamp(t).join('_')}`, time: /_(\d{4})_(\d\d)_(\d\d)_(\d\d)_(\d\d)_(\d\d)$/ },
};
// One radar of hills.json: pairs of letters around the circle from north, how far (k² / 13.2 km, 0 for no end) and for how many degrees
const AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'; export const unpack = s => (s.match(/../g) || []).flatMap(p => Array(AZ.indexOf(p[1])).fill(AZ.indexOf(p[0]) ** 2 / 13.2));
const colors = id => ({ L: new Uint32Array(lut(id).buffer), min: table(id).min, max: table(id).max });
// The edges of a square: west, south, east, north. And how much of it one of NOAA's maps covers, in square degrees
const edges = (z, x, y) => { const w = 2 ** z, lon = k => k / w * 360 - 180, lat = k => Math.atan(Math.sinh(Math.PI * (1 - 2 * k / w))) * 180 / Math.PI; return [lon(x), lat(y + 1), lon(x + 1), lat(y)]; };
const covers = (k, q) => { const [w, s, e, n] = ZONES[k]; return Math.max(0, Math.min(e, q[2]) - Math.max(w, q[0])) * Math.max(0, Math.min(n, q[3]) - Math.max(s, q[1])); };
export const zonesOf = (z, x, y) => { const q = edges(z, x, y); return Object.keys(ZONES).filter(k => covers(k, q) > 0); };

export class Nation {
  constructor(sites) { this.sites = sites; this.span = {}; this.lists = new Map(); this.moments = new Map(); this.jobs = new Map(); this.got = new Map(); this.wait = new Map(); this.line = []; this.busy = this.id = 0; this.bad = this.sour = 0; this.pulse = { t: 0 }; this.thin = new Set(); this.apart = new Set(); }
  // Did it work lately? After six squares in a row that could not be drawn, something else has to stand in for ten minutes.
  get fit() { return Date.now() - this.sour > 10 * MIN; }

  // ---- what there is ----
  // The files under a name from a time on: [[time, key], …], the oldest first. to: for which time they are wanted. A list tells all about a time that was three minutes ago when it was made. For a newer one it is made again after 40 seconds.
  async list(kind, k, from, to) {
    for (;;) {
      const now = Date.now(), name = kind + '/' + k; let q = this.lists.get(name); if (q && q.p) { await q.p; continue; } if (q && q.from <= from && (q.at > to + 3 * MIN || now - q.at < 4e4)) return q.L;
      const N = NAME[kind], more = !!q && q.from <= from, L = more ? q.L : [], after = more && L.length ? L[L.length - 1][1] : N.at(k, more ? q.from : from), base = kind === 'radar' ? L3[0] : MRMS; if (!q) this.lists.set(name, q = { from: 1 / 0, at: 0, L: [] });      // it knows nothing yet, and still nothing if the first request fails
      q.p = net(`${base}?list-type=2&max-keys=1000&prefix=${encodeURIComponent(N.start(k))}&start-after=${encodeURIComponent(after)}`, { as: 'text', timeout: 15000 }).then(x => {
        const F = [...x.matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => { const t = N.time.exec(m[1]); return t && [Date.UTC(+t[1], t[2] - 1, +t[3], +t[4], +t[5], +t[6]), m[1]]; }).filter(Boolean); if (!more) q.from = from; q.L = [...L, ...F]; q.at = now;
      }).finally(() => { q.p = null; });
      await q.p;
    }
  }
  // The latest of them for a time, or null. back: how old it may be
  static latest(L, t, back) { let b = null; for (const q of L) if (q[0] <= t + 3e4 && q[0] > t - back) b = q; return b && b[1]; }
  // n moments of a loop, the newest last: { t, url }. They are five minutes apart, on a metered line ten. The older ones stay the same from one time to the next, so nothing is asked for twice.
  async frames(kind, n) {
    const now = Date.now(), step = (metered() ? 10 : 5) * MIN, L = await this.list(Nation.maps(kind), 'CONUS', now - (n + 1) * step - 12 * MIN, now), last = L.length ? L[L.length - 1][0] : 0; if (now - last > 20 * MIN) throw new Error('NOAA has no new map');
    const T = [last], end = Math.floor((last - 3 * MIN) / step) * step; for (let k = 0; k < n - 1; k++) { const b = L.filter(q => q[0] <= end - k * step && q[0] > end - k * step - 4 * MIN).pop(); if (b) T.unshift(b[0]); }
    this.span[Nation.maps(kind)] = { first: T[0], last }; return T.map(t => ({ t, mos: kind, url: `mos://${kind}/${t}/{z}/{x}/{y}` }));
  }

  // ---- the workers ----
  // Each has all that belongs to its moments, so that a loop is drawn by all of them at the same time.
  start() {
    return this.up = this.up || (async () => {
      const [wasm, level2, code, hills] = await Promise.all([file('radar.wasm', 'arrayBuffer'), file('js/level2.js', 'text'), file('js/nation-worker.js', 'text'), file('hills.json')]), url = URL.createObjectURL(new Blob([level2, '\n', code], { type: 'text/javascript' })), n = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
      const sites = this.sites.map(s => { const [high, hide] = hills[s[0]] || []; return [[...s.slice(0, 5), high || s[5]], hide ? unpack(hide) : null]; }), most = (GB > 4 ? 270e6 : GB > 2 ? 150e6 : 80e6) / n;
      this.ws = Array.from({ length: n }, (_, i) => {
        const w = new Worker(url); w.onmessage = e => { const { id, r, err } = e.data, p = this.wait.get(id); this.wait.delete(id); if (p) err ? p[1](new Error(err)) : p[0](r); };
        w.onerror = e => { for (const [id, p] of this.wait) if (p[2] === i) { this.wait.delete(id); p[1](new Error(e.message || 'The worker stopped')); } }; return w;
      });
      await Promise.all(this.ws.map((_, i) => this.call(i, 'init', { wasm, sites, most, colors: { ref: colors('REF'), vel: colors('VEL'), wind: colors('WIND'), top: colors('TOP'), fold: FOLD } })));
    })().catch(e => { this.up = null; throw e; });
  }
  call(i, op, args, tr) { return new Promise((ok, no) => { const id = ++this.id; this.wait.set(id, [ok, no, i]); this.ws[i].postMessage({ id, op, ...args }, tr || []); }); }
  who(t) { return Math.round(t / (2 * MIN)) % this.ws.length; }
  // Everything known about a moment. scans: for each product the scan of each radar, null for none. lost: those that did not come, and when. They are asked for again after a quarter of a minute.
  moment(t, maps = 'zone') { const k = maps + t; let m = this.moments.get(k); if (!m) { this.moments.set(k, m = { zones: {}, scans: { N0B: {}, N0G: {} }, lost: new Map(), n: 0 }); if (this.moments.size > 60) this.moments.delete(this.moments.keys().next().value); } for (const [k, at] of m.lost) if (Date.now() - at > MIN / 4) { const [p, id] = k.split('/'); m.lost.delete(k); delete m.scans[p][id]; } return m; }

  // ---- getting the files ----
  // So many at a time. The others wait their turn, and give it up if by then nobody wants the file any more: whoever goes over the map quickly leaves dozens behind that would hold up the ones for the place where the map is now.
  async turn(f, want) {
    while (this.busy >= AT_ONCE) await new Promise(r => this.line.push(r)); const next = () => { const g = this.line.shift(); if (g) g(); }; if (![...want].some(s => !s || !s.aborted)) { next(); throw new DOMException('Nobody wants it', 'AbortError'); }
    this.busy++; try { return await f(); } finally { this.busy--; next(); }
  }
  // A file as it is. Two workers may want the same one. want: the signals of the squares that wait for it
  load(key, base, want) {
    let q = this.got.get(key); if (q) { for (const s of want) q.want.add(s); return q.p; } this.got.set(key, q = { want: new Set(want) }); const get = n => this.turn(() => net((base || L3[(this.id + n) % L3.length]) + key, { as: 'buffer', cache: 7200, timeout: web ? 20000 : 45000, pulse: this.pulse }), q.want), gone = e => e.name === 'AbortError' || /^HTTP 4/.test(e.message);
    q.p = get(0).catch(e => { if (gone(e) || navigator.onLine === false) throw e; return get(1); }); const drop = () => { if (this.got.get(key) === q) this.got.delete(key); }; q.p.then(() => setTimeout(drop, 3000), drop); return q.p;
  }
  // Into a worker with it, once
  bring(i, key, op, args, base, signal) {
    const id = [i, key, args.m].join(); let q = this.jobs.get(id); if (q) { q.want.add(signal); const f = this.got.get(key); if (f) f.want.add(signal); return q.p; }
    this.jobs.set(id, q = { want: new Set([signal]) }); return q.p = this.load(key, base, q.want).then(b => { const c = b.slice(); return this.call(i, op, { key, b: c, ...args }, [c.buffer]); }).finally(() => this.jobs.delete(id));
  }
  static maps(kind) { return kind === 'top' ? 'tops' : 'zone'; }      // which of NOAA's maps a kind takes
  begin(t, maps = 'zone') { const { first = t, last = 0 } = this.span[maps] || {}; return (t < last ? Math.min(t, first) : t) - LAG; }      // from when on the lists of files are needed: for the whole loop at once
  async zone(m, z, t, maps) { if (!m.zones[z]) m.zones[z] = Nation.latest(await this.list(maps, z, this.begin(t, maps), t), t, 9 * MIN); return m.zones[z]; }
  async scan(m, P, id, t) {
    try { m.scans[P][id] = Nation.latest(await this.list('radar', id.slice(1) + '_' + P, this.begin(t), t), t, LAG); } catch { m.scans[P][id] = null; m.lost.set(P + '/' + id, Date.now()); }
  }

  // ---- drawing ----
  // One square: { im: a picture } or, for the precipitation type, { v: a value for each point }, and on: how many radars drew it. The worker says what it lacks, and is asked again when that is there.
  // Where a radar did not answer, the ones around it fill in, and the square is kept in mind (thin), to be made anew later. With more of them missing than there, no square of the wind is made at all: an empty one would look like a day without weather.
  async tile(...a) { try { const r = await this.draw(...a); this.bad = 0; return r; } catch (e) { if (!e.apart && !(a[5] && a[5].aborted) && navigator.onLine !== false && ++this.bad > 5) { this.bad = 0; this.sour = Date.now(); } throw e; } }
  async draw(kind, t, z, x, y, signal) {
    await this.start(); const i = this.who(t), maps = Nation.maps(kind), m = this.moment(t, maps), P = PRODUCT[kind], n = Nation.points(kind), stop = () => { if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError'); }, Z = zonesOf(z, x, y), alone = kind === 'map' || kind === 'top' || z < 7 && P === 'N0B', q = edges(z, x, y), me = [kind, t, z, x, y].join('/');      // alone: NOAA's maps are all that is drawn
    const zones = (await Promise.all(Z.map(k => this.zone(m, k, t, maps).catch(e => { if (k === 'CONUS') throw e; return null; })))).filter(Boolean);
    // Where one of NOAA's maps did not come, its part of the square would look like a day without weather. With most of it missing there is no square, otherwise it is kept in mind as well. apart: the map of Alaska, Hawaii, Puerto Rico or Guam is missing. That is no reason to give up on the rest of the country, so those squares are kept in mind too.
    const short = () => { const L = Z.filter(k => !zones.some(key => key.startsWith(k + '/'))), area = K => K.reduce((a, k) => a + covers(k, q), 0); if (L.length && (!zones.length || alone && area(L) * 2 > area(Z))) { const apart = !L.includes('CONUS'); if (apart) this.apart.add(me); throw Object.assign(new Error('No map for this time'), { apart }); } return L.length > 0; }; this.apart.delete(me);
    for (let k = 0; k < 12; k++) {
      stop(); const poor = short(), r = await this.call(i, 'tile', { kind, z, x, y, n, zones, floor: settings.floor, scans: P ? m.scans[P] : {} }); if (r.p || r.v) { const gone = (r.off || []).filter(id => m.lost.has(P + '/' + id)).length; this.thin[gone || poor ? 'add' : 'delete'](me); if (r.wet && gone >= Math.max(1, r.on)) throw new Error('The radars are not answering'); return r.v ? { ...r, n } : { ...r, n, im: await createImageBitmap(new ImageData(new Uint8ClampedArray(r.p.buffer), n, n)) }; } stop();
      await Promise.all([...(r.maps || []).map(key => this.bring(i, key, 'map', {}, MRMS, signal).catch(e => { if (e.name === 'AbortError') return; if (key.startsWith('CONUS')) throw e; zones.splice(zones.indexOf(key), 1); })), ...(r.need || []).map(id => this.scan(m, P, id, t)),
        ...(r.load || []).map(key => this.bring(i, key, 'put', { m: r.m }, '', signal).then(() => { m.n++; }, e => { if (e.name === 'AbortError') return; const id = Object.keys(m.scans[P]).find(q => m.scans[P][q] === key); if (id) { m.scans[P][id] = null; m.lost.set(P + '/' + id, Date.now()); } }))]);
    }
    throw new Error('This square could not be drawn');
  }
  // How many points a square has to a side
  static points(kind) { return kind !== 'type' && (window.devicePixelRatio || 1) > 1.4 ? 384 : 256; }
  // What the map shows at a place: see probe() in the worker. null: not there yet. The workers of a small device cannot keep the files of a whole loop. What is gone by now is got once more, from the device itself as a rule, and then again() is called.
  async probe(kind, t, z, lat, lon, again) {
    const m = this.moments.get(Nation.maps(kind) + t), here = Object.keys(ZONES).filter(k => lon > ZONES[k][0] && lat > ZONES[k][1] && lon < ZONES[k][2] && lat < ZONES[k][3]); if (!this.ws || !m || here.length && !here.some(k => m.zones[k])) return null;      // without NOAA's map for that place nothing is known. That is not the same as no echo
    const i = this.who(t), w = 2 ** z, x = Math.floor((lon + 180) / 360 * w), y = Math.floor((.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / 2 / Math.PI) * w), zones = zonesOf(z, x, y).map(k => m.zones[k]).filter(Boolean), ask = () => this.call(i, 'probe', { kind, z, lat, lon, n: Nation.points(kind), zones, scans: PRODUCT[kind] ? m.scans[PRODUCT[kind]] : {} }), lacks = r => !!r && !!(r.maps || r.load), r = await ask(); if (!lacks(r)) return r;
    if (again && !this.filling) { this.filling = true; const fill = async (r, k) => { await Promise.all([...(r.maps || []).map(key => this.bring(i, key, 'map', {}, MRMS)), ...(r.load || []).map(key => this.bring(i, key, 'put', { m: r.m }, ''))]); const q = await ask(); if (!lacks(q)) again(); else if (k < 3) await fill(q, k + 1); }; fill(r, 0).catch(() => {}).finally(() => { this.filling = false; }); } return null;
  }
  // The wind of a moment for the particles, out of the scans that are there already. have: how many, to know when to ask again
  async flow(win, t) { return this.ws ? this.call(this.who(t), 'flow', { win, scans: this.moment(t).scans.N0G }) : null; }
  // Asks once more for all that did not come
  again() { for (const m of this.moments.values()) { for (const k of m.lost.keys()) { const [p, id] = k.split('/'); delete m.scans[p][id]; } m.lost.clear(); } this.sour = 0; }
  have(t) { const m = this.moments.get('zone' + t); return m ? m.n : 0; }
}
