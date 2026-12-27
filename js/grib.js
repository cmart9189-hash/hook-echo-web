// Reads weather model files (GRIB edition 2) the way NOAA and ECMWF publish them: one message, several in a row or, for the
// headers alone, the first few hundred bytes of one. Runs in the model worker and in Node for the tests. Needs grid.js.
//
// Every grid comes out the same way round, whatever the file does: row 0 is the southernmost, column 0 the westernmost, and a
// grid that goes right round the world starts at 180 W.
(function (root) {
  'use strict';
  const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength), near = d => d - 360 * Math.floor((d + 180) / 360);     // near: to -180..180
  const fail = why => { throw new Error('GRIB ' + why); };
  const safe = f => (...a) => { try { return f(...a); } catch (e) { if (e instanceof RangeError) fail('message is damaged'); throw e; } };     // reading past the end throws a RangeError
  // Negative numbers are a sign bit and a size here, not two's complement.
  const s8 = (d, p) => { const v = d.getUint8(p); return v > 127 ? 128 - v : v; };
  const s16 = (d, p) => { const v = d.getUint16(p); return v > 32767 ? 32768 - v : v; };
  const s32 = (d, p) => { const v = d.getUint32(p); return v > 2147483647 ? 2147483648 - v : v; };
  const NONE = 4294967295, HOURS = { 0: 1 / 60, 1: 1, 2: 24, 10: 3, 11: 6, 12: 12, 13: 1 / 3600 }, RADIUS = { 0: 6367470, 6: 6371229, 8: 6371200 };

  // ---- headers ----
  // -> { grid, gdt, scan, roll }: the grid as unpack() gives it (null if we cannot read that kind), the template's number, the order
  // the file has its points in, and how many columns a world grid is turned to start at 180 W.
  function gridOf(d, q) {
    const gdt = d.getUint16(q + 12), nx = d.getUint32(q + 30), ny = d.getUint32(q + 34), none = { grid: null, gdt, scan: 0, roll: 0 };
    if (gdt !== 0 && gdt !== 30 || !nx || nx * ny > 5e7 || nx * ny !== d.getUint32(q + 6)) return none;
    if (gdt === 0) {
      const base = d.getUint32(q + 38), sub = d.getUint32(q + 42), per = base && sub && sub !== NONE ? sub / base : 1e6, turn = Math.round(360 * per);     // per: how many units make a degree
      const la1 = s32(d, q + 46), lo1 = s32(d, q + 50), la2 = s32(d, q + 55), lo2 = s32(d, q + 59), scan = d.getUint8(q + 71), [w, e] = scan & 128 ? [lo2, lo1] : [lo1, lo2];
      // Spacing from the corners: the one in the file is rounded, which adds up over a thousand columns.
      const dlon = (((e - w) % turn + turn) % turn || turn) / Math.max(1, nx - 1) / per, dlat = (Math.abs(la2 - la1) || per) / Math.max(1, ny - 1) / per;
      const wrap = Math.abs(nx * dlon - 360) < dlon / 2, west = near(w / per), roll = wrap ? Math.floor((west + 180) / dlon + 1e-6) : 0;
      return { grid: { kind: 'll', nx, ny, lat0: Math.min(la1, la2) / per, lon0: west - roll * dlon, dlat, dlon, wrap, gridUV: (d.getUint8(q + 54) & 8) > 0 }, gdt, scan, roll };
    }
    const shape = d.getUint8(q + 14), R = shape === 1 ? d.getUint32(q + 16) / 10 ** s8(d, q + 15) : RADIUS[shape], deg = k => s32(d, q + k) / 1e6, scan = d.getUint8(q + 64);
    if (!R) return none;                                          // not a sphere
    const g = { kind: 'lcc', nx, ny, lat1: deg(38), lon1: near(deg(42)), lov: near(deg(51)), latin1: deg(65), latin2: deg(69),
      dx: d.getUint32(q + 55) / 1e3, dy: d.getUint32(q + 59) / 1e3, R, gridUV: (d.getUint8(q + 46) & 8) > 0 };
    const i = scan & 128 ? 1 - nx : 0, j = scan & 64 ? 0 : 1 - ny;
    if (i || j) { const [lon, lat] = root.GRID.ll({ ...g }, i, j); g.lon1 = near(lon); g.lat1 = lat; }     // the file starts at another corner
    return { grid: g, gdt, scan, roll: 0 };
  }

  const level = (d, q) => { const t = d.getUint8(q), v = d.getUint32(q + 2); return t === 255 ? null : [t, v === NONE ? null : s32(d, q + 2) / 10 ** s8(d, q + 1)]; };
  // What is forecast, at which height and for when. from and step are hours after the start of the run; they differ for totals, means
  // and extremes, and stat then says which (0 mean, 1 total, 2 highest, 3 lowest).
  function product(d, q, n) {
    const pdt = d.getUint16(q + 7), o = { pdt, cat: d.getUint8(q + 9), num: d.getUint8(q + 10), lev: null, lev2: null, from: null, step: null, stat: null };
    if (pdt > 15 || n < 34) return o;
    o.from = o.step = s32(d, q + 18) * (HOURS[d.getUint8(q + 17)] || NaN); o.lev = level(d, q + 22); o.lev2 = level(d, q + 28);
    const at = q + { 8: 34, 9: 47, 10: 35, 11: 37, 12: 36 }[pdt];
    if (at + 19 <= q + n) { o.stat = d.getUint8(at + 12); o.step += d.getUint32(at + 15) * (HOURS[d.getUint8(at + 14)] || NaN); }
    return o;
  }

  // Every field of every message, headers only. off and len are the message's place in the bytes given; s5, s6 and s7 that of the
  // sections unpack() needs. run is the start of the run in ms.
  function fields(b) {
    const d = view(b), out = [];
    for (let p = 0; p + 16 <= b.length;) {
      if (d.getUint32(p) !== 0x47524942) { p++; continue; }           // 'GRIB'
      if (b[p + 7] !== 2) fail(`edition ${b[p + 7]} is not supported`);
      const len = d.getUint32(p + 8) * 4294967296 + d.getUint32(p + 12), end = Math.min(b.length, p + len); let q = p + 16, run = 0, g = null, o = null, s5 = 0, s6 = 0, map = 0;
      while (q + 5 <= end && d.getUint32(q) !== 0x37373737) {          // '7777'
        const n = d.getUint32(q), s = b[q + 4]; if (n < 5 || s < 1 || s > 7) fail('message is damaged');
        if (s === 7) { if (!g || !o || !s5 || !s6) fail('message is damaged'); out.push({ off: p, len, disc: b[p + 6], run, ...o, ...g, tpl: d.getUint16(s5 + 9), s5, s6, s7: q }); }
        else if (q + n > b.length) break;
        if (s === 1) run = Date.UTC(d.getUint16(q + 12), b[q + 14] - 1, b[q + 15], b[q + 16], b[q + 17], b[q + 18]);
        else if (s === 3) g = gridOf(d, q);
        else if (s === 4) o = product(d, q, n);
        else if (s === 5) s5 = q;
        else if (s === 6) { if (!b[q + 5]) map = q; s6 = b[q + 5] === 254 ? map : q; }     // 254: the same points are missing as before
        q += n;
      }
      p += Math.max(16, len);
    }
    return out;
  }

  // ---- numbers ----
  // Each of the three ways of packing writes n values, (R + S * whole number) * T, to out. d is a view of the packed bytes with some zeros
  // after them, so that reading ahead is safe; m and q are the message and its section 5. p is always a position in bits. A field that is
  // the same everywhere has no numbers, just R, which both NOAA and ECMWF then write without the power of ten (T).
  const bits = (d, p, w) => w > 25 ? bits(d, p, 16) * 2 ** (w - 16) + bits(d, p + 16, w - 16) : w ? (d.getUint32(p >>> 3) << (p & 7)) >>> (32 - w) : 0;

  function plain(d, p, w, n, out, R, S, T) {
    if (!w) out.fill(R, 0, n);
    else if (w < 26) for (let k = 0, r = 32 - w; k < n; k++, p += w) out[k] = (R + S * ((d.getUint32(p >>> 3) << (p & 7)) >>> r)) * T;
    else for (let k = 0; k < n; k++, p += w) out[k] = (R + S * bits(d, p, w)) * T;
  }

  // Neighbours are packed in groups, each with a lowest value and a width of its own. Template 5.3 stores first or second differences.
  function grouped(d, m, q, n, out, R, S, T) {
    const at = k => m.getUint8(q + k), w = at(19), mm = at(22), ng = m.getUint32(q + 31), ord = m.getUint16(q + 9) === 3 ? at(47) : 0, xw = ord ? at(48) * 8 : 0, first = [0, 0, 0];
    if (!ng) return out.fill(R, 0, n);
    if (ord > 2 || mm > 2) fail(`data template 5.${ord ? 3 : 2} with ${ord > 2 ? 'differences of order ' + ord : 'missing values of kind ' + mm} is not supported`);
    if (ng > n) fail('message is damaged');
    let p = 0; if (xw) for (let i = 0; i <= ord; i++, p += xw) first[i] = bits(d, p + 1, xw - 1) * (bits(d, p, 1) ? -1 : 1);     // the first values, then the smallest difference
    const list = (A, w, a, b) => { for (let i = 0; i < ng; i++, p += w) A[i] = a + b * bits(d, p, w); p = p + 7 & ~7; return A; };
    const low = list(new Float64Array(ng), w, 0, 1), wide = list(new Uint8Array(ng), at(36), at(35), 1), long = list(new Uint32Array(ng), at(46), m.getUint32(q + 37), at(41));
    long[ng - 1] = m.getUint32(q + 42);
    const least = ord ? first[ord] : 0; let k = 0, c = 0, y = 0, z = 0;     // c: values so far that are not missing, y and z the last two of them
    for (let g = 0; g < ng; g++) {
      const w1 = wide[g], a = low[g] + least, e = Math.min(n, k + long[g]), gone = mm ? 2 ** (w1 || w) - mm : Infinity;     // the highest one or two numbers mean "missing"
      if (!w1 && low[g] >= gone) { out.fill(NaN, k, e); k = e; continue; }
      for (; k < e; k++) {
        let v = 0; if (w1) { v = bits(d, p, w1); p += w1; if (v >= gone) { out[k] = NaN; continue; } }
        v += a;
        if (ord) { if (c < ord) v = first[c++]; else v += ord === 2 ? 2 * y - z : y; z = y; y = v; }
        out[k] = (R + S * v) * T;
      }
    }
    if (k < n) fail('message is damaged');
  }

  // ECMWF's way, the lossless coder of CCSDS 121.0-B: blocks of J numbers, each block in whichever of a few simple codes came out
  // shortest. The numbers are normally differences from the one before; every r blocks one is given in full.
  function ccsds(d, m, q, n, out, R, S, T) {
    const w = m.getUint8(q + 19), flags = m.getUint8(q + 21), J = m.getUint8(q + 22), r = m.getUint16(q + 23); if (!w) return out.fill(R, 0, n);
    if (w > 32 || !J || J & 1 || !r) fail('message is damaged'); if (flags & 1) fail('data template 5.42 with signed numbers is not supported');
    const iw = w > 16 ? 5 : w > 8 ? 4 : w < 5 && flags & 16 ? (w < 3 ? 1 : 2) : 3, plainly = (1 << iw) - 1, diff = flags & 8, max = 2 ** w - 1, mid = 2 ** (w - 1), B = new Uint32Array(J);
    let p = 0, k = 0, x = 0;
    for (let b = 0; k < n; b++) {
      if (b >= r) b = 0;
      if (!b && flags & 32) p = p + 7 & ~7;
      let id = bits(d, p, iw), i = 0; p += iw; if (!id) id = bits(d, p++, 1) - 2;     // -2: nothing but zeros, -1: in pairs
      if (diff && !b) { x = bits(d, p, w); p += w; i = 1; }
      if (id === plainly) for (let j = i; j < J; j++, p += w) B[j] = bits(d, p, w);
      else {
        // The other codes start with numbers written as that many 0s and a 1. t holds the bits from p on, as far as they are read.
        const h = id - 1, m = id > 0 ? J : id < -1 ? 1 : J >> 1;
        for (let j = id > 0 ? i : 0, t = 0; j < m; j++) {
          let c = 0; while (!t && !(t = d.getUint32(p >>> 3) << (p & 7))) { c += 32 - (p & 7); p += 32 - (p & 7); }
          const z = Math.clz32(t); t = t << z << 1; p += z + 1; c += z;
          if (id > 0) B[j] = c << h; else if (id === -1) { let s = 0; while ((s + 1) * (s + 2) / 2 <= c) s++; c -= s * (s + 1) / 2; B[2 * j] = s - c; B[2 * j + 1] = c; } else B[0] = c;
        }
        if (h > 0) for (let j = i; j < J; j++, p += h) B[j] |= bits(d, p, h);
      }
      if (id === -2) {                                               // how many such blocks: 1 to 4, all up to the next 64th, 5 to 63
        const c = B[0], z = c < 4 ? c + 1 : c > 4 ? c : Math.min(r - b, 64 - b % 64), e = Math.min(n, k + z * J);
        out.fill((R + S * (diff ? x : 0)) * T, k, e); k = e; b += z - 1; continue;
      }
      if (i) out[k++] = (R + S * x) * T;
      for (; i < J && k < n; i++) {
        const v = B[i];                                               // 0, -1, 1, -2, 2 ... while there is room both ways, after that counting on in the only way left
        if (!diff) x = v; else if ((v >>> 1) + (v & 1) <= (x < mid ? x : max - x)) x += (v >>> 1) ^ -(v & 1); else x = x < mid ? v : max - v;
        out[k++] = (R + S * x) * T;
      }
    }
  }
  // As a JPEG 2000 picture. Needs j2k.js.
  function picture(d, m, q, n, out, R, S, T) {
    if (!m.getUint8(q + 19)) return out.fill(R, 0, n); if (!root.J2K) fail('data template 5.40 is not supported here');
    const { data } = root.J2K.decode(new Uint8Array(d.buffer, d.byteOffset, d.byteLength - 8)); if (data.length !== n) fail('message is damaged'); for (let k = 0; k < n; k++) out[k] = (R + S * data[k]) * T;
  }
  const HOW = { 0: (d, m, q, ...a) => plain(d, 0, m.getUint8(q + 19), ...a), 2: grouped, 3: grouped, 40: picture, 42: ccsds };

  // Puts rows and columns the usual way round.
  function order(a, { grid: { nx, ny }, scan, roll }) {
    if ((scan & 240) === 64 && !roll) return a;
    const out = new Float32Array(a.length), up = scan & 64, back = scan & 128, down = scan & 32, zig = scan & 16;
    if (!back && !down && !zig) for (let j = 0; j < ny; j++) {
      const p = j * nx, o = (up ? j : ny - 1 - j) * nx; out.set(a.subarray(p, p + nx - roll), o + roll); out.set(a.subarray(p + nx - roll, p + nx), o);
    }
    else for (let k = 0; k < a.length; k++) {
      const n = down ? ny : nx, o = Math.floor(k / n), t = zig && o & 1 ? n - 1 - k % n : k % n, i = down ? o : t, j = down ? t : o;
      out[(up ? j : ny - 1 - j) * nx + ((back ? nx - 1 - i : i) + roll) % nx] = a[k];
    }
    return out;
  }

  const scales = (d, q) => ({ bits: d.getUint8(q + 19), R: d.getFloat32(q + 11), E: s16(d, q + 15), D: s16(d, q + 17) });
  const padded = b => { const z = new Uint8Array(b.length + 8); z.set(b); return view(z); };

  // The numbers of one field out of the same bytes that fields() was given: nx * ny of them, NaN where there is none.
  function unpack(b, f) {
    const d = view(b), g = f.grid, q = f.s5, how = HOW[f.tpl];
    if (!g) fail(`grid template 3.${f.gdt} is not supported`);
    if (f.scan & 15) fail(`scanning mode ${f.scan} is not supported`);
    if (!how) fail(`data template 5.${f.tpl} is not supported`);
    const N = g.nx * g.ny, n = d.getUint32(q + 5), end = f.s7 + d.getUint32(f.s7), map = b[f.s6 + 5];
    if (end > b.length) fail('message is cut short');
    if (map && map !== 255) fail(`bitmap ${map} is not supported`);
    if (map ? n !== N : n > N) fail('message is damaged');
    const { R, E, D } = scales(d, q), out = new Float32Array(N);
    how(padded(b.subarray(f.s7 + 5, end)), d, q, n, out, R, 2 ** E, 1 / 10 ** D);
    if (!map) for (let i = N - 1, c = n, m = f.s6 + 6; i >= 0; i--) out[i] = b[m + (i >> 3)] >> 7 - (i & 7) & 1 ? out[--c] : NaN;     // spread out over the points that have a value
    return order(out, f);
  }

  // ---- some rows out of a simply packed message, without fetching the rest ----
  // From the first 600 bytes or so of a message, or null if rows cannot be picked out of it. dataAt: where the packed numbers start.
  function simple(head) {
    let f; try { f = fields(head)[0]; } catch { return null; }
    if (!f || f.off || f.tpl || !f.grid || f.scan & ~64 || head[f.s6 + 5] !== 255) return null;
    return { nx: f.grid.nx, ny: f.grid.ny, ...scales(view(head), f.s5), dataAt: f.s7 + 5, flipY: !(f.scan & 64), grid: f.grid, field: f };
  }
  // Rows a to b - 1 as far as there are any, and the bits they take up.
  const span = (h, a, b) => { a = Math.max(0, a); b = Math.max(a, Math.min(b, h.ny)); const w = h.nx * h.bits; return { a, b, from: (h.flipY ? h.ny - b : a) * w, to: (h.flipY ? h.ny - a : b) * w }; };
  // First and last byte, counted from the start of the message, that hold rows a to b - 1.
  function rowRange(h, a, b) { const s = span(h, a, b), p = s.from >> 3; return [h.dataAt + p, h.dataAt + Math.max(p, (s.to + 7 >> 3) - 1)]; }
  // Those rows from those bytes, southernmost first; NaN for rows the grid does not have.
  function rows(h, bytes, a, b) {
    const s = span(h, a, b), n = (s.b - s.a) * h.nx, out = new Float32Array(n);
    if (bytes.length * 8 < s.to - (s.from & ~7)) fail('message is cut short');
    plain(padded(bytes), s.from & 7, h.bits, n, out, h.R, 2 ** h.E, 1 / 10 ** h.D);
    const r = order(out, { grid: { nx: h.nx, ny: s.b - s.a }, scan: h.field.scan, roll: h.field.roll }); if (s.a === a && s.b === b) return r;
    const all = new Float32Array((b - a) * h.nx).fill(NaN); all.set(r, (s.a - a) * h.nx); return all;
  }

  root.GRIB = { fields: safe(fields), unpack: safe(unpack), simple, rowRange, rows: safe(rows) };
})(globalThis);
