// Holds radar volumes in compressed form and unpacks only the tilt and product asked for.
// Joined to level2.js, windfit.js, tornado.js, tornado-net.js, echo.js, storm3.js and tops.js and started from a blob by radar.js.
'use strict';
const vols = new Map();
const NEED = { REF: ['REF'], TYPE: ['REF', 'RHO', 'ZDR'], VEL: ['VEL'], ROT: ['VEL', 'REF'], RHO: ['RHO', 'REF'], ZDR: ['ZDR', 'REF'], SW: ['SW'] };
const KEEP = 16;                                                 // unpacked records kept for the volume in use
const ready = new Map(), READY = 8;                              // sweeps prepared for wind, the last one used at the end
const gone = new Set();                                          // volumes dropped: a part still on its way must not bring one back
let hot = null;
const use = async id => { const v = vols.get(id); if (v && v !== hot) { if (hot) hot.cool(); hot = v; } if (v) await v.warm(); return v; };

class Vol {
  constructor() { this.recs = []; this.cuts = new Map(); this.scanned = 0; this.raw = new Map(); this.buf = new Uint8Array(0); this.at = 0; this.info = {}; this.kind = ''; this.done = Promise.resolve(); this.fed = 0; this.base = 0; this.src = []; this.deep = new Map(); this.said = new Map(); }      // fed: bytes of the file so far, base: where buf starts in what they unpacked to, src: those bytes, if it takes them to unpack it again

  join(b) { const n = new Uint8Array(this.buf.length + b.length); n.set(this.buf); n.set(b, this.buf.length); this.buf = n; }

  header(b) {
    const m = String.fromCharCode(b[0], b[1], b[2], b[3]);
    if (m !== 'AR2V' && m !== 'ARCH') return 0;
    const dv = new DataView(b.buffer, b.byteOffset, b.length);
    this.info.time = (dv.getUint32(12) - 1) * 864e5 + dv.getUint32(16);
    return 24;
  }

  async add(bytes) {
    this.fed += bytes.length;
    if (!this.kind) {
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {              // whole file gzipped (2008-2016 and older)
        this.kind = 'gz';
        const ds = new DecompressionStream('gzip'), rd = ds.readable.getReader();
        this.w = ds.writable.getWriter(); this.pending = [];
        (async () => { try { for (;;) { const { done, value } = await rd.read(); if (done) break; this.pending.push(value); } } catch { /* cut-off tail */ } })();
      } else { this.kind = bytes[this.header(bytes) + 4] === 0x42 ? 'rec' : 'plain'; }
    }
    if (this.kind === 'gz') {
      if (this.src) this.src.push(bytes);
      for (let i = 0; i < bytes.length; i += 1 << 18) await this.w.write(bytes.subarray(i, i + (1 << 18)));
      await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
      const got = this.pending.splice(0); let n = 0; for (const g of got) n += g.length;
      const all = new Uint8Array(n); n = 0; for (const g of got) { all.set(g, n); n += g.length; }
      this.join(all);
      if (!this.inner && this.buf.length > 64) { this.at = this.header(this.buf); this.inner = this.buf[this.at + 4] === 0x42 && this.buf[this.at + 5] === 0x5A ? 'rec' : 'plain'; if (this.inner === 'rec') this.src = null; }
    } else { this.src = null; this.join(bytes); if (!this.inner) { this.at = this.header(this.buf); this.inner = this.kind; } }
    if (this.inner === 'rec') {
      const dv = new DataView(this.buf.buffer, 0, this.buf.length);
      while (this.at + 7 <= this.buf.length) {
        const n = Math.abs(dv.getInt32(this.at));
        if (!n || this.buf[this.at + 4] !== 0x42) { this.at = this.buf.length; break; }
        if (this.at + 4 + n > this.buf.length) break;
        this.recs.push({ z: this.buf.slice(this.at + 4, this.at + 4 + n), till: this.base + this.at + 4 + n }); this.at += 4 + n;
      }
    } else if (this.inner === 'plain') {
      const part = this.buf.subarray(this.at), { end } = L2.peek(part);
      const piece = 4 << 20;
      for (let a = 0; a < end;) {                                 // cut into blocks at message boundaries
        const q = L2.peek(part.subarray(a, Math.min(end, a + piece))).end || end - a;
        this.recs.push({ raw: part.slice(a, a + q), from: this.base + this.at + a, n: q }); a += q;
      }
      this.at += end;
    }
    this.buf = this.buf.slice(this.at); this.base += this.at; this.at = 0;      // keep only the unread tail
  }

  // Scans of 2008 to 2016 unpack to 60 MB each. Only the one in use stays like that. The others keep the file as it came and are unpacked again when it is their turn.
  cool() { this.kept = null; this.deep.clear(); this.raw.clear(); if (this.src && this.src.length) for (const r of this.recs) if (r.from !== undefined) r.raw = null; }
  async warm() {
    const L = this.recs.filter(r => r.from !== undefined && !r.raw); if (!L.length || !this.src) return;
    const ds = new DecompressionStream('gzip'), w = ds.writable.getWriter(), rd = ds.readable.getReader(); let k = 0, at = 0, late = false; const limit = setTimeout(() => { late = true; rd.cancel().catch(() => {}); }, 30000);
    (async () => { try { for (const b of this.src) for (let i = 0; i < b.length; i += 1 << 18) await w.write(b.subarray(i, i + (1 << 18))); } catch { /* it had enough */ } })();
    try {
      while (k < L.length && !late) {
        const { done, value } = await rd.read(); if (done) break; const to = at + value.length;
        for (let j = k; j < L.length && L[j].from < to; j++) { const r = L[j], a = Math.max(r.from, at), b = Math.min(r.from + r.n, to); if (a < b) { r.raw = r.raw || new Uint8Array(r.n); r.raw.set(value.subarray(a - at, b - at), a - r.from); } }
        at = to; while (k < L.length && L[k].from + L[k].n <= at) k++;
      }
    } catch { /* what is there will do */ }
    clearTimeout(limit); rd.cancel().catch(() => {}); for (const r of L) r.raw = r.raw || new Uint8Array(0);
  }

  chunk(bytes) {                                                  // one real-time chunk = one record
    const h = this.header(bytes), z = bytes.slice(h + 4);
    if (z[0] === 0x42 && z[1] === 0x5A) this.recs.push({ z });
  }

  rawOf(i) {
    const r = this.recs[i];
    if (r.raw) return r.raw;
    let b = this.raw.get(i);
    if (!b) b = L2.bunzip(r.z) || new Uint8Array(0);
    this.raw.delete(i); this.raw.set(i, b);
    if (this.raw.size > KEEP) this.raw.delete(this.raw.keys().next().value);
    return b;
  }

  scan(until) {
    while (this.scanned < this.recs.length) {
      const i = this.scanned++, r = this.recs[i], { cuts } = L2.peek(this.rawOf(i));
      r.nums = [...cuts.keys()]; if (r.from !== undefined) r.till = Object.fromEntries([...cuts].map(([n, c]) => [n, r.from + c.till]));
      for (const c of cuts.values()) {
        const q = this.cuts.get(c.num);
        if (!q) this.cuts.set(c.num, { ...c, first: i });
        else { q.elev += c.elev; q.count += c.count; q.done = q.done || c.done; if (!q.has) q.has = c.has; }
      }
      if (until && until()) return;
    }
  }

  // How many bytes of the file it takes to get these cuts. 0 for a live scan, which comes in pieces of its own.
  far(nums) {
    let e = 0; for (const r of this.recs) for (const n of r.nums || []) if (r.till && nums.includes(n)) e = Math.max(e, r.from !== undefined ? r.till[n] : r.till);
    return Math.ceil(e / (this.base + this.buf.length || 1) * this.fed);
  }

  list() { return [...this.cuts.values()].map(c => ({ num: c.num, elev: c.elev / c.count, t: c.t, done: c.done || c.count >= c.n - 2, count: c.count, n: c.n, has: c.has })).sort((a, b) => a.num - b.num); }

  // The cut that answers a request. elev null = lowest. pick: 'first' or 'last' when a tilt is scanned more than once.
  // all: the whole scan is there. As long as it is not, a tilt further off than its usual error only counts once the dish has gone on to higher ones: before that a nearer one may still come.
  choose(m, elev, pick, partial, at, loose, all = true) {
    const c = this.fits(m, elev, partial, loose, all); if (!c) return null;
    if (pick === 'near') return c.reduce((a, b) => Math.abs(b.t - at) < Math.abs(a.t - at) ? b : a);   // same moment, other product
    return pick === 'last' ? c[c.length - 1] : c[0];
  }
  fits(m, elev, partial, loose, all) {                            // all of them that do
    const key = m === 'REF' || m === 'TYPE' ? 'REF' : m === 'RHO' ? 'RHO' : m === 'ZDR' ? 'ZDR' : 'VEL';
    let c = this.list().filter(x => x.has.includes(key) && (x.done || partial));
    if (!c.length) return null;
    const want = elev ?? Math.min(...c.map(x => x.elev)), near = Math.min(...c.map(x => Math.abs(x.elev - want)));
    if (near > (loose ? 1 : 0.35) || near > .15 && !all && !this.list().some(x => x.count > 40 && x.elev > want + .15)) return null;                  // loose: a scan with only a few tilts, the nearest one will do
    c = c.filter(x => Math.abs(x.elev - want) <= near + 0.12);
    if (key === 'REF') { const s = c.filter(x => !x.has.includes('VEL')); if (s.length) c = s; }   // long-range cut
    return c;
  }

  // Radars measure correlation and ZDR since 2011 to 2013. A finished long-range cut without them says that the whole scan has none, and the rest of the file need not come.
  lacks(m) { return (m === 'RHO' || m === 'ZDR') && this.list().some(x => x.done && x.has.includes('REF') && !x.has.includes('VEL') && !x.has.includes(m)); }

  build(nums, want) {
    const B = new L2.Builder(new Set(want), new Set(nums));
    for (let i = 0; i < this.recs.length; i++) if (this.recs[i].nums && this.recs[i].nums.some(n => nums.includes(n))) B.radials(this.rawOf(i));
    const out = B.finish(); Object.assign(this.info, out.info);
    return out.sweeps;
  }

  get(m, elev, { pick = 'first', partial = false, unfold = true, at = 0, floor = -99, wind = null, loose = false, all = true } = {}) {
    const find = () => this.choose(m, elev, pick, partial, at, loose, all);
    let c = find();
    if (!c || pick !== 'first') { this.scan(pick === 'first' ? find : null); c = find(); }
    if (!c) return { need: true, none: this.lacks(m), elevs: this.elevs(partial) };
    const nums = [c.num];
    if (m === 'ROT') { const r = this.list().filter(x => x.has.includes('REF') && Math.abs(x.elev - c.elev) < 0.25 && x.num <= c.num).pop(); if (r && r.num !== c.num) nums.push(r.num); }
    const sw = this.build(nums, NEED[m]), s = sw.find(x => x.num === c.num);
    if (!s) return { need: true, elevs: this.elevs(partial) };
    let d = m === 'TYPE' && s.m.REF ? ECHO.mark(s) : s.m[m];
    if (m === 'VEL' || m === 'ROT') {
      if (!s.m.VEL) return { need: true, elevs: this.elevs(partial) };
      const U = L2.unfold(s, unfold, wind);
      d = m === 'ROT' ? L2.rotation(s, U, L2.refFor(sw, s)) : U; delete d._;
    }
    if (!d) return { need: true, elevs: this.elevs(partial) };
    if ((m === 'RHO' || m === 'ZDR') && s.m.REF && floor > -30) hush(d, s.m.REF, s.n, floor);
    return { num: s.num, elev: s.elev, start: s.start, end: s.end, n: s.n, nyq: s.nyq, done: c.done, count: s.count, seen: s.seen, d, info: { ...this.info }, elevs: this.elevs(partial), far: this.far(nums), runs: pick === 'first' ? [] : (this.fits(m, elev, false, loose, all) || []).filter(x => x.num !== c.num).map(x => x.t) };      // runs: when else the dish was at this tilt in the same scan
  }

  // The lowest tilt with its wind, for the tornado finder. The echo and the correlation come from the long-range cut that goes with it.
  // at: of a live scan, which repeats that tilt, the one closest to this time. sure: no closer one can come any more. known: it has been looked at (not), so only its number.
  low(pick, at, not) {
    const find = () => this.choose('VEL', null, pick, false, at); let c = find(); if (!c || pick !== 'first') { this.scan(pick === 'first' ? find : null); c = find(); }
    if (!c || c.elev > 2 || c.count < .8 * c.n) return null;      // some old files begin in the middle of a scan
    const sure = pick === 'first' || this.list().some(x => x.done && x.t > at - 5e3 && Math.abs(x.elev - c.elev) < .25 && x.has.includes('VEL')); if (not.includes(c.num)) return { num: c.num, sure, known: true };
    const nums = [c, this.choose('REF', c.elev, 'near', false, c.t), this.choose('RHO', c.elev, 'near', false, c.t)].filter(x => x && Math.abs(x.elev - c.elev) < .25).map(x => x.num), sw = this.build([...new Set(nums)], ['REF', 'VEL', 'SW', 'RHO', 'ZDR']), s = sw.find(x => x.num === c.num);
    return s && s.m.VEL ? { sw, s, sure, far: this.far(nums), info: { ...this.info } } : null;
  }

  elevs(partial) {                                                // distinct tilts seen so far, those that choose() would take
    const out = [];
    for (const c of this.list()) if (c.count > 40 && (c.done || partial) && !out.some(e => Math.abs(e - c.elev) < 0.12)) out.push(c.elev);
    return out.sort((a, b) => a - b);
  }

  // Every tilt of the scan, lowest first. Unpacking them takes a while, so they stay for as long as a finger moves the cut about, and half a minute more.
  tilts(m, wind) {
    const k = [m, this.recs.length, this.fed, JSON.stringify(wind || 0)].join(); clearTimeout(this.rest); this.rest = setTimeout(() => { this.kept = null; }, 3e4); if (this.kept && this.kept.k === k) return this.kept.T; this.kept = null;
    const seen = [], cuts = [], key = m === 'REF' ? 'REF' : m === 'RHO' ? 'RHO' : m === 'ZDR' ? 'ZDR' : 'VEL';
    for (const c of this.list()) {
      if (!c.done || !c.has.includes(key)) continue;
      const i = seen.findIndex(e => Math.abs(e - c.elev) < 0.12);
      if (i < 0) { seen.push(c.elev); cuts.push(c); } else if (m === 'REF' && cuts[i].has.includes('VEL') && !c.has.includes('VEL')) cuts[i] = c;
    }
    this.kept = { k, T: cuts.map(c => this.get1(c, m, wind)).filter(Boolean).sort((a, b) => a.elev - b.elev) }; return this.kept.T;
  }
  // Vertical slice: for each step along the ground and each height, the value on or between the beams.
  slice(m, pts, nz, top, wind) {
    this.scan(); const T = this.tilts(m, wind);
    const nx = pts.length, out = new Float32Array(nx * nz).fill(NaN), KA = 6371008.8 * 4 / 3, R = Math.PI / 180;
    for (let x = 0; x < nx; x++) {
      const { s, az } = pts[x], a = s / KA, col = [];
      for (const t of T) {
        const e = t.elev * R, r = KA * Math.sin(a) / Math.cos(e + a), h = Math.sqrt(r * r + KA * KA + 2 * r * KA * Math.sin(e)) - KA;
        const g = Math.round((r - t.d.r0) / t.d.dr), row = Math.floor(az / 360 * t.n) % t.n;
        const q = g >= 0 && g < t.d.ng ? t.d.data[row * t.d.ng + g] : 0;
        col.push({ h, w: r * 0.0166 / 2, v: q > 1 ? (q - t.d.offset) / t.d.scale : NaN });
      }
      for (let z = 0; z < nz; z++) {
        const H = (z + 0.5) / nz * top; let lo = -1;
        for (let i = 0; i < col.length; i++) if (col[i].h <= H) lo = i;
        const A = col[lo], B = col[lo + 1]; let v = NaN;
        if (A && B) { const f = (H - A.h) / (B.h - A.h || 1); v = isNaN(A.v) ? (f > .5 ? B.v : NaN) : isNaN(B.v) ? (f < .5 ? A.v : NaN) : Math.abs(A.v - B.v) > 40 && m === 'VEL' ? (f < .5 ? A.v : B.v) : A.v + (B.v - A.v) * f; }
        else if (A && H - A.h < A.w) v = A.v; else if (B && B.h - H < B.w) v = B.v;
        out[z * nx + x] = v;
      }
    }
    return { out, elevs: T.map(t => t.elev), time: T[0] && T[0].start };
  }
  get1(c, m, wind) {
    const s = this.build([c.num], [m === 'ROT' ? 'VEL' : m]).find(x => x.num === c.num);
    if (!s) return null;
    let d = s.m[m]; if (m === 'VEL' && d) { d = L2.unfold(s, true, wind); delete d._; }
    return d ? { elev: s.elev, n: s.n, d, start: s.start } : null;
  }

  // ---- for the view in three dimensions (storm3.js) ----
  // Every finished tilt with this measurement, lowest first. Of one that the dish does more than once in a scan the one closest to the time near, or else the first. They stay unpacked for
  // as long as this scan is the one in use, and at most two minutes after somebody last asked.
  layers(m, wind, near, floor) {
    const key = m === 'VEL' || m === 'ROT' || m === 'SW' ? 'VEL' : m, long = c => m === 'REF' && !c.has.includes('VEL'), L = []; this.scan(); clearTimeout(this.sleep); this.sleep = setTimeout(() => this.deep.clear(), 12e4);
    for (const c of this.list()) { if (!c.done || !c.has.includes(key)) continue; const i = L.findIndex(x => Math.abs(x.elev - c.elev) < .12); if (i < 0) L.push(c); else if (long(c) !== long(L[i]) ? long(c) : near && Math.abs(c.t - near) < Math.abs(L[i].t - near)) L[i] = c; }
    const w = m === 'VEL' || m === 'ROT' ? JSON.stringify(wind || 0) : floor; return L.sort((a, b) => a.elev - b.elev).map(c => { const k = [m, c.num, w].join(); let t = this.deep.get(k); if (t === undefined) this.deep.set(k, t = this.layer(c, m, wind, floor)); return t; }).filter(Boolean);
  }
  layer(c, m, wind, floor) {
    const nums = [c.num]; if (m === 'ROT') { const r = this.list().filter(x => x.has.includes('REF') && Math.abs(x.elev - c.elev) < .25 && x.num <= c.num).pop(); if (r && r.num !== c.num) nums.push(r.num); }
    const sw = this.build(nums, NEED[m]), s = sw.find(x => x.num === c.num); if (!s) return null; let d = s.m[m === 'ROT' ? 'VEL' : m]; if (!d) return null;
    if (m === 'VEL' || m === 'ROT') { const U = L2.unfold(s, true, wind); d = m === 'ROT' ? L2.rotation(s, U, L2.refFor(sw, s)) : U; delete d._; } if ((m === 'RHO' || m === 'ZDR') && s.m.REF && floor > -30) hush(d, s.m.REF, s.n, floor);
    return { num: c.num, elev: s.elev, n: s.n, nyq: s.nyq, d, start: s.start, end: s.end };
  }
  // The velocity, with what stands out from the tilts around it put right near the storm.
  winds(Q, wind, near) { const T = this.layers('VEL', wind, near), k = JSON.stringify([Q, T.map(t => t.num)]); if (this.right !== k || T.some(t => !t.right)) { const W = ST3.win(Q, 1), p = ST3.polar(Q.place, W.x0 + Q.half * W.s, W.y0 + Q.half * W.s); for (let i = 0; i < 2; i++) { const r = ST3.mend(T, [p.d, p.a, Q.half * 1500]); if (!r.back && !r.out) break; } for (const t of T) t.right = true; this.right = k; } return T; }
  // What each tilt says about the box Q, worked out once: f(tilt), kept under a name. This is little, and stays for as long as the scan does.
  each(T, name, f) { return T.map(t => { const k = [name, t.num].join(); let r = this.said.get(k); if (!r) { this.said.set(k, r = f(t)); if (this.said.size > 100) this.said.delete(this.said.keys().next().value); } return r; }); }
}

// Correlation and ZDR are mostly noise where the echo is weak, so blank them there.
function hush(d, R, n, floor) {
  const thr = floor * R.scale + R.offset, ng = d.ng, same = R.dr === d.dr && R.r0 === d.r0;
  for (let r = 0; r < n; r++) for (let g = 0; g < ng; g++) { const q = same ? g : Math.round((d.r0 + g * d.dr - R.r0) / R.dr); if (q >= R.ng || R.data[r * R.ng + q] < thr) d.data[r * ng + g] = 0; }
}

const ops = {
  init: ({ wasm }) => L2.init(wasm),
  async add({ vol, bytes, chunk }) {
    if (gone.has(vol)) return 0;
    let v = vols.get(vol); if (!v) vols.set(vol, v = new Vol());
    if (chunk) v.chunk(bytes); else await (v.done = v.done.then(() => v.add(bytes)));
    return v.recs.length;
  },
  async get({ vol, m, elev, opts }) { const v = await use(vol); return v ? v.get(m, elev, opts) : { need: true, elevs: [] }; },
  async list({ vol }) { const v = await use(vol); if (!v) return []; v.scan(); return v.list(); },
  async slice({ vol, m, pts, nz, top, wind }) { const v = await use(vol); return v ? v.slice(m, pts, nz, top, wind) : null; },
  // The echo tops (tops.js): from NOAA's file (bytes), or worked out from all the tilts of a scan. A picture without a tilt of its own: elev is null.
  async tops({ vol, bytes, alt }) {
    let r; if (bytes) r = TOPS.read(bytes, b => L2.bunzip(b.slice())); else {
      const v = await use(vol), T = v ? v.layers('REF', null, 0, -99) : []; if (T.length < 3) return { need: true };
      r = { ...TOPS.make(T, v.info.alt || alt), start: Math.min(...T.map(t => t.start)), end: Math.max(...T.map(t => t.end)), info: { ...v.info }, elevs: v.elevs() }; v.deep.clear();
    }
    return { elev: null, n: TOPS.RAYS, count: TOPS.RAYS, done: true, ...r };
  },
  // The whole wind over a window, from one velocity sweep. What does not depend on the window is kept for the next one.
  async wind({ vol, elev, opts = {}, win, lat, lon, alt, wind = null }) {
    const v = vols.get(vol), { pick = 'first', partial = false, at = 0 } = opts; if (!v) return { need: true, elevs: [] };
    const key = () => { const c = v.choose('VEL', elev, pick, partial, at); return c && [vol, c.num, c.count, JSON.stringify(wind)].join(); };
    let k = pick === 'first' || v.scanned === v.recs.length ? key() : null, p = k && ready.get(k);
    if (!p) {
      const r = (await use(vol)).get('VEL', elev, { ...opts, unfold: true, wind }); if (r.need) return r;
      k = key(); p = { vol, S: WF.prep(r, { lat, lon, alt }, wind), is: { elev: r.elev, start: r.start, end: r.end, done: r.done, far: r.far } };
    }
    ready.delete(k); ready.set(k, p); if (ready.size > READY) ready.delete(ready.keys().next().value);
    return { ...WF.fit(p.S, win), ...p.is };
  },
  // Where the tornado finder sees something in the lowest tilt, and how sure it is.
  async tornado({ vol, pick = 'first', at = 0, not = [] }) {
    const v = await use(vol), o = v && v.low(pick, at, not); if (!o) return { need: true }; if (o.known) return o; const { s, sw, sure, far, info } = o;
    await others(); const S = TOR.scene(L2, sw, s); await others(); const L = TOR.find(S); let t = 0; for (const c of L) { if (Date.now() - t > 20) { await others(); t = Date.now(); } c.z = TOR.score(S, c); } await others();
    return { num: s.num, t: s.start, end: s.end, elev: s.elev, cc: !!S.RHO, spots: TOR.judge(S, L), sure, far, info };
  },
  // A storm in three dimensions (storm3.js). Q: the box around it. what: find (puts the box on the storm: on its rotation, or else on its core), floor (the lowest tilt), cut (standing on the line
  // from A to B), air (the streams) or body (the shells). near: which of the repeated tilts, by their time. A scan that is still running has only its lower tilts yet, and the one before it lends
  // the rest. It may lie with another worker, so that one is asked first (only: just what its tilts say), and its answer comes along (more). was: the sign of the answer before. If the tilts are still
  // the same ones, the answer is just that (same). shells, per, share: what the body is to go around, see body() in storm3.js. Around another measurement (m) than the echo it needs both, for what lies outside of the echo is noise.
  async storm({ vol, Q, wind = null, what, m = 'VEL', rel = null, floor = -99, near = 0, line, nx = 240, nz = 120, top = 19, step = .2, reach, shells, per, share, only, more, was }) {
    const v = await use(vol); if (!v) return null; v.asked = Date.now(); for (const x of vols.values()) if (x !== v && x.said.size && v.asked - (x.asked || 0) > 3e4) x.said.clear();      // what other scans said is not needed for long
    const q = JSON.stringify([Q, wind]), T = m => m === 'VEL' ? v.winds(Q, wind, near) : v.layers(m, wind, near, floor), prep = t => t.S || (t.S = WF.prep(t, Q.place, wind)), air = L => v.each(L, 'air' + q, t => ST3.airTilt(Q, { ...t, S: prep(t) })), echo = () => v.each(T('REF'), 'body' + q, t => ST3.bodyTilt(Q, t));
    if (what === 'find') {
      const L = T('VEL'), R = L.length ? L : T('REF'); if (!R.length || Math.abs(R[0].start - Q.t) > 432e5) return null; const p = Q.lat * Math.PI / 180, km = 111.195, go = ([x, y], t) => ({ ...Q, t, lat: Q.lat + y / km, lon: Q.lon + x / km / Math.cos(p) });
      Q = go(Q.move.map(s => s * (R[0].start - Q.t) / 1e6), R[0].start); const k = JSON.stringify([Q, wind]), eye = L.length ? ST3.centre(Q, v.each(L.slice(0, 9), 'air' + k, t => ST3.airTilt(Q, { ...t, S: prep(t) })), reach) : null, heart = eye || ST3.core(Q, v.each(T('REF'), 'body' + k, t => ST3.bodyTilt(Q, t)), reach);
      return { Q: heart ? go(heart, Q.t) : Q, by: eye ? 'turn' : heart && heart[2] ? 'core' : '' };
    }
    if (what === 'floor') { const t = T(m)[0]; return !t ? null : t.start === was ? { same: true } : { ...ST3.floor(Q, t, step, rel), sign: t.start, arrays: ['v'] }; }
    const body = () => { const E = echo(); return !share && !(shells || []).some(s => s.length) ? E : E.length ? v.each(T(m), ['body', q, m, floor, rel].join(), t => ST3.bodyTilt(Q, t, E.reduce((a, b) => Math.abs(b.elev - t.elev) < Math.abs(a.elev - t.elev) ? b : a).v, rel)) : []; };      // any other measurement with the echo of the same tilt
    const own = what === 'cut' ? v.each(T(m), ['cut', q, m, floor, rel, line, nx].join(), t => ST3.cutTilt(Q, t, line[0], line[1], nx, rel)) : what === 'air' ? air(T('VEL')) : body();
    if (only) return own; const hi = own.length ? own[own.length - 1].elev : -9, F = [...own, ...(more || []).filter(t => t.elev > hi + .2)]; if (!F.length) return null; const sign = F.map(t => t.start).join(); if (sign === was) return { same: true }; const about = { sign, elevs: F.map(t => t.elev), from: Math.min(...F.map(t => t.start)), to: Math.max(...F.map(t => t.start)), own: own.length };
    if (what === 'cut') return { ...ST3.cut(F, nx, nz, top, m === 'VEL'), nx, nz, top, ...about, arrays: ['v', 'low'] }; if (what === 'air') return { ...ST3.streams(Q, ST3.air(Q, F), F), ...about, arrays: ['P'] };
    const S = ST3.body(Q, F, shells, per, share); return { shells: S, step: S.step, sure: S.sure, ...about };
  },
  calm({ vol } = {}) { for (const [k, v] of vols) if (!vol || k === vol) { v.deep.clear(); v.said.clear(); clearTimeout(v.sleep); if (vol && hot === v) { v.cool(); hot = null; } } },      // the view was closed, or is done with this scan
  // Which pieces of a live scan hold its lowest long-range cuts, all that drive mode shows. The first piece tells the order of the cuts, and every piece after it brings 120 rays.
  low({ vol }) {
    const v = vols.get(vol), P = v && v.recs.length && L2.pattern(v.rawOf(0)); if (!P) return null; const lo = Math.min(...P.map(c => c.elev)), out = []; let k = 2;
    for (const c of P) { const n = c.half ? 6 : 3; if (c.long && c.elev < lo + .12) for (let i = 0; i < n; i++) out.push(k + i); k += n; } return out.length ? out : null;
  },
  drop({ vol }) { const v = vols.get(vol); if (v) { clearTimeout(v.sleep); clearTimeout(v.rest); if (v.w) v.w.abort().catch(() => {}); } if (hot === v) hot = null; vols.delete(vol); gone.add(vol); for (const [k, p] of ready) if (p.vol === vol) ready.delete(k); },      // a timer that still waits would keep all of the scan, up to 60 MB, for two minutes more. w: a gzipped file is unpacked by a stream of the browser's own, and as long as that is open it keeps some 6 MB for each scan
};

// One thing after the other, in the order it was asked for. What the view of a storm in 3D asks for goes first, for it covers the map. Only a look for tornadoes waits until there is nothing else to do, and between its own steps it lets in whatever has been asked for
// meanwhile. So a tap on another product never waits for a whole look, which takes a second or more on a slow phone.
const jobs = []; let runs = false;
const run = async ({ id, op, ...a }) => {
  try {
    const r = await ops[op](a), tr = [];
    if (r && r.d) tr.push(r.d.data.buffer); if (r && r.out) tr.push(r.out.buffer); if (r && r.u) tr.push(r.u.buffer, r.v.buffer, r.q.buffer, r.w.buffer); if (r && r.arrays) for (const k of r.arrays) tr.push(r[k].buffer); if (r && r.shells) for (const s of r.shells) if (s) tr.push(s.P.buffer, s.T.buffer);
    postMessage({ id, r }, tr);
  } catch (x) { postMessage({ id, err: String(x && x.message || x) }); }
};
const first = () => { let i = jobs.findIndex(j => j.op === 'storm'); if (i < 0) i = jobs.findIndex(j => j.op !== 'tornado'); return i < 0 ? null : jobs.splice(i, 1)[0]; };
const others = async () => { await new Promise(r => setTimeout(r)); for (let j; (j = first());) await run(j); };
onmessage = async e => {
  jobs.push(e.data); if (runs) return; runs = true;
  while (jobs.length) { const j = first(); if (j) await run(j); else { await others(); if (jobs.length) await run(jobs.shift()); } } runs = false;
};
