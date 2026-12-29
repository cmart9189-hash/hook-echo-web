// NEXRAD Level II reader. Works on a whole volume file, the first part of one, or single
// real-time chunks. Runs in a worker in the app and in Node for the tests.
(function (root) {
  'use strict';
  const te = new TextDecoder('latin1');
  const str = (b, o, n) => te.decode(b.subarray(o, o + n));
  let X, mem;

  async function init(bytes) {
    const m = await WebAssembly.instantiate(bytes, {});
    X = (m.instance || m).exports; mem = X.memory;
  }
  const u8 = () => new Uint8Array(mem.buffer);

  function bunzip(src) {
    for (let cap = Math.max(2 << 20, src.length * 12); cap <= 128 << 20; cap *= 2) {
      X.reset();
      const i = X.alloc(src.length), o = X.alloc(cap);
      if (!i || !o) throw new Error('out of memory');
      u8().set(src, i);
      const n = X.bunzip(i, src.length, o, cap);
      if (n >= 0) return u8().slice(o, o + n);
      if (n === -2) return null;
    }
    return null;
  }

  // Splits a file into its compressed records. Stops quietly at a record that was cut off.
  function* records(b, start) {
    const dv = new DataView(b.buffer, b.byteOffset, b.length);
    let p = start;
    while (p + 7 <= b.length) {
      const n = Math.abs(dv.getInt32(p));
      if (!n || b[p + 4] !== 0x42 || b[p + 5] !== 0x5A) return;
      if (p + 4 + n > b.length) return;
      yield b.subarray(p + 4, p + 4 + n);
      p += 4 + n;
    }
  }

  function messages(buf, dv, fn) {                             // fn(type, offset of the message body, where the message ends)
    const len = buf.length;
    let p = 0;
    while (p + 28 <= len) {
      const size = dv.getUint16(p + 12), type = buf[p + 15], n = type === 31 ? 12 + size * 2 : 2432;
      if (n < 60) return len;                                   // not radar data any more
      if (p + n > len) return p;
      if (type === 31 || type === 1) fn(type, p + 28, p + n);
      p += n;
    }
    return p;
  }

  // What is in a block of messages, without unpacking the data: one entry per elevation cut.
  function peek(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.length), cuts = new Map();
    const end = messages(buf, dv, (type, o, till) => {
      let num, elev, status, has = '';
      if (type === 31) {
        num = buf[o + 22]; elev = dv.getFloat32(o + 24); status = buf[o + 21];
      } else {
        num = dv.getUint16(o + 16); elev = dv.getUint16(o + 14) * 180 / 32768; status = dv.getUint16(o + 12);
      }
      if (!num || num > 60) return;
      let c = cuts.get(num);
      if (!c) {
        if (type === 31) {
          const nb = dv.getUint16(o + 30);
          for (let i = 0; i < nb && i < 10; i++) { const q = o + dv.getUint32(o + 32 + 4 * i); if (q + 4 < buf.length) has += str(buf, q + 1, 3) + ','; }
        } else has = (dv.getUint16(o + 26) ? 'REF,' : '') + (dv.getUint16(o + 28) ? 'VEL,SW ,' : '');
        cuts.set(num, c = { num, elev: 0, count: 0, has, done: false, n: type === 31 && buf[o + 20] === 1 ? 720 : 360,
          t: type === 31 ? (dv.getUint16(o + 8) - 1) * 864e5 + dv.getUint32(o + 4) : (dv.getUint16(o + 4) - 1) * 864e5 + dv.getUint32(o) });
      }
      c.elev += elev; c.count++; c.till = till;
      if (status === 2 || status === 4) c.done = true;
    });
    return { cuts, end };
  }

  // The order of a scan's cuts, from the messages at its very start (type 5): { elev, long: the long-range cut, half: with half-degree rays }.
  function pattern(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.length);
    for (let p = 0; p + 28 <= buf.length; p += 2432) {
      if (buf[p + 15] !== 5) continue; const o = p + 28, n = dv.getUint16(o + 6), out = []; if (!n || n > 45 || o + 22 + n * 46 > buf.length) return null;
      for (let i = 0; i < n; i++) { const q = o + 22 + i * 46; out.push({ elev: dv.getUint16(q) * 180 / 32768, long: buf[q + 3] === 1, half: !!(buf[q + 4] & 1) }); }
      return out;
    }
    return null;
  }

  const NAMES = { 'REF': 'REF', 'VEL': 'VEL', 'SW ': 'SW', 'ZDR': 'ZDR', 'PHI': 'PHI', 'RHO': 'RHO' };

  // Collects radials into sweeps. want: Set of moments, or null for all.
  class Builder {
    constructor(want, only) { this.want = want; this.only = only || null; this.sweeps = new Map(); this.info = {}; }

    header(b) {
      const dv = new DataView(b.buffer, b.byteOffset, b.length);
      this.info.time = (dv.getUint32(12) - 1) * 864e5 + dv.getUint32(16);
      const id = str(b, 20, 4).replace(/[^A-Z0-9]/g, ''); if (id) this.info.site = id;
    }

    // Returns how far it read, so a caller can carry a cut-off message over to the next piece.
    radials(buf) {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.length);
      return messages(buf, dv, (type, o) => {
        if (this.only && !this.only.has(type === 31 ? buf[o + 22] : dv.getUint16(o + 16))) return;
        if (type === 31) this.msg31(buf, dv, o); else this.msg1(buf, dv, o);
      });
    }

    sweep(num, elev, daz, t) {
      let s = this.sweeps.get(num);
      if (!s) {
        const n = daz > 0.75 ? 360 : 720;
        s = { num, n, elevSum: 0, count: 0, start: t, end: t, done: false, nyq: 0, m: {}, seen: new Uint8Array(n) };
        this.sweeps.set(num, s);
      }
      s.elevSum += elev; s.count++;
      if (t < s.start) s.start = t;
      if (t > s.end) s.end = t;
      return s;
    }

    moment(s, name, ng, r0, dr, bits, scale, offset) {
      let m = s.m[name];
      if (!m) {
        m = s.m[name] = { ng, r0, dr, bits, scale, offset, data: new (bits === 16 ? Uint16Array : Uint8Array)(s.n * ng), rows: new Uint8Array(s.n) };
      } else if (ng > m.ng) {                                  // a longer ray than the first one
        const d = new m.data.constructor(s.n * ng);
        for (let r = 0; r < s.n; r++) d.set(m.data.subarray(r * m.ng, (r + 1) * m.ng), r * ng);
        m.data = d; m.ng = ng;
      }
      return m;
    }

    msg31(b, dv, o) {
      const t = (dv.getUint16(o + 8) - 1) * 864e5 + dv.getUint32(o + 4);
      const az = dv.getFloat32(o + 12), status = b[o + 21], num = b[o + 22], elev = dv.getFloat32(o + 24);
      const nb = dv.getUint16(o + 30), daz = b[o + 20] === 1 ? 0.5 : 1;
      if (!(az >= 0 && az <= 360)) return;
      const s = this.sweep(num, elev, daz, t);
      const row = Math.floor(az / (360 / s.n)) % s.n;
      s.seen[row] = 1;
      for (let i = 0; i < nb && i < 10; i++) {
        const q = o + dv.getUint32(o + 32 + 4 * i);
        if (q + 28 > b.length || q <= o) continue;
        const name = str(b, q + 1, 3);
        if (name === 'VOL') {
          const I = this.info;
          I.lat = dv.getFloat32(q + 8); I.lon = dv.getFloat32(q + 12);
          I.alt = dv.getInt16(q + 16) + dv.getUint16(q + 18); I.vcp = dv.getUint16(q + 40);
        } else if (name === 'RAD') {
          s.nyq = dv.getInt16(q + 16) / 100;
        } else if (NAMES[name]) {
          const k = NAMES[name];
          if (this.want && !this.want.has(k)) continue;
          const ng = dv.getUint16(q + 8), bits = b[q + 19];
          if (!ng || q + 28 + ng * (bits >> 3) > b.length) continue;
          const m = this.moment(s, k, ng, dv.getInt16(q + 10), dv.getInt16(q + 12), bits, dv.getFloat32(q + 20), dv.getFloat32(q + 24));
          const at = row * m.ng; m.rows[row] = 1;
          if (bits === 16) for (let g = 0; g < ng; g++) m.data[at + g] = dv.getUint16(q + 28 + 2 * g);
          else m.data.set(b.subarray(q + 28, q + 28 + ng), at);
        }
      }
      if (status === 2 || status === 4) s.done = true;
      this.info.last = t;
    }

    // 1991-2008 format: one-degree rays, 1 km reflectivity and 250 m velocity.
    msg1(b, dv, o) {
      const t = (dv.getUint16(o + 4) - 1) * 864e5 + dv.getUint32(o), k = 180 / 32768;
      const az = dv.getUint16(o + 8) * k, status = dv.getUint16(o + 12), elev = dv.getUint16(o + 14) * k, num = dv.getUint16(o + 16);
      if (!num || num > 40) return;
      const s = this.sweep(num, elev, 1, t), row = Math.floor(az) % 360;
      s.seen[row] = 1; s.nyq = dv.getInt16(o + 60) / 100; this.info.vcp = dv.getUint16(o + 44);
      const put = (name, ptr, ng, r0, dr, scale, offset) => {
        if (!ptr || !ng || (this.want && !this.want.has(name)) || o + ptr + ng > b.length) return;
        const m = this.moment(s, name, ng, r0, dr, 8, scale, offset);
        m.data.set(b.subarray(o + ptr, o + ptr + ng), row * m.ng); m.rows[row] = 1;
      };
      const zr = dv.getInt16(o + 18), vr = dv.getInt16(o + 20), zd = dv.getUint16(o + 22), vd = dv.getUint16(o + 24);
      const zn = dv.getUint16(o + 26), vn = dv.getUint16(o + 28), fine = dv.getUint16(o + 42) !== 4;
      put('REF', dv.getUint16(o + 36), zn, zr, zd, 2, 66);
      put('VEL', dv.getUint16(o + 38), vn, vr, vd, fine ? 2 : 1, 129);
      put('SW', dv.getUint16(o + 40), vn, vr, vd, 2, 129);
      if (status === 2 || status === 4) s.done = true;
      this.info.last = t;
    }

    finish() {
      const out = [];
      for (const s of this.sweeps.values()) {
        const names = Object.keys(s.m);
        if (!names.length) continue;
        for (const k of names) fillGaps(s.m[k], s.n);
        out.push({ num: s.num, n: s.n, elev: s.elevSum / s.count, count: s.count, start: s.start, end: s.end,
          done: s.done || s.count >= s.n - 2, nyq: s.nyq, seen: s.seen, m: Object.fromEntries(names.map(k => { const { rows, ...r } = s.m[k]; return [k, r]; })) });
      }
      out.sort((a, b) => a.num - b.num);
      return { info: this.info, sweeps: out };
    }
  }

  // A ray that fell between two bins leaves an empty row; borrow the neighbour's.
  function fillGaps(m, n) {
    for (let r = 0; r < n; r++) if (!m.rows[r]) {
      const a = (r + n - 1) % n, b = (r + 1) % n, src = m.rows[a] === 1 ? a : m.rows[b] === 1 ? b : -1;
      if (src >= 0) { m.data.copyWithin(r * m.ng, src * m.ng, (src + 1) * m.ng); m.rows[r] = 2; }
    }
  }

  // opts: want (moments), maxSweep (stop once this elevation number is finished), need(builder) => stop early
  function decode(bytes, opts = {}) {
    const B = new Builder(opts.want ? new Set(opts.want) : null);
    const magic = str(bytes, 0, 4);
    let start = 0;
    if (magic === 'AR2V' || magic === 'ARCH') { B.header(bytes); start = 24; }
    if (bytes[start + 4] === 0x42 && bytes[start + 5] === 0x5A) {
      for (const rec of records(bytes, start)) {
        const raw = bunzip(rec);
        if (raw) B.radials(raw);
        if (opts.stop && opts.stop(B)) break;
      }
    } else B.radials(bytes.subarray(start));                    // old files are not split into records
    return B;
  }

  // ---- things worked out from velocity ----
  function velocityInputs(s, REF) {
    const V = s.m.VEL, n = s.n * V.ng;
    X.reset();
    const pv = X.alloc(n * 4), po = X.alloc(n), pf = X.alloc(n);
    const v = new Float32Array(mem.buffer, pv, n), ok = new Uint8Array(mem.buffer, po, n), d = V.data;
    const k = 1 / V.scale, off = V.offset;
    for (let i = 0; i < n; i++) { const r = d[i]; if (r > 1) { v[i] = (r - off) * k; ok[i] = 1; } else { v[i] = 0; ok[i] = 0; } }
    return { V, n, pv, po, pf };
  }

  // Gates per ring when reading the wind: 10 km of range, or less at steep tilts so that a ring stays within 300 m of height.
  const ring = (s, V) => Math.max(2, Math.round(Math.min(1e4, 300 / Math.sin(Math.max(.1, s.elev || .5) * Math.PI / 180)) / V.dr));

  // Unfolded velocity as 16-bit: (raw - 4000) / 20 m/s; 0 = none, 1 = range folded.
  // wind: { L: [[height above the sea, east, north], ...], alt: height of the radar, pull: how far to trust it }, if there is one.
  function unfold(s, on, wind) {
    const { V, n, pv, po, pf } = velocityInputs(s);
    if (on && s.nyq > 4) {
      const per = ring(s, V), nb = Math.ceil(V.ng / per), ph = X.alloc(nb * 8), hint = new Float32Array(mem.buffer, ph, nb * 2).fill(0), L = wind && wind.L, KA = 6371008.8 * 4 / 3, se = Math.sin((s.elev || .5) * Math.PI / 180);
      if (L && L.length) for (let b = 0; b < nb; b++) {
        const r = V.r0 + (b + .5) * per * V.dr, h = Math.sqrt(r * r + KA * KA + 2 * r * KA * se) - KA + (wind.alt || 0); let i = 1; while (i < L.length - 1 && L[i][0] < h) i++;
        const A = L[i - 1], B = L[i] || A, f = Math.min(1, Math.max(0, (h - A[0]) / (B[0] - A[0] || 1))); hint[b * 2] = A[1] + (B[1] - A[1]) * f; hint[b * 2 + 1] = A[2] + (B[2] - A[2]) * f;
      }
      X.dealias(pv, po, s.n, V.ng, V.r0, V.dr, s.nyq, per, ph, L && L.length ? wind.pull || .01 : .0006, pf);
    }
    const v = new Float32Array(mem.buffer, pv, n), ok = new Uint8Array(mem.buffer, po, n), f = new Int8Array(mem.buffer, pf, n);
    const out = new Uint16Array(n), span = on && s.nyq > 4 ? 2 * s.nyq : 0, d = V.data;
    for (let i = 0; i < n; i++) {
      if (ok[i]) { const x = v[i] + f[i] * span; v[i] = x; out[i] = Math.max(2, Math.round(x * 20) + 4000); } else out[i] = d[i];
    }
    return { ng: V.ng, r0: V.r0, dr: V.dr, bits: 16, scale: 20, offset: 4000, data: out, _: { pv, po, n } };
  }

  // Rotation in 1e-3/s as 8-bit: (raw - 128) / 5. Weak echo is masked so noise does not light up.
  function rotation(s, U, ref) {
    const { pv, po, n } = U._, ng = U.ng;
    const ok = new Uint8Array(mem.buffer, po, n);
    if (ref) {
      const R = ref.m.REF, thr = 15 * R.scale + R.offset, ratio = ref.n / s.n, w = R.ng;
      for (let r = 0; r < s.n; r++) {
        const e = Math.floor((r + 0.5) * ratio), rr = e * w; if (!ref.seen[e] && !R.data.subarray(rr, rr + w).some(v => v)) continue;      // in old scans rays of the echo are missing here and there: there nobody knows how strong it is, and the wind counts all the same
        for (let g = 0; g < ng; g++) {
          const q = Math.round((U.r0 + g * U.dr - R.r0) / R.dr);
          if (q < 0 || q >= w || R.data[rr + q] < thr) ok[r * ng + g] = 0;
        }
      }
    }
    const po2 = X.alloc(n * 4);
    X.azshear(pv, po, s.n, ng, U.r0, U.dr, 2 * Math.PI / s.n, po2);
    const f = new Float32Array(mem.buffer, po2, n), out = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (f[i] > -900) out[i] = Math.max(2, Math.min(255, Math.round(f[i] * 5) + 128));
    return { ng, r0: U.r0, dr: U.dr, bits: 8, scale: 5, offset: 128, data: out };
  }

  // The reflectivity sweep that goes with a Doppler sweep (its own, or the surveillance cut before it).
  function refFor(sweeps, s) {
    if (s.m.REF) return s;
    let best = null;
    for (const q of sweeps) if (q.m.REF && Math.abs(q.elev - s.elev) < 0.25 && (!best || Math.abs(q.start - s.start) < Math.abs(best.start - s.start))) best = q;
    return best;
  }

  function derive(vol, { dealias = true, rot = true } = {}) {
    for (const s of vol.sweeps) if (s.m.VEL) {
      const U = unfold(s, dealias);
      if (rot) s.m.ROT = rotation(s, U, refFor(vol.sweeps, s));
      delete U._; s.m.VEL = U;
    }
    return vol;
  }

  const api = { init, bunzip, records, Builder, decode, derive, unfold, rotation, refFor, peek, pattern };
  if (typeof module !== 'undefined') module.exports = api; else root.L2 = api;
})(typeof self !== 'undefined' ? self : this);
