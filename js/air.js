// The air around a storm, for how strong a tornado of it would be: how much energy it holds, how firmly a warm layer above lies on it like a lid, and how much the wind turns and grows with height. The radar
// sees none of it. The Storm Prediction Center puts it all into one number, the significant tornado parameter (STP). Here it comes from NOAA's RAP model, from its picture of the last full hour, every 13 km, about 0.4 MB for the whole country. It is loaded only
// when the AI marks something, and until it is there the strength goes by the radar alone (torlogic.js).
import './grid.js';
import { net, file } from './util.js';
import { readIndex, pick, requests } from './models.js';

const H = 36e5, MIN = 6e4, LAG = 46 * MIN, SINCE = Date.UTC(2021, 1, 22), FULL = Date.UTC(2021, 3, 26), WIDE = 110e3, KEPT = 6, pad = n => String(n).padStart(2, '0');      // LAG: how long after the hour a picture comes out. SINCE: the first one in the archive, which has only the hours from 0 to 9 UTC until FULL. WIDE: how far around a storm to look, in meters
const WANT = ['CAPE:surface', 'CIN:surface', 'HLCY:1000-0 m above ground', 'VUCSH:0-6000 m above ground', 'VVCSH:0-6000 m above ground', 'TMP:2 m above ground', 'DPT:2 m above ground'].map(n => new RegExp(`^${n}:anl`));
const from = t => { const d = new Date(t); return `https://noaa-rap-pds.s3.amazonaws.com/rap.${d.toISOString().slice(0, 10).replace(/-/g, '')}/rap.t${pad(d.getUTCHours())}z.awp130pgrbf00.grib2`; }, gone = e => /^HTTP (403|404)/.test(e && e.message), kept = t => t >= FULL || t >= SINCE && new Date(t).getUTCHours() < 10;

// The mean of all points of the model within 110 km. A single point would not do: the model has storms of its own, with cold air under them. Null outside of the model
export function around({ grid, root }, lat, lon) {
  const [x, y] = GRID.ij(grid, lon, lat), i0 = Math.round(x), j0 = Math.round(y), n = Math.floor(WIDE / grid.dx); let sum = 0, k = 0, all = 0;
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { if (Math.hypot(i, j) * grid.dx > WIDE) continue; all++; const p = i0 + i, q = j0 + j, v = p >= 0 && q >= 0 && p < grid.nx && q < grid.ny ? root[q * grid.nx + p] : NaN; if (v === v) { sum += v; k++; } }
  return k * 2 > all ? sum / k : null;
}

export class Air extends EventTarget {
  constructor() { super(); this.hours = new Map(); this.wait = new Map(); this.id = 0; }

  worker(msg, tr) {
    this.w = this.w || (async () => {
      const src = await Promise.all(['grid', 'j2k', 'grib', 'air-worker'].map(n => file(`js/${n}.js`, 'text'))), w = new Worker(URL.createObjectURL(new Blob([src.join('\n')], { type: 'text/javascript' })));
      w.onmessage = ({ data: { id, r, err } }) => { const p = this.wait.get(id); this.wait.delete(id); if (p) err ? p[1](new Error(err)) : p[0](r); }; w.onerror = e => { for (const p of this.wait.values()) p[1](new Error(e.message || 'The worker stopped')); this.wait.clear(); this.w = null; }; return w;
    })().catch(e => { this.w = null; throw e; });
    return this.w.then(w => new Promise((ok, no) => { const id = ++this.id; this.wait.set(id, [ok, no]); w.postMessage({ id, ...msg }, tr); }));
  }

  // The picture of hour h, or of the one or two before it where that is missing. An hour more costs about half of what the air adds. sure: nothing broke on the way, so there is no better one. Null if there is none at all, or only the one that is there already (have)
  async load(h, have) {
    let bad = null; for (let t = h; t > h - 3 * H && t !== have; t -= H) if (kept(t)) try {
      const L = pick(readIndex(await net(from(t) + '.idx', { as: 'text', cache: 21600, timeout: 15000 })), WANT); if (!L) continue;
      const files = await Promise.all(requests(L).flatMap(g => g.cuts).map(range => net(from(t), { as: 'buffer', range, cache: 21600, timeout: 30000 }))); return { ...await this.worker({ files }, files.map(b => b.buffer)), t, sure: !bad };
    } catch (e) { if (gone(e)) continue; if (bad || navigator.onLine === false) throw e; bad = e; }      // the phone's app cannot tell a missing file from a bad line: one more is tried
    if (bad) throw bad; return null;
  }

  // The number for a place at time t: 0 in quiet air, about 0.8 around a usual tornado, above 1 where the strongest ones are possible. Null while it is not known. Then it is on its way, unless there is none for that time.
  // Until the picture of a new hour is there, the one before stands in. What broke is asked for again: soon at first, every few minutes when another picture stands in. For a past storm it is let go after four times, since the phone's app cannot tell whether the file is there at all
  at(t, lat, lon) {
    const now = Date.now(), h = Math.floor(Math.min(t, now - LAG) / H) * H, old = now > h + 5 * H; if (!(h >= SINCE)) return null; let m = this.hours.get(h);
    if (!m) { this.hours.set(h, m = { n: 0, after: 0 }); for (const k of this.hours.keys()) { if (this.hours.size <= KEPT) break; if (k !== h && !this.hours.get(k).p) this.hours.delete(k); } }
    if (!m.p && now >= m.after) m.p = this.load(h, m.map && m.map.t).then(r => { m.map = r || m.map; return m.map && m.map.t === h || old && (!r || r.sure) ? 1 / 0 : 6 * MIN; }, () => m.map ? 6 * MIN : Math.min(old && m.n > 3 ? 10 * MIN : 2 * MIN, 8e3 * 2 ** m.n)).then(rest => {
      m.p = null; m.n++; if (old && m.map && m.n > 3) rest = 1 / 0; m.after = Date.now() + rest; if (rest < 1 / 0) setTimeout(() => this.turn(), rest + 50); if (m.map) this.turn();
    });
    const M = m.map || (this.hours.get(h - H) || {}).map; return M ? around(M, lat, lon) : null;
  }
  turn() { this.dispatchEvent(new CustomEvent('change')); }
}
