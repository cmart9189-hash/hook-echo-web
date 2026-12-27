// Unpacks JPEG 2000 pictures as weather model files have them (GRIB data template 5.40): one grey picture in one tile. NOAA's RAP model
// is packed like that, without loss, and only that kind is read here. Follows ITU-T T.800. Joined to grib.js, which turns the whole numbers into temperatures and the like.
(function (root) {
  'use strict';
  const fail = why => { throw new Error('JPEG 2000 ' + why); };

  // ---- the arithmetic decoder (annex C) ----
  // For each of 47 states: how likely the unlikely answer is, and the states after a likely and an unlikely one. Bit 7 of the latter: swap the two.
  const QE = new Uint16Array([0x5601, 0x3401, 0x1801, 0x0AC1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401, 0x1C01, 0x1601, 0x5601, 0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201,
    0x1C01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101, 0x0AC1, 0x09C1, 0x08A1, 0x0521, 0x0441, 0x02A1, 0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005, 0x0001, 0x5601]);
  const MORE = new Uint8Array([1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46]);
  const LESS = new Uint8Array([129, 6, 9, 12, 29, 33, 134, 14, 14, 14, 17, 18, 20, 21, 142, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46]);

  // ---- one block of coefficients (annex D) ----
  // How the neighbours that have a value already are counted: left and right 1 each, above and below 3, corners 9. From that count: which
  // of the nine contexts a coefficient has, for pictures of flat, upright (sideways detail) and slanted detail.
  const zero = [0, 1, 2].map(kind => Uint8Array.from({ length: 45 }, (_, k) => {
    let h = k % 3, v = (k / 3 | 0) % 3; const d = k / 9 | 0; if (kind === 1) [h, v] = [v, h];
    if (kind === 2) { const s = h + v; return d > 2 ? 8 : d === 2 ? s ? 7 : 6 : d ? s > 1 ? 5 : s ? 4 : 3 : Math.min(2, s); }
    return h === 2 ? 8 : h ? v ? 7 : d ? 6 : 5 : v ? v + 2 : Math.min(2, d);
  }));
  const SIGN = [[13, 1], [12, 1], [11, 1], [10, 1], [9, 0], [10, 0], [11, 0], [12, 0], [13, 0]];                 // by 3 * (left and right) + (above and below) + 4
  const S = 66, mag = new Int32Array(S * S), neg = new Uint8Array(S * S), sig = new Uint8Array(S * S), nb = new Uint8Array(S * S), did = new Uint8Array(S * S), old = new Uint8Array(S * S);      // a margin of one all round

  // Decodes a block of w by h into mag and neg. planes: how many bit planes it has, passes: how many of the three passes per plane are there.
  // Returns the lowest plane reached.
  function block(data, w, h, planes, passes, kind, marks) {
    mag.fill(0); neg.fill(0); sig.fill(0); nb.fill(0); did.fill(0); old.fill(0);
    const I = new Uint8Array(19), M = new Uint8Array(19), Z = zero[kind], end = data.length; I[0] = 4; I[17] = 3; I[18] = 46;
    let bp = 0, a = 0x8000, ct = 0, c = (end ? data[0] : 255) << 16;
    const next = () => {
      const x = bp < end ? data[bp] : 255, y = bp + 1 < end ? data[bp + 1] : 255;
      if (x === 255) { if (y > 0x8f) { c = c + 0xff00 | 0; ct = 8; } else { bp++; c = c + (y << 9) | 0; ct = 7; } } else { bp++; c = c + (y << 8) | 0; ct = 8; }
    };
    next(); c <<= 7; ct -= 7;
    const bit = k => {
      const s = I[k], q = QE[s]; let r = M[k]; a -= q;
      if ((c >>> 16) < q) { if (a < q) I[k] = MORE[s]; else { r ^= 1; if (LESS[s] & 128) M[k] ^= 1; I[k] = LESS[s] & 127; } a = q; }
      else { c = c - (q << 16) | 0; if (a & 0x8000) return r; if (a < q) { r ^= 1; if (LESS[s] & 128) M[k] ^= 1; I[k] = LESS[s] & 127; } else I[k] = MORE[s]; }
      do { if (!ct) next(); a <<= 1; c <<= 1; ct--; } while (!(a & 0x8000)); return r;
    };
    const side = i => sig[i] ? neg[i] ? -1 : 1 : 0, cut = x => x > 1 ? 1 : x < -1 ? -1 : x;
    const wake = (i, one) => {                                         // a coefficient gets its first bit, and its sign
      const [k, flip] = SIGN[3 * cut(side(i - 1) + side(i + 1)) + cut(side(i - S) + side(i + S)) + 4]; neg[i] = bit(k) ^ flip; mag[i] = one; sig[i] = 1;
      nb[i - 1]++; nb[i + 1]++; nb[i - S] += 3; nb[i + S] += 3; nb[i - S - 1] += 9; nb[i - S + 1] += 9; nb[i + S - 1] += 9; nb[i + S + 1] += 9;
    };
    let p = planes - 1;
    for (let k = 0, pass = 2; k < passes; k++) {
      const one = 1 << p; if (p < 0 || p > 30) fail('block is damaged');
      for (let y0 = 0; y0 < h; y0 += 4) {
        const y1 = Math.min(h, y0 + 4);
        for (let x = 0; x < w; x++) {
          let i = (y0 + 1) * S + x + 1;
          if (pass === 0) { for (let y = y0; y < y1; y++, i += S) if (!sig[i] && nb[i]) { did[i] = 1; if (bit(Z[nb[i]])) wake(i, one); } }
          else if (pass === 1) { for (let y = y0; y < y1; y++, i += S) if (sig[i] && !did[i]) { if (bit(old[i] ? 16 : nb[i] ? 15 : 14)) mag[i] |= one; old[i] = 1; } }
          else {
            let y = y0;
            if (y1 - y0 === 4 && !(nb[i] | nb[i + S] | nb[i + 2 * S] | nb[i + 3 * S] | sig[i] | sig[i + S] | sig[i + 2 * S] | sig[i + 3 * S] | did[i] | did[i + S] | did[i + 2 * S] | did[i + 3 * S])) {
              if (!bit(17)) continue; const r = bit(18) * 2 + bit(18); y += r; i += r * S; wake(i, one); y++; i += S;
            }
            for (; y < y1; y++, i += S) if (!sig[i] && !did[i] && bit(Z[nb[i]])) wake(i, one);
          }
        }
      }
      if (pass === 2) { if (marks && (bit(18) * 8 + bit(18) * 4 + bit(18) * 2 + bit(18)) !== 10) fail('block is damaged'); did.fill(0); p--; pass = 0; } else pass++;
    }
    return p + 1;
  }

  // ---- the order of the packets (annex B) ----
  class Bits {                                                       // after a byte of 255 the next has only seven bits
    constructor(b, p) { this.b = b; this.p = p; this.n = 0; this.v = 0; }
    get() { if (!this.n) { const ff = this.v === 255; if (this.p >= this.b.length) fail('packet is cut short'); this.v = this.b[this.p++]; this.n = ff ? 7 : 8; } return this.v >> --this.n & 1; }
    many(k) { let v = 0; while (k--) v = v * 2 + this.get(); return v; }
    end() { if (this.v === 255) this.p++; this.n = 0; this.v = 0; return this.p; }
  }
  class Tree {                                                       // a tag tree: each number is at least as large as that of its parent
    constructor(w, h) { this.L = []; for (;;) { this.L.push({ w, v: new Int32Array(w * h), done: new Uint8Array(w * h) }); if (w * h < 2) break; w = w + 1 >> 1; h = h + 1 >> 1; } }
    // Reads until it is clear whether the number at x, y is below lim, and returns it, or lim if it is not.
    get(bits, x, y, lim) {
      let v = 0;
      for (let k = this.L.length - 1; k >= 0; k--) {
        const l = this.L[k], i = (y >> k) * l.w + (x >> k); if (l.v[i] < v) l.v[i] = v;
        while (!l.done[i] && l.v[i] < lim) if (bits.get()) l.done[i] = 1; else l.v[i]++;
        v = l.v[i]; if (!l.done[i]) return lim;
      }
      return v;
    }
  }

  // -> { w, h, data }: the picture as whole numbers.
  function decode(b) {
    const d = new DataView(b.buffer, b.byteOffset, b.length); if (b.length < 40 || d.getUint16(0) !== 0xff4f) fail('picture has no beginning');
    let q = 2, cod = null, qcd = null, W = 0, H = 0, depth = 8, signed = false; const parts = [];
    for (;;) {
      if (q + 4 > b.length) break; const m = d.getUint16(q), n = d.getUint16(q + 2), p = q + 4; if (m === 0xffd9) break;
      if (m === 0xff51) {
        W = d.getUint32(p + 2); H = d.getUint32(p + 6); depth = (b[p + 36] & 127) + 1; signed = b[p + 36] > 127;
        if (d.getUint32(p + 10) || d.getUint32(p + 14) || d.getUint32(p + 26) || d.getUint32(p + 30) || d.getUint32(p + 18) < W || d.getUint32(p + 22) < H || d.getUint16(p + 34) !== 1 || b[p + 37] !== 1 || b[p + 38] !== 1 || W * H > 5e7 || depth > 30) fail('picture of this kind is not supported');
      } else if (m === 0xff52) {
        const s = b[p], levels = b[p + 5]; cod = { s, order: b[p + 1], layers: d.getUint16(p + 2), levels, cw: b[p + 6] + 2, ch: b[p + 7] + 2, style: b[p + 8], pp: Array.from({ length: levels + 1 }, (_, r) => s & 1 ? [b[p + 10 + r] & 15, b[p + 10 + r] >> 4] : [15, 15]) };
        if (b[p + 9] !== 1 || cod.style & ~32 || cod.cw > 6 || cod.ch > 6 || levels > 32) fail('picture of this kind is not supported');
      } else if (m === 0xff5c) {
        if (b[p] & 31) fail('picture of this kind is not supported'); const guard = b[p] >> 5; qcd = k => guard + (b[p + 1 + k] >> 3) - 1;      // how many bit planes each band has
      } else if (m === 0xff90) {                                    // a piece of the tile, with a small header of its own
        if (d.getUint16(p)) fail('picture in several tiles is not supported'); const len = d.getUint32(p + 2), end = len ? Math.min(b.length, q + len) : b.length; let r = p + 8;
        while (r + 4 <= end && d.getUint16(r) !== 0xff93) r += 2 + d.getUint16(r + 2); parts.push(b.subarray(r + 2, end)); q = end; continue;
      } else if (m === 0xff53 || m === 0xff5d || m === 0xff60 || m === 0xff61) fail('picture of this kind is not supported');
      q += 2 + n;
    }
    if (!W || !H || !cod || !qcd || !parts.length) fail('picture is cut short');
    let body = parts[0]; if (parts.length > 1) { body = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let o = 0; for (const x of parts) { body.set(x, o); o += x.length; } }

    // The picture in ever finer steps. Each has one band (the coarsest) or three, cut into precincts and those into blocks.
    const { levels: N } = cod, up = (v, k) => Math.ceil(v / 2 ** k), res = [];
    for (let r = 0; r <= N; r++) {
      const rw = up(W, N - r), rh = up(H, N - r), [px, py] = cod.pp[r], half = r ? 1 : 0, cx = Math.min(cod.cw, px - half), cy = Math.min(cod.ch, py - half), np = up(rw, px) * up(rh, py), n = r ? N - r + 1 : N;
      if (cx < 0 || cy < 0) fail('picture is damaged');
      const bands = (r ? [[1, 0], [0, 1], [1, 1]] : [[0, 0]]).map(([hx, hy], k) => {
        const w = Math.max(0, r ? up(W - hx * 2 ** (n - 1), n) : rw), h = Math.max(0, r ? up(H - hy * 2 ** (n - 1), n) : rh), planes = qcd(r ? 3 * (r - 1) + 1 + k : 0);
        return { w, h, hx, hy, kind: hx && hy ? 2 : hx ? 1 : 0, planes, a: new Int32Array(w * h) };
      });
      const P = Array.from({ length: np }, (_, i) => bands.map(B => {
        const pw = 1 << px - half, ph = 1 << py - half, x0 = i % up(rw, px) * pw, y0 = Math.floor(i / up(rw, px)) * ph, x1 = Math.min(B.w, x0 + pw), y1 = Math.min(B.h, y0 + ph), nx = x1 > x0 ? Math.ceil((x1 - x0) / (1 << cx)) : 0, ny = y1 > y0 ? Math.ceil((y1 - y0) / (1 << cy)) : 0;
        return { nx, ny, inc: nx * ny ? new Tree(nx, ny) : null, zero: nx * ny ? new Tree(nx, ny) : null, B, blocks: Array.from({ length: nx * ny }, (_, k) => { const x = x0 + (k % nx << cx), y = y0 + (Math.floor(k / nx) << cy); return { x, y, w: Math.min(x1, x + (1 << cx)) - x, h: Math.min(y1, y + (1 << cy)) - y, seen: false, z: 0, len: 3, passes: 0, bits: [], size: 0 }; }) };
      }));
      res.push({ w: rw, h: rh, bands, P });
    }

    // Packets: for each layer, step and precinct, which blocks get how many more passes, then the bytes of those.
    let at = 0; const packet = (l, r, p) => {
      if (body[at] === 0xff && body[at + 1] === 0x91) at += 6; if (at >= body.length) return false; const h = new Bits(body, at), got = [];
      if (h.get()) for (const s of res[r].P[p]) for (let k = 0; k < s.blocks.length; k++) {
        const c = s.blocks[k], x = k % s.nx, y = Math.floor(k / s.nx);
        if (!(c.seen ? h.get() : s.inc.get(h, x, y, l + 1) <= l)) continue;
        if (!c.seen) { c.seen = true; c.z = s.zero.get(h, x, y, 99); }
        let n = 1; if (h.get()) { n = 2; if (h.get()) { n = 3 + h.many(2); if (n === 6) { n = 6 + h.many(5); if (n === 37) n = 37 + h.many(7); } } }
        while (h.get()) c.len++; got.push([c, h.many(c.len + (31 - Math.clz32(n)))]); c.passes += n;
      }
      at = h.end(); if (body[at] === 0xff && body[at + 1] === 0x92) at += 2;
      for (const [c, n] of got) { if (at + n > body.length) fail('picture is cut short'); c.bits.push(body.subarray(at, at + n)); c.size += n; at += n; } return true;
    };
    const L = cod.layers, each = f => { for (let r = 0; r <= N; r++) for (let p = 0; p < res[r].P.length; p++) f(r, p); };
    if (cod.order === 0) for (let l = 0; l < L; l++) each((r, p) => packet(l, r, p));
    else if (cod.order === 1) for (let r = 0; r <= N; r++) for (let l = 0; l < L; l++) for (let p = 0; p < res[r].P.length; p++) packet(l, r, p);
    else { if (res.some(x => x.P.length > 1)) fail('order of the packets is not supported'); each((r, p) => { for (let l = 0; l < L; l++) packet(l, r, p); }); }

    for (const { P } of res) for (const p of P) for (const { B, blocks } of p) for (const c of blocks) {
      if (!c.passes) continue; let data = c.bits[0]; if (c.bits.length > 1) { data = new Uint8Array(c.size); let o = 0; for (const x of c.bits) { data.set(x, o); o += x.length; } }
      const low = block(data, c.w, c.h, B.planes - c.z, c.passes, B.kind, cod.style & 32), mid = low ? 1 << low - 1 : 0;      // what was left off is taken as half
      for (let y = 0; y < c.h; y++) for (let x = 0, i = (y + 1) * S + 1, o = (c.y + y) * B.w + c.x; x < c.w; x++, i++, o++) if (mag[i]) B.a[o] = neg[i] ? -mag[i] - mid : mag[i] + mid;
    }

    // ---- put the steps together again (annex F) ----
    let cur = res[0].bands[0].a;
    for (let r = 1; r <= N; r++) {
      const { w, h, bands } = res[r], [HL, LH, HH] = bands, lw = w + 1 >> 1, lh = h + 1 >> 1, out = new Int32Array(w * h);
      for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) out[2 * y * w + 2 * x] = cur[y * lw + x];
      for (let y = 0; y < HL.h; y++) for (let x = 0; x < HL.w; x++) out[2 * y * w + 2 * x + 1] = HL.a[y * HL.w + x];
      for (let y = 0; y < LH.h; y++) for (let x = 0; x < LH.w; x++) out[(2 * y + 1) * w + 2 * x] = LH.a[y * LH.w + x];
      for (let y = 0; y < HH.h; y++) for (let x = 0; x < HH.w; x++) out[(2 * y + 1) * w + 2 * x + 1] = HH.a[y * HH.w + x];
      if (w > 1) for (let y = 0; y < h; y++) lift(out, y * w, 1, w, 1); if (h > 1) lift(out, 0, w, h, w); cur = out;
    }
    const half = signed ? 0 : 2 ** (depth - 1); for (let i = 0; i < cur.length; i++) cur[i] += half; return { w: W, h: H, data: cur };
  }

  // Undoes the wavelet along lines of n numbers that lie d apart, for m lines side by side. Beyond its ends a line is mirrored.
  function lift(a, o, d, n, m) {
    for (const odd of [0, 1]) for (let i = odd; i < n; i += 2) {
      const l = (i ? -1 : 1) * d, r = (i < n - 1 ? 1 : -1) * d; let p = o + i * d;
      if (odd) for (const e = p + m; p < e; p++) a[p] += a[p + l] + a[p + r] >> 1; else for (const e = p + m; p < e; p++) a[p] -= a[p + l] + a[p + r] + 2 >> 2;
    }
  }

  root.J2K = { decode };
})(globalThis);
