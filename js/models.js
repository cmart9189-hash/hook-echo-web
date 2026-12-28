// Forecast models: finds the newest runs in the public archives, fetches only the bytes that one map needs, has a worker unpack
// them and keeps the pictures. Also supplies the model wind for the particles.
//
// A run is one forecast, known by its start. Its hours are posted one by one, so the list of frames is put together from several
// runs, each hour from the newest that has it.
import './grid.js';
import './grib.js';
import { net, file, sleep, clamp } from './util.js';
import { FIELDS } from './modelfields.js';
import { sampleModel } from './modellayer.js';

const H = 36e5, MIN = 6e4, KEPT = 21600;                          // KEPT: seconds the phone may keep a file that never changes
const ROOM = 60e6, FEW = 12e6, LOOP = 4e7;                        // bytes of pictures in memory, and once the tab is left; bytes to download for a loop on a metered line
const BIG = 1.25e6, GAP = 48e3, BAND = 120;                       // see requests(); rows of the HRRR's 10 m wind fetched together
const pad = (n, w = 2) => String(n).padStart(w, '0'), hour = t => new Date(t).getUTCHours(), hh = t => pad(hour(t)), day = t => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
const upTo = (end, step = 1, from = 0) => { const L = []; for (let h = from; h <= end; h += step) L.push(h); return L; };
const last = L => L[L.length - 1];

// ---- what there is, and where ----
// Which messages make a map: patterns for lines of the index, which read NAME:level:time (NOAA) or name:level (ECMWF).
const minutes = (P, h) => P.map(r => new RegExp(r.source.replace(NOW, ':') + h * 60 + ' min fcst'));             // the same lines as they read in files with half hours
const re = (...L) => L.map(s => new RegExp('^' + s)), only = (o, L) => Object.fromEntries(L.split(' ').map(k => [k, o[k]]));
const uv = l => re(`UGRD:${l}:`, `VGRD:${l}:`), euv = l => re(`u:${l}$`, `v:${l}$`);
const NOW = ':(anl|\\d+ hour fcst)', SUM = ':0-\\d+ (hour|day) acc', SKY = ':entire atmosphere[^:]*';
const NOAA = {
  refc: re('REFD:1000 m above ground' + NOW), ptype: re(...['PRATE', 'CRAIN', 'CSNOW', 'CFRZR', 'CICEP'].map(n => n + ':surface' + NOW)), snow: re('ASNOW:surface' + SUM), rain: re('APCP:surface' + SUM),
  temp: re('TMP:2 m above ground:'), dew: re('DPT:2 m above ground:'), wind: uv('10 m above ground'), gust: re('GUST:surface:'), cape: re('CAPE:surface:'),
  srh: re('HLCY:1000-0 m above ground:'), uh: re('MXUPHL:5000-2000 m above ground:'), shear: re('VUCSH:0-6000 m above ground:', 'VVCSH:0-6000 m above ground:'),
  w850: uv('850 mb'), w500: uv('500 mb'), w250: uv('250 mb'), pres: re('MSLMA:mean sea level:'), cloud: re('TCDC' + SKY + NOW), pwat: re('PWAT' + SKY),
};
const EURO = {
  snow: re('sf:sfc'), rain: re('tp:sfc'), temp: re('2t:sfc'), dew: re('2d:sfc'), wind: re('10u:sfc', '10v:sfc'),
  w850: euv(850), w500: euv(500), w250: euv(250), pres: re('msl:sfc'), cloud: re('tcc:sfc'),
};
// The lines of a NOAA index that any of the above may want. A GFS index has 743.
const NAMES = /^(REFD:1000 m|PRATE|CRAIN|CSNOW|CFRZR|CICEP|ASNOW|APCP|TMP:2 m|DPT:2 m|GUST|CAPE|HLCY|MXUPHL|V[UV]CSH|MSL|PRMSL|TCDC|PWAT|[UV]GRD:(10 m|80 m|(925|850|700|500|250) mb))/;
const noaaWind = l => uv({ '10m': '10 m above ground', '80m': '80 m above ground' }[l] || l + ' mb');
const euroWind = l => l === '10m' ? EURO.wind : l === '80m' ? re('100u:sfc', '100v:sfc') : euv(l);

const s3 = b => `https://${b}.s3.amazonaws.com/`, TEN = 'Counts ten inches of snow for each inch of water.';
const usual = { index: u => u + '.idx', cut: '.idx', names: NAMES, air: noaaWind, how: 'flags' };
const euro = dir => ({
  base: 'https://ecmwf-open-data.storage.googleapis.com/', stem: t => `${day(t)}/${hh(t)}z/${dir}/0p25/oper/${day(t)}${hh(t)}0000-`, file: h => h + 'h-oper-fc.grib2',
  index: u => u.replace(/grib2$/, 'index'), key: /-(\d+)h-oper-fc\.(?:grib2|(index))$/, cut: '.index', names: null, air: euroWind,
});
// stem + file(hour) is the data and index(url) its index; key is how both look in a listing of the archive, cut makes that shorter.
// every, main: hours from run to run, and between those that go furthest. lag, done: minutes from the start of a run until its
// first hours and its last are usually out. steps: the hours used. late: fields with nothing at hour 0. since: the first day kept.
// list: how to list a run, if not by its stem.
const ALL = [
  {
    ...usual, id: 'hrrr', n: 'HRRR', long: 'NOAA, 3 km, every hour', about: 'The sharpest look at storms over the next day or two. Lower 48 states only.',
    base: s3('noaa-hrrr-bdp-pds'), stem: t => `hrrr.${day(t)}/conus/hrrr.t${hh(t)}z.wrfsfcf`, file: h => pad(h) + '.grib2', key: /wrfsfcf(\d\d)\.grib2(\.idx)?$/,
    every: 1, main: 6, lag: 50, done: 120, steps: h => upTo(h % 6 ? 18 : 48), late: 'ptype snow rain uh', since: Date.UTC(2014, 6, 30, 18), get: NOAA, bands: true,
    // Half hours for the maps that look like radar. NOAA has them in files of their own, each with the four quarters of the hour before it.
    list: t => `hrrr.${day(t)}/conus/hrrr.t${hh(t)}z.wrfs`,
    half: { fields: ['refc', 'ptype'], steps: upTo(7.5, 1, .5), stem: t => `hrrr.${day(t)}/conus/hrrr.t${hh(t)}z.wrfsubhf`, file: h => pad(Math.ceil(h)) + '.grib2', key: /wrfsubhf(\d\d)\.grib2(\.idx)?$/ },
  },
  {
    ...usual, id: 'rrfs', n: 'RRFS', long: 'NOAA, 3 km, every 3 hours', about: 'NOAA’s newest storm model, out to three and a half days. Lower 48 states only.',
    base: s3('noaa-rrfs-ops-pds'), stem: t => `rrfs.${day(t)}/${hh(t)}/rrfs.t${hh(t)}z.2dfld.3km.f`, file: h => pad(h, 3) + '.conus.grib2', key: /3km\.f(\d{3})\.conus\.grib2(\.idx)?$/, cut: '.ak',
    every: 3, main: 6, lag: 70, done: 240, steps: h => upTo(h % 6 ? 18 : 84), late: 'snow rain uh', since: Date.UTC(2026, 7, 12),
    get: { ...only(NOAA, 'refc ptype snow rain temp dew wind gust cape srh uh shear cloud pwat'), pres: re('MSLET:mean sea level:') },
  },
  {
    ...usual, id: 'gfs', n: 'GFS', long: 'NOAA, 28 km, every 6 hours', about: 'The whole world, out to 16 days.', lite: true,      // lite: also comes with half the detail, for metered lines
    base: s3('noaa-gfs-bdp-pds'), stem: (t, lite) => `gfs.${day(t)}/${hh(t)}/atmos/gfs.t${hh(t)}z.pgrb2.0p${lite ? 50 : 25}.f`, file: h => pad(h, 3), key: /0p[25][05]\.f(\d{3})(\.idx)?$/,
    every: 6, main: 6, lag: 205, done: 330, steps: () => [...upTo(240, 3), ...upTo(384, 12, 252)], late: 'rain', since: Date.UTC(2021, 2, 23),
    get: { ...only(NOAA, 'refc ptype rain temp dew wind gust cape w850 w500 w250 cloud pwat'), srh: re('HLCY:3000-0 m above ground:'), pres: re('PRMSL:mean sea level:') },
    notes: { srh: 'Counts the lowest 3 km. The HRRR and RRFS count 1 km.' },
  },
  {
    ...euro('ifs'), id: 'ecmwf', n: 'ECMWF', long: 'Europe, 28 km, every 6 hours', about: 'The European model, often the most accurate a few days out. The whole world, out to 15 days.',
    every: 6, main: 12, lag: 350, done: 470, steps: h => h % 12 ? upTo(144, 3) : [...upTo(144, 3), ...upTo(360, 6, 150)], late: 'snow rain gust', since: Date.UTC(2024, 2, 1),
    get: { ...EURO, ptype: re('tprate:sfc', 'ptype:sfc'), gust: re('10fg\\d*:sfc'), cape: re('mucape:sfc'), pwat: re('tcwv:sfc') }, how: 'codes',
    notes: { cape: 'For the most unstable air at any height, so often higher than in the other models.', gust: 'The strongest in the last hour. More than 4 days out, the strongest since the step before.', snow: TEN },
  },
  {
    ...euro('aifs-single'), id: 'aifs', n: 'ECMWF AI', long: 'Europe, 28 km, every 6 hours',
    about: 'The European center’s AI model, trained on decades of past weather. The whole world, out to 15 days.',
    every: 6, main: 6, lag: 320, done: 385, steps: () => upTo(360, 6), late: 'ptype snow rain', since: Date.UTC(2025, 1, 26),
    get: { ...EURO, ptype: re('tp:sfc', 'sf:sfc'), pwat: re('tcw:sfc') }, how: 'sums', back: 6,                                          // back: what fell is the difference from 6 hours before
    notes: { ptype: 'An average over the 6 hours before.', snow: TEN },
  },
];
const CHIPS = 'refc ptype snow rain temp dew wind gust cape srh uh shear w850 w500 w250 pres cloud pwat'.split(' '), TOTALS = ['snow', 'rain'];
export const MODELS = Object.fromEntries(ALL.map(m => [m.id, { ...m, late: m.late.split(' '), fields: CHIPS.filter(f => m.get[f]) }]));

// ---- the parts that need no network ----
// Which hours of a run are out: those whose data and index are both in a listing. half: what the files with half hours are called.
export function posted(xml, key, half = null) {
  const n = new Map(), note = (q, h) => n.set(h, n.get(h) | (q[2] ? 2 : 1));
  for (const [, k] of xml.matchAll(/<(?:Key|Prefix)>([^<]+)/g)) { const q = key.exec(k), p = !q && half && half.exec(k); if (q) note(q, +q[1]); else if (p) note(p, p[1] - .5); }
  return new Set([...n].filter(e => e[1] === 3).map(e => e[0]).sort((a, b) => a - b));
}
// The runs worth asking for, newest first: the last two, and of those that go furthest back to one that must be complete by now.
export function cycles(m, now) {
  const c = new Set(), newest = e => Math.floor((now - m.lag * MIN) / (e * H)) * e * H; let t = newest(m.every); c.add(t); c.add(t - m.every * H);
  for (t = newest(m.main); c.add(t), now - t < m.done * MIN; t -= m.main * H);
  return [...c].sort((a, b) => b - a);
}
// Frames from runs ({ t: start, steps: hours planned, have: a Set of hours posted }, newest first), each time from the newest run
// that has it. first, back: the first hour a field exists at, and how many hours earlier it needs as well. one: totals since the
// start cannot be mixed, so all come from the newest run that is out to its far end. from: the last frame before this comes first.
// half: with the half hours of runs that have them.
export function merge(runs, { first = 0, back = 0, one = false, from = -Infinity, half = false } = {}) {
  if (one) {
    const far = Math.max(...runs.map(r => last(r.steps))), reach = r => r.t + Math.max(-1, ...[...r.have].filter(Number.isInteger)) * H;
    const r = runs.find(r => last(r.steps) === far && r.have.has(far)) || runs.reduce((a, b) => a && reach(a) >= reach(b) ? a : b, null); runs = r ? [r] : [];
  }
  const out = new Map(), newer = [];
  for (const r of runs) {
    const S = (half && r.half ? [...r.steps, ...r.half].sort((a, b) => a - b) : r.steps).filter(h => h >= first), L = S.filter(h => r.have.has(h) && (!back || h <= back || r.have.has(h - back))).map(h => r.t + h * H); if (!L.length) continue;
    // Within the span of a newer run an older one only fills holes. Otherwise the far end, where steps are long, would jump from run to run.
    for (const t of L) if (!out.has(t) && !newer.some(s => t > s.a && t < s.b && !s.plan.has(t))) out.set(t, { t, run: r.t, hour: (t - r.t) / H });
    newer.push({ a: L[0], b: last(L), plan: new Set(S.map(h => r.t + h * H)) });
  }
  const L = [...out.values()].sort((a, b) => a.t - b.t); let i = 0; while (i + 1 < L.length && L[i + 1].t <= from) i++;
  return L.slice(i);
}
// An index as [{ a, b, s }]: first and last byte of a message ('' = to the end of the file) and what it is. names: keep only these.
export function readIndex(text, names = null) {
  const L = [];
  for (const l of text.split('\n')) {
    if (l[0] === '{') {
      try { const q = JSON.parse(l); L.push({ a: q._offset, b: q._offset + q._length - 1, s: `${q.param}:${q.levelist || q.levtype}` }); } catch { /* a line cut short */ }
      continue;
    }
    const p = l.split(':'); if (p.length > 5) L.push({ a: +p[1], b: null, s: p.slice(3).join(':') });
  }
  for (let k = L.length - 1, was = null, end = ''; k >= 0; k--) {     // NOAA: a message ends where the next one starts
    const m = L[k]; if (m.b !== null) continue; if (was !== null && m.a < was) end = was - 1; m.b = end; was = m.a;
  }
  return names ? L.filter(m => names.test(m.s)) : L;
}
export const pick = (L, want) => { const P = want.map(r => L.find(m => r.test(m.s))); return P.every(Boolean) ? P : null; };
// Messages as requests: near neighbours together, big ones in parts so that several connections share the work.
// -> [{ a, b, cuts: [[from, to], ...] }]
export function requests(P) {
  const G = [];
  for (const { a, b } of [...P].sort((x, y) => x.a - y.a)) {
    const g = last(G); if (!g || g.b !== '' && a > g.b + GAP) G.push({ a, b }); else if (g.b !== '' && (b === '' || b > g.b)) g.b = b;
  }
  for (const g of G) {
    const n = g.b === '' ? 1 : Math.ceil((g.b - g.a + 1) / BIG), w = Math.ceil((g.b - g.a + 1) / n);
    g.cuts = n < 2 ? [[g.a, g.b]] : upTo(n - 1).map(k => [g.a + k * w, Math.min(g.b, g.a + k * w + w - 1)]);
  }
  return G;
}
// Which bands of rows a window needs. Looks at every 4th node and allows for what may lie between two of them.
export function bands(g, { x0, y0, s, nx, ny }) {
  const some = n => { const L = upTo(n - 1, 4); if (last(L) < n - 1) L.push(n - 1); return L; }, P = []; let gap = 1, a = Infinity, b = -Infinity;
  const lat = some(ny).map(j => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y0 + j * s)))) * 180 / Math.PI);
  for (const i of some(nx)) {
    let was = null; for (const la of lat) { const p = GRID.ij(g, (x0 + i * s) * 360 - 180, la); if (was) gap = Math.max(gap, Math.abs(p[1] - was[1]), Math.abs(p[0] - was[0])); P.push(was = p); }
  }
  for (const [x, y] of P) if (x > -gap && x < g.nx + gap && y > -gap && y < g.ny + gap) { a = Math.min(a, y); b = Math.max(b, y); }
  return a > b ? [] : upTo(Math.floor(clamp(b + gap, 0, g.ny - 1) / BAND), 1, Math.floor(clamp(a - gap, 0, g.ny - 1) / BAND));
}

// ---- helpers ----
const halt = s => { if (s && s.aborted) throw s.reason; };
// A second try after a moment, unless the first ran out of time.
const again = async (f, signal) => { try { return await f(); } catch (e) { halt(signal); if (/^(Abort|Timeout)Error$/.test(e.name)) throw e; await sleep(700); halt(signal); return f(); } };
const nearest = (F, t) => F.reduce((b, f, k) => Math.abs(f.t - t) <= Math.abs(F[b].t - t) ? k : b, 0);
const buffers = parts => [...new Set(parts.map(p => p.buffer))];

class Frame {
  constructor(f, per = 1) { Object.assign(this, f, { per }); }        // per: steps an hour, for how finely note counts
  get note() { const h = Math.round((this.t - Date.now()) / H * this.per) / this.per; return h > 0 ? `+${h} h` : h ? `${-h} h ago` : 'now'; }
}

// Work that several may be waiting for. It is done once, called off when nobody waits any more, and the answer stays.
class Shared {
  constructor(most = Infinity) { this.m = new Map(); this.most = most; }
  async get(k, work, signal) {
    halt(signal); let s = this.m.get(k);
    if (!s) {
      const ctl = new AbortController(); s = { ctl, n: 0, done: false, p: work(ctl.signal) }; this.m.set(k, s);
      s.p.then(() => { s.done = true; for (const [q, o] of this.m) { if (this.m.size <= this.most) break; if (o.done) this.m.delete(q); } }, () => this.lose(k, s));
    }
    s.n++; let off;
    try {
      return await Promise.race([s.p, new Promise((_, no) => { off = () => no(signal.reason); if (signal) signal.addEventListener('abort', off, { once: true }); })]);
    } finally { if (signal) signal.removeEventListener('abort', off); if (!--s.n && !s.done) { this.lose(k, s); s.ctl.abort(); } }
  }
  lose(k, s) { if (this.m.get(k) === s) this.m.delete(k); }
}

class Pool {                                                      // two workers at most, started when first needed
  constructor() { this.ws = []; this.wait = new Map(); this.id = 0; }
  start() { return this.up = this.up || this.begin().catch(e => { this.up = null; throw e; }); }
  async begin() {
    const src = await Promise.all(['grid', 'grib', 'model-worker'].map(n => file(`js/${n}.js`, 'text')));
    const url = URL.createObjectURL(new Blob([src.join('\n')], { type: 'text/javascript' }));
    for (let i = 0; i < (navigator.hardwareConcurrency > 2 ? 2 : 1); i++) {
      const w = new Worker(url); w.busy = 0; this.ws.push(w);
      w.onmessage = e => { const p = this.wait.get(e.data.id); this.wait.delete(e.data.id); w.busy--; if (p) e.data.err ? p.no(new Error(e.data.err)) : p.ok(e.data.r); };
      w.onerror = e => { for (const [id, p] of this.wait) if (p.w === w) { this.wait.delete(id); w.busy--; p.no(new Error(e.message || 'The worker stopped')); } };
    }
  }
  least() { return this.ws.reduce((a, b) => b.busy < a.busy ? b : a); }
  call(w, op, args, tr = []) { return new Promise((ok, no) => { const id = ++this.id; this.wait.set(id, { ok, no, w }); w.busy++; w.postMessage({ id, op, ...args }, tr); }); }
}

export class Models extends EventTarget {
  constructor({ metered = false } = {}) {
    super(); Object.assign(this, { metered, model: null, field: null, frames: [], i: -1, cur: null, idle: true, on: false, gen: 0, dir: 1, moved: 0, misses: 0, size: 0, room: ROOM });
    this.at = null; this.chosen = 0; this.costs = new Map();      // the time somebody asked for, and when that was; bytes of one picture, by map
    this.pool = new Pool(); this.known = new Map(); this.index = new Shared(60);           // runs found, by model; indexes read
    this.pics = new Map(); this.jobs = new Map(); this.airs = new Map(); this.grids = new Map();       // pictures, downloads, winds
    this.bad = new Set(); this.none = new Set(); this.lost = new Set();                    // maps that failed just now; maps and files that do not exist
  }
  emit(t, detail) { this.dispatchEvent(new CustomEvent(t, { detail })); }
  // fail: it will not go on by itself. open() or go() tries again.
  status(text, frac = null, fail = false) { this.said = !!text; this.emit('status', { text, frac, fail }); }

  // ---- runs ----
  lite(m) { return !!(m.lite && this.metered); }
  url(m, run, h) { return m.base + (h % 1 ? m.half.stem(run) + m.half.file(h) : m.stem(run, this.lite(m)) + m.file(h)); }
  runsOf(m) { const id = m.id + this.lite(m); let K = this.known.get(id); if (!K) this.known.set(id, K = { R: new Map(), at: 0, list: [], p: null }); return K; }
  // The runs of a model, newest first. Those still coming in are looked up again when what we know is older than age (ms).
  runs(m, age = 9e4) { const K = this.runsOf(m); return K.p = K.p || this.search(m, K, age).finally(() => { K.p = null; }); }
  async search(m, K, age) {
    const now = Date.now(), T = cycles(m, now), far = last(m.steps(0));
    const look = async t => {
      const r = K.R.get(t) || { t, steps: m.steps(hour(t)), half: m.half ? m.half.steps : [], have: new Set(), at: 0 }; if (r.full || now - r.at < age || r.have.size && r.at > t + 3 * m.done * MIN) return;
      const u = `${m.base}?list-type=2&max-keys=1000&delimiter=${m.cut}&prefix=${(m.list || m.stem)(t, this.lite(m))}`;
      for (const cache of [KEPT, clamp(age / 1000, 1, 90)]) {                            // a copy that shows the whole run is good for hours, any other only for a moment
        let xml; try { xml = await again(() => net(u, { as: 'text', cache, timeout: 15000 })); } catch (e) { if (r.have.size) break; throw e; }      // an old list is better than none
        r.have = posted(xml, m.key, m.half && m.half.key); r.full = [...r.steps, ...r.half].every(h => r.have.has(h)); if (r.full) break;
      }
      r.at = now; K.R.set(t, r);
    };
    const L = T.map(look), whole = () => [...K.R.values()].some(r => r.have.has(far));
    const list = () => { K.at = now; return K.list = [...K.R.values()].filter(r => r.have.size).sort((a, b) => b.t - a.t); };
    const rest = async res => {
      if (res.every(r => r.status === 'rejected')) throw res[0].reason;
      for (let t = Math.floor(last(T) / (m.main * H)) * m.main * H, n = 0; n < 5 && !whole(); n++, t -= m.main * H) await look(t).catch(() => {});       // runs do go missing
      for (const t of K.R.keys()) if (t < now - 40 * H) K.R.delete(t);
      return list();
    };
    // One answer that hangs does not hold up the others: 2 seconds after the first run with something in it they will do, and the rest is added when it comes.
    const all = Promise.allSettled(L), some = new Promise(ok => L.forEach((p, k) => p.then(() => { const r = K.R.get(T[k]); if (r && r.have.size) setTimeout(ok, 2000); }, () => {})));
    const res = await Promise.race([all, some]); if (res) return rest(res);
    all.then(rest).then(() => { if (!this.idle && this.model && this.runsOf(MODELS[this.model]) === K) this.arrange(false, true); }, () => {}); return list();
  }

  // ---- what is on screen ----
  // Never fails: a problem is told through 'status'. The answer says whether there is anything to show.
  async open(model, field) {
    const m = MODELS[model] || MODELS.hrrr, now = Date.now(), gen = ++this.gen, K = this.runsOf(m); if (!m.fields.includes(field)) field = m.fields[0];
    const other = m.id !== this.model || field !== this.field, quick = now - K.at < 10 * MIN;
    if (this.at !== null && this.at < now - 90 * MIN && now - this.chosen > 30 * MIN) this.at = null;          // that time has gone by
    this.idle = false; this.bad.clear(); this.none.clear(); this.misses = 0; this.model = m.id; this.field = field; if (other) this.cur = null; this.pool.start().catch(() => {});
    if (quick) this.arrange(other); else if (other) { this.frames = []; this.i = -1; this.pump(); this.emit('frames'); this.emit('frame'); }
    if (!this.frames.length) this.status(`Finding the newest ${m.n} run`);
    let err = null; try { await this.runs(m, this.frames.length ? undefined : 0); } catch (e) { err = e; }
    if (gen !== this.gen) return false;
    this.arrange(other && !quick);
    const why = err ? `Could not reach the ${m.n} archive` : `No ${m.n} forecast is posted right now`;
    if (!this.frames.length) this.status(navigator.onLine === false ? 'You are offline' : why + '. Tap to try again', null, true);
    return this.frames.length > 0;
  }

  // Puts the frames in order after a change of model or field (other), or new hours. stay: keep the time on screen even if nobody chose it.
  arrange(other = false, stay = false) {
    const m = MODELS[this.model], now = Date.now(), old = this.frames[this.i], f = this.field;
    const how = { first: m.late.includes(f) ? 1 : 0, back: f === 'ptype' ? m.back : 0, one: TOTALS.includes(f), from: now - 45 * MIN, half: !!m.half && m.half.fields.includes(f) };
    const L = merge(this.runsOf(m).list, how).filter(q => !this.none.has(this.key(q))).map(q => new Frame(q, how.half ? 2 : 1));
    const t = this.at ?? (stay && old && L.length && old.t >= L[0].t ? old.t : now), i = L.length ? nearest(L, t) : -1;
    const list = other || L.length !== this.frames.length || L.some((q, k) => q.t !== this.frames[k].t || q.run !== this.frames[k].run);
    if (list) { this.frames = L; this.i = i; this.emit('frames'); }
    if (list || i !== this.i) { this.i = i; this.take(); this.emit('frame'); }
    this.pump();
  }
  key(f, model = this.model, field = this.field) { return [model, field, f.run / H, f.hour, this.lite(MODELS[model]) ? 'lite' : ''].join(); }

  go(i) {
    const n = this.frames.length; if (!n) return; i = clamp(Math.round(i), 0, n - 1);
    const now = performance.now(), quick = now - this.moved < 250; this.moved = now; this.idle = false; this.bad.clear();
    if (i !== this.i) this.dir = i < this.i ? -1 : 1; this.i = i; this.at = this.frames[i].t; this.chosen = Date.now();
    const here = this.take(); this.emit('frame'); clearTimeout(this.rest); if (!quick || here || this.on) return this.pump();
    this.stop(new Set([this.key(this.frames[i])])); this.rest = setTimeout(() => this.pump(), 120);        // in full swing: wait for a moment's rest
  }
  // Puts the wished picture on screen if it is in memory. True if it is there now.
  take() {
    const f = this.frames[this.i], k = f && this.key(f), pic = k && this.pics.get(k); if (!pic) return false;
    this.pics.delete(k); this.pics.set(k, pic); this.cur = { pic, frame: f, field: this.field, model: this.model }; return true;      // the last in the map is the last one used
  }
  get shown() { return this.cur; }
  ready(i) { const f = this.frames[i]; return !!f && this.pics.has(this.key(f)); }
  failed(i) { const f = this.frames[i], k = f && this.key(f); return !!k && this.bad.has(k) && !this.jobs.has(k); }                   // it failed, and nobody is fetching it
  retry() { this.bad.clear(); this.pump(); }
  get playing() { return this.on; }
  set playing(on) { if (this.on !== !!on) { this.on = !!on; this.pump(); } }

  // The frame that comes after i in a loop. On a metered line a loop leaves out the half hours, and hours too, so that all of it takes some 40 MB.
  get hop() { const c = this.metered && this.costs.get(this.model + this.field); return c ? clamp(Math.ceil(c * this.frames.filter(f => !(f.hour % 1)).length / LOOP), 1, 6) : 1; }
  next(i = this.i) { const F = this.frames; i += this.hop; while (this.metered && i < F.length && F[i].hour % 1) i++; return i < F.length ? i : 0; }

  // The number under a point of the picture on screen.
  value(lon, lat) { const c = this.cur, s = c && sampleModel(c.pic, lon, lat); return s ? { ...s, text: FIELDS[c.field].fmt(s.v, s.kind) } : null; }

  // Looks for newer runs. The time on screen stays.
  async refresh() {
    if (this.idle || !this.model) return; const gen = this.gen; this.bad.clear();
    try { await this.runs(MODELS[this.model]); } catch { /* the list we have still serves */ }
    if (gen === this.gen && !this.idle) this.arrange(false, true);
  }
  // The tab was left: stop loading and keep only a few pictures.
  drop() { this.idle = true; this.gen++; this.pump(); if (this.said) this.status(''); this.trim(FEW); }

  // ---- fetching pictures ----
  // The frames to have in memory, the most wanted first.
  wants() {
    const F = this.frames, n = F.length, L = this.idle || !n ? [] : [this.i];
    if (L.length && this.on) for (let k = 1; k < 5; k++) L.push(this.next(L[k - 1])); else if (L.length && !this.metered) L.push(this.i + this.dir);
    return [...new Set(L)].map(k => F[k]).filter(Boolean);
  }
  stop(keep) { for (const [k, j] of this.jobs) if (j.net && !keep.has(k)) { j.ctl.abort(); this.jobs.delete(k); } }
  pump() {
    clearTimeout(this.rest); const W = this.wants(), of = this.model + this.field, keep = new Set(W.map(f => this.key(f)));
    if (this.on && W.length) for (const [k, j] of this.jobs) if (j.of === of) keep.add(k);           // a loop comes round again: let those finish
    this.stop(keep); let busy = 0; for (const j of this.jobs.values()) if (j.net) busy++;
    W.forEach((f, n) => { const k = this.key(f); if (this.pics.has(k) || this.jobs.has(k) || this.bad.has(k) || n && busy >= (this.on ? 3 : 1)) return; busy++; this.load(f, k, of); });
    this.tell();
  }
  async load(f, key, of) {
    const m = MODELS[this.model], j = { of, ctl: new AbortController(), net: true, got: 0, all: 0 }; let fail = null; this.jobs.set(key, j);
    try { this.keep(key, await this.picture(m, this.field, f, j)); this.misses = 0; } catch (e) { if (j.ctl.signal.aborted) return; fail = e; j.ctl.abort(); this.bad.add(key); }
    if (this.jobs.get(key) === j) this.jobs.delete(key); if (this.idle) return;
    const now = this.frames[this.i], mine = now && this.key(now) === key, gone = fail && fail.gone;
    if (gone && of === this.model + this.field && ++this.misses < 5) { this.none.add(key); return this.arrange(false, true); }        // this hour has no such map: leave it out
    if (mine && this.take()) this.emit('frame');
    this.pump(); if (!mine || !fail) return;
    this.status(navigator.onLine === false ? 'You are offline' : gone ? `The ${m.n} files do not have this map right now` : `Could not load this ${m.n} map. Tap to try again`, null, true);
  }
  // Says so when the wished picture takes longer than a moment.
  tell() {
    const f = this.frames[this.i], k = f && !this.idle && this.key(f), j = k && this.jobs.get(k);
    if (!j) { clearTimeout(this.slow); this.slow = 0; if (this.said && f && !this.bad.has(k)) this.status(''); }
    else if (this.said) this.status(`Loading ${MODELS[this.model].n}`, j.all ? Math.min(1, j.got / j.all) : 0);
    else if (!this.slow) this.slow = setTimeout(() => { this.slow = 0; this.said = true; this.tell(); }, 250);
  }
  async picture(m, field, f, j) {
    const { signal } = j.ctl, pulse = { t: 0, tick: n => { j.got += n; this.tell(); } }, hours = field === 'ptype' && f.hour > m.back ? [f.hour, f.hour - m.back] : [f.hour];
    const L = await Promise.all(hours.map(async h => {
      const u = this.url(m, f.run, h), P = pick(await this.lines(m, u, signal), h % 1 ? minutes(m.get[field], h) : m.get[field]); if (!P) throw Object.assign(new Error('Not in this file'), { gone: true });
      for (const g of requests(P)) j.all += (g.b === '' ? 5e5 : g.b + 1 - g.a); return [u, P];
    })); if (!this.costs.has(m.id + field)) this.costs.set(m.id + field, j.all);
    const parts = (await Promise.all(L.map(([u, P]) => this.grab(u, P, signal, pulse)))).flat(); await this.pool.start(); halt(signal);
    j.net = false; this.pump();                                    // the next one may use the line now
    const r = await this.pool.call(this.pool.least(), 'pic', { field, how: m.how, hours: m.back, parts, pack: FIELDS[field].pack }, buffers(parts));
    const g = JSON.stringify(r.grid); if (!this.grids.has(g)) this.grids.set(g, r.grid); r.grid = this.grids.get(g); return r;       // one object for one grid: GRID keeps its sums with it
  }
  lines(m, url, signal, once = false) {
    let kept = KEPT; const get = s => net(m.index(url), { as: 'text', cache: kept, signal: s }).then(t => { const L = readIndex(t, m.names); if (L.length) return L; kept = 1; throw new Error('Not an index'); });
    return this.index.get(url, s => once ? get(s) : again(() => get(s), s), signal);
  }
  bytes(url, range, signal, pulse) { return again(() => net(url, { as: 'buffer', range, cache: KEPT, timeout: 30000, signal, pulse }), signal); }
  // The messages P from one file, each as a Uint8Array.
  async grab(url, P, signal, pulse) {
    const G = await Promise.all(requests(P).map(async g => {
      const B = await Promise.all(g.cuts.map(r => this.bytes(url, r, signal, pulse))); if (B.length < 2) return { a: g.a, b: B[0] };
      const b = new Uint8Array(B.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of B) { b.set(x, p); p += x.length; } return { a: g.a, b };
    }));
    return P.map(m => {
      const g = G.find(g => m.a >= g.a && m.a < g.a + g.b.length); if (!g) throw new Error('The file is cut short');
      return g.b.subarray(m.a - g.a, m.b === '' ? undefined : m.b + 1 - g.a);
    });
  }

  // ---- memory ----
  keep(key, pic) { pic.size = pic.d.data.byteLength + (pic.kinds ? pic.kinds.byteLength : 0); this.pics.set(key, pic); this.size += pic.size; this.trim(this.room); }
  trim(room) {
    const hold = new Set(this.wants().map(f => this.key(f))), n = this.frames.length, free = [...this.pics].filter(([k, p]) => !hold.has(k) && !(this.cur && this.cur.pic === p)).map(e => e[0]);
    if (this.on) {                                                // in a loop, first the one that comes round last
      const away = new Map(this.frames.map((f, k) => [this.key(f), (k - this.i + n) % n])), d = k => away.get(k) ?? 1e9; free.sort((a, b) => d(b) - d(a));
    }
    while (this.size > room && free.length) { const k = free.shift(), p = this.pics.get(k); this.pics.delete(k); this.size -= p.size; this.emit('free', p); }
  }

  // ---- wind for the particles ----
  // True wind on the nodes of win for the hour nearest to t: { ...win, u, v, q, t, run, hour, model, level }, or null if there is none.
  // q is 0 everywhere: nothing of it was measured. level: '10m', '80m' (from ECMWF 100 m) or 925, 850, 700, 500, 250 (mb). run: from this one if it can be.
  async wind(win, { model = this.model || 'hrrr', level = '10m', t = Date.now(), run = 0, signal } = {}) {
    const m = MODELS[model], miss = []; if (!m || !(t > 0)) return null;
    for (const c of await this.near(m, t, signal, run, /m$/.test(level))) {
      for (const l of level === '80m' ? [level, '10m'] : [level]) {
        const from = performance.now(); let r = null; try { const W = await this.air(m, l, c, win, signal); r = W && await this.pool.call(W.w, 'look', { key: W.key, win }); } catch {
          halt(signal); if (performance.now() - from > 15e3) return null;         // that was the line. The files of another run would not come either
          miss.push(this.url(m, c.run, c.hour)); break;
        }
        halt(signal); if (!r) continue;
        if (Date.now() - c.t > 12 * H) for (const u of miss) this.lost.add(u);       // the line works, so those files are really not there
        return { ...win, ...r, q: new Float32Array(win.nx * win.ny), t: c.t, run: c.run, hour: c.hour, model: m.id, level: l };
      }
    }
    return null;
  }
  // Which hours of which runs could have the wind at t, the best first: nearest in time, then of the run asked for, then the shortest forecast.
  // low: wind near the ground, which the files with half hours have too. They are used for a map of just that time.
  async near(m, t, signal, run, low) {
    if (t < m.since) return [];
    const step = m.steps(0)[1], most = Math.max(1.5, .75 * step) * H, off = c => Math.abs(c.t - t);
    const best = (L, n) => L.filter(c => off(c) <= most).sort((a, b) => off(a) - off(b) || (b.run === run) - (a.run === run) || a.hour - b.hour).slice(0, n);
    if (Date.now() - t < m.lag * MIN + (m.every + 1) * H) {
      const R = await this.runs(m, 6e5).catch(() => this.runsOf(m).list); halt(signal);
      const steps = r => low && t % H === H / 2 ? [...r.steps, ...r.half] : r.steps;
      return best(R.flatMap(r => steps(r).filter(h => r.have.has(h)).map(h => ({ t: r.t + h * H, run: r.t, hour: h }))), 3);
    }
    const L = [], v = Math.round(t / (step * H)) * step * H, e = m.every * H;       // longer ago every run was posted, so there is no need to look
    for (const x of [v - step * H, v, v + step * H]) for (let run = Math.floor(x / e) * e, n = 0; n < 3; n++, run -= e) L.push({ t: x, run, hour: (x - run) / H });
    return best(L.filter(c => c.run >= m.since && !this.lost.has(this.url(m, c.run, c.hour))), 6);
  }
  // One wind, in the worker that keeps it, with at least what win needs of it. null if the file does not have it.
  async air(m, level, c, win, signal) {
    const url = this.url(m, c.run, c.hour), key = level + ' ' + url, P = pick(await this.lines(m, url, signal, Date.now() - c.t > 12 * H), c.hour % 1 ? minutes(m.air(level), c.hour) : m.air(level)); if (!P) return null;
    // The HRRR's 10 m wind is big, but packed so plainly that rows can be cut out of it. No need for that if a map has just fetched all of it.
    const part = m.bands && level === '10m' && !this.pics.has(this.key(c, m.id, 'wind')); await this.pool.start();
    let W = this.airs.get(key); if (W) this.airs.delete(key); else W = { key, part, w: this.pool.least(), s: new Shared(), pulse: { t: 0, tick() {} } }; this.airs.set(key, W);
    for (const [k, o] of this.airs) { if (this.airs.size <= 4) break; this.airs.delete(k); this.pool.call(o.w, 'drop', { key: k }); }
    const send = (op, args, tr) => { if (this.airs.get(key) !== W) throw new Error('No longer kept'); return this.pool.call(W.w, op, { key, ...args }, tr); };
    const heads = W.part ? await W.s.get('heads', async s => {
      const h = (await Promise.all(P.map(p => this.bytes(url, [p.a, p.a + 599], s, W.pulse)))).map(b => GRIB.simple(b));
      if (!h[0] || !h[1]) return null;                            // before 2020 it is packed in a way that cannot be cut up
      await send('space', { g: h[0].grid }); return h;
    }, signal) : null;
    if (!heads) await W.s.get('all', async s => { const parts = await this.grab(url, P, s, W.pulse); await send('put', { parts }, buffers(parts)); }, signal);
    else await Promise.all(bands(heads[0].grid, win).flatMap(b => ['u', 'v'].map((c, i) => W.s.get(c + b, async s => {
      const h = heads[i], from = b * BAND, to = Math.min(from + BAND, h.ny), [x, y] = GRIB.rowRange(h, from, to), bytes = await this.bytes(url, [P[i].a + x, P[i].a + y], s, W.pulse);
      await send('rows', { c, h, from, to, bytes }, [bytes.buffer]);
    }, signal))));
    return W;
  }
}
