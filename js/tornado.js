// Looks for tornadoes in one radar scan. First it finds every spot where the wind turns tightly: toward the radar on one side, away from it right beside. Then it measures
// each spot, 40 numbers in all: how fast and how tight it turns, how deep it is, the echo around it, and whether something that is not rain flies there, which makes the
// correlation coefficient drop (debris). Then it judges them: a small neural network looks at the numbers and at a little picture of the spot, and a forest of decision trees at the numbers.
// Both have learned from scans of past storms, with and without a tornado (tools/tornado/). What they have learned is in tornado-net.js.
// Runs in the radar worker after level2.js, and in Node for the training and the tests.
(function (root) {
  'use strict';
  const RAD = Math.PI / 180, KA = 6371008.8 * 4 / 3, NEAR = 5e3, FAR = 16e4, MOST = 40, SEED = 4.5;      // SEED: the turning from which a spot is looked at, in 1e-3/s
  const NAMES = ['range', 'height', 'width', 'nyq', 'tight', 'broad', 'gate', 'apart', 'depth', 'peak', 'rot1', 'rot3', 'div1', 'div3', 'rough', 'inn', 'out', 'even', 'spread', 'sw1', 'sw3', 'valid', 'tear',
    'z1', 'zmax', 'z10', 'f40', 'f20', 'edge', 'cc1', 'ccmin', 'ccbg', 'a80', 'a90', 'zdeb', 'zdrdeb', 'zdrbg', 'off', 'seeds', 'rank'];
  const val = (M, i) => { const x = M.data[i]; return x > 1 ? (x - M.offset) / M.scale : NaN; };

  // Every gate of M within R metres of a place: fn(index, distance across, distance along, range).
  function around(M, n, r, az, R, fn) {
    const g0 = Math.max(0, Math.ceil((r - R - M.r0) / M.dr)), g1 = Math.min(M.ng - 1, Math.floor((r + R - M.r0) / M.dr)), step = 2 * Math.PI / n, mid = az / step - .5;
    for (let g = g0; g <= g1; g++) {
      const q = M.r0 + g * M.dr, y = q - r, w = Math.sqrt(R * R - y * y), k = Math.min(n / 4, w / (q * step)), a0 = Math.ceil(mid - k), a1 = Math.floor(mid + k);
      for (let a = a0; a <= a1; a++) fn(((a % n) + n) % n * M.ng + g, (a - mid) * step * q, y, q);
    }
  }
  // The plane that fits the wind best: [mean, change across, change along, how far it is off], or null with too few gates.
  function plane(P) {
    const n = P.length / 3; if (n < 6) return null; let sx = 0, sy = 0, sv = 0; for (let i = 0; i < P.length; i += 3) { sx += P[i]; sy += P[i + 1]; sv += P[i + 2]; } sx /= n; sy /= n; sv /= n;
    let xx = 0, yy = 0, xy = 0, xv = 0, yv = 0, vv = 0; for (let i = 0; i < P.length; i += 3) { const x = P[i] - sx, y = P[i + 1] - sy, v = P[i + 2] - sv; xx += x * x; yy += y * y; xy += x * y; xv += x * v; yv += y * v; vv += v * v; }
    const d = xx * yy - xy * xy; if (!(d > 1e-6 * xx * yy) || !d) return null; const b = (xv * yy - yv * xy) / d, c = (yv * xx - xv * xy) / d; return [sv, b, c, Math.sqrt(Math.max(0, vv - b * xv - c * yv) / n)];
  }

  // in: { n, nyq, elev, V (unfolded), ROT, SW, REF, refN, RHO, ZDR, ccN }, the last four from the long-range cut of the same tilt. RHO and ZDR are missing before about 2012.
  // out: [{ r, az, x: the numbers, d: { what they say, for people } }], the strongest first
  function find(S) {
    const { n, V, ROT } = S, step = 2 * Math.PI / n, g0 = Math.max(0, Math.ceil((NEAR - V.r0) / V.dr)), g1 = Math.min(ROT.ng, Math.floor((FAR - V.r0) / V.dr)), thr = ROT.offset + SEED * ROT.scale, seeds = [];
    for (let a = 0; a < n; a++) for (let g = g0, i = a * ROT.ng + g0; g < g1; g++, i++) {
      const v = ROT.data[i]; if (v < thr) continue; const up = (a + 1) % n * ROT.ng + g, dn = (a + n - 1) % n * ROT.ng + g;
      if (ROT.data[i - 1] > v || ROT.data[i + 1] > v || ROT.data[up] > v || ROT.data[dn] > v) continue; seeds.push([v, a, g]);      // the highest of its neighbours
    }
    seeds.sort((a, b) => b[0] - a[0]); const spots = [];
    for (const [v, a, g] of seeds) {
      const r = V.r0 + g * V.dr, az = (a + .5) * step; if (spots.length >= MOST * 3) break;
      if (spots.some(o => { const d = Math.abs(az - o.az), t = Math.min(d, 2 * Math.PI - d) * r; return t * t + (r - o.r) ** 2 < 25e5; })) continue; spots.push({ r, az, a, g, v });
    }
    const L = spots.map(p => couplet(S, p)).filter(Boolean); for (const c of L) c.sum = c.tight * c.peak * Math.sqrt(Math.max(1, echo(S, c))); L.sort((a, b) => b.sum - a.sum); const out = [];
    for (const c of L) { if (out.length >= MOST) break; if (!out.some(o => { const d = Math.abs(c.az - o.az), t = Math.min(d, 2 * Math.PI - d) * c.r; return t * t + (c.r - o.r) ** 2 < 9e6; })) out.push(c); }      // 3 km apart, so each vortex counts once
    out.forEach((c, i) => { measure(S, c, out.length, i); }); return out;
  }

  // The strongest pair of winds on both sides of a spot, taken over three gates in a row so that a single bad one does not count.
  function couplet(S, p) {
    const { n, V } = S, step = 2 * Math.PI / n, K = Math.min(60, Math.ceil(5200 / (p.r * step))), G = Math.max(1, Math.round(1500 / V.dr)), W = 2 * K + 1, H = 2 * G + 3, v = new Float32Array(W * H);
    for (let i = 0; i < W; i++) { const row = ((p.a - K + i) % n + n) % n * V.ng; for (let j = 0; j < H; j++) { const g = p.g - G - 1 + j; v[j * W + i] = g < 0 || g >= V.ng ? NaN : val(V, row + g); } }
    const mid = (j, i) => { const a = v[(j - 1) * W + i], b = v[j * W + i], c = v[(j + 1) * W + i]; if (a !== a) return b !== b ? c : c !== c ? b : (b + c) / 2; if (b !== b) return c !== c ? a : (a + c) / 2; if (c !== c) return (a + b) / 2; return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)); };
    const cell = p.r * step, near = Math.max(1, Math.floor(1700 / cell)), wide = Math.max(2, Math.floor(5000 / cell)), T = new Float32Array(H).fill(NaN), at = [], m = new Float32Array(W); let best = null, broad = 0, gate = 0;
    for (let j = 1; j < H - 1; j++) {
      for (let i = 0; i < W; i++) m[i] = mid(j, i); let t = 0, ti = 0, tk = 0;
      for (let i = 0; i < W - 1; i++) if (m[i] === m[i]) for (let k = 1; k <= wide && i + k < W; k++) {
        const d = m[i + k] - m[i]; if (d !== d) continue; const off = Math.abs(i + k / 2 - K) * cell; if (off > 2600) continue;
        if (k <= near && d > t && off < 1500) { t = d; ti = i; tk = k; } if (d > broad) broad = d; if (k === 1 && off < 1500 && d > gate) gate = d;
      }
      T[j] = t; at[j] = [ti, tk]; if (!best || t > best.t) best = { t, j, i: ti, k: tk };
    }
    if (!best || best.t < 8) return null; let deep = 1; for (let j = best.j + 1; j < H - 1 && T[j] > best.t / 2; j++) deep++; for (let j = best.j - 1; j > 0 && T[j] > best.t / 2; j--) deep++;
    const r = V.r0 + (p.g - G - 1 + best.j) * V.dr, az = ((p.a - K + best.i + best.k / 2 + .5) * step + 2 * Math.PI) % (2 * Math.PI);
    return { r, az, tight: best.t, broad, gate, apart: best.k * cell, depth: deep * V.dr, peak: (p.v - S.ROT.offset) / S.ROT.scale };
  }

  function echo(S, c) { let z = 0; if (S.REF) around(S.REF, S.refN || S.n, c.r, c.az, 2500, i => { const v = val(S.REF, i); if (v > z) z = v; }); return z; }      // the strongest echo there

  function measure(S, c, seeds, rank) {
    const { n, V, SW, REF, RHO, ZDR } = S, { r, az } = c, e = S.elev * RAD, height = Math.sqrt(r * r + KA * KA + 2 * r * KA * Math.sin(e)) - KA, nr = S.refN || n, nc = S.ccN || nr;
    const P1 = [], P3 = [], ring = [], cell = r * 2 * Math.PI / n, R1 = Math.max(1e3, 2.2 * cell), mean = L => L.length ? L.reduce((a, b) => a + b, 0) / L.length : NaN, pick = (L, q) => L.length ? L.sort((a, b) => a - b)[Math.min(L.length - 1, L.length * q | 0)] : NaN;
    let all = 0, have = 0, pairs = 0, torn = 0;
    around(V, n, r, az, 1e4, (i, x, y) => {
      const d = x * x + y * y, v = val(V, i); if (d < 9e6) { all++; if (v === v) have++; } if (v !== v) return;
      if (d < R1 * R1) P1.push(x / 1e3, y / 1e3, v); if (d < 9e6) P3.push(x / 1e3, y / 1e3, v); if (d > 16e6) ring.push(v);
      if (d < 16e6) { const u = val(V, i + 1); if (u === u) { pairs++; if (Math.abs(u - v) > Math.max(20, 1.3 * S.nyq)) torn++; } }
    });
    const a = plane(P1), b = plane(P3), base = ring.length > 30 ? pick(ring, .5) : b ? b[0] : 0, spread = ring.length > 30 ? pick(ring, .9) - pick(ring, .1) : NaN; let lo = Infinity, hi = -Infinity; const near = []; for (let i = 0; i < P3.length; i += 3) if (P3[i] ** 2 + P3[i + 1] ** 2 < 6.25) near.push(P3[i + 2]);
    if (near.length > 8) { lo = pick(near, .05); hi = pick(near, .95); } const inn = lo < 1e9 ? base - lo : NaN, out = hi > -1e9 ? hi - base : NaN, even = Math.min(inn, out) / Math.max(inn, out, 1);
    const s1 = [], s3 = []; if (SW) around(SW, n, r, az, 3e3, (i, x, y) => { const v = val(SW, i); if (v === v) (x * x + y * y < 225e4 ? s1 : s3).push(v); });

    let zn = 0, zs = 0, zmax = NaN, A = 0, zs10 = 0, a40 = 0, a20 = 0, mx = 0, my = 0, mw = 0;
    if (REF) around(REF, nr, r, az, 1e4, (i, x, y, q) => {
      const z = val(REF, i), d = x * x + y * y, w = q; A += w; if (z !== z) return; if (d < 1e6) { zn++; zs += z; } if (d < 625e4 && !(z <= zmax)) zmax = z; if (z > 0) zs10 += z * w; if (z >= 40) a40 += w; if (z >= 20) { a20 += w; const p = (z - 20) * w; mx += x * p; my += y * p; mw += p; }
    });
    // what is not rain or hail: a low correlation where the echo is still strong
    const X = {}; if (RHO && REF) {
      const c1 = [], bg = [], dbg = [], deb = [], same = RHO.dr === REF.dr && RHO.r0 === REF.r0 && nc === nr, zat = (i, q) => { if (same) { const g = i % RHO.ng; return g < REF.ng ? val(REF, (i / RHO.ng | 0) * REF.ng + g) : NaN; } const g = Math.round((q - REF.r0) / REF.dr); return g < 0 || g >= REF.ng ? NaN : val(REF, Math.floor(((i / RHO.ng | 0) + .5) * nr / nc) * REF.ng + g); };
      const dat = (i, q) => { if (!ZDR) return NaN; const g = ZDR.dr === RHO.dr && ZDR.r0 === RHO.r0 ? i % RHO.ng : Math.round((q - ZDR.r0) / ZDR.dr); return g < 0 || g >= ZDR.ng ? NaN : val(ZDR, (i / RHO.ng | 0) * ZDR.ng + g); };
      let a80 = 0, a90 = 0, dx = 0, dy = 0, dw = 0, zd = 0; const fine = [];
      around(RHO, nc, r, az, 1e4, (i, x, y, q) => {
        const p = val(RHO, i); if (p !== p) return; const z = zat(i, q), d = x * x + y * y; if (!(z >= 20)) return; const w = q * 2 * Math.PI / nc * RHO.dr / 1e6;
        if (d < Math.max(1e6, cell * cell * 2)) c1.push(p); if (d > 16e6) { bg.push(p); const k = dat(i, q); if (k === k) dbg.push(k); }
        if (d < 9e6) { fine.push(x, y, p); if (z >= 30) { if (p < .9) { a90 += w; const k = (.95 - p) * w; dx += x * k; dy += y * k; dw += k; } if (p < .8) a80 += w; if (p < .85) { zd = Math.max(zd, z); const k = dat(i, q); if (k === k) deb.push(k); } } }
      });
      let low = NaN; const R2 = Math.max(75e4, cell * cell * 1.7) ; for (let i = 0; i < fine.length; i += 3) { if (fine[i] ** 2 + fine[i + 1] ** 2 > 625e4) continue; let s = 0, k = 0; for (let j = 0; j < fine.length; j += 3) if ((fine[i] - fine[j]) ** 2 + (fine[i + 1] - fine[j + 1]) ** 2 < R2) { s += fine[j + 2]; k++; } if (k > 3 && !(s / k >= low)) low = s / k; }
      Object.assign(X, { cc1: mean(c1), ccmin: low, ccbg: bg.length > 30 ? pick(bg, .5) : NaN, a80, a90, zdeb: zd || NaN, zdrdeb: deb.length > 2 ? mean(deb) : NaN, zdrbg: dbg.length > 30 ? pick(dbg, .5) : NaN, off: dw ? Math.hypot(dx, dy) / dw / 1e3 : NaN });
    }
    const f = { range: r / 1e3, height: height / 1e3, width: cell / 1e3, nyq: S.nyq, tight: c.tight, broad: c.broad, gate: c.gate, apart: c.apart / 1e3, depth: c.depth / 1e3, peak: c.peak, rot1: a ? a[1] : NaN, rot3: b ? b[1] : NaN, div1: a ? a[2] : NaN, div3: b ? b[2] : NaN, rough: b ? b[3] : NaN, inn, out, even, spread,
      sw1: s1.length > 3 ? pick(s1, .8) : NaN, sw3: s3.length > 5 ? pick(s3, .5) : NaN, valid: all ? have / all : 0, tear: pairs ? torn / pairs : 0, z1: zn ? zs / zn : NaN, zmax, z10: A ? zs10 / A : NaN, f40: A ? a40 / A : NaN, f20: A ? a20 / A : NaN, edge: mw ? Math.hypot(mx, my) / mw / 1e4 : NaN, ...X, seeds, rank };
    c.base = base; c.x = NAMES.map(k => f[k] === undefined || !isFinite(f[k]) ? NaN : f[k]); c.f = f; return c;
  }

  // What find() needs, from the sweeps of the lowest tilt: s has the wind, another one, taken a moment before with longer pulses, the echo and the correlation.
  function scene(L2, sweeps, s) {
    const raw = sweeps.filter(x => x.m.RHO && Math.abs(x.elev - s.elev) < .25).sort((a, b) => Math.abs(a.start - s.start) - Math.abs(b.start - s.start))[0], z = L2.refFor(sweeps, s), long = raw && raw.m.REF ? raw : z, V = L2.unfold(s, true, null), ROT = L2.rotation(s, V, z);
    return { n: s.n, nyq: s.nyq, elev: s.elev, V, ROT, SW: s.m.SW, REF: long && long.m.REF, refN: long && long.n, RHO: raw && raw.m.RHO, ZDR: raw && raw.m.ZDR, ccN: raw && raw.n };
  }

  // What the picture network sees: 32 half-degree rays by 24 quarter-kilometre gates around the spot, five layers of bytes, 0 where nothing was measured.
  const LAY = [['V', 2, 128], ['SW', 12, 1], ['REF', 2.5, 40], ['RHO', 240, 1], ['ZDR', 16, 90]], PA = 32, PG = 24;
  function patch(S, c) {
    const o = new Uint8Array(LAY.length * PA * PG); let k = 0; const base = c.base || 0;
    for (const [m, f, z] of LAY) {
      const M = S[m], n = m === 'V' || m === 'SW' ? S.n : m === 'REF' ? S.refN || S.n : S.ccN || S.n; if (!M) { k += PA * PG; continue; }
      for (let i = 0; i < PA; i++) { const az = c.az / RAD + (i - PA / 2 + .5) * .5, row = (Math.floor(az / 360 * n + 1e-6) % n + n) % n * M.ng; for (let j = 0; j < PG; j++, k++) { const g = Math.round((c.r + (j - PG / 2 + .5) * 250 - M.r0) / M.dr); if (g < 0 || g >= M.ng) continue; const v = val(M, row + g); if (v === v) o[k] = Math.max(1, Math.min(255, Math.round((v - (m === 'V' ? base : 0)) * f + z))); } }
    }
    return o;
  }

  // The same for people: 9 miles square, north up. Rows of bytes, 0 where nothing was measured.
  const WIDE = 14400, PX = 72;
  function pictures(S, c) {
    const out = { n: PX }, e = c.r * Math.sin(c.az), nn = c.r * Math.cos(c.az), m = WIDE / PX;
    for (const [k, f, z] of LAY) {
      const M = S[k], n = k === 'V' ? S.n : k === 'REF' ? S.refN || S.n : S.ccN || S.n; if (!M || k === 'SW' || k === 'ZDR') continue; const d = out[k] = new Uint8Array(PX * PX);
      for (let y = 0, i = 0; y < PX; y++) for (let x = 0; x < PX; x++, i++) { const E = e + (x + .5 - PX / 2) * m, N = nn - (y + .5 - PX / 2) * m, g = Math.round((Math.sqrt(E * E + N * N) - M.r0) / M.dr), row = (Math.floor(Math.atan2(E, N) / (2 * Math.PI) * n) + n) % n; if (g < 0 || g >= M.ng) continue; const v = val(M, row * M.ng + g); if (v === v) d[i] = Math.max(1, Math.min(255, Math.round((v - (k === 'V' ? c.base || 0 : 0)) * f + z))); }
    }
    return out;
  }

  // ---- the judgement ----
  let net = null; const bytes = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
  function load(J) {                                               // weights as 16-bit numbers with a scale for each table, trees as one long list of nodes
    const W = {}; for (const k in J.net) { const [f, s] = J.net[k], q = new Int16Array(bytes(s)), w = W[k] = new Float32Array(q.length); for (let i = 0; i < q.length; i++) w[i] = q[i] * f; }
    const wood = t => ({ F: new Uint8Array(bytes(t.f)), T: new Float32Array(bytes(t.t)), R: new Uint16Array(bytes(t.r)), roots: t.roots, base: t.base }); net = { W, C: J.conv, mean: J.mean, sd: J.sd, log: J.log, flags: J.flags, ...wood(J.trees), ef: J.ef && wood(J.ef), wide: J.wide && wood(J.wide) };
  }
  // Each tree: from its root to the left while the number is no larger than the threshold (the left child comes right after), otherwise over to the right one. Leaves add up.
  function forest(x, wood = net) {
    const { F, T, R, roots, base } = wood; let sum = base;
    for (const at of roots) { let i = at; for (;;) { const f = F[i]; if (f === 255) { sum += T[i]; break; } const v = x[f & 127]; i = (v === v ? v <= T[i] : f > 127) ? i + 1 : at + R[i]; } } return sum;
  }
  function conv(x, ci, h, w, K, B) {                               // 3 by 3, with nothing around the edge. What is below zero is cut off
    const co = B.length, n = h * w, y = new Float32Array(co * n);
    for (let o = 0; o < co; o++) {
      for (let i = 0; i < ci; i++) for (let d = 0; d < 3; d++) {
        const k = ((o * ci + i) * 3 + d) * 3, a = K[k], b = K[k + 1], c = K[k + 2];
        for (let r = Math.max(0, 1 - d); r < Math.min(h, h + 1 - d); r++) { const p = i * n + (r + d - 1) * w, q = o * n + r * w; y[q] += b * x[p] + c * x[p + 1]; for (let j = 1; j < w - 1; j++) y[q + j] += a * x[p + j - 1] + b * x[p + j] + c * x[p + j + 1]; y[q + w - 1] += a * x[p + w - 2] + b * x[p + w - 1]; }
      }
      const b = B[o]; for (let j = o * n; j < (o + 1) * n; j++) y[j] = y[j] + b > 0 ? y[j] + b : 0;
    }
    return y;
  }
  function half(x, c, h, w) { const H = h >> 1, W = w >> 1, y = new Float32Array(c * H * W); for (let i = 0, q = 0; i < c; i++) for (let r = 0; r < H; r++) for (let j = 0; j < W; j++, q++) { const p = (i * h + 2 * r) * w + 2 * j; y[q] = Math.max(x[p], x[p + 1], x[p + w], x[p + w + 1]); } return y; }
  const dense = (x, W, B, cut = true) => { const n = B.length, y = new Float32Array(n); for (let i = 0; i < x.length; i++) { const v = x[i]; if (v) for (let j = 0, k = i * n; j < n; j++) y[j] += v * W[k + j]; } for (let j = 0; j < n; j++) { y[j] += B[j]; if (cut && y[j] < 0) y[j] = 0; } return y; };
  function network(x, P) {
    const { W, C, mean, sd, log, flags } = net, n = PA * PG, F = new Float32Array(x.length + flags.length), L = new Float32Array(8 * n), km = x[0];
    x.forEach((v, i) => { if (v !== v) return; const q = log[i] ? Math.sign(v) * Math.log1p(Math.abs(v)) : v; F[i] = Math.max(-4, Math.min(4, (q - mean[i]) / sd[i])); }); flags.forEach((f, i) => { F[x.length + i] = x[f] === x[f] ? 1 : 0; });
    for (let i = 0; i < n; i++) {                                  // wind, its spread, echo, correlation, ZDR, where wind and correlation were measured, and how far across
      const v = P[i], s = P[n + i], z = P[2 * n + i], c = P[3 * n + i], d = P[4 * n + i]; if (v) { L[i] = (v - 128) / 50; L[5 * n + i] = 1; } if (s) L[n + i] = (s - 1) / 100; if (z) L[2 * n + i] = (z - 90) / 60; if (c) { L[3 * n + i] = (Math.max(c, 60) - 238) / 50; L[6 * n + i] = 1; } if (d) L[4 * n + i] = (d - 100) / 50;
      L[7 * n + i] = ((i / PG | 0) - PA / 2 + .5) * Math.PI / 360 * km / 6;
    }
    let y = L, c = 8, h = PA, w = PG; C.forEach((k, i) => { if (i) { y = half(y, c, h, w); h >>= 1; w >>= 1; } y = conv(y, c, h, w, W['c' + i], W['d' + i]); c = k; });
    const g = new Float32Array(2 * c); for (let i = 0, m = h * w; i < c; i++) { let a = -Infinity, s = 0; for (let j = i * m; j < (i + 1) * m; j++) { if (y[j] > a) a = y[j]; s += y[j]; } g[i] = a; g[c + i] = s / m; }
    const a = dense(g, W.pa, W.pb), b = dense(F, W.fa, W.fb), all = new Float32Array(a.length + b.length); all.set(a); all.set(b, a.length); return dense(dense(all, W.ha, W.hb), W.oa, W.ob, false)[0];
  }
  // One score for each spot, the mean of both: 0 is as likely as not, 3 is very sure. A spot the trees are certain about is not looked at any closer.
  const DULL = -6.5, score = (S, c) => { const t = forest(c.x); return t < DULL ? t : (t + network(c.x, patch(S, c))) / 2; };
  const might = c => net.ef ? forest(c.x, net.ef) : undefined;                           // how strong it would be as a tornado: 0 is weak, 3 is violent. torlogic.js makes a rating of it
  const wide = c => net.wide ? forest(c.x, net.wide) : undefined;                         // how wide it would be, roughly the natural logarithm of the yards. torlogic.js makes a width of it
  function judge(S, L = find(S)) {
    if (!net) load(root.TORNET); const no = v => v === undefined || v !== v ? null : v; for (const c of L) c.z = score(S, c); L.sort((a, b) => b.z - a.z);
    return L.map((c, i) => ({ r: c.r, az: c.az, z: c.z, might: might(c), wide: wide(c), turn: c.tight, apart: c.apart, up: c.f.height * 1e3, dbz: no(c.f.zmax), cc: no(c.f.ccmin), around: no(c.f.ccbg), low: no(c.f.a80) || 0, pics: i < 12 && c.z > -3 ? pictures(S, c) : null }));
  }

  const api = { find, scene, patch, pictures, load, forest, network, score, might, wide, judge, NAMES, around, val, PA, PG, LAYERS: LAY.length };
  if (typeof module !== 'undefined') module.exports = api; else root.TOR = api;
})(typeof self !== 'undefined' ? self : this);
